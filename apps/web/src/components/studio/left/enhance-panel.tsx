"use client";

import { useEffect, useState } from "react";
import { Ban, Droplets, Download, ImageIcon, Loader2, Mic, Music, Palette, Volume2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { isUntreated, NO_TREATMENT, treatmentKey, type Treatment, type TreatmentSound, type TreatmentState } from "@creatorsync/core/treatment";
import { applyTreatment, getTreatment } from "@/lib/api";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { cn } from "@/lib/utils";

const COLORS = ["#22C55E", "#FFFFFF", "#111111", "#F5B700", "#2563EB", "#DB2777"];
const SOUNDS: { id: TreatmentSound; label: string; icon: typeof Mic }[] = [
  { id: "all", label: "Original", icon: Volume2 },
  { id: "speech", label: "Speech only", icon: Mic },
  { id: "music", label: "Music only", icon: Music },
];
const running = (s: TreatmentState | null) => s?.job?.status === "QUEUED" || s?.job?.status === "ACTIVE";

/** Background removal and speech separation for the whole video. */
export function EnhancePanel() {
  const store = useEditorStore();
  const project = useEditor((s) => s.project);
  const pictures = useEditor((s) => s.assets).filter((a) => a.type === "image");
  const [state, setState] = useState<TreatmentState | null>(null);
  const [draft, setDraft] = useState<Treatment | null>(null);
  const [starting, setStarting] = useState(false);
  const [checks, setChecks] = useState(0);
  const busy = starting || running(state);
  const active = state?.active ?? NO_TREATMENT;
  const wanted = draft ?? active;
  const { background, sound } = wanted;

  // Loads once, then every 1.5 s while a change is being made.
  useEffect(() => {
    let stale = false;
    const timer = window.setTimeout(
      async () => {
        const next = await getTreatment(project.id).catch(() => null);
        if (stale) return;
        if (next) {
          setState(next);
          // The choice stays selected while it is being made, and after a failure, so it can be tried again.
          if (checks && next.job?.status === "COMPLETED") setDraft(null);
          if (!running(next) && next.proxyUrl) store.getState().setPicture(next.proxyUrl, next.active ? treatmentKey(next.active) : "");
        }
        if (!next || running(next)) setChecks((n) => n + 1);
      },
      checks ? 1500 : 0,
    );
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [project.id, checks, store]);

  const apply = async (treatment: Treatment) => {
    setStarting(true);
    try {
      await applyTreatment(project.id, treatment);
      if (isUntreated(treatment)) setDraft(null);
      setState((s) => s && { ...s, active: isUntreated(treatment) ? null : s.active, job: isUntreated(treatment) ? null : { status: "QUEUED", progress: 0, error: null } });
      setChecks((n) => n + 1);
    } catch (e) {
      toast.error("Couldn't change the video", { description: (e as Error).message });
    } finally {
      setStarting(false);
    }
  };

  const option = (on: boolean) => cn("flex flex-col items-center gap-1 rounded-lg border p-2 text-[11px] transition hover:border-primary/60 disabled:opacity-50", on && "border-primary bg-primary/10");
  const setBackground = (b: Treatment["background"]) => setDraft({ ...wanted, background: b });

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h3 className="text-xs font-semibold">Background</h3>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Background">
          <button type="button" disabled={busy} aria-pressed={background.kind === "none"} className={option(background.kind === "none")} onClick={() => setBackground({ kind: "none" })}>
            <Ban className="size-4" /> Original
          </button>
          <button type="button" disabled={busy} aria-pressed={background.kind === "blur"} className={option(background.kind === "blur")} onClick={() => setBackground({ kind: "blur" })}>
            <Droplets className="size-4" /> Blur
          </button>
          <button type="button" disabled={busy} aria-pressed={background.kind === "color"} className={option(background.kind === "color")} onClick={() => setBackground({ kind: "color", color: COLORS[0] })}>
            <Palette className="size-4" /> Colour
          </button>
          <button type="button" disabled={busy || !pictures.length} title={pictures.length ? undefined : "Add a picture in Media first"} aria-pressed={background.kind === "image"} className={option(background.kind === "image")} onClick={() => setBackground({ kind: "image", assetId: pictures[0].id })}>
            <ImageIcon className="size-4" /> Picture
          </button>
        </div>
        {background.kind === "color" && (
          <div className="flex items-center gap-1.5">
            {COLORS.map((c) => (
              <button key={c} type="button" disabled={busy} aria-label={`Background ${c}`} aria-pressed={background.color === c} onClick={() => setBackground({ kind: "color", color: c })} className="size-6 rounded-full border aria-pressed:ring-2 aria-pressed:ring-primary" style={{ background: c }} />
            ))}
            <input type="color" disabled={busy} aria-label="Custom background colour" value={background.color} onChange={(e) => setBackground({ kind: "color", color: e.target.value })} className="ml-1 h-6 w-8 cursor-pointer rounded border bg-transparent" />
          </div>
        )}
        {background.kind === "image" && (
          <div className="grid grid-cols-3 gap-1.5">
            {pictures.map((a) => (
              <button key={a.id} type="button" disabled={busy} aria-label={`Use ${a.name} as background`} aria-pressed={background.assetId === a.id} onClick={() => setBackground({ kind: "image", assetId: a.id })} className="overflow-hidden rounded border aria-pressed:ring-2 aria-pressed:ring-primary">
                {/* eslint-disable-next-line @next/next/no-img-element -- signed URL */}
                <img src={a.url ?? ""} alt="" className="aspect-video w-full object-cover" />
              </button>
            ))}
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">Keeps the people in the video and replaces everything behind them.</p>
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-semibold">Sound</h3>
        <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Sound">
          {SOUNDS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" disabled={busy} aria-pressed={sound === id} className={option(sound === id)} onClick={() => setDraft({ ...wanted, sound: id })}>
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted-foreground">Separates voices from music and background noise.</p>
        {(state?.speechUrl || state?.musicUrl) && (
          <div className="grid grid-cols-2 gap-1.5">
            {state.speechUrl && (
              <Button asChild size="xs" variant="outline">
                <a href={state.speechUrl}>
                  <Download /> Speech
                </a>
              </Button>
            )}
            {state.musicUrl && (
              <Button asChild size="xs" variant="outline">
                <a href={state.musicUrl}>
                  <Download /> Music
                </a>
              </Button>
            )}
          </div>
        )}
      </section>

      <Button className="w-full" disabled={busy || !state || treatmentKey(wanted) === treatmentKey(active)} onClick={() => void apply(wanted)}>
        {busy ? <Loader2 className="animate-spin" /> : <Wand2 />} {busy ? "Working…" : isUntreated(wanted) ? "Restore original" : "Apply"}
      </Button>
      {running(state) && (
        <div className="space-y-1.5" role="status">
          <Progress value={state!.job!.progress} className="h-1" />
          <p className="text-[11px] text-muted-foreground">{Math.floor(state!.job!.progress)}%. The first time takes a few minutes. You can keep editing.</p>
        </div>
      )}
      {state?.job?.status === "FAILED" && !busy && <p className="text-[11px] break-words text-destructive">{state.job.error ?? "That didn't work. Try again."}</p>}
    </div>
  );
}
