# CreatorSync

AI video editor for creators. Upload a long video and get:

- word-level animated captions;
- text-based editing;
- the most viral short clips, scored 0–100;
- automatic speaker reframing to 9:16;
- one-click renders.

| Doc | Covers |
|---|---|
| [Phase 1: Architecture & data model](docs/phase-1-architecture.md) | System design, Prisma schema, queue pipeline |
| [Phase 2: Frontend & studio editor](docs/phase-2-frontend.md) | Next.js app, editor internals |
| [Phase 3: AI pipeline & backend](docs/phase-3-backend.md) | Ingest, transcription, clip scoring, reframing, rendering, API |
| [Phase 4: Billing, auth & deployment](docs/phase-4-deployment.md) | Credits, Stripe, Clerk, Docker, Vercel + VPS deploy, CI/CD |

## Quick start (local development)

You need Node 20+, ffmpeg 7+, PostgreSQL 17, Redis and [uv](https://docs.astral.sh/uv/).

```bash
cp .env.example .env              # set SIGNING_SECRET
npm install
npm run db:migrate && npm run db:seed
(cd services/ml && uv sync)
npm run dev:ml & npm run dev:api & npm run dev:worker & npm run dev:web
```

Open http://localhost:3100.

**Or run everything in containers:**

```bash
NODE_ENV=development WEB_ORIGIN=http://localhost:3000 docker compose up --build
```

Then open http://localhost:3000.

## Layout

```
apps/web         Next.js 16 editor            apps/api      Fastify REST + SSE
apps/worker      BullMQ workers (FFmpeg, Remotion, Claude)
packages/core    shared pure logic            packages/backend  config, storage, queues, credits, billing
packages/db      Prisma schema + client       services/ml   Python: faster-whisper, OpenCV
deploy/          production compose + Caddy   .github/      CI/CD
```

```bash
npm test             # every workspace; backend integration tests need a creatorsync_test database
npm run typecheck
```
