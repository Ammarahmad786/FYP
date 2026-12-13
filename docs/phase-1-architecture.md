# CreatorSync — Phase 1: Architecture & Data Model

## 1. High-level system architecture

```mermaid
flowchart LR
  subgraph Client["Browser (Next.js App Router)"]
    UI[Studio editor<br/>canvas preview, transcript, timeline]
    UP[Chunked uploader<br/>presigned multipart PUTs]
  end

  subgraph Edge["Vercel"]
    WEB[Next.js app<br/>RSC + Server Actions]
    BFF[Route handlers /api/*<br/>auth, RBAC, validation]
    WH[Webhooks<br/>Stripe, Deepgram, social]
  end

  subgraph Core["API / Orchestrator (Node + Fastify, Railway/Hetzner)"]
    API[REST + SSE progress]
    FLOW[BullMQ FlowProducer]
    EVT[Job event listener<br/>→ Postgres + SSE]
  end

  R[(Redis<br/>BullMQ queues)]
  PG[(PostgreSQL<br/>Prisma)]
  OBJ[(R2 / S3<br/>media bucket)]

  subgraph Workers["Workers (autoscaled, Docker)"]
    WM[media-worker<br/>ffprobe, ffmpeg proxy/audio,<br/>silence detect, waveform]
    WA[ai-worker - Python FastAPI<br/>Whisper / Deepgram, diarization,<br/>MediaPipe face tracking, Demucs]
    WL[llm-worker<br/>virality scoring, hooks, copy,<br/>emoji / B-roll keywords]
    WR[render-worker<br/>Remotion / ffmpeg NVENC]
    WP[publish-worker<br/>YouTube, TikTok, IG, LinkedIn]
  end

  EXT[[External APIs<br/>Deepgram, LLM, ElevenLabs,<br/>Pexels, Stripe, social]]

  UI --> WEB --> BFF --> API
  UP -- "1. init / sign parts" --> BFF
  UP -- "2. PUT parts direct" --> OBJ
  API --> PG
  API --> FLOW --> R
  R --> WM & WA & WL & WR & WP
  WM & WA & WR <--> OBJ
  WA & WL & WP & WR --> EXT
  Workers -- "progress / result" --> R --> EVT --> PG
  EVT -- SSE --> UI
  WH --> API
  UI -- "signed GET (proxy, renders)" --> OBJ
```

**Why this split**

| Concern | Decision | Reason |
|---|---|---|
| Upload bytes | Browser → R2 directly (presigned multipart) | Multi-GB files never touch Vercel functions (body limits, egress cost). |
| Long work | BullMQ on dedicated workers, not serverless | FFmpeg/ASR/renders run minutes–hours, need GPU/CPU and local disk. |
| Source of truth | Postgres (`ProcessingJob`) mirrors Redis | Redis is ephemeral; UI history, billing and retries need durable state. |
| Progress to UI | Worker → BullMQ events → SSE | No polling; the editor shows per-step progress. |
| ML in Python | Separate `ai-worker` image | Whisper, MediaPipe, Demucs, pyannote are Python-native. |
| Storage | R2 by default | Zero egress fees matter for video previews; S3 API compatible. |

## 2. API surface (v1)

All routes are workspace-scoped and RBAC-checked (`ADMIN` > `EDITOR` > `VIEWER`).

| Area | Endpoints |
|---|---|
| Uploads | `POST /uploads` (create MediaFile + multipart), `POST /uploads/:id/parts` (sign part URLs), `POST /uploads/:id/complete`, `DELETE /uploads/:id` (abort) |
| Projects | `GET/POST /projects`, `GET/PATCH/DELETE /projects/:id`, `POST /projects/:id/process` (kick ingest flow) |
| Transcript | `GET /projects/:id/transcript?lang=`, `PATCH /transcripts/:id/words` (text fixes), `POST /transcripts/:id/translate` |
| Editing | `GET/POST/DELETE /projects/:id/edits` (EDL), `POST /projects/:id/auto-cut { silenceMs, fillers, repetitions }` |
| Clips | `POST /projects/:id/clips/generate`, `GET /projects/:id/clips`, `PATCH /clips/:id`, `POST /clips/:id/reframe` |
| Styling | `GET/POST /styles`, `GET/POST /brand-kits`, `POST /fonts` |
| Overlays | `POST /projects/:id/overlays/auto { emoji, broll, sfx }`, CRUD `/overlays/:id` |
| Audio | `POST /media/:id/enhance`, `POST /voices` (clone, consent required), `POST /projects/:id/dub` |
| Export | `POST /exports { format, height, fps, clipId? }`, `GET /exports/:id` |
| Publish | `GET/POST /social-accounts` (OAuth), `POST /posts` (schedule) |
| Jobs | `GET /jobs/:id`, `GET /projects/:id/events` (SSE), `POST /jobs/:id/cancel` |
| Billing | `POST /billing/checkout`, `POST /billing/portal`, `GET /billing/usage`, `POST /webhooks/stripe` |

## 3. File ingestion (chunked upload)

1. **Init** — client sends `{ name, size, mime, sha256? }`. API checks plan limits (max file size and duration are
   re-checked after probe), creates `MediaFile{status: PENDING_UPLOAD}`, calls `CreateMultipartUpload`, returns
   `{ mediaId, uploadId, partSize }` (partSize = max(10 MB, ceil(size / 9000)) to stay under the 10,000-part limit).
2. **Upload parts** — client asks for presigned URLs in batches of ~20, PUTs 4–6 parts in parallel, retries per part with
   backoff, and stores `{ partNumber, ETag }` in IndexedDB so a refresh can **resume**. `partsCompleted` is updated for
   the progress bar.
