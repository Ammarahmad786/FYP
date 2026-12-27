"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { buildPages, lastStartedIndex, pageAt } from "@creatorsync/core/captions/paging";
import { BUILT_IN_FONTS, fontCss } from "@creatorsync/core/captions/presets";
import { CAPTION_REFERENCE_PX, CaptionLayer } from "@creatorsync/core/captions/renderer";
import { isRtl } from "@creatorsync/core/dub";
import { outputDurationOf, outputWords } from "@creatorsync/core/render";
import { ASPECT_RATIOS, type AspectRatio, type CaptionStyle, type ProjectData, type Range } from "@creatorsync/core/types";
import { SceneView } from "@/components/studio/player/scene";
import { formatClock } from "@/lib/format";

const LONG_EDGE = 320;
const SQUARE_EDGE = 240;

interface ClipPreviewProps {
  project: ProjectData;
  /** What the clip plays, in order (core/render clipSegments): the same list the export uses. */
  segments: Range[];
  aspectRatio: AspectRatio;
  /** Null hides captions. */
  captionStyle: CaptionStyle | null;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
}

/** Plays one clip as it will be exported: opening line first, cuts skipped, captions on top. */
export function ClipPreview({ project, segments, aspectRatio, captionStyle, playing, onPlayingChange }: ClipPreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(0); // output time

  const { w, h } = ASPECT_RATIOS[aspectRatio];
  const edge = w === h ? SQUARE_EDGE : LONG_EDGE;
  const width = w >= h ? edge : (edge * w) / h;
  const height = (width * h) / w;

  const words = useMemo(() => outputWords(project.words, segments), [project.words, segments]);
  const pages = useMemo(() => (captionStyle ? buildPages(words, [], captionStyle) : []), [words, captionStyle]);
  const total = outputDurationOf(segments);
  const speaker = words[Math.max(0, lastStartedIndex(words, t))]?.speaker ?? null;
  const focus = project.speakers.find((s) => s.label === speaker) ?? project.speakers[0];

  // Paused: rest on the clip's first frame.
  const firstMs = segments[0]?.startMs ?? 0;
  useEffect(() => {
    if (!playing && videoRef.current) videoRef.current.currentTime = firstMs / 1000;
  }, [playing, firstMs]);

  const stop = useRef(onPlayingChange);
  useEffect(() => {
    stop.current = onPlayingChange;
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!playing || !video || !segments.length) return;
    let index = 0;
    let offset = 0;
    let raf = 0;
    video.currentTime = segments[0].startMs / 1000;
    video.play().catch(() => stop.current(false));

    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (video.seeking) return;
      const segment = segments[index];
      const at = video.currentTime * 1000;
      if (at < segment.endMs && !video.ended) {
        setT(offset + Math.max(0, at - segment.startMs));
        return;
      }
      offset += segment.endMs - segment.startMs;
      index++;
      if (index < segments.length) video.currentTime = segments[index].startMs / 1000;
      else stop.current(false);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      video.pause();
      setT(0);
    };
  }, [playing, segments]);

  return (
    <div className="shrink-0">
      <button
        type="button"
        aria-label={playing ? "Pause clip" : "Play clip"}
        onClick={() => onPlayingChange(!playing)}
        className="group relative block overflow-hidden rounded-lg ring-1 ring-white/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
        style={{ width, height, containerType: "size" }}
      >
        <SceneView
          ref={videoRef}
          width={width}
          height={height}
          centerX={aspectRatio === "LANDSCAPE_16_9" ? 0.5 : (focus?.faceX ?? 0.5)}
          speakers={project.speakers}
          activeSpeaker={speaker}
          sourceUrl={project.media?.proxyUrl ?? project.media?.sourceUrl ?? null}
        />
        {captionStyle && (
          <CaptionLayer
            page={pageAt(pages, t)}
            timeMs={t}
            style={captionStyle}
            fontFamily={fontCss(BUILT_IN_FONTS, captionStyle.fontFamily)}
            scale={Math.min(width, height) / CAPTION_REFERENCE_PX}
            direction={isRtl(project.language) ? "rtl" : "ltr"}
          />
        )}
        <span className={`absolute inset-0 grid place-items-center transition-opacity ${playing ? "opacity-0 group-hover:opacity-100" : ""}`}>
          <span className="grid size-11 place-items-center rounded-full bg-black/50 text-white backdrop-blur">
            {playing ? <Pause className="size-5" /> : <Play className="ml-0.5 size-5" />}
          </span>
        </span>
      </button>
      <p className="mt-1.5 text-center font-mono text-[11px] text-muted-foreground tabular-nums">
        {formatClock(t, false)} / {formatClock(total, false)}
      </p>
    </div>
  );
}
