"use client";

import { useCallback, useImperativeHandle, useRef, useState, type Ref } from "react";
import { panelCrop, type FacePosition } from "@creatorsync/core/layout";
import { cn } from "@/lib/utils";

interface SceneViewProps {
  ref?: Ref<HTMLVideoElement>;
  width: number;
  height: number;
  /** Horizontal centre of the crop window in the source (0–1). */
  centerX: number;
  sourceUrl: string | null;
  muted?: boolean;
  /** Pan to a new centre (following the speaker) instead of jumping to it. */
  smooth?: boolean;
  /** CSS filter for the clip's colours (core/look). */
  filter?: string;
}

const DEFAULT_ASPECT = 16 / 9;

/**
 * The video's own shape. It is read when the element appears as well as from its event: on a page the
 * server rendered, the video can finish loading before React is listening.
 */
function useVideoAspect(ref: Ref<HTMLVideoElement> | undefined, sourceUrl: string | null) {
  const [videoAspect, setVideoAspect] = useState<number | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const measure = useCallback((v: HTMLVideoElement) => {
    if (v.videoWidth && v.videoHeight) setVideoAspect(v.videoWidth / v.videoHeight);
  }, []);
  const attach = useCallback(
    (v: HTMLVideoElement | null) => {
      video.current = v;
      if (v) measure(v);
    },
    [measure],
  );
  // The <video> only exists while there is a source, so the handle is renewed when that changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useImperativeHandle(ref, () => video.current as HTMLVideoElement, [sourceUrl]);
  return { aspect: (sourceUrl && videoAspect) || DEFAULT_ASPECT, attach, measure };
}

/**
 * One crop window onto the source. The source is scaled to cover the window and panned so
 * `centerX` sits in the middle — the same crop maths the render worker applies with ffmpeg.
 * The source's own aspect comes from the video once its metadata loads (portrait uploads are
 * common).
 */
export function SceneView({ ref, width, height, centerX, sourceUrl, muted, smooth, filter }: SceneViewProps) {
  const { aspect, attach, measure } = useVideoAspect(ref, sourceUrl);
  const sceneW = Math.max(width, height * aspect);
  const sceneH = sceneW / aspect;
  const left = clamp(width / 2 - centerX * sceneW, width - sceneW, 0);
  const top = (height - sceneH) / 2;

  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      <div
        className={cn("absolute", smooth && "transition-[left] duration-500 ease-[cubic-bezier(.4,0,.2,1)]")}
        style={{ width: sceneW, height: sceneH, left, top }}
      >
        {sourceUrl ? (
          <video
            ref={attach}
            src={sourceUrl}
            muted={muted}
            playsInline
            className="size-full object-cover"
            style={{ filter }}
            onLoadedMetadata={(e) => measure(e.currentTarget)}
          />
        ) : (
          <NoPicture />
        )}
      </div>
    </div>
  );
}

interface PanelViewProps {
  ref?: Ref<HTMLVideoElement>;
  width: number;
  height: number;
  face: FacePosition;
  sourceUrl: string | null;
  muted?: boolean;
  filter?: string;
}

/**
 * One speaker's panel in a split-screen or grid layout: the source region around their face
 * (core/layout panelCrop, the same crop the export renders), scaled to fill the panel.
 */
export function PanelView({ ref, width, height, face, sourceUrl, muted, filter }: PanelViewProps) {
  const { aspect, attach, measure } = useVideoAspect(ref, sourceUrl);
  const crop = panelCrop({ width: aspect, height: 1 }, { width, height }, face);
  const sceneW = width / crop.w;
  const sceneH = height / crop.h;

  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      <div className="absolute" style={{ width: sceneW, height: sceneH, left: -crop.x * sceneW, top: -crop.y * sceneH }}>
        {sourceUrl ? (
          <video
            ref={attach}
            src={sourceUrl}
            muted={muted}
            playsInline
            className="size-full object-fill"
            style={{ filter }}
            onLoadedMetadata={(e) => measure(e.currentTarget)}
          />
        ) : (
          <NoPicture />
        )}
      </div>
    </div>
  );
}

/** Audio-only projects, or a video still being prepared. */
function NoPicture() {
  return <div className="grid size-full place-items-center bg-[linear-gradient(160deg,#2a2413,#0f0d08)] text-xs text-white/60">No picture</div>;
}

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}
