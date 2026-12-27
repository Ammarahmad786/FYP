"use client";

import { useEffect, useState } from "react";

const FRAME_HEIGHT = 48;
const MAX_FRAMES = 60;

/** The peaks the media worker measured from the real audio (0–100, `perSecond` of them). */
export function useWaveform(url: string | null | undefined): { peaks: number[]; perSecond: number } | null {
  const [wave, setWave] = useState<{ peaks: number[]; perSecond: number } | null>(null);
  useEffect(() => {
    if (!url) return;
    const abort = new AbortController();
    fetch(url, { signal: abort.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((w) => w && setWave(w))
      .catch(() => {}); // The track simply shows without a waveform.
    return () => abort.abort();
  }, [url]);
  return wave;
}

export interface Filmstrip {
  /** Source time between frames. */
  stepMs: number;
  frames: (string | undefined)[];
  aspect: number;
}

/** Small frames sampled across the video, for the pictures on the video track. */
export function useFilmstrip(url: string | null | undefined, durationMs: number): Filmstrip | null {
  const [strip, setStrip] = useState<Filmstrip | null>(null);
  useEffect(() => {
    if (!url || !durationMs) return;
    let live = true;
    const count = Math.min(MAX_FRAMES, Math.max(4, Math.ceil(durationMs / 1000)));
    const stepMs = durationMs / count;
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.preload = "auto";
    video.src = url;
    const event = (name: string) => new Promise<void>((resolve, reject) => {
      video.addEventListener(name, () => resolve(), { once: true });
      video.addEventListener("error", () => reject(new Error("video")), { once: true });
    });
    void (async () => {
      await event("loadeddata");
      const canvas = document.createElement("canvas");
      const aspect = video.videoWidth / video.videoHeight;
      canvas.height = FRAME_HEIGHT * 2;
      canvas.width = Math.round(canvas.height * aspect);
      const ctx = canvas.getContext("2d");
      if (!ctx || !video.videoWidth) return;
      const frames: (string | undefined)[] = new Array(count).fill(undefined);
      for (let i = 0; i < count && live; i++) {
        const seeked = event("seeked");
        video.currentTime = ((i + 0.5) * stepMs) / 1000;
        await seeked;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        frames[i] = canvas.toDataURL("image/jpeg", 0.6);
        if (live && (i % 6 === 5 || i === count - 1)) setStrip({ stepMs, frames: [...frames], aspect });
      }
    })().catch(() => {}); // Without frames the clips are plain blocks.
    return () => {
      live = false;
      video.removeAttribute("src");
      video.load();
    };
  }, [url, durationMs]);
  return strip;
}
