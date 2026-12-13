# CreatorSync — Phase 3: AI Pipeline & Backend

Phase 3 turns the Phase 2 editor into a working product: upload a video, and the backend transcribes it,
finds the best short clips, works out where each speaker's face is, and renders captioned vertical videos.

## Repository layout

```
FYP/
├─ apps/
│  ├─ web/        Next.js editor (Phase 2), now talking to the API
│  ├─ api/        Fastify REST + SSE: uploads, projects, exports, job events
│  └─ worker/     BullMQ workers: media, asr, vision, llm, render (FFmpeg + Remotion)
├─ packages/
│  ├─ core/       Pure TypeScript shared by all of the above (no I/O)
│  ├─ backend/    Server plumbing: env config, storage drivers, queues, export contract
│  └─ db/         Prisma schema, migrations, client, dev seed
└─ services/
   └─ ml/         Python FastAPI: faster-whisper ASR, OpenCV face detection
```

npm workspaces tie the TypeScript packages together; `services/ml` is a separate `uv` project.

## Running it locally

Prerequisites: Node 20+, ffmpeg 7+ (with libass), Redis, PostgreSQL 17, [uv](https://docs.astral.sh/uv/).

```bash
cp .env.example .env               # then set SIGNING_SECRET (openssl rand -hex 32)
npm install                        # all workspaces; also generates the Prisma client
npm run db:migrate                 # creates the schema
npm run seed -w @creatorsync/db    # dev user, workspace, system caption presets
(cd services/ml && uv sync)

# four terminals (or the matching entries in .claude/launch.json)
npm run dev:ml        # :8001  first transcription downloads the Whisper model
npm run dev:api       # :4000
npm run dev:worker
npm run dev:web       # :3100
```

Optional keys in `.env`: `ANTHROPIC_API_KEY` (Claude ranks clips; without it, heuristics only),
`DEEPGRAM_API_KEY` with `ASR_PROVIDER=deepgram`, `HF_TOKEN` + `uv sync --extra diarize` for speaker diarization.
`RENDER_ENGINE=remotion` switches the render worker to Remotion (downloads Chrome Headless Shell on first use).

Upload from the terminal without the browser: `npm run upload -w @creatorsync/api -- path/to/video.mp4`.

## The ingest pipeline

Uploading finishes with `POST /v1/uploads/:id/complete`, which enqueues one BullMQ flow. Children run before
parents, so the tree reads bottom-up:

```
finalize_ingest      media   match speakers to faces, precompute 9:16 camera paths, project → READY
├─ analyze_virality  llm     score sentence-aligned windows, Claude re-ranks, write Clip rows
│  └─ transcribe     asr     Whisper/Deepgram → words, fillers, keywords, emoji → Postgres
│     └─ prepare_audio media ffprobe, 16 kHz mono FLAC, waveform peaks
└─ track_faces       vision  face boxes + mouth motion at 5 fps (optional branch)
   └─ transcode_proxy media  720p H.264 proxy, 1 s keyframes, thumbnail
```

- Every step is a `ProcessingJob` row whose id is the BullMQ job id, so enqueueing is idempotent and the
  editor's per-step progress comes straight from the database and the queue events.
- `makeProcessor` (`apps/worker/src/lib/step.ts`) wraps each step. It sets status, attempts, progress and
  output, gives the step a scratch directory that is always deleted afterwards, and turns "permanent" errors
  (corrupt file, no audio track, 4xx from a provider) into `UnrecoverableError` so they are not retried.
- Required steps use `failParentOnFailure`. Face tracking uses `ignoreDependencyOnFailure`: if it fails, the
  project still becomes READY and clips use a centre crop.
- The API streams job events to the editor over SSE (`GET /v1/projects/:id/events`). One `QueueEvents`
  subscription per queue is shared by all connected clients.

### Transcription (`services/ml/app/asr.py`, `packages/core/src/transcript.ts`)

- faster-whisper (CTranslate2, int8) with word timestamps and VAD.
- Whisper normally drops "um" and "uh". It is primed with a prompt full of fillers so they stay in the
  transcript, which is what makes one-click filler removal work.
- Speaker diarization uses pyannote 3.1 when `HF_TOKEN` is set. Deepgram Nova-3 is the managed alternative and
  diarizes out of the box.
- `enrichWords` normalises the ASR output: monotonic timestamps with a 40 ms minimum, filler tags, keyword
  salience (rarity, length and number boosts, with stopwords ignored), and auto-emoji anchors.
- Results are stored as `Transcript → Speaker → TranscriptSegment (sentences) → TranscriptWord` rows.

### Viral clip extraction (`packages/core/src/clips.ts`, `apps/worker/src/clips/llm.ts`)

1. **Candidates.** Every window that starts and ends on a sentence boundary and is 15–60 s long. Short videos
   get proportionally shorter windows.
2. **Heuristic score (0–100 per axis).** Each axis is transparent, so the UI's breakdown bars are explainable:
   - *hook*: hook phrases, a question, numbers or money, "you", and a punchy first sentence; penalised for a
     filler or dangling first word.
   - *emotion*: intensity words and exclamations per 100 words.
   - *density*: content-word ratio, keyword salience and filler ratio.
   - *pacing*: 2.6–3.8 words/s scores best, minus dead air.
   - *standalone*: no dangling start, ends on a full stop, pauses around it, close to the target length.

   Weighted total: hook 0.30, density 0.20, standalone 0.20, emotion 0.15, pacing 0.15.
3. **Shortlist.** Greedy non-maximum suppression: the top 12 with at most 50% overlap.
4. **Claude review.** Claude (`claude-opus-5-5` via `@anthropic-ai/sdk`) scores the same five axes and writes
   the title, on-screen hook and hashtags.
   - The output is validated against a Zod schema with structured outputs (`betaZodOutputFormat`).
   - `fallbacks: "default"` re-runs the request server-side if a safety classifier declines it.
   - LLM and heuristic scores are blended 60/40, so one odd judgement cannot bury a strong clip.
   - Bad-request and auth errors are permanent. Rate limits and outages retry through BullMQ. A refusal falls
     back to the heuristic ranking.
5. **Final pick.** NMS again with at most 25% overlap, keeping the top 8. Suggestions are replaced on re-runs;
   clips the user accepted are kept.

### Speaker reframing (`packages/core/src/reframe.ts`)

16:9 → 9:16 (or any narrower aspect) by moving a crop window. All coordinates are normalised to the source.

1. **Detection** (Python). OpenCV YuNet if its ONNX model is configured, otherwise Haar cascades. Each sample
   also gets a *mouth-motion* signal: the change in the lower-face region between samples, normalised by
   contrast.
2. **Tracking.** Greedy nearest-centre association across samples. Tracks seen in under 8% of samples are
   dropped as false positives.
3. **Speaker ↔ face.** For each (speaker, track) pair: mean mouth motion while that speaker talks, minus while
   they don't. Pairs are assigned greedily. Diarization labels are arbitrary, so this matches by behaviour, not
   by order (see the unit test where the left person is labelled `SPEAKER_01`). Without mouth data it falls
   back to left-to-right order.
4. **Camera path.** Built in 100 ms steps:
   - A dead zone (3% of width) and easing (0.18 per step) stop jitter.
   - A new speaker must talk for 400 ms before the camera moves, and each shot lasts at least 1.5 s.
   - Far-apart subjects get a **hard cut** (two keyframes 1 ms apart), like a multicam edit; close ones get a
     pan.
   - The window is clamped inside the frame, then simplified with Ramer–Douglas–Peucker.
5. **Re-timing.** `remapKeyframes` re-times the path through the user's edit, so every cut is also a camera
   cut.

### Rendering (`apps/worker/src/steps/render.ts`)

An export snapshots the editor state (cuts, style, aspect, layout, watermark) into `Export.settings`, so
renders are reproducible while the user keeps editing. Both engines share `packages/core/src/render.ts`:
`keepSegments` → `outputWords` → `remapKeyframes` → `outputSize`.

| Engine | How | Strengths |
|---|---|---|
| **FFmpeg** (default) | One fast-seeked input per kept segment, concatenated, with 10 ms audio fades at each edit. The `crop` x position is a sum-of-clipped-ramps expression of `t`, so camera paths need no nesting. Then `scale`, and libass burns in the generated `.ass`. | Fast: a 15 s 1080×1920 clip took 1.5 s on an M-series Mac. No browser needed. |
| **Remotion** | `<OffthreadVideo>` per segment, CSS-transform crop, and the **same `CaptionLayer` React component the editor uses**. | Full fidelity: emoji, highlight boxes, karaoke fills, any CSS. |

- The caption renderer was rewritten so that every animation (pop, bounce, karaoke sweep, page entrance) is
  computed from the timestamp rather than from CSS transitions. Preview, scrubbing and Remotion therefore draw
  identical frames.
- The ASS generator (`packages/core/src/ass.ts`) maps presets to libass:
  - one event per (page, active word) with colour and `\t` scale overrides;
  - `\kf` karaoke sweeps;
  - typewriter reveal via alpha.

  Fonts are copied per render from OFL `@fontsource` packages, so renders don't depend on the host's fonts.
- Subtitle exports (SRT, VTT, ASS, TXT, JSON) and audio-only exports (MP3, WAV) use the same keep-list, so
  their timestamps match the video.

## API (v1)

| Method & path | Purpose |
|---|---|
| `POST /v1/uploads` | Create project + MediaFile, start a multipart upload, return part size/count |
| `POST /v1/uploads/:id/parts` | Presign part URLs (batches of ≤ 50) |
| `POST /v1/uploads/:id/complete` | Verify size, complete the multipart upload, enqueue ingest |
| `DELETE /v1/uploads/:id` | Abort |
| `GET /v1/projects` | Project cards with thumbnail URLs and live progress |
| `GET /v1/projects/:id` | Everything the editor needs (`ProjectData`): words, speakers, clips, signed media URLs, job states |
| `POST /v1/projects/:id/process` | Re-run ingest |
| `GET /v1/projects/:id/events` | SSE: snapshot, then `active` / `progress` / `completed` / `failed` per job |
| `GET /v1/jobs/:id` | One job |
| `POST /v1/exports` | Validate (Zod) and queue a render; body is the editor snapshot |
| `GET /v1/exports/:id` | Status, progress, signed download URL |
| `PUT /v1/storage/part/*`, `GET\|HEAD /v1/storage/file/*` | Local storage driver only; HMAC-signed like presigned S3 URLs, Range support for `<video>` seeking |

## Storage

`STORAGE_DRIVER=s3` uses S3, R2 or MinIO with presigned multipart uploads. Upload bytes go from the browser to
the bucket and never pass through the API. The bucket needs a CORS rule that allows `PUT` from the web origin
and exposes `ETag`.

`STORAGE_DRIVER=local` (development) keeps the same flow, with the API acting as the bucket. URLs are HMAC
signed with an expiry, verified with `timingSafeEqual`, and keys are checked against path traversal.

## Schema changes since Phase 1

The schema now validates and migrates (Prisma 7.10, driver adapter `@prisma/adapter-pg`). It moved to
`packages/db/prisma/schema.prisma`. Three additions:

- `MediaKind.FACE_TRACKS`: raw detections are stored as JSON next to the source.
- `Speaker.faceX`: the editor's reframing preview reads it.
- `StorageProvider.LOCAL`: rows written by the development storage driver.

## Deviations from the Phase 1 design

- **The Python service is an HTTP compute service, not a queue consumer.** The Node `asr` and `vision` workers
  call it and write the results. Database writes stay in one language and one Prisma client, and the Python
  side is stateless, so it can scale horizontally behind a load balancer. Long calls stream NDJSON progress, so
  hour-long files never hit HTTP timeouts and progress still reaches the editor.
- **The flow is a tree, not a DAG** (a BullMQ constraint). `prepare_audio` and `transcode_proxy` both probe the
  source; ffprobe is cheap.
- **Silence detection and copy generation** are not separate jobs. Silences come from word gaps in the editor
  (Phase 2), and the clip review writes the social copy.
- **Credits** (reserve → charge → release) are deferred to Phase 4 with billing, as planned.

## Verified

| Check | Result |
|---|---|
| Unit tests | 41 passing:<br>• core: 27 (transcript, clips, reframing, render planning, ASS)<br>• backend: 3 (storage signing and multipart)<br>• worker: 4 (render plans, including real ffmpeg renders)<br>• web: 7 |
| Typecheck / lint / build | All workspaces typecheck; web lint and production build pass |
| End-to-end, CLI | A 50 s two-voice test video went through the whole pipeline:<br>• 4 × 10 MB multipart upload<br>• Whisper `base`: 143 words, filler kept<br>• 21 candidate windows → 2 clips; the top clip (82) is the strongest passage<br>• 9:16 MP4 with captions via FFmpeg in 1.5 s and via Remotion in 48 s (first run includes the browser download) |
| End-to-end, browser | Upload dialog → live SSE processing view → editor opens automatically with the real proxy video, transcript and clips → Export renders a 22.7 MB MP4 you can download |
| Failure path | With a broken Python dependency, required steps retried 3 times, then failed the flow and marked the project FAILED. The optional face branch didn't block it. |

## Known limitations

- **No real face test.** The test video has no faces, so face detection ran (253 samples, none with faces) but
  the speaker-to-face mapping was only exercised by unit tests on synthetic tracks. A real podcast recording
  should be run through it.
- **Haar cascades** are the zero-download fallback and miss profile views. Configure YuNet (`YUNET_MODEL_PATH`)
  for real footage.
- **Diarization** without `HF_TOKEN` or Deepgram labels everyone `SPEAKER_00`, so the camera follows the most
  present face.
- **Clip ranking without `ANTHROPIC_API_KEY`** is heuristic only. The Claude path is implemented and
  typechecked but was not run here because no key was configured.
- **Waveform in the timeline** is still the Phase 2 synthetic shape. The real peaks are generated
  (`waveformUrl`) but not drawn yet.
- **Edits are not saved yet.** Edits live in the browser until an export snapshots them; a
  `PUT /projects/:id/edits` endpoint would persist them between sessions.
- **Auth** resolves to the seeded dev user. Phase 4 replaces `resolveUser` in `apps/api/src/auth.ts` with
  Clerk JWT verification.
- **macOS warning.** The Python service prints an objc warning about duplicate `libavdevice` classes (OpenCV
  and PyAV both bundle FFmpeg). It is harmless here and absent on Linux containers.
- **npm workaround.** npm 10.8 needs `legacy-peer-deps` (root `.npmrc`). `ajv@8` is a root dev dependency so
  that webpack, used by Remotion, resolves the right copy.
