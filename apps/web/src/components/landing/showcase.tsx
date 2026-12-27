"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { CaptionText } from "@creatorsync/core/captions/renderer";
import { BUILT_IN_FONTS, CAPTION_LIBRARY, fontCss } from "@creatorsync/core/captions/presets";
import { cn } from "@/lib/utils";

const PICKS = ["hormozi", "karaoke", "minimalist", "cyberpunk"];

/** Real caption styles drawn by the same code as the editor's preview. */
export function CaptionShowcase() {
  const styles = PICKS.flatMap((id) => CAPTION_LIBRARY.find((s) => s.id === id) ?? []);
  const [id, setId] = useState(styles[0].id);
  const style = styles.find((s) => s.id === id)!.style;
  return (
    <div className="flex h-full flex-col">
      <div className="grid min-h-44 flex-1 place-items-center overflow-hidden rounded-2xl bg-[#1c1608] p-4" style={{ containerType: "inline-size" }}>
        <motion.div key={id} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.3 }}>
          <CaptionText lines={[WORDS.slice(0, 2), WORDS.slice(2)]} activeIndex={1} style={style} fontFamily={fontCss(BUILT_IN_FONTS, style.fontFamily)} scale={0.52} />
        </motion.div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {styles.map((s) => (
          <button key={s.id} onClick={() => setId(s.id)} aria-pressed={s.id === id} className={cn("rounded-full border px-3 py-1 text-sm transition-colors", s.id === id ? "border-foreground bg-foreground text-background" : "bg-card hover:bg-accent")}>
            {s.name}
          </button>
        ))}
      </div>
    </div>
  );
}

const WORDS = ["Make", "every", "word", "count"].map((text, index) => ({ id: `w${index}`, index, text, startMs: index * 400, endMs: index * 400 + 380, speaker: "S0", confidence: 1, isFiller: false, keywordScore: null, emoji: null }));
