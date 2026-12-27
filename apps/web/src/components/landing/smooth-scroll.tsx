"use client";

import { useEffect } from "react";
import Lenis from "lenis";
import "lenis/dist/lenis.css";

/** Eased scrolling and section links for the landing page only; the app's own panels scroll natively. */
export function SmoothScroll() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lenis = new Lenis({ autoRaf: true, anchors: { offset: -96 }, lerp: 0.12 });
    return () => lenis.destroy();
  }, []);
  return null;
}
