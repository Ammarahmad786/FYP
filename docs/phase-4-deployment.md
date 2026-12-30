# CreatorSync — Phase 4: Billing, Auth, Docker & Deployment

Phase 4 makes CreatorSync something real users can pay for and that can be deployed:

- credit-based plans with Stripe subscriptions;
- sign-in with email or Google, and an administrator;
- container images for every service;
- a production layout: Vercel for the web app, one VPS (or Railway) for the backend, Cloudflare R2 for media.

## Plans and credits

| Plan | Price | Upload minutes / month | Max export | Watermark |
|---|---|---|---|---|
| Free | $0 | 10 | 720p | Yes |
| Pro | $19 | 60 | 4K | No |
| Business | $49 | 300 | 4K | No |
| Enterprise | custom | unlimited | 4K | No |

The catalogue lives in `packages/core/src/plans.ts` and is shared by the API (enforcement), billing (Stripe
sync) and the billing page.

**What costs credits.** A credit is one second of uploaded source media, charged per started second.

- Editing, re-processing, re-rendering and exports are free. Plan limits on exports (resolution, watermark)
  are enforced by the API, not just hidden in the UI.
- A file is charged once. If processing fails after the probe, the user re-runs it for free, so a failure
  never costs twice.

### The ledger (`packages/backend/src/credits.ts`)

The ledger is append-only (`CreditTransaction`), with cached totals on `Workspace`. Every change runs in one
database transaction that locks the workspace row (`SELECT … FOR UPDATE`).

```
balance   = granted − used            (Workspace.creditBalanceSeconds)
reserved  = held by in-flight uploads (Workspace.creditReservedSeconds)
available = balance − reserved        ← what a new upload may use
```

`deltaSeconds` is the change in *available*, so the deltas always sum to the spendable balance (a test
asserts this).

| When | What happens | Idempotency key |
|---|---|---|
| Upload starts | The browser reads the duration from the file's metadata. The API holds that many seconds, or returns **402** before any bytes are sent. | `media:{id}:reserve` |
| Worker probes the file | The hold is released and the *probed* duration is charged. If the real file doesn't fit, processing stops with a clear message. | `media:{id}:release`, `media:{id}:usage` |
| Upload canceled, or ingest fails before the charge | The hold is released. | `media:{id}:release` |
| Upload abandoned for more than 24 h | The hourly maintenance job releases the hold. | same |
| Period starts | Unused minutes expire (no rollover) and the plan allowance is granted. | `period:{invoice or workspace+start}:…` |

Keys make every operation safe under BullMQ retries and Stripe redeliveries.

### Stripe (`packages/backend/src/billing.ts`)

Stripe decides *which plan* a workspace is on; the ledger decides *how many credits* it has.

- `POST /v1/billing/checkout` opens hosted Checkout. `POST /v1/billing/portal` opens the customer portal
  (change plan, cancel, invoices).
- `POST /v1/webhooks/stripe` checks the signature against the raw request body and records each event in
  `BillingEvent`, so a duplicate is ignored. It handles:
  - `checkout.session.completed`: links the Stripe customer to the workspace;
  - `customer.subscription.created / updated / deleted`: updates plan, status, period and
    cancel-at-period-end. A subscription that ends drops the workspace back to Free;
  - `invoice.paid`: starts a period (leftover minutes expire, then the plan allowance is granted).
- Free and manually provisioned Enterprise plans have no Stripe subscription. An hourly BullMQ job renews
  them (`runBillingMaintenance`).

#### Stripe setup

1. Create Products for Pro and Business, each with a monthly Price. Put the price ids in
   `STRIPE_PRICE_PRO` and `STRIPE_PRICE_BUSINESS`.
2. Add a webhook endpoint at `https://<api-domain>/v1/webhooks/stripe` for the five events above. Put its
   signing secret in `STRIPE_WEBHOOK_SECRET`.
3. To test locally:

   ```
   stripe listen --forward-to localhost:4000/v1/webhooks/stripe
   ```

## Accounts and sign-in

