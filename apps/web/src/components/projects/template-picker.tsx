"use client";

import { TEMPLATES, type Template } from "@creatorsync/core/templates";
import { cn } from "@/lib/utils";

const SHAPE = { PORTRAIT_9_16: "h-14 w-8", SQUARE_1_1: "size-12", PORTRAIT_4_5: "h-14 w-11", PORTRAIT_2_3: "h-14 w-9", LANDSCAPE_16_9: "h-9 w-16" } as const;

/** A small drawing of the frame: its shape, who is in it, and whether it has captions. */
export function TemplateShape({ template: t }: { template: Template }) {
  const split = t.layout === "SPLIT_SCREEN";
  return (
    <span className={cn("relative flex flex-col gap-px overflow-hidden rounded-md bg-foreground", SHAPE[t.aspectRatio])} aria-hidden>
      {(split ? [0, 1] : [0]).map((i) => (
        <span key={i} className={cn("relative flex-1 overflow-hidden", i ? "bg-[#c77d0a]" : "bg-primary")}>
          <span className="absolute bottom-0 left-1/2 h-1/2 w-3/5 -translate-x-1/2 rounded-t-full bg-foreground/80" />
          <span className="absolute bottom-[42%] left-1/2 aspect-square w-[34%] -translate-x-1/2 rounded-full bg-foreground/80" />
        </span>
      ))}
      {t.captions && <span className="absolute bottom-[16%] left-1/2 h-1 w-3/4 -translate-x-1/2 rounded-full bg-white" />}
    </span>
  );
}

export function TemplatePicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {TEMPLATES.map((t) => (
        <button key={t.id} type="button" aria-pressed={value === t.id} title={t.description} onClick={() => onChange(t.id)} className={cn("flex flex-col items-center justify-end gap-2 rounded-xl border p-2.5 text-xs transition-colors hover:border-primary", value === t.id && "border-primary bg-accent font-medium ring-1 ring-primary")}>
          <span className="grid h-14 place-items-center">
            <TemplateShape template={t} />
          </span>
          {t.name}
        </button>
      ))}
    </div>
  );
}
