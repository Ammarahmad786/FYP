"use client";

import type { ComponentType } from "react";
import {
  AlignEndVertical,
  AlignHorizontalJustifyCenter,
  AlignStartVertical,
  ArrowLeftToLine,
  ArrowRightToLine,
  ChevronDown,
  Copy,
  Link2,
  Magnet,
  Maximize2,
  Pause,
  Play,
  Redo2,
  Scissors,
  SkipBack,
  SkipForward,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { timelineDuration } from "@creatorsync/core/timeline";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import type { AlignAction } from "@/lib/editor/store";
import { formatClock } from "@/lib/format";
import { cn } from "@/lib/utils";

export const MIN_PPS = 4;
export const MAX_PPS = 300;

interface ToolProps {
  label: string;
  keys?: string;
  icon: ComponentType;
  onClick: () => void;
  disabled?: boolean;
  /** For toggles. */
  pressed?: boolean;
}

function Tool({ label, keys, icon: Icon, onClick, disabled, pressed }: ToolProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} aria-pressed={pressed} aria-disabled={disabled} disabled={disabled} onClick={onClick} className={cn(pressed && "bg-primary/20 text-primary")}>
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label}
        {keys && <kbd className="ml-1.5 opacity-60">{keys}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

const ALIGN: { action: AlignAction; label: string }[] = [
  { action: "start-playhead", label: "Start at playhead" },
  { action: "end-playhead", label: "End at playhead" },
  { action: "left", label: "Line up starts" },
  { action: "right", label: "Line up ends" },
  { action: "close-gaps", label: "Close gaps between them" },
];

export function TimelineToolbar({ pps, onZoom, onFit }: { pps: number; onZoom: (pps: number) => void; onFit: () => void }) {
  const store = useEditorStore();
  const t = useEditor((s) => s.currentTimeMs);
  const total = useEditor((s) => timelineDuration(s.doc.segments));
  const isPlaying = useEditor((s) => s.isPlaying);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const count = useEditor((s) => s.selected.length);
  const hasCopyable = useEditor((s) => s.selected.some((id) => !id.startsWith("cap:")));
  const hasItems = useEditor((s) => s.doc.items.some((i) => s.selected.includes(i.id)));
  const snapping = useEditor((s) => s.snapping);
  const linked = useEditor((s) => s.linked);
  const s = store.getState();

  return (
    <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b px-2 [scrollbar-width:none]" role="toolbar" aria-label="Timeline tools">
      <Tool label="Undo" keys="⌘Z" icon={Undo2} onClick={s.undo} disabled={!canUndo} />
      <Tool label="Redo" keys="⇧⌘Z" icon={Redo2} onClick={s.redo} disabled={!canRedo} />
      <Divider />
      <Tool label="Split at playhead" keys="S" icon={Scissors} disabled={!total} onClick={() => !store.getState().splitAtPlayhead() && toast("Move the playhead further into the clip to split it")} />
      <Tool label="Delete everything before the playhead in this clip" keys="Q" icon={ArrowLeftToLine} disabled={!total} onClick={() => s.trimToPlayhead("start")} />
      <Tool label="Delete everything after the playhead in this clip" keys="W" icon={ArrowRightToLine} disabled={!total} onClick={() => s.trimToPlayhead("end")} />
      <Tool label="Duplicate" keys="⌘D" icon={Copy} disabled={!hasCopyable} onClick={s.duplicateSelected} />
      <Tool label="Delete" keys="⌫" icon={Trash2} disabled={!count} onClick={s.deleteSelected} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="gap-0.5 px-1.5" disabled={!hasItems} aria-label="Align" title={hasItems ? "Align" : "Select text, overlays or audio to align them"}>
            <AlignHorizontalJustifyCenter />
            <ChevronDown className="size-3 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-auto whitespace-nowrap">
          {ALIGN.map(({ action, label }) => (
            <DropdownMenuItem key={action} onSelect={() => s.align(action)}>
              {action === "left" || action === "start-playhead" ? <AlignStartVertical /> : action === "close-gaps" ? <AlignHorizontalJustifyCenter /> : <AlignEndVertical />}
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="mx-auto flex shrink-0 items-center gap-0.5 px-2">
        <Tool label="Go to start" keys="Home" icon={SkipBack} onClick={() => s.seek(0)} />
        <Button size="icon-sm" onClick={s.togglePlay} disabled={!total} aria-label={isPlaying ? "Pause" : "Play"}>
          {isPlaying ? <Pause /> : <Play />}
        </Button>
        <Tool label="Go to end" keys="End" icon={SkipForward} onClick={() => s.seek(total)} />
        <span className="ml-1.5 font-mono text-xs whitespace-nowrap tabular-nums" data-testid="clock">
          {formatClock(t)} <span className="text-muted-foreground">/ {formatClock(total)}</span>
        </span>
      </div>

      <Tool label={snapping ? "Snapping is on" : "Snapping is off"} keys="N" icon={Magnet} pressed={snapping} onClick={() => s.setSnapping(!store.getState().snapping)} />
      <Tool label={linked ? "Text and overlays follow the video when it is cut" : "Text and overlays stay put when the video is cut"} icon={Link2} pressed={linked} onClick={() => s.setLinked(!store.getState().linked)} />
      <Divider />
      <Tool label="Zoom out" keys="−" icon={ZoomOut} onClick={() => onZoom(pps / 1.4)} />
      <Slider className="hidden w-24 sm:flex" min={Math.log(MIN_PPS)} max={Math.log(MAX_PPS)} step={0.01} value={[Math.log(pps)]} onValueChange={([v]) => onZoom(Math.exp(v))} aria-label="Timeline zoom" />
      <Tool label="Zoom in" keys="+" icon={ZoomIn} onClick={() => onZoom(pps * 1.4)} />
      <Tool label="Fit the whole timeline" keys="⇧Z" icon={Maximize2} onClick={onFit} />
    </div>
  );
}

const Divider = () => <span className="mx-1 h-5 w-px shrink-0 bg-border" />;
