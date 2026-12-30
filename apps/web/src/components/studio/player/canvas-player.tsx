"use client";

import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Pause, Play } from "lucide-react";
import { useElementSize } from "@/hooks/use-element-size";
import { useMe } from "@/hooks/use-me";
import { TEXT_BOX_PADDING_EM } from "@creatorsync/core/ass";
import { buildPages, lastStartedIndex, pageAt } from "@creatorsync/core/captions/paging";
import { BUILT_IN_FONTS, fontCss } from "@creatorsync/core/captions/presets";
import { CAPTION_REFERENCE_PX, CaptionLayer } from "@creatorsync/core/captions/renderer";
import { isRtl, localizeStyle } from "@creatorsync/core/dub";
import { panelCount, panelRects, panelSpeakers, type FacePosition } from "@creatorsync/core/layout";
import { WATERMARK_TEXT } from "@creatorsync/core/plans";
import { outputWords } from "@creatorsync/core/render";
import { applyWordEdits, locate, placeSegments, timelineDuration, VIDEO_TRACK, type AudioItem, type OverlayItem, type TextItem } from "@creatorsync/core/timeline";
import { lookToCss } from "@creatorsync/core/look";
import { ASPECT_RATIOS, type Speaker, type Word } from "@creatorsync/core/types";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { itemsAt, newId } from "@/lib/editor/store";
import { loadScriptFont } from "@/lib/script-fonts";
import { cn } from "@/lib/utils";
import { PanelView, SceneView } from "./scene";

/** Overlays are mounted this long before they appear, so their first frame is ready. */
const PRELOAD_MS = 3000;