[Better Auth](https://better-auth.com) runs inside the API (`packages/backend/src/auth.ts`) and keeps users,
password hashes and sessions in this project's own Postgres. No outside sign-in service is involved.

- **Web.**
  - The browser talks to `/api/auth/*` on the web app's own address; a route handler passes it to the API.
    The session is an `HttpOnly` cookie, so page scripts can't read it.
  - `src/proxy.ts` sends signed-out visitors to `/sign-in`. That is only a convenience: the API checks every
    request itself.
- **API** (`apps/api/src/auth.ts`).
  - Reads the session cookie, loads the user and their workspace, and refuses suspended accounts.
  - Every project, clip, file and export is looked up inside the caller's workspace. Anyone else gets a 404.
- **Google** appears once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. The redirect URI is
  `<WEB_ORIGIN>/api/auth/callback/google`.
- **Password reset** links work once and end every open session. Without `SMTP_URL` the link is printed in the
  API's log (development) or resets are switched off (production).
- **Administrator.** `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12 characters or more) create the account on the
  first start. It has every feature, no subscription and no limits, and can open `/admin` to see people,
  set plans and suspend accounts. The role can't be granted through the website or the API.
  - To change its password, use Settings, or change `ADMIN_PASSWORD` and run `npm run admin:reset`.
  - If the old shared local user (`dev@creatorsync.local`) exists, it becomes the administrator, so its
    projects are kept.
- **Without sign-in.** `AUTH_MODE=dev` maps every request to one shared local user.
- **Production guard.** The API and workers refuse to start with `NODE_ENV=production` and any of:
  `AUTH_MODE=dev`, local storage, or a default signing secret.
- **Behind a proxy.** Sign-in attempts are limited per IP address. With the web app on Vercel and the API
  elsewhere, attempts arrive from Vercel's addresses and share a limit.

## Other hardening in the API

- `@fastify/helmet` security headers.
- Rate limiting at 300 requests/min per user, backed by Redis so all replicas share the count. Storage part
  uploads and webhooks are exempt.
- The `Authorization` header is redacted from logs.
- `/healthz` (liveness) and `/readyz` (Postgres and Redis reachable) for load balancers.

## Containers

| Image | Built from | Contents |
|---|---|---|
| `api` | `Dockerfile --target api` | Node 24 (Debian trixie), Fastify |
| `worker` | `Dockerfile --target worker` | **FFmpeg 7.1 + libass**, the Noto Color Emoji font, the Chrome libraries, and Chrome Headless Shell baked in for Remotion |
| `web` | `Dockerfile --target web` | Next.js standalone server (self-hosted alternative to Vercel) |
| `source` | `Dockerfile --target source` | The full workspace; used for the one-shot migrate/seed job |
| `ml` | `services/ml/Dockerfile` | Python 3.12, faster-whisper, OpenCV. Can bake a Whisper model in with `PRELOAD_WHISPER_MODEL` |

All Node targets share one cached dependency layer, which is rebuilt only when a `package.json` or the
lockfile changes. Every service runs as a non-root user and has a health check.

### Running the whole stack locally

```bash
cp .env.example .env            # set SIGNING_SECRET; ADMIN_EMAIL and ADMIN_PASSWORD
NODE_ENV=development WEB_ORIGIN=http://localhost:3000 docker compose up --build
```

| Service | Address | Notes |
|---|---|---|
| Web | http://localhost:3000 | |
| API | http://localhost:4000 | |
| RustFS console | http://localhost:9001 | User `creatorsync`, password `creatorsync-secret` |

Compose starts Postgres, Redis and **RustFS** (an S3-compatible server) first. A one-shot job applies
migrations and seeds the caption presets. Only then do the API, worker, ML service and web start. The API
creates the bucket and its CORS rule on boot (`S3_AUTO_CREATE_BUCKET`).

Containers and browsers reach the same services at different addresses, and two settings handle that:

- **Storage.** Containers use `storage:9000`, browsers use `localhost:9000`. `S3_PUBLIC_ENDPOINT` signs
  browser URLs for the public host, while services sign with the internal one.
- **API.** The web server's own requests use `API_INTERNAL_URL=http://api:4000`, browsers use the published
  port.

MinIO was the original plan, but its images are no longer published on Docker Hub, so the stack uses RustFS
instead.

## Production deployment

```
 Vercel (web) ──HTTPS──▶ Caddy ─▶ API ─┬─▶ Postgres
                          (VPS)        ├─▶ Redis ◀── worker-media (media, render) ×N
 Browser ──presigned PUT/GET──▶ Cloudflare R2          worker-ai (asr, vision, llm) ──▶ ml
 Stripe ──webhooks──▶ API
```

### 1. Media: Cloudflare R2

1. Create a bucket and an API token (Object Read & Write).
2. Set these variables:
   - `S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com`
   - `S3_BUCKET`
   - `S3_ACCESS_KEY_ID`
   - `S3_SECRET_ACCESS_KEY`
   - `S3_REGION=auto`
3. Add a bucket CORS rule that allows `PUT` and `GET` from the web origin and exposes `ETag`. The browser
   needs the ETag to complete multipart uploads.
4. Add a lifecycle rule: abort incomplete multipart uploads after 1 day.

R2 has no egress fees, which matters for video previews.

### 2. Backend on a VPS (`deploy/`)

A Hetzner CPX41 (8 vCPU, 16 GB) comfortably runs everything for an FYP-scale launch. On push to `main`, CI
builds the images and pushes them to GHCR.

**On the server:**

1. Install Docker.
2. Copy `deploy/docker-compose.prod.yml` and `deploy/Caddyfile` to `/srv/creatorsync`.
3. Write `/srv/creatorsync/.env` with:
   - `GHCR_OWNER`, `API_DOMAIN`, `POSTGRES_PASSWORD`, `SIGNING_SECRET`;
   - `API_PUBLIC_URL=https://<api-domain>`;
   - `WEB_ORIGIN=https://<vercel-domain>`;
   - the R2 variables;
   - `ADMIN_EMAIL` and `ADMIN_PASSWORD`, plus `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SMTP_URL` and `MAIL_FROM`;
   - the `STRIPE_*` keys;
   - `ANTHROPIC_API_KEY`;
   - optionally `DEEPGRAM_API_KEY`, `HF_TOKEN`, `WHISPER_MODEL`.
4. Point an `A` record for the API domain at the server.
5. Run:

   ```bash
   docker compose -f docker-compose.prod.yml up -d
   ```

Caddy gets a Let's Encrypt certificate automatically and proxies to the API with response buffering off,
so the SSE progress stream works.

**Scaling:**

- **Workers.** Workers are split by load type. Scale render capacity with
  `docker compose up -d --scale worker-media=3`.
- **Moving ML to a GPU box.** Run the `ml` image there with `WHISPER_DEVICE=cuda` and
  `WHISPER_COMPUTE_TYPE=float16`, then point `ML_SERVICE_URL` at it.
- **Managed Postgres and Redis** (Neon, Upstash, …). Remove those two services from the compose file and set
  `DATABASE_URL` and `REDIS_URL`. For Upstash, use its TCP endpoint with `maxmemory-policy noeviction`.

**Railway / Render alternative.** Create one service per image (`api`, `worker`, `ml`) from the same GHCR
tags or straight from the Dockerfile targets. Add Railway Postgres and Redis, and set the same variables.

### 3. Web on Vercel

1. Import the GitHub repo into Vercel and set **Root Directory = `apps/web`**. Vercel detects the npm
   workspace and installs from the repo root.
2. Set these environment variables:
   - `NEXT_PUBLIC_API_URL=https://<api-domain>`
3. Every push gets a preview URL; `main` deploys to production. Releases:
   - `vercel promote <preview-url>` promotes a checked preview without rebuilding;
   - `vercel rollback` reverts production instantly.
4. Add the Vercel domain to `WEB_ORIGIN` on the API (comma-separated for several) and to the R2 CORS rule.

### 4. CI/CD (`.github/workflows/ci.yml`)

| Job | Runs on | What it does |
|---|---|---|
| `test` | Every push and PR, inside `node:24-trixie` (real FFmpeg 7.1) with Postgres and Redis service containers | migrate → typecheck → all tests (including the ledger, Stripe and render tests) → web lint and build |
| `ml` | Every push and PR | Locked `uv sync` and an import check |
| `images` | `main` | Builds and pushes the five images to GHCR, tagged `latest` and the commit SHA, with a GitHub Actions layer cache |
| `deploy` | `main`, only when the `DEPLOY_HOST` variable is set | SSHes into the VPS, pulls the new SHA, and runs `up -d` |

## Environment reference

All variables are in `.env.example`. These are new in Phase 4:

| Variable | Used by | Purpose |
|---|---|---|
| `AUTH_MODE` | API | `accounts` or `dev` |
| `AUTH_SECRET` | API | Signs sessions (empty: derived from `SIGNING_SECRET`) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | API | The administrator |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | API | Continue with Google |
| `SMTP_URL`, `MAIL_FROM` | API | Password-reset emails |
| `COOKIE_DOMAIN` | API | Only when web and API are on sibling subdomains |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | API | Checkout, portal, webhook verification |
| `STRIPE_PRICE_PRO`, `STRIPE_PRICE_BUSINESS`, `STRIPE_PRICE_ENTERPRISE` | API | Price id → plan |
| `S3_PUBLIC_ENDPOINT` | API, worker | Browser-facing bucket host when it differs from the internal one |
| `S3_AUTO_CREATE_BUCKET` | API | Create the bucket and CORS rule on boot (local only) |
| `API_INTERNAL_URL` | web (server) | API address for server components when it differs from the browser's |

## Verified

| Check | Result |
|---|---|
| Unit and integration tests | 55 passing, plus 1 opt-in test, across 5 packages:<br>• **Credit ledger** against a real Postgres: holds, settlement, idempotency, period rollover, unlimited plans. A concurrency test sends 10 parallel 10-minute uploads at a 60-minute balance; exactly 6 succeed.<br>• **Stripe:** signed and tampered webhooks; checkout → `invoice.paid` → redelivery; cancel → Free.<br>• **S3 driver** against RustFS: presigned multipart, CORS preflight, exposed `ETag`, ranged GET. Opt-in. |
| Typecheck / lint / build | All workspaces |
| Credits in the browser | 1. A 2-hour upload against a 60-minute balance got **402** before any bytes were sent.<br>2. A real upload from the dialog: the browser measured 50.6 s, the API held 51 s, and the worker settled exactly 51 s at probe.<br>3. The billing page and sidebar meter show 0.8 of 60 min, with the ledger history. |
| Docker | All 5 images build on Colima (arm64). `docker compose up` brings 7 services up healthy and the migrate job exits 0. |
| End-to-end in containers | Upload to RustFS → ingest on the containerised worker and ML service (143 words, clips 82 and 71, 51 s charged) → MP4 renders with FFmpeg 7.1 + libass and with Remotion (Chrome baked into the image, 34.8 s) → the containerised web app plays the proxy from RustFS with seeking. |
| Production compose | `docker compose -f deploy/docker-compose.prod.yml config` resolves all 8 services |

### Bugs found and fixed while verifying

- **AWS SDK checksums.** Recent AWS SDK v3 versions put a CRC32 checksum *of an empty body* into presigned
  part URLs, so every real browser upload failed with `BadDigest`. This would have hit R2 and S3 in
  production too. Fixed with `requestChecksumCalculation: "WHEN_REQUIRED"`.
- **Server-side API URL.** Inside Docker the web server called `localhost:4000`, which is itself, and
  `fetchProject` reported the network error as "not found". It now uses `API_INTERNAL_URL`, and only a real
  404 shows the not-found page.
- **Next 16 prerendering.** With `cacheComponents` on, pages that read the session or the address need a
  `<Suspense>` boundary to prerender.
- **Base images.** MinIO's images are gone from Docker Hub, so local storage uses RustFS. A stalled GHCR blob
  download broke the `uv` base image, so the ML image installs `uv` from PyPI instead.

## Not done / known limitations

- **No live deploy.** Nothing was deployed to Vercel, a VPS or R2; that needs your accounts and DNS. The
  configs are validated, and the same images ran the full flow locally.
- **No live Google, Stripe or email.** None ran against a real account; they need your keys. Email sign-up,
  log-in, reset and the plan rules are tested against a real database.
- **Image size.** The `api`, `worker` and `source` images carry the whole workspace's dependencies (2.5–3.4
  GB). Pruning per service (`npm ci --workspace` plus `tsc` output) would shrink them substantially.
