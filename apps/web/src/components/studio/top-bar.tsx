"use client";

import Link from "next/link";
import { ArrowLeft, Check, CircleAlert, Columns2, Download, LayoutGrid, Loader2, User } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { renameProject } from "@/lib/api";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { cn } from "@/lib/utils";
import { ASPECT_RATIOS, type AspectRatio, type ClipLayout } from "@creatorsync/core/types";

export function TopBar({ onExport }: { onExport?: () => void }) {
  const aspectRatio = useEditor((s) => s.doc.aspectRatio);
  const setAspectRatio = useEditor((s) => s.setAspectRatio);
  const layout = useEditor((s) => s.doc.layout);
  const setLayout = useEditor((s) => s.setLayout);
  const setRightTab = useEditor((s) => s.setRightTab);

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b px-2">
      <Button variant="ghost" size="icon-sm" asChild>
        <Link href="/projects" aria-label="Back to projects">
          <ArrowLeft />
        </Link>
      </Button>
      <BrandMark className="hidden text-sm lg:flex" />
      <Separator orientation="vertical" className="mx-1 hidden h-5 lg:block" />
      <ProjectName />

      <SaveStatus />

      <div className="ml-auto flex items-center gap-2">
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={aspectRatio}
          onValueChange={(v) => v && setAspectRatio(v as AspectRatio)}
          aria-label="Aspect ratio"
        >
          {(Object.keys(ASPECT_RATIOS) as AspectRatio[]).map((r) => (
            <ToggleGroupItem key={r} value={r} className="px-1.5 font-mono text-xs sm:px-2.5">
              {ASPECT_RATIOS[r].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={layout}
          onValueChange={(v) => v && setLayout(v as ClipLayout)}
          aria-label="Speaker layout"
          className="hidden md:flex"
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <ToggleGroupItem value="SINGLE_SPEAKER" aria-label="Follow active speaker">
                <User />
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>Follow active speaker</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <ToggleGroupItem value="SPLIT_SCREEN" aria-label="Split screen">
                <Columns2 className="rotate-90" />
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>Split screen (both speakers)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <ToggleGroupItem value="GRID" aria-label="Speaker grid">
                <LayoutGrid />
              </ToggleGroupItem>
            </TooltipTrigger>
            <TooltipContent>Grid (3–4 speakers)</TooltipContent>
          </Tooltip>
        </ToggleGroup>
        <Button size="sm" onClick={() => (setRightTab("export"), onExport?.())}>
          <Download /> <span className="max-sm:sr-only">Export</span>
        </Button>
      </div>
    </header>
  );
}

function ProjectName() {
  const store = useEditorStore();
  const name = useEditor((s) => s.project.name);
  const [draft, setDraft] = useState<string | null>(null);
  const save = async () => {
    const next = draft?.trim();
    setDraft(null);
    if (!next || next === name) return;
    const set = (name: string) => store.setState((s) => ({ project: { ...s.project, name } }));
    set(next);
    try {
      await renameProject(store.getState().project.id, next);
    } catch (e) {
      set(name);
      toast.error("Couldn't rename the project", { description: (e as Error).message });
    }
  };
  return (
    <input
      aria-label="Project name"
      value={draft ?? name}
      maxLength={120}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
      className="w-24 min-w-0 truncate rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-medium outline-none hover:border-border focus:border-ring sm:w-56"
    />
  );
}

const SAVE_LABEL = { saved: "Saved", unsaved: "Saving…", saving: "Saving…", error: "Not saved, retrying", conflict: "Changed elsewhere" } as const;

function SaveStatus() {
  const state = useEditor((s) => s.saveState);
  const bad = state === "error" || state === "conflict";
  const Icon = bad ? CircleAlert : state === "saved" ? Check : Loader2;
  return (
    <span role="status" data-testid="save-state" className={cn("flex shrink-0 items-center gap-1 text-xs text-muted-foreground", bad && "text-destructive")}>
      <Icon className={cn("size-3.5", !bad && state !== "saved" && "animate-spin")} />
      <span className="max-lg:sr-only">{SAVE_LABEL[state]}</span>
    </span>
  );
}