export function CanvasPlayer() {
  const [stageRef, stage] = useElementSize<HTMLDivElement>();
  const primaryRef = useRef<HTMLVideoElement>(null);
  const mirrorsRef = useRef<(HTMLVideoElement | null)[]>([]);
  usePlaybackEngine(primaryRef, mirrorsRef);

  const project = useEditor((s) => s.project);
  const doc = useEditor((s) => s.doc);
  const t = useEditor((s) => s.currentTimeMs);
  const isPlaying = useEditor((s) => s.isPlaying);
  const togglePlay = useEditor((s) => s.togglePlay);
  const activeClipId = useEditor((s) => s.activeClipId);
  const usage = useMe()?.usage;
  const { aspectRatio, layout, segments } = doc;
  const sourceUrl = project.media?.proxyUrl ?? project.media?.sourceUrl ?? null;

  const here = locate(segments, t);
  const sourceMs = here?.sourceMs ?? 0;

  // Dubbed transcripts (Urdu, Arabic, Hindi) switch to a font that has their script.
  const captionStyle = useMemo(() => localizeStyle(doc.style, project.language), [doc.style, project.language]);
  useScriptFont(captionStyle.fontFamily);
  const pages = useMemo(() => buildPages(outputWords(applyWordEdits(project.words, doc.wordEdits), segments), [], captionStyle), [project.words, doc.wordEdits, segments, captionStyle]);
  const page = doc.captions ? pageAt(pages, t) : null;
  const activeSpeaker = speakerAt(project.words, sourceMs);

  const { w, h } = ASPECT_RATIOS[aspectRatio];
  const padding = stage.width < 480 ? 8 : 24;
  const availW = Math.max(0, stage.width - padding * 2);
  const availH = Math.max(0, stage.height - padding * 2);
  const frameW = Math.min(availW, (availH * w) / h);
  const frameH = (frameW * h) / w;
  const scale = Math.min(frameW, frameH) / CAPTION_REFERENCE_PX;

  // Split screen / grid: one panel per speaker who talks most (in the selected clip, else overall).
  const faces = useMemo(() => speakerFaces(project.speakers), [project.speakers]);
  const activeClip = project.clips.find((c) => c.id === activeClipId);
  const panelLabels = useMemo(
    () =>
      layout === "SINGLE_SPEAKER"
        ? []
        : panelSpeakers(project.words, project.speakers, faces, panelCount(layout, project.speakers.length) > 2 ? 4 : 2, activeClip),
    [layout, project.words, project.speakers, faces, activeClip],
  );
  const panels = panelLabels.length >= 2 ? panelRects(panelLabels.length).map((rect, i) => ({ rect, label: panelLabels[i] })) : null;
  // A video with no speech has no speakers at all; frame its centre then.
  const focus = project.speakers.find((s) => s.label === activeSpeaker) ?? project.speakers[0] ?? null;
  const items = itemsAt(doc, t, PRELOAD_MS);
  const overlays = items.filter((i): i is OverlayItem => i.kind === "OVERLAY");
  const texts = items.filter((i): i is TextItem => i.kind === "TEXT" && t >= i.startMs);
  const sounds = doc.items.filter((i): i is AudioItem => i.kind === "AUDIO");
  const watermark = usage?.watermarkRequired ? WATERMARK_TEXT : doc.watermark ? project.brandKit.watermarkText : null;

  return (
    <div ref={stageRef} className="relative size-full overflow-hidden bg-[radial-gradient(circle_at_center,#241f14,#0f0d08)]">
      {sounds.map((i) => (
        <SyncedMedia key={i.id} item={i} />
      ))}
      {frameW > 0 && (
        <div
          data-testid="frame"
          className="group absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-md bg-black shadow-2xl ring-1 ring-white/10"
          style={{ width: frameW, height: frameH, containerType: "size" }}
          onClick={togglePlay}
        >
          {/* The video stays mounted (hidden) when the timeline is empty, so undo shows it at once. */}
          <div className={cn("absolute inset-0", !segments.length && "invisible")}>
            {panels ? (
              panels.map(({ rect, label }, k) => (
                <div key={label} className="absolute overflow-hidden" style={{ left: rect.x * frameW, top: rect.y * frameH, width: rect.w * frameW, height: rect.h * frameH }}>
                  <PanelView
                    ref={(el) => {
                      if (k === 0) primaryRef.current = el;
                      else mirrorsRef.current[k - 1] = el;
                    }}
                    width={rect.w * frameW}
                    height={rect.h * frameH}
                    face={faces[label]!}
                    sourceUrl={sourceUrl}
                    muted={k > 0}
                    filter={lookToCss(here?.segment.look)}
                  />
                  <div className={cn("pointer-events-none absolute inset-0 ring-1 ring-white/20 ring-inset", label === activeSpeaker && "ring-2 ring-primary/70")} />
                </div>
              ))
            ) : (
              <SceneView ref={primaryRef} width={frameW} height={frameH} centerX={here?.segment.frameX ?? focus?.faceX ?? 0.5} sourceUrl={sourceUrl} smooth={here?.segment.frameX == null} filter={lookToCss(here?.segment.look)} />
            )}
          </div>

          {overlays.map((o) => (
            <OverlayView key={o.id} item={o} visible={t >= o.startMs} frameW={frameW} frameH={frameH} />
          ))}

          <CaptionLayer page={page} timeMs={t} style={captionStyle} fontFamily={fontCss(BUILT_IN_FONTS, captionStyle.fontFamily)} scale={scale} direction={isRtl(project.language) ? "rtl" : "ltr"} />

          {texts.map((i) => (
            <TextView key={i.id} item={i} scale={scale} frameW={frameW} frameH={frameH} />
          ))}

          {watermark && (
            <span className="pointer-events-none absolute font-semibold text-white/65" style={{ top: 32 * scale, right: 32 * scale, fontSize: 28 * scale, textShadow: "0 1px 4px rgba(0,0,0,.6)" }}>
              {watermark}
            </span>
          )}

          <div className={cn("pointer-events-none absolute inset-0 grid place-items-center transition-opacity", isPlaying ? "opacity-0" : "opacity-100")}>
            <span className="grid size-12 place-items-center rounded-full bg-black/45 text-white backdrop-blur">{isPlaying ? <Pause className="size-5" /> : <Play className="ml-0.5 size-5" />}</span>
          </div>
        </div>
      )}
      {!segments.length && <p className="absolute inset-x-0 bottom-3 text-center text-xs text-white/70">The video track is empty. Undo, or press “Restore all” in the transcript.</p>}
    </div>
  );
}

/** Dragging something on the picture moves it; the document keeps its position as a share of the frame. */
function useCanvasDrag(id: string, x: number, y: number, frameW: number, frameH: number) {
  const store = useEditorStore();
  return (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const { select, selected } = store.getState();
    if (!selected.includes(id)) select([id], e.shiftKey ? "toggle" : "replace");
    const from = { x: e.clientX, y: e.clientY };
    const gesture = newId();
    const near = (v: number) => (Math.abs(v - 0.5) < 0.015 ? 0.5 : Math.min(1, Math.max(0, v)));
    const move = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 3) return;
      store.getState().updateItems([id], { x: near(x + (ev.clientX - from.x) / frameW), y: near(y + (ev.clientY - from.y) / frameH) }, gesture);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
}

