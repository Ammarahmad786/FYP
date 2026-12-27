"use client";

import { BUILT_IN_FONTS, fontCss } from "@creatorsync/core/captions/presets";
import type { TextItem } from "@creatorsync/core/timeline";
import { useEditorStore } from "@/lib/editor/context";

const STYLES: { name: string; item: Partial<TextItem> }[] = [
  { name: "Heading", item: { text: "Heading", sizePx: 130, fontFamily: "Montserrat", color: "#FFFFFF", y: 0.18 } },
  { name: "Subheading", item: { text: "Subheading", sizePx: 72, fontFamily: "Inter", color: "#FFFFFF", y: 0.26 } },
  { name: "Highlight", item: { text: "Highlight", sizePx: 92, fontFamily: "Poppins", color: "#1C1608", background: "#F5B700", y: 0.2 } },
  { name: "Label", item: { text: "Label", sizePx: 56, fontFamily: "Inter", color: "#FFFFFF", background: "#1C1608", y: 0.86 } },
  { name: "Impact", item: { text: "BIG NEWS", sizePx: 170, fontFamily: "Bebas Neue", color: "#F5B700", y: 0.2 } },
  { name: "Handwritten", item: { text: "Handwritten", sizePx: 120, fontFamily: "Caveat", color: "#FFFFFF", y: 0.2 } },
];

export function TextPanel() {
  const store = useEditorStore();
  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted-foreground">Click a style to add it at the playhead, then edit it on the right or drag it on the picture.</p>
      <div className="grid grid-cols-2 gap-2">
        {STYLES.map(({ name, item }) => (
          <button key={name} onClick={() => store.getState().addText(item)} className="grid h-20 place-items-center overflow-hidden rounded-xl border bg-[linear-gradient(135deg,#2a2413,#0f0d08)] px-2 transition hover:border-primary" aria-label={`Add ${name}`}>
            <span className="max-w-full truncate font-bold" style={{ fontFamily: fontCss(BUILT_IN_FONTS, item.fontFamily!), color: item.color, background: item.background ?? undefined, padding: item.background ? "0 .3em" : undefined, fontSize: Math.min(26, item.sizePx! / 5.5) }}>
              {item.text}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
