# CreatorSync — Phase 2: Frontend & Studio Editor

## Running it

```bash
cd apps/web
npm install
npm run dev        # http://localhost:3000 → /projects
npm test           # vitest: EDL maths, subtitle export, caption paging, mock data
npm run typecheck
npm run build
```

Stack: Next.js 16.4 (App Router, `cacheComponents` on), React 19.3, Tailwind v4, shadcn/ui (Radix base),
Zustand 5, Vitest 4. `apps/web/.npmrc` sets `legacy-peer-deps` because npm 10.8's resolver crashes on an
optional `jsdom → canvas` peer chain.

## Routes

| Route | Rendering | Purpose |
|---|---|---|
| `/` | static | Redirects to `/projects` |
| `/projects` | static | Project grid, upload dialog, plan credit meter |
| `/studio/[projectId]` | partial prerender | Static editor skeleton, project streamed in behind `<Suspense>` |

## Studio layout

```
┌ Top bar: back · undo/redo · aspect ratio (9:16 1:1 4:5 16:9) · speaker layout · Export ┐
├ Left rail ──────┬ Player (frame + captions + B-roll + watermark) ─┬ Transcript | Style | Export ┤
│ Media           │                                                 │ text-based editing          │
│ Captions        ├ Timeline: ruler · clips · video · B-roll ·      │ caption styling             │
│ AI Clips        │ captions · waveform · cuts · playhead           │ subtitle + video export     │
│ B-roll / Brand  │                                                 │                             │
└─────────────────┴─────────────────────────────────────────────────┴─────────────────────────────┘
```

## Code map (`apps/web/src`)

| Path | What it is |
|---|---|
| `@creatorsync/core` (`packages/core`) | Since Phase 3: types, EDL maths, subtitles, caption presets/paging and the caption renderer, shared with the API and workers |
| `lib/editor/store.ts` | Zustand store per project: cuts, overlays, style, playback, selection, undo/redo |
| `lib/mock/*` | Synthetic word-level transcripts, AI clip suggestions and stock B-roll until Phase 3 |
| `components/studio/player/canvas-player.tsx` | Frame fitting, speaker reframing, split screen, playback engine |
| `components/studio/timeline.tsx` | Multi-track timeline, scrubbing, shift-drag range cuts |
| `components/studio/right/transcript-editor.tsx` | Click-to-seek, select & delete words, filler/pause removal |

## Key design decisions

- **Non-destructive editing.** Every edit (deleted words, fillers, pauses, timeline razor) is an `EditDecision`
  range. The player skips active cuts, the transcript strikes them out, exports remap timestamps through them,
  and undo/redo snapshots them. Exporting a single clip is the same code: the clip's outside becomes two extra cuts.
- **One caption renderer for preview and render.** `CaptionLayer` depends only on its props and scales from a
  1080px reference edge, so the Phase 3 Remotion composition can import it unchanged and renders match the preview.
- **Reframing by crop window.** The 16:9 source is scaled to cover the output frame and panned to the active
  speaker's face X (from diarization + face tracking), which is the crop the render worker will apply with FFmpeg.
- **60 fps without re-rendering the editor.** Components subscribe to narrow store selectors (e.g. the active
  word *index*, not the time), transcript paragraphs are memoised, and panels that need the playhead only on
  click read it with `store.getState()`.

## What is real vs. mocked

| Real (works now) | Mocked until Phase 3 |
|---|---|
| Text-based editing, filler/pause removal, undo/redo | Transcripts (synthesised word timings) |
| Caption presets, live styling, custom font upload (FontFace API) | AI clip scores and hooks |
| Speaker reframing, split screen, aspect ratios | Placeholder footage (load any local video to preview it) |
| SRT/VTT/TXT/JSON downloads on the edited timeline | Upload / ingest, MP4 render progress (simulated) |
| Local video playback synced to the edit | Stock B-roll (gradient stand-ins), waveform peaks |