function TextView({ item, scale, frameW, frameH }: { item: TextItem; scale: number; frameW: number; frameH: number }) {
  const selected = useEditor((s) => s.selected.includes(item.id));
  const onPointerDown = useCanvasDrag(item.id, item.x, item.y, frameW, frameH);
  useScriptFont(item.fontFamily);
  return (
    <div
      onPointerDown={onPointerDown}
      onClick={(e) => e.stopPropagation()}
      className={cn("absolute -translate-x-1/2 -translate-y-1/2 cursor-move touch-none text-center font-bold whitespace-pre select-none", selected && "outline-2 outline-offset-4 outline-primary")}
      style={{
        left: item.x * frameW,
        top: item.y * frameH,
        fontSize: item.sizePx * scale,
        lineHeight: 1.2,
        color: item.color,
        background: item.background ?? undefined,
        padding: item.background ? `0 ${TEXT_BOX_PADDING_EM}em` : undefined,
        fontFamily: fontCss(BUILT_IN_FONTS, item.fontFamily),
      }}
      dir="auto"
    >
      {item.text || " "}
    </div>
  );
}

function OverlayView({ item, visible, frameW, frameH }: { item: OverlayItem; visible: boolean; frameW: number; frameH: number }) {
  const selected = useEditor((s) => s.selected.includes(item.id));
  const url = useEditor((s) => s.assets.find((a) => a.id === item.assetId)?.url ?? null);
  const onPointerDown = useCanvasDrag(item.id, item.x, item.y, frameW, frameH);
  return (
    <div
      onPointerDown={item.full ? undefined : onPointerDown}
      onClick={item.full ? undefined : (e) => e.stopPropagation()}
      className={cn("absolute", item.full ? "inset-0" : "-translate-x-1/2 -translate-y-1/2 cursor-move touch-none", !visible && "invisible", selected && "outline-2 outline-primary", selected && item.full && "-outline-offset-2")}
      style={{ opacity: item.opacity, ...(item.full ? {} : { left: item.x * frameW, top: item.y * frameH, width: item.w * frameW }) }}
    >
      {item.media === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element -- a signed, short-lived URL from the user's own storage
        <img src={url ?? undefined} alt="" draggable={false} className={cn("block w-full", item.full && "h-full object-cover")} />
      ) : (
        <SyncedMedia item={item} className={cn("block w-full", item.full && "h-full object-cover")} />
      )}
    </div>
  );
}

/** A video or sound on the timeline that follows the playhead. */
function SyncedMedia({ item, className }: { item: OverlayItem | AudioItem; className?: string }) {
  const store = useEditorStore();
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const url = useEditor((s) => s.assets.find((a) => a.id === item.assetId)?.url ?? null);
  const off = useEditor((s) => s.doc.offTracks.includes(`${item.kind}:${item.track}`));

  useEffect(() => {
    const sync = () => {
      const el = ref.current;
      if (!el) return;
      const { currentTimeMs: t, isPlaying } = store.getState();
      const active = t >= item.startMs && t < item.endMs;
      const want = (item.trimMs + Math.max(0, t - item.startMs)) / 1000;
      if (Math.abs(el.currentTime - want) > (isPlaying && active ? 0.25 : 0.04) && t < item.endMs) el.currentTime = want;
      if (isPlaying && active && el.paused) void el.play().catch(() => {});
      if ((!isPlaying || !active) && !el.paused) el.pause();
    };
    const el = ref.current;
    if (el) el.volume = off ? 0 : Math.min(1, item.volume);
    sync();
    return store.subscribe(sync);
  }, [store, item, off]);

  if (!url) return null;
  return item.kind === "AUDIO" ? <audio ref={ref} src={url} preload="auto" /> : <video ref={ref} src={url} playsInline preload="auto" className={className} />;
}

/**
 * Script fonts (Japanese, Bengali, Hebrew…) that aren't bundled with the app are fetched from Google
 * Fonts the first time a transcript in that script is shown, so every page doesn't carry them.
 */
function useScriptFont(family: string) {
  useEffect(() => {
    if (!BUILT_IN_FONTS.some((f) => f.id === family)) loadScriptFont(family);
  }, [family]);
}

/** Located faces per speaker. Older projects only stored a horizontal position. */
function speakerFaces(speakers: Speaker[]): Record<string, FacePosition | null> {
  return Object.fromEntries(speakers.map((s) => [s.label, s.faceW != null || s.faceX !== 0.5 ? { cx: s.faceX, cy: s.faceY ?? 0.4, w: s.faceW ?? 0.1 } : null]));
}

