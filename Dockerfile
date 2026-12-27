# syntax=docker/dockerfile:1.7
# One Dockerfile for every Node service in the monorepo; pick one with --target api|worker|web.
# Debian trixie ships FFmpeg 7.1, which the render worker's `-/filter_complex` syntax needs.

ARG NODE_IMAGE=node:24-trixie-slim

# ── Dependencies (cached until a package.json or the lockfile changes) ────────────────────────
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/backend/package.json packages/backend/
COPY packages/db/package.json packages/db/prisma.config.ts packages/db/
COPY packages/db/prisma packages/db/prisma
# prisma.config.ts reads DATABASE_URL; `prisma generate` never connects, so any URL will do.
RUN --mount=type=cache,target=/root/.npm DATABASE_URL=postgresql://build:build@localhost/build npm ci --fetch-retries=10 --fetch-timeout=900000

FROM deps AS source
COPY . .

# ── API ───────────────────────────────────────────────────────────────────────────────────────
FROM source AS api
ENV NODE_ENV=production
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s CMD node -e "fetch('http://localhost:4000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "tsx", "apps/api/src/server.ts"]

# ── Worker: FFmpeg + libass, fonts, and Chrome Headless Shell for Remotion ────────────────────
# System packages and the browser come before the source, so editing code doesn't re-download them.
FROM ${NODE_IMAGE} AS worker-system
RUN --mount=type=cache,target=/var/cache/apt apt-get -o Acquire::Retries=10 update && apt-get -o Acquire::Retries=10 install -y --no-install-recommends \
      ffmpeg fonts-noto-color-emoji ca-certificates \
      libnss3 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libgbm1 libasound2 libxrandr2 libxkbcommon0 \
      libxfixes3 libxcomposite1 libxdamage1 libpango-1.0-0 libcairo2 libcups2 \
    && rm -rf /var/lib/apt/lists/*
# Complete Noto fonts so captions render in every script (see apps/worker/src/render/fonts.ts).
RUN --mount=type=cache,target=/var/cache/apt apt-get -o Acquire::Retries=10 update && apt-get -o Acquire::Retries=10 install -y --no-install-recommends fonts-noto-core fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

FROM worker-system AS worker-browser
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
COPY --from=deps /app /app
# Bake the browser into the image instead of downloading it on the first render. Remotion caches it
# under the nearest package.json to the working directory, which is /app at runtime too.
RUN node -e "import('@remotion/renderer').then((m) => m.ensureBrowser())" && chown -R node:node /app/node_modules/.remotion

FROM worker-browser AS worker
COPY . .
ENV NODE_ENV=production
RUN mkdir -p /app/.data/scratch && chown -R node:node /app/.data
USER node
CMD ["npx", "tsx", "apps/worker/src/main.ts"]

# ── Web (self-hosted alternative to Vercel) ───────────────────────────────────────────────────
FROM source AS web-build
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL} NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY} \
    NEXT_OUTPUT=standalone NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w web

FROM ${NODE_IMAGE} AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
