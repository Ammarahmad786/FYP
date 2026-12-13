"use client";

import { memo, useState, type Ref } from "react";
import { panelCrop, type FacePosition } from "@creatorsync/core/layout";
import type { Speaker } from "@creatorsync/core/types";

interface SceneViewProps {
  ref?: Ref<HTMLVideoElement>;
  width: number;
  height: number;
  /** Horizontal centre of the crop window in the source (0–1). */
  centerX: number;
  speakers: Speaker[];
  activeSpeaker: string | null;
  sourceUrl: string | null;
  muted?: boolean;
}

const PLACEHOLDER_ASPECT = 16 / 9;

/**
 * One crop window onto the source. The source is scaled to cover the window and panned so
 * `centerX` sits in the middle — the same crop maths the render worker applies with ffmpeg.
 * The source's own aspect comes from the video once its metadata loads (portrait uploads are
 * common), and the placeholder set is 16:9.
 */
export function SceneView({ ref, width, height, centerX, speakers, activeSpeaker, sourceUrl, muted }: SceneViewProps) {
  const [videoAspect, setVideoAspect] = useState<number | null>(null);
  const aspect = (sourceUrl && videoAspect) || PLACEHOLDER_ASPECT;
  const sceneW = Math.max(width, height * aspect);
  const sceneH = sceneW / aspect;
  const left = clamp(width / 2 - centerX * sceneW, width - sceneW, 0);
  const top = (height - sceneH) / 2;

  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      <div
        className="absolute transition-[left] duration-500 ease-[cubic-bezier(.4,0,.2,1)]"
        style={{ width: sceneW, height: sceneH, left, top }}
      >
        {sourceUrl ? (
          <video
            ref={ref}
            src={sourceUrl}
            muted={muted}
            playsInline
            className="size-full object-cover"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth && v.videoHeight) setVideoAspect(v.videoWidth / v.videoHeight);
            }}
          />
        ) : (
          <PlaceholderStudio speakers={speakers} activeSpeaker={activeSpeaker} />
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
  speakers: Speaker[];
  activeSpeaker: string | null;
  sourceUrl: string | null;
  muted?: boolean;
}

/**
 * One speaker's panel in a split-screen or grid layout: the source region around their face
 * (core/layout panelCrop, the same crop the export renders), scaled to fill the panel.
 */
export function PanelView({ ref, width, height, face, speakers, activeSpeaker, sourceUrl, muted }: PanelViewProps) {
  const [videoAspect, setVideoAspect] = useState<number | null>(null);
  const aspect = (sourceUrl && videoAspect) || PLACEHOLDER_ASPECT;
  const crop = panelCrop({ width: aspect, height: 1 }, { width, height }, face);
  const sceneW = width / crop.w;
  const sceneH = height / crop.h;

  return (
    <div className="absolute inset-0 overflow-hidden bg-black">
      <div className="absolute" style={{ width: sceneW, height: sceneH, left: -crop.x * sceneW, top: -crop.y * sceneH }}>
        {sourceUrl ? (
          <video
            ref={ref}
            src={sourceUrl}
            muted={muted}
            playsInline
            className="size-full object-fill"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (v.videoWidth && v.videoHeight) setVideoAspect(v.videoWidth / v.videoHeight);
            }}
          />
        ) : (
          <PlaceholderStudio speakers={speakers} activeSpeaker={activeSpeaker} />
        )}
      </div>
    </div>
  );
}

/** Stand-in for decoded video frames: a two-person podcast set with the active speaker lit. */
const PlaceholderStudio = memo(function PlaceholderStudio({ speakers, activeSpeaker }: { speakers: Speaker[]; activeSpeaker: string | null }) {
  return (
    <svg viewBox="0 0 1600 900" className="size-full" preserveAspectRatio="none" aria-hidden>
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1e1b2e" />
          <stop offset="1" stopColor="#0b0b12" />
        </linearGradient>
        <radialGradient id="lamp" cx="0.5" cy="0" r="0.8">
          <stop offset="0" stopColor="#fbbf24" stopOpacity="0.25" />
          <stop offset="1" stopColor="#fbbf24" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="1600" height="900" fill="url(#bg)" />
      <rect width="1600" height="900" fill="url(#lamp)" />
      {/* shelves + acoustic panels */}
      {[180, 420, 1180, 1420].map((x) => (
        <rect key={x} x={x - 70} y={140} width={140} height={260} rx={10} fill="#ffffff08" stroke="#ffffff10" />
      ))}
      <rect x="0" y="690" width="1600" height="210" fill="#0a0a0f" />
      <rect x="380" y="640" width="840" height="40" rx="12" fill="#2a2438" />
      {speakers.map((s) => {
        const cx = s.faceX * 1600;
        const active = s.label === activeSpeaker;
        return (
          <g key={s.label} style={{ transition: "opacity 300ms" }} opacity={active || !activeSpeaker ? 1 : 0.72}>
            {active && <circle cx={cx} cy={380} r={170} fill={s.color} opacity={0.14} />}
            <ellipse cx={cx} cy={720} rx={190} ry={190} fill={s.color} opacity={0.85} />
            <circle cx={cx} cy={380} r={92} fill="#f1d3b8" />
            <path d={`M ${cx - 96} 360 Q ${cx} 230 ${cx + 96} 360 Q ${cx} 300 ${cx - 96} 360`} fill="#2b2118" />
            <rect x={cx + (s.faceX < 0.5 ? 120 : -150)} y={470} width={30} height={150} rx={14} fill="#111" />
            <circle cx={cx + (s.faceX < 0.5 ? 135 : -135)} cy={470} r={34} fill="#222" />
            <rect x={cx - 110} y={820} width={220} height={44} rx={22} fill="#000000aa" />
            <text x={cx} y={850} textAnchor="middle" fontSize="24" fill="#fff" fontFamily="sans-serif">
              {s.displayName}
            </text>
          </g>
        );
      })}
    </svg>
  );
});

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}