/** Speaker of the most recently started word, so the camera holds through pauses. */
function speakerAt(words: Word[], sourceMs: number): string | null {
  const idx = lastStartedIndex(words, sourceMs);
  return idx >= 0 ? words[idx].speaker : null;
}

/**
 * Drives the playhead through the timeline's pieces. While a piece plays, its video is the clock; at
 * its end the video jumps to wherever the next piece starts in the source. Pieces may be reordered or
 * repeat the same footage, so the current piece is tracked rather than looked up from the video time.
 */
function usePlaybackEngine(primaryRef: RefObject<HTMLVideoElement | null>, mirrorsRef: RefObject<(HTMLVideoElement | null)[]>) {
  const store = useEditorStore();
  const sourceUrl = useEditor((s) => s.project.media?.proxyUrl);
  const isPlaying = useEditor((s) => s.isPlaying);
  const layout = useEditor((s) => s.doc.layout);

  // Another copy of the video (a new background or sound) starts at 0: bring it to the playhead.
  useEffect(() => {
    const video = primaryRef.current;
    if (!video) return;
    const show = () => {
      const s = store.getState();
      const hit = locate(s.doc.segments, s.currentTimeMs);
      if (hit) video.currentTime = hit.sourceMs / 1000;
    };
    video.addEventListener("loadedmetadata", show);
    return () => video.removeEventListener("loadedmetadata", show);
  }, [sourceUrl, store, primaryRef]);

  useEffect(() => {
    const videos = () => [primaryRef.current, ...mirrorsRef.current].filter((v): v is HTMLVideoElement => !!v && v.isConnected);
    const jump = (sourceMs: number) => videos().forEach((v) => (v.currentTime = sourceMs / 1000));

    if (!isPlaying) {
      videos().forEach((v) => v.pause());
      // Paused: show the frame under the playhead, including after a scrub or an edit.
      const show = () => {
        const s = store.getState();
        const hit = locate(s.doc.segments, s.currentTimeMs);
        if (!hit) return;
        for (const v of videos()) if (Math.abs(v.currentTime * 1000 - hit.sourceMs) > 30) v.currentTime = hit.sourceMs / 1000;
      };
      show();
      return store.subscribe((s, prev) => {
        if (!s.isPlaying && (s.currentTimeMs !== prev.currentTimeMs || s.doc.segments !== prev.doc.segments)) show();
      });
    }

    let segments = store.getState().doc.segments;
    let seekCount = store.getState().seekCount;
    let index = 0;
    const enter = (t: number) => {
      const hit = locate(segments, t);
      if (!hit) return;
      index = hit.index;
      jump(hit.sourceMs);
    };
    enter(store.getState().currentTimeMs);
    videos().forEach((v) => v.play().catch(() => store.getState().pause()));

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const elapsed = Math.min(100, now - last);
      last = now;
      const s = store.getState();
      // A jump or an edit while playing: start again from where the playhead is now.
      if (s.doc.segments !== segments || s.seekCount !== seekCount) {
        segments = s.doc.segments;
        seekCount = s.seekCount;
        enter(s.currentTimeMs);
      }
      const placed = placeSegments(segments);
      const total = timelineDuration(segments);
      const here = placed[index];
      if (!here) return s.pause();

      const video = primaryRef.current;
      const usingVideo = !!video && video.readyState >= 2;
      if (video) video.volume = s.doc.offTracks.includes(VIDEO_TRACK) ? 0 : Math.min(1, here.volume);
      if (usingVideo && video.seeking) return;
      let t = usingVideo ? here.at + video.currentTime * 1000 - here.startMs : video ? s.currentTimeMs : s.currentTimeMs + elapsed;

      if (t >= here.until - 8 || (usingVideo && video.ended)) {
        const next = placed[index + 1];
        if (next) {
          index++;
          if (next.startMs !== here.endMs) jump(next.startMs);
          if (usingVideo && video.ended) videos().forEach((v) => void v.play().catch(() => {}));
          t = Math.max(here.until, t);
        } else t = total;
      }
      if (usingVideo) for (const mirror of mirrorsRef.current) if (mirror?.isConnected && Math.abs(mirror.currentTime - video.currentTime) > 0.15) mirror.currentTime = video.currentTime;

      const end = Math.min(total, s.playRange?.endMs ?? total);
      if (t >= end) {
        s.setTime(end);
        s.pause();
        return;
      }
      s.setTime(Math.max(here.at, t));
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // Changing the layout remounts the <video> elements, so the loop must restart with them.
  }, [isPlaying, layout, store, primaryRef, mirrorsRef]);
}
