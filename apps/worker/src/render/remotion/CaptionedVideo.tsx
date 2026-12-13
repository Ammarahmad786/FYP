// The Remotion composition. It draws the same CaptionLayer component as the editor preview, so a
// rendered MP4 matches what the user saw, including emoji, highlight boxes and karaoke fills that
// ASS cannot express.

import "@fontsource/inter/400.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/800.css";
import "@fontsource/montserrat/700.css";
import "@fontsource/montserrat/800.css";
import "@fontsource/montserrat/900.css";
import "@fontsource/poppins/600.css";
import "@fontsource/poppins/700.css";
import "@fontsource/poppins/800.css";
import "@fontsource/poppins/900.css";
import "@fontsource/bebas-neue/400.css";
import "@fontsource/orbitron/700.css";
import "@fontsource/orbitron/800.css";
import "@fontsource/orbitron/900.css";
import "@fontsource/anton/400.css";
import "@fontsource/oswald/700.css";
import "@fontsource/bangers/400.css";
import "@fontsource/permanent-marker/400.css";
import "@fontsource/archivo-black/400.css";
import "@fontsource/lilita-one/400.css";
import "@fontsource/luckiest-guy/400.css";
import "@fontsource/rubik/700.css";
import "@fontsource/rubik/900.css";
import "@fontsource/righteous/400.css";
import "@fontsource/space-grotesk/700.css";
import "@fontsource/playfair-display/700.css";
import "@fontsource/playfair-display/900.css";
import "@fontsource/kanit/800.css";
import "@fontsource/barlow-condensed/800.css";
import "@fontsource/russo-one/400.css";
import "@fontsource/fredoka/700.css";
import "@fontsource/pacifico/400.css";
import "@fontsource/caveat/700.css";
import "@fontsource/bungee/400.css";
import "@fontsource/teko/600.css";
import "@fontsource/black-ops-one/400.css";
import "@fontsource/noto-nastaliq-urdu/700.css";
import "@fontsource/noto-naskh-arabic/700.css";
import "@fontsource/noto-sans-devanagari/700.css";
import { useEffect, useMemo, useState } from "react";
import { AbsoluteFill, OffthreadVideo, Sequence, continueRender, delayRender, useCurrentFrame, useVideoConfig } from "remotion";
import { buildPages, pageAt } from "@creatorsync/core/captions/paging";
import { fontCss } from "@creatorsync/core/captions/presets";
import { CAPTION_REFERENCE_PX, CaptionLayer } from "@creatorsync/core/captions/renderer";
import { cropSize, cropXAt, type Keyframe } from "@creatorsync/core/reframe";
import type { PanelCrop, PanelRect } from "@creatorsync/core/layout";
import type { CaptionStyle, Range, Word } from "@creatorsync/core/types";

export interface CaptionedVideoProps extends Record<string, unknown> {
  videoUrl: string;
  source: { width: number; height: number };
  /** Kept source ranges, in order. */
  keep: Range[];
  /** Words already re-timed onto the output timeline. */
  words: Word[];
  style: CaptionStyle | null;
  /** Camera path in output time. */
  keyframes: Keyframe[];
  /** Multi-speaker layout; null = one speaker-following panel. */
  panels: { rect: PanelRect; crop: PanelCrop }[] | null;
  /** Right-to-left captions (Urdu, Arabic). */
  rtl?: boolean;
  watermark: string | null;
  width: number;
  height: number;
  fps: number;
}

export function CaptionedVideo(p: CaptionedVideoProps) {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const tMs = (frame / fps) * 1000;
  const fontsReady = useFonts(p.style);

  const pages = useMemo(() => (p.style ? buildPages(p.words, [], p.style) : []), [p.words, p.style]);
  const page = p.style ? pageAt(pages, tMs) : null;

  let offset = 0;
  const segments = p.keep.map((k) => {
    const from = Math.round((offset / 1000) * fps);
    offset += k.endMs - k.startMs;
    const to = Math.round((offset / 1000) * fps);
    return { from, frames: Math.max(1, to - from), trimBefore: Math.round((k.startMs / 1000) * fps) };
  });

  const panels = p.panels?.length
    ? p.panels.map(({ rect, crop }) => {
        const box = { left: Math.round(rect.x * width), top: Math.round(rect.y * height), width: Math.round(rect.w * width), height: Math.round(rect.h * height) };
        return { box, video: regionStyle(p.source, box, crop) };
      })
    : [{ box: { left: 0, top: 0, width, height }, video: coverStyle(p.source, { width, height }, cropXAt(p.keyframes, tMs)) }];

  return (
    <AbsoluteFill style={{ backgroundColor: "black" }}>
      {panels.map((panel, pi) => (
        <div key={pi} style={{ position: "absolute", ...panel.box, overflow: "hidden" }}>
          {segments.map((s, si) => (
            <Sequence key={si} from={s.from} durationInFrames={s.frames} layout="none">
              <OffthreadVideo src={p.videoUrl} trimBefore={s.trimBefore} muted={pi > 0} style={panel.video} />
            </Sequence>
          ))}
        </div>
      ))}
      {p.style && fontsReady && (
        <CaptionLayer page={page} timeMs={tMs} style={p.style} fontFamily={fontCss([], p.style.fontFamily)} scale={Math.min(width, height) / CAPTION_REFERENCE_PX} direction={p.rtl ? "rtl" : "ltr"} />
      )}
      {p.watermark && (
        <div style={{ position: "absolute", top: 32, right: 32, fontFamily: "Inter", fontWeight: 600, fontSize: (28 * Math.min(width, height)) / 1080, color: "rgba(255,255,255,0.65)" }}>
          {p.watermark}
        </div>
      )}
    </AbsoluteFill>
  );
}

/** Positions the full source frame so the crop window centred on `cx` fills the panel. */
function coverStyle(source: { width: number; height: number }, panel: { width: number; height: number }, cx: number) {
  const crop = cropSize(source, panel);
  const scale = panel.width / (crop.width * source.width);
  const w = source.width * scale;
  const h = source.height * scale;
  const left = Math.min(0, Math.max(panel.width - w, panel.width / 2 - cx * w));
  return { position: "absolute" as const, width: w, height: h, left, top: (panel.height - h) / 2, maxWidth: "none" };
}

/** Positions the full source frame so the source `crop` region fills the panel box. */
function regionStyle(source: { width: number; height: number }, box: { width: number; height: number }, crop: PanelCrop) {
  const w = box.width / crop.w;
  const h = box.height / crop.h;
  return { position: "absolute" as const, width: w, height: h, left: -crop.x * w, top: -crop.y * h, maxWidth: "none" };
}

/** Holds the frame until the caption font is loaded, so no frame renders in a fallback font. */
function useFonts(style: CaptionStyle | null) {
  const [ready, setReady] = useState(!style);
  const [handle] = useState(() => (style ? delayRender("caption font") : null));
  useEffect(() => {
    if (!style || handle === null) return;
    Promise.all([document.fonts.load(`${style.fontWeight} 64px "${style.fontFamily}"`), document.fonts.load(`600 32px "Inter"`)])
      .catch(() => undefined)
      .then(() => {
        setReady(true);
        continueRender(handle);
      });
  }, [style, handle]);
  return ready;
}
