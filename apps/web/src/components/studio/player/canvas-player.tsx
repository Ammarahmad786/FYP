"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Pause, Play } from "lucide-react";
import { useElementSize } from "@/hooks/use-element-size";
import { buildPages, lastStartedIndex, pageAt } from "@creatorsync/core/captions/paging";
import { fontCss } from "@creatorsync/core/captions/presets";
import { isRtl, localizeStyle } from "@creatorsync/core/dub";
import { panelCount, panelRects, panelSpeakers, type FacePosition } from "@creatorsync/core/layout";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { skipCuts } from "@creatorsync/core/edl";
import { ASPECT_RATIOS, type Speaker, type Word } from "@creatorsync/core/types";
import { CAPTION_REFERENCE_PX, CaptionLayer } from "@creatorsync/core/captions/renderer";
import { cn } from "@/lib/utils";
import { PanelView, SceneView } from "./scene";

const STAGE_PADDING = 24;

export function CanvasPlayer() {
  const [stageRef, stage] = useElementSize<HTMLDivElement>();
  const primaryRef = useRef<HTMLVideoElement>(null);
  const mirrorsRef = useRef<(HTMLVideoElement | null)[]>([]);
  usePlaybackEngine(primaryRef, mirrorsRef);

  const project = useEditor((s) => s.project);
  const t = useEditor((s) => s.currentTimeMs);
  const isPlaying = useEditor((s) => s.isPlaying);
  const togglePlay = useEditor((s) => s.togglePlay);
  const ranges = useEditor((s) => s.ranges);
  const style = useEditor((s) => s.style);
  const fonts = useEditor((s) => s.fonts);
  const overlays = useEditor((s) => s.overlays);
  const aspectRatio = useEditor((s) => s.aspectRatio);
  const layout = useEditor((s) => s.layout);
  const watermark = useEditor((s) => s.watermark);
  const sourceUrl = useEditor((s) => s.sourceUrl);
  const activeClipId = useEditor((s) => s.activeClipId);

  // Dubbed transcripts (Urdu, Arabic, Hindi) switch to a font that has their script.
  const captionStyle = useMemo(() => localizeStyle(style, project.language), [style, project.language]);
  useScriptFont(captionStyle.fontFamily, fonts);
  const pages = useMemo(() => buildPages(project.words, ranges, captionStyle), [project.words, ranges, captionStyle]);
  const page = pageAt(pages, t);
  const activeSpeaker = speakerAt(project.words, t);

  const { w, h } = ASPECT_RATIOS[aspectRatio];
  const availW = Math.max(0, stage.width - STAGE_PADDING * 2);
  const availH = Math.max(0, stage.height - STAGE_PADDING * 2);
  const frameW = Math.min(availW, (availH * w) / h);
  const frameH = (frameW * h) / w;
  const scale = Math.min(frameW, frameH) / CAPTION_REFERENCE_PX;

  // Split screen / grid: one panel per speaker who talks most (in the selected clip, else overall).
  const faces = useMemo(() => speakerFaces(project.speakers), [project.speakers]);
  const activeClip = project.clips.find((c) => c.id === activeClipId);
  const panelLabels = useMemo(
    () =>
      layout === "SINGLE_SPEAKER" || aspectRatio === "LANDSCAPE_16_9"
        ? []
        : panelSpeakers(project.words, project.speakers, faces, panelCount(layout, project.speakers.length) > 2 ? 4 : 2, activeClip),
    [layout, aspectRatio, project.words, project.speakers, faces, activeClip],
  );
  const panels = panelLabels.length >= 2 ? panelRects(panelLabels.length).map((rect, i) => ({ rect, label: panelLabels[i] })) : null;
  // A video with no speech has no speakers at all; frame its centre then.
  const focus = project.speakers.find((s) => s.label === activeSpeaker) ?? project.speakers[0] ?? null;
  const broll = overlays.find((o) => o.type === "BROLL" && t >= o.startMs && t < o.endMs);

  return (
    <div ref={stageRef} className="relative size-full overflow-hidden bg-[radial-gradient(circle_at_center,#1a1a22,#0b0b0f)]">
      {frameW > 0 && (
        <div
          className="group absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-md shadow-2xl ring-1 ring-white/10"
          style={{ width: frameW, height: frameH, containerType: "size" }}
          onClick={togglePlay}
        >
          {panels ? (
            panels.map(({ rect, label }, k) => (
              <div
                key={label}
                className="absolute overflow-hidden"
                style={{ left: rect.x * frameW, top: rect.y * frameH, width: rect.w * frameW, height: rect.h * frameH }}
              >
                <PanelView
                  ref={(el) => {
                    if (k === 0) primaryRef.current = el;
                    else mirrorsRef.current[k - 1] = el;
                  }}
                  width={rect.w * frameW}
                  height={rect.h * frameH}
                  face={faces[label]!}
                  speakers={project.speakers}
                  activeSpeaker={activeSpeaker}
                  sourceUrl={sourceUrl}
                  muted={k > 0}
                />
                <div className={cn("pointer-events-none absolute inset-0 ring-1 ring-white/20 ring-inset", label === activeSpeaker && "ring-2 ring-primary/70")} />
              </div>
            ))
          ) : (
            <SceneView
              ref={primaryRef}
              width={frameW}
              height={frameH}
              centerX={aspectRatio === "LANDSCAPE_16_9" ? 0.5 : (focus?.faceX ?? 0.5)}
              speakers={project.speakers}
              activeSpeaker={activeSpeaker}
              sourceUrl={sourceUrl}
            />
          )}

          {broll?.gradient && (
            <div
              key={broll.id}
              className="absolute inset-0 animate-in fade-in duration-300"
              style={{ backgroundImage: `linear-gradient(160deg, ${broll.gradient[0]}, ${broll.gradient[1]})` }}
            >
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_70%_30%,rgba(255,255,255,0.3),transparent_55%)]" />
              <span className="absolute top-3 left-3 rounded bg-black/50 px-1.5 py-0.5 text-[10px] font-medium tracking-wider text-white uppercase">
                B-roll · {broll.label}
              </span>
            </div>
          )}

          <CaptionLayer
            page={page}
            timeMs={t}
            style={captionStyle}
            fontFamily={fontCss(fonts, captionStyle.fontFamily)}
            scale={scale}
            direction={isRtl(project.language) ? "rtl" : "ltr"}
          />

          {watermark && (
            <span
              className="pointer-events-none absolute right-[4%] bottom-[3%] font-semibold text-white/80"
              style={{ fontSize: 28 * scale, textShadow: "0 1px 4px rgba(0,0,0,.6)" }}
            >
              {project.brandKit.watermarkText}
            </span>
          )}

          <div
            className={`absolute inset-0 grid place-items-center transition-opacity ${isPlaying ? "opacity-0 group-hover:opacity-100" : "opacity-100"}`}
          >
            <span className="grid size-14 place-items-center rounded-full bg-black/45 text-white backdrop-blur">
              {isPlaying ? <Pause className="size-6" /> : <Play className="ml-0.5 size-6" />}
            </span>
          </div>
        </div>
      )}
      {!sourceUrl && (
        <p className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[11px] text-muted-foreground">
          Placeholder footage · load a local video from the Media tab
        </p>
      )}
    </div>
  );
}