- **Fixed plan prices.** Plan prices live in code (`plans.ts`) as well as in Stripe; changing a price means
  updating both.
- **No top-ups.** One-off credit packs are not implemented yet. The ledger already has a `TOP_UP` reason, so
  only a Stripe Checkout `payment` mode and a webhook branch are missing.
- **Local Node version.** Node 20 locally prints an AWS SDK warning (it will need Node ≥ 22 from 2027). The
  images already use Node 24.

## Dubbing model weights

The ML service reads these from `.data/models` (mounted read-only at `/weights`). Without them it falls back as noted.

| Path | What | Size | Without it |
|---|---|---|---|
| `wav2lip_gan.pth` | Wav2Lip GAN lip sync (research use only) | 436 MB | Dubs keep the original mouth movement |
| `openvoice_v2/{config.json,checkpoint.pth}` | OpenVoice V2 tone-colour converter (MIT), from `myshell-ai/OpenVoiceV2/converter` | 131 MB | Dubs use stock voices |
| `nllb-200-1.3B-ct2-int8/` | NLLB-200 1.3B as CTranslate2 int8 (CC-BY-NC) | 1.4 GB | Falls back to NLLB-600M (downloaded on first use) |
| `rvm/rvm_mobilenetv3_fp32.onnx` | Robust Video Matting, background removal (GPL-3.0), from the `PeterL1n/RobustVideoMatting` releases | 15 MB | Backgrounds can't be changed |
| `hdemucs/hdemucs_high_trained.pt` | Hybrid Demucs, speech and music separation, from `download.pytorch.org/torchaudio/models` | 335 MB | Sound can't be separated |
| `omniasr-ctc-1b-v2/` | Omnilingual ASR 1B (Apache-2.0), Punjabi and Pashto speech, from `hf-audio/omniasr-ctc-1b-v2` | 3.9 GB | Whisper is used, which gets over 90% of the words wrong |

Create the NLLB folder with:

```bash
services/ml/.venv/bin/ct2-transformers-converter --model facebook/nllb-200-distilled-1.3B --quantization int8 \
  --output_dir .data/models/nllb-200-1.3B-ct2-int8 \
  --copy_files tokenizer.json sentencepiece.bpe.model special_tokens_map.json tokenizer_config.json
```

Piper voices and Whisper models download into the `models` volume the first time a language is used.
Languages with no voice of their own (Croatian, Macedonian, Cantonese, …) are read by a related
language's Piper voice with their own espeak-ng pronunciation rules, then re-voiced as the speaker.