3. **Complete** — client posts the ETag list. API calls `CompleteMultipartUpload`, sets `status: UPLOADED`, then enqueues the
   ingest flow. Abandoned uploads are cleaned up by a bucket lifecycle rule (abort incomplete multipart after 24 h).
4. **Key layout** — `ws/{workspaceId}/proj/{projectId}/{mediaId}/source.{ext}`; derivatives sit next to it
   (`proxy.mp4`, `audio.flac`, `waveform.json`, `renders/{exportId}.mp4`). Keys never contain user-supplied names.

## 4. Asynchronous processing pipeline

### Queues

| Queue | Worker | Concurrency (per pod) | Notes |
|---|---|---|---|
| `media` | media-worker (ffmpeg) | 2–4 | CPU, local NVMe scratch |
| `asr` | ai-worker (GPU) | 1 per GPU | Whisper large-v3 or Deepgram call |
| `vision` | ai-worker | 2 | MediaPipe face detection at 5 fps |
| `llm` | llm-worker | 10 | I/O bound, rate-limited by provider |
| `render` | render-worker | 1 per GPU / 2 CPU | NVENC when available |
| `publish` | publish-worker | 5 | Delayed jobs for scheduled posts |

Separate queues let each pool scale on its own queue depth (KEDA / Railway autoscale on `waiting` count).

### Ingest flow (BullMQ `FlowProducer`, parent waits on children)

```
ingest(project)                                   ← parent: marks project READY
├─ probe                                          ffprobe → duration, fps, codecs; final credit check
├─ extract_audio        (after probe)             16 kHz mono FLAC
│  ├─ transcribe                                  word timestamps + language detect
│  │  ├─ diarize                                  speaker labels → Speaker rows
│  │  ├─ detect_fillers                           tag isFiller on words
│  │  └─ analyze_virality → generate_copy         clip candidates + per-platform copy
│  ├─ detect_silence                              ffmpeg silencedetect → EDL suggestions
│  └─ generate_waveform
├─ transcode_proxy                                720p H.264, keyframe every 1 s (fast scrubbing)
└─ track_faces                                    per-frame boxes → faceTrackId on speakers
```

The user can open the editor as soon as `transcode_proxy` + `transcribe` are done; the remaining jobs stream in.

### Job lifecycle (every job)

1. **Enqueue** — API writes `ProcessingJob{QUEUED}` in Postgres, then adds the BullMQ job with `jobId = ProcessingJob.id`
   (makes the enqueue idempotent). Billable jobs first **reserve credits** in the same DB transaction (see below).
2. **Run** — worker downloads inputs from R2 to local scratch, does the work, uploads outputs as new `MediaFile` rows with
   `parentId`, writes domain rows (transcript words, clips, …), and reports `job.updateProgress()`.
3. **Events** — a single `QueueEvents` listener updates `ProcessingJob.status/progress` and pushes SSE messages to
   subscribed editors.
4. **Retries** — `attempts: 3`, exponential backoff; external API 429s are retried, deterministic failures
   (corrupt file, unsupported codec) throw `UnrecoverableError` and fail immediately.
5. **Idempotency** — each step writes with upserts keyed on `(mediaFileId, type)` / `(transcriptId, index)` so a retry after
   a crash overwrites rather than duplicates.
6. **Cancellation** — `POST /jobs/:id/cancel` marks the row `CANCELED`; workers check this between chunks and exit.

### Credits (reserve → charge → release)

- Enqueue a billable flow: `RESERVATION` row of `-durationSeconds`, `creditReservedSeconds += d`. Rejected with 402 if
  `balance - reserved < d` (Enterprise skips the check).
- On completion: `USAGE` row for the actual seconds and `RESERVATION_RELEASE` for the hold.
- On failure/cancel: `RESERVATION_RELEASE` only.
- All writes go through one function using `SELECT … FOR UPDATE` on the workspace row; `idempotencyKey`
  (`job:{id}:usage`) makes retries safe.
- Stripe `invoice.paid` → `PERIOD_GRANT`; deduped through `BillingEvent`.

### Text-based editing & render

- The transcript is never mutated by edits. Deleting words in the editor creates an `EditDecision{source: TRANSCRIPT}`
  covering `[word[i].startMs, word[j].endMs]`; silence/filler auto-cut creates the same records with a different
  `source`, so they're all undoable by toggling `isActive`.
- The preview player skips cut ranges client-side. The render worker merges active cuts into a keep-list, builds an ffmpeg
  `select`/`concat` (or Remotion `<Sequence>` list), remaps word timestamps onto the new timeline, and burns in captions,
  overlays, reframe crop keyframes and brand watermark.

## 5. Data model notes

See [`packages/db/prisma/schema.prisma`](../packages/db/prisma/schema.prisma). Key decisions:

- **Workspace is the tenant boundary.** Every row is reachable from a `workspaceId`; queries always filter on it.
- **One `MediaFile` table for everything** (sources, proxies, fonts, renders) with a `parentId` tree, so storage
  cleanup and quota accounting are single queries.
- **Words are rows**, not a JSON blob, because text-based editing, comments, emoji anchors and filler tagging all reference
  individual words. A 1-hour podcast is ~9–10k rows, which Postgres handles easily with the `(transcriptId, startMs)` index.
- **Edits are a non-destructive EDL** (`EditDecision`), keeping undo cheap and renders reproducible.
- **`ProcessingJob` mirrors BullMQ** with a self-relation for flows, giving durable history, billing linkage and
  debuggability.
- **Credits are an append-only ledger** with a cached balance on `Workspace`.
- **Voice cloning stores explicit consent attestation** (`consentAttestedAt`, `consentById`) — required by ElevenLabs'
  terms and to prevent impersonation.
- **Social tokens are stored encrypted** (`accessTokenEnc`), never in plaintext.
