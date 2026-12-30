// "Background & sound": a treated copy of a project's source video, with another background behind
// the people in it and/or only its speech or only its music. The copy has the same length and frame
// size, so cuts, captions and framing keep working, and the preview and exports simply play it
// instead of the original.

export type TreatmentBackground = { kind: "none" } | { kind: "blur" } | { kind: "color"; color: string } | { kind: "image"; assetId: string };
export type TreatmentSound = "all" | "speech" | "music";

export interface Treatment {
  background: TreatmentBackground;
  sound: TreatmentSound;
}

export const NO_TREATMENT: Treatment = { background: { kind: "none" }, sound: "all" };

export const isUntreated = (t: Treatment) => t.background.kind === "none" && t.sound === "all";

/** Same settings → same key, so choosing a look again reuses its files. */
export function treatmentKey(t: Treatment): string {
  const b = t.background;
  const background = b.kind === "color" ? `color-${b.color.slice(1).toLowerCase()}` : b.kind === "image" ? `image-${b.assetId}` : b.kind;
  return `${background}_${t.sound}`;
}

/** What the editor polls while a treatment is being made. */
export interface TreatmentState {
  active: Treatment | null;
  job: { status: string; progress: number; error: string | null } | null;
  proxyUrl: string | null;
  /** Downloads of the separated tracks, once they exist. */
  speechUrl: string | null;
  musicUrl: string | null;
}
