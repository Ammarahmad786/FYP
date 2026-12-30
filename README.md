# CreatorSync

A video editor in the browser that also does the slow parts for creators.

- **Timeline editor:** split, trim, move, duplicate and align clips, text, pictures and sound, one at a time
  or together, with undo and redo. Edits are saved as you work.
- **Captions** timed to each word, in 365 styles and the right script for the language.
- **Dubbing** into other languages in a copy of the speaker's voice, with matching lips.
- **Clipper:** the strongest moments of a long video, scored and ready to post.
- **Accounts and plans:** email or Google sign-in, Free, Pro and Business plans, and an administrator.

| Doc | Covers |
|---|---|
| [Phase 1: Architecture & data model](docs/phase-1-architecture.md) | System design, Prisma schema, queue pipeline |
| [Phase 2: Frontend & studio editor](docs/phase-2-frontend.md) | Next.js app, editor internals |
| [Phase 3: AI pipeline & backend](docs/phase-3-backend.md) | Ingest, transcription, clip scoring, reframing, rendering, API |
| [Phase 4: Billing, auth & deployment](docs/phase-4-deployment.md) | Accounts, credits, Stripe, Docker, Vercel + VPS deploy, CI/CD |

## Quick start (local development)

You need Node 20+, ffmpeg 7+, PostgreSQL 17, Redis and [uv](https://docs.astral.sh/uv/).

```bash
cp .env.example .env              # set SIGNING_SECRET, ADMIN_EMAIL and ADMIN_PASSWORD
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

Then open http://localhost:3000. Log in as the administrator, or sign up for a Free account. Pro and Business can
be bought once the Stripe keys are set; until then the administrator can give people a plan on the Admin page.

On a Mac, run `npm run lips` in a second terminal for MuseTalk lip sync. Without it the older Wav2Lip is used.

### Settings you supply

All of them go in `.env`, which is never committed. `.env.example` explains each one.

| Setting | Needed for |
|---|---|
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The administrator account |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Continue with Google |
| `STRIPE_*` | Selling plans |
| `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Publishing to Instagram and TikTok (YouTube uses the Google keys) |
| `SMTP_URL`, `MAIL_FROM` | Emailing password-reset links (otherwise they appear in the API log) |

### Model licences

Some dubbing models are for non-commercial use only: NLLB-200 and MMS (CC BY-NC) and Wav2Lip (research).
Replace them before charging real customers for dubbing.

## Putting it online for free

`npm run public` starts the platform on this Mac and opens it to the internet through
[Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel); `npm run public:stop` takes it
offline. You need the Tailscale app signed in, with HTTPS certificates and Funnel turned on for the account,
and `S3_LOCAL_SECRET_KEY` in `.env`. The site is only online while the Mac is awake. For an always-on server,
see [docs/phase-4-deployment.md](docs/phase-4-deployment.md).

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
