import type { StockAsset } from "@creatorsync/core/types";

// Stand-in for the Pexels/Storyblocks semantic search results the B-roll worker will return.
export const STOCK_LIBRARY: StockAsset[] = [
  { id: "st_city", label: "City timelapse", tags: ["world", "million", "growth"], gradient: ["#1e3a8a", "#f59e0b"], durationMs: 3000 },
  { id: "st_money", label: "Counting cash", tags: ["money", "price", "value", "tripled"], gradient: ["#14532d", "#a3e635"], durationMs: 2500 },
  { id: "st_clock", label: "Ticking clock", tags: ["seconds", "time", "hours"], gradient: ["#334155", "#e2e8f0"], durationMs: 2000 },
  { id: "st_fishing", label: "Fishing hook", tags: ["hook"], gradient: ["#0c4a6e", "#22d3ee"], durationMs: 2500 },
  { id: "st_calendar", label: "Calendar flip", tags: ["consistency", "day", "mondays"], gradient: ["#4c1d95", "#f472b6"], durationMs: 2500 },
  { id: "st_fire", label: "Campfire close-up", tags: ["burning", "talent"], gradient: ["#7c2d12", "#fb923c"], durationMs: 2500 },
  { id: "st_gears", label: "Machine gears", tags: ["systems", "engine", "ai"], gradient: ["#1f2937", "#9ca3af"], durationMs: 2500 },
  { id: "st_brain", label: "Neural network", tags: ["brain", "ideas", "ai"], gradient: ["#312e81", "#c084fc"], durationMs: 2500 },
  { id: "st_phone", label: "Filming on phone", tags: ["phone", "platform", "clip"], gradient: ["#831843", "#fda4af"], durationMs: 2500 },
  { id: "st_chart", label: "Rising chart", tags: ["graph", "algorithm", "churn", "customers"], gradient: ["#064e3b", "#34d399"], durationMs: 2500 },
];