/**
 * Script fonts (Japanese, Bengali, Hebrew…) that aren't bundled with the app are fetched from Google
 * Fonts the first time a transcript in that script is shown, so every page doesn't carry them.
 */
function useScriptFont(family: string, fonts: { id: string }[]) {
  useEffect(() => {
    if (!family.startsWith("Noto ") || fonts.some((f) => f.id === family)) return;
    const id = `script-font-${family.replace(/\s+/g, "-")}`;
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@400;700&display=swap`;
    document.head.appendChild(link);
  }, [family, fonts]);
}

/** Located faces per speaker. Older projects only stored a horizontal position. */
function speakerFaces(speakers: Speaker[]): Record<string, FacePosition | null> {
  return Object.fromEntries(
    speakers.map((s) => [s.label, s.faceW != null || s.faceX !== 0.5 ? { cx: s.faceX, cy: s.faceY ?? 0.4, w: s.faceW ?? 0.1 } : null]),
  );
}

/** Speaker of the most recently started word, so the camera holds through pauses. */
function speakerAt(words: Word[], t: number): string | null {
  const idx = lastStartedIndex(words, t);
  return idx >= 0 ? words[idx].speaker : null;
}

/**
 * Drives the playhead. With a loaded video, the media element is the clock; otherwise a
 * requestAnimationFrame clock stands in. Either way, active cuts are skipped so the preview
 * plays the edited timeline.
 */
function usePlaybackEngine(primaryRef: RefObject<HTMLVideoElement | null>, mirrorsRef: RefObject<(HTMLVideoElement | null)[]>) {
  const store = useEditorStore();
  const isPlaying = useEditor((s) => s.isPlaying);
  const sourceUrl = useEditor((s) => s.sourceUrl);
  const layout = useEditor((s) => s.layout);
  const aspectRatio = useEditor((s) => s.aspectRatio);

  useEffect(() => {
    const videos = () => [primaryRef.current, ...mirrorsRef.current].filter((v): v is HTMLVideoElement => !!v && v.isConnected);
    if (!isPlaying) {
      videos().forEach((v) => v.pause());
      return;
    }

    for (const v of videos()) {
      v.currentTime = store.getState().currentTimeMs / 1000;
      v.play().catch(() => store.getState().pause());
    }

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const s = store.getState();
      const video = primaryRef.current;
      const usingVideo = !!(video && s.sourceUrl && video.readyState >= 2);
      let t = usingVideo ? video!.currentTime * 1000 : s.currentTimeMs + (now - last);
      last = now;

      const skipped = skipCuts(s.ranges, t);
      if (skipped !== t) {
        t = skipped;
        videos().forEach((v) => (v.currentTime = t / 1000));
      }
      for (const mirror of mirrorsRef.current) {
        if (usingVideo && mirror?.isConnected && Math.abs(mirror.currentTime - video!.currentTime) > 0.15) mirror.currentTime = video!.currentTime;
      }

      const end = s.playRange ? s.playRange.endMs : s.project.durationMs;
      if (t >= end || (usingVideo && video!.ended)) {
        s.setTime(Math.min(t, end));
        s.pause();
        return;
      }
      s.setTime(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // layout/aspectRatio remount the <video> elements, so the loop must restart with them.
  }, [isPlaying, sourceUrl, layout, aspectRatio, store, primaryRef, mirrorsRef]);

  // Keep paused video frames in sync with scrubbing.
  useEffect(
    () =>
      store.subscribe((s, prev) => {
        if (s.isPlaying || s.currentTimeMs === prev.currentTimeMs) return;
        for (const v of [primaryRef.current, ...mirrorsRef.current]) {
          if (v && Math.abs(v.currentTime * 1000 - s.currentTimeMs) > 40) v.currentTime = s.currentTimeMs / 1000;
        }
      }),
    [store, primaryRef, mirrorsRef],
  );
}
