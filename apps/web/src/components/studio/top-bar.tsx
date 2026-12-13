"use client";

import Link from "next/link";
import { ArrowLeft, Columns2, Download, LayoutGrid, Redo2, Undo2, User } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useEditor } from "@/lib/editor/context";
import { ASPECT_RATIOS, type AspectRatio, type ClipLayout } from "@creatorsync/core/types";

export function TopBar() {
  const name = useEditor((s) => s.project.name);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const undo = useEditor((s) => s.undo);
  const redo = useEditor((s) => s.redo);
  const aspectRatio = useEditor((s) => s.aspectRatio);
  const setAspectRatio = useEditor((s) => s.setAspectRatio);
  const layout = useEditor((s) => s.layout);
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
      <span className="min-w-0 truncate text-sm font-medium">{name}</span>

      <div className="ml-2 flex items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={undo} disabled={!canUndo} aria-label="Undo">
              <Undo2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Undo (⌘Z)</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" onClick={redo} disabled={!canRedo} aria-label="Redo">
              <Redo2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Redo (⇧⌘Z)</TooltipContent>
        </Tooltip>
      </div>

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
            <ToggleGroupItem key={r} value={r} className="px-2.5 font-mono text-xs">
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
          className="hidden sm:flex"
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
        <Button size="sm" onClick={() => setRightTab("export")}>
          <Download /> Export
        </Button>
      </div>
    </header>
  );
}
