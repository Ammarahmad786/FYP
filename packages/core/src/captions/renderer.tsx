// Pure caption renderer: output depends only on (page, time, style). Every animation is computed
// from the timestamp rather than CSS transitions, so the editor preview, scrubbing and the Remotion
// render worker all draw the same pixels for the same frame.

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { CaptionStyle, Word } from "../types";
import type { CaptionPage } from "./paging";
import { spaceBetween } from "./spacing";

/** Caption sizes are authored against a 1080px short edge (1080×1920 for 9:16). */
export const CAPTION_REFERENCE_PX = 1080;

const ALIGN = { LEFT: "left", CENTER: "center", RIGHT: "right" } as const;
const WORD_IN_MS = 140;
const PAGE_IN_MS = 150;
/** Share of the caption box a settled line may fill, leaving room for the active word's pop. */
const FIT_HEADROOM = 0.9;
/** Most of the frame's height a caption block may take, and the gap kept from the top/bottom edge. */
const MAX_HEIGHT_SHARE = 0.8;
const EDGE_MARGIN = 0.04;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Overshooting ease used for the "pop" (y slightly above 1 mid-way, exactly 1 at the end). */
function easeOutBack(x: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/** Scale of the active word at animation progress `k` (0–1, overshooting during the pop). */
function transformScale(animation: CaptionStyle["animation"], k: number): number {
  if (animation === "POP") return 1 + 0.12 * k;
  if (animation === "BOUNCE") return 1 + 0.06 * k;
  return 1;
}

interface CaptionTextProps {
  lines: Word[][];
  /** Index (within the flattened page words) of the word being spoken; -1 before the first. */
  activeIndex: number;
  style: CaptionStyle;
  fontFamily: string;
  scale: number;
  emoji?: string | null;
  /** Word order within a line; "rtl" for Urdu and Arabic. */
  direction?: "ltr" | "rtl";
  /** Milliseconds since the active word started. Omit for a settled, static frame (thumbnails). */
  activeElapsedMs?: number;
  /** 0–1 progress through the active word, used by the karaoke fill. */
  activeProgress?: number;
  className?: string;
  containerStyle?: CSSProperties;
}

export function CaptionText({
  lines,
  activeIndex,
  style,
  fontFamily,
  scale,
  emoji,
  direction = "ltr",
  activeElapsedMs = Infinity,
  activeProgress = 1,
  className,
  containerStyle,
}: CaptionTextProps) {
  let i = -1;
  return (
    <div
      className={className}
      style={{
        fontFamily,
        fontSize: style.fontSizePx * scale,
        fontWeight: style.fontWeight,
        lineHeight: style.lineHeight,
        letterSpacing: `${style.letterSpacing}em`,
        textTransform: style.uppercase ? "uppercase" : "none",
        textAlign: ALIGN[style.align],
        direction,
        ...containerStyle,
      }}
    >
      {emoji && <div style={{ fontSize: "1.25em", lineHeight: 1.1 }}>{emoji}</div>}
      {lines.map((line, li) => (
        // Lines are already chunked by maxWordsPerLine; never let the pop's extra room re-wrap one.
        <div key={li} style={{ whiteSpace: "nowrap" }}>
          {line.map((w, k) => {
            i++;
            const state = i === activeIndex ? "active" : i < activeIndex ? "past" : "future";
            return (
              <CaptionWord
                key={w.id}
                word={w}
                state={state}
                style={style}
                scale={scale}
                elapsedMs={activeElapsedMs}
                progress={activeProgress}
                gapBefore={k > 0 && spaceBetween(line[k - 1].text, w.text)}
                gapAfter={k < line.length - 1 && spaceBetween(w.text, line[k + 1].text)}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

interface CaptionWordProps {
  word: Word;
  state: "past" | "active" | "future";
  style: CaptionStyle;
  scale: number;
  elapsedMs: number;
  progress: number;
  /** False beside a neighbour in the same unspaced script (Japanese, Chinese, Thai…). */
  gapBefore?: boolean;
  gapAfter?: boolean;
}

function CaptionWord({ word, state, style, scale, elapsedMs, progress, gapBefore = true, gapAfter = true }: CaptionWordProps) {
  const active = state === "active";
  const boxed = active && !!style.highlightBoxColor;
  const color = active ? style.activeWordColor : state === "past" ? (style.pastWordColor ?? style.textColor) : style.textColor;
  const k = active ? easeOutBack(clamp01(elapsedMs / WORD_IN_MS)) : 0;

  let transform = "none";
  if (active && style.animation === "POP") transform = `scale(${transformScale("POP", k)})`;
  if (active && style.animation === "BOUNCE") transform = `translateY(${-0.08 * k}em) scale(${transformScale("BOUNCE", k)})`;

  // Karaoke fill sweeps the active colour across the word over its spoken duration.
  const fill = active && style.animation === "KARAOKE_FILL";
  const pct = `${(clamp01(progress) * 100).toFixed(1)}%`;

  const strokePx = style.strokeColor && style.strokeWidthPx > 0 && !boxed ? style.strokeWidthPx * scale : 0;
  const stroke = strokePx ? `${strokePx}px ${style.strokeColor}` : undefined;

  // The gap between words must survive the outline (half of it sits outside the glyphs) and the
  // active word's scale, which grows it by (s − 1) / 2 of its width on each side. The width is
  // estimated from the character count (~0.62 em per character in these display fonts), so the
  // spacing is deterministic and identical in the preview and in Remotion renders.
  const grow = transformScale(style.animation, k) - 1;
  const overflowEm = active ? (grow / 2) * word.text.length * 0.62 : 0;
  const side = `calc(${(0.2 + overflowEm).toFixed(3)}em + ${(strokePx / 2).toFixed(2)}px)`;
  const margin = `0 ${gapAfter ? side : `${overflowEm.toFixed(3)}em`} 0 ${gapBefore ? side : `${overflowEm.toFixed(3)}em`}`;

  return (
    <span
      style={{
        display: "inline-block",
        margin,
        padding: boxed ? "0 0.14em" : undefined,
        borderRadius: boxed ? "0.14em" : undefined,
        backgroundColor: boxed ? style.highlightBoxColor! : undefined,
        backgroundImage: fill ? `linear-gradient(90deg, ${style.activeWordColor} ${pct}, ${style.textColor} ${pct})` : undefined,
        backgroundClip: fill ? "text" : undefined,
        WebkitBackgroundClip: fill ? "text" : undefined,
        color: fill ? "transparent" : color,
        transform,
        opacity: style.animation === "TYPEWRITER" && state === "future" ? 0 : 1,
        WebkitTextStroke: stroke,
        paintOrder: "stroke fill",
        textShadow: boxed || fill ? undefined : (style.shadow ?? undefined),
      }}
    >
      {word.text}
    </span>
  );
}

interface CaptionLayerProps {
  page: CaptionPage | null;
  timeMs: number;
  style: CaptionStyle;
  fontFamily: string;
  scale: number;
  direction?: "ltr" | "rtl";
}

export function CaptionLayer({ page, timeMs, style, fontFamily, scale, direction = "ltr" }: CaptionLayerProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 1, centerY: style.positionY });
  const pageKey = page ? page.words.map((w) => w.id).join() : "";
  const pageEmoji = style.autoEmoji ? (page?.words.find((w) => w.emoji)?.emoji ?? null) : null;

  // Captions must stay inside the frame. Lines never wrap, so a long one (wide font, narrow frame)
  // is shrunk to fit; a tall block is shrunk to MAX_HEIGHT_SHARE and then moved off the edge if the
  // position slider pushes it out. Sizes come from a hidden copy with no active word (but with the
  // page's emoji), so the fit depends only on the page — not on the playhead — and every frame of a
  // page (preview or any Remotion render tab) uses the same size and position.
  useLayoutEffect(() => {
    let live = true;
    const measure = () => {
      const box = boxRef.current;
      const frameH = box?.parentElement?.clientHeight ?? 0;
      const naturalW = measureRef.current?.scrollWidth ?? 0;
      const naturalH = measureRef.current?.scrollHeight ?? 0;
      if (!live || !box || naturalW <= 0 || frameH <= 0) return;
      const scale = Math.min(1, (box.clientWidth * FIT_HEADROOM) / naturalW, (frameH * MAX_HEIGHT_SHARE) / naturalH);
      const half = (naturalH * scale) / 2 / frameH;
      const centerY = Math.min(1 - EDGE_MARGIN - half, Math.max(EDGE_MARGIN + half, style.positionY));
      setFit((f) => (f.scale === scale && f.centerY === centerY ? f : { scale, centerY }));
    };
    measure();
    // Web fonts may arrive after the first layout; re-measure once they do.
    document.fonts?.ready.then(measure);
    document.fonts?.addEventListener("loadingdone", measure);
    return () => {
      live = false;
      document.fonts?.removeEventListener("loadingdone", measure);
    };
  }, [pageKey, style, fontFamily, scale, direction]);

  if (!page) return null;

  // The highlight sticks to the most recent word through short pauses, so it never flickers off.
  let activeIndex = -1;
  page.words.forEach((w, idx) => {
    if (w.startMs <= timeMs) activeIndex = idx;
  });
  const active = page.words[activeIndex];
  const emoji = style.autoEmoji ? (page.words.find((w, idx) => w.emoji && idx <= activeIndex)?.emoji ?? null) : null;

  const enter = clamp01((timeMs - page.startMs) / PAGE_IN_MS);
  const pageScale = style.animation === "FADE" ? 1 : 0.95 + 0.05 * enter;

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        left: "6%",
        right: "6%",
        top: `${fit.centerY * 100}%`,
        transform: `translateY(-50%) scale(${pageScale})`,
        opacity: enter,
        pointerEvents: "none",
      }}
    >
      <div ref={measureRef} aria-hidden style={{ position: "absolute", left: 0, top: 0, width: "max-content", visibility: "hidden" }}>
        <CaptionText lines={page.lines} activeIndex={-1} style={style} fontFamily={fontFamily} scale={scale} emoji={pageEmoji} direction={direction} />
      </div>
      <CaptionText
        lines={page.lines}
        activeIndex={activeIndex}
        style={style}
        fontFamily={fontFamily}
        scale={scale * fit.scale}
        emoji={emoji}
        direction={direction}
        activeElapsedMs={active ? timeMs - active.startMs : undefined}
        activeProgress={active ? (timeMs - active.startMs) / Math.max(1, active.endMs - active.startMs) : 1}
      />
    </div>
  );
}
