"use client";

import { useEffect, useState } from "react";
import { PanelLeft, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { timelineDuration } from "@creatorsync/core/timeline";
import type { ProjectData } from "@creatorsync/core/types";
import { useMediaQuery } from "@/hooks/use-media-query";
import { EditorProvider, useEditorStore } from "@/lib/editor/context";
import { useAutosave } from "@/lib/editor/use-autosave";
import { LeftPanel } from "./left-panel";
import { CanvasPlayer } from "./player/canvas-player";
import { RightPanel } from "./right-panel";
import { Timeline } from "./timeline/timeline";
import { TopBar } from "./top-bar";

export function Studio({ project, clipId }: { project: ProjectData; clipId?: string }) {
  return (
    <EditorProvider project={project} clipId={clipId}>
      <Autosave />
      <KeyboardShortcuts />
      <Workspace />
    </EditorProvider>
  );
}

function Autosave() {
  useAutosave();
  return null;
}

function Workspace() {
  const wide = useMediaQuery("(min-width: 1024px)");
  const [drawer, setDrawer] = useState<"left" | "right" | null>(null);

  return (
    // data-studio switches the whole page (dialogs and menus too) to the dark workspace colours.
    <div data-studio className="flex h-svh flex-col overflow-hidden bg-background">
      <TopBar onExport={wide ? undefined : () => setDrawer("right")} />
      {wide ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel defaultSize="23" minSize="18" maxSize="34">
            <LeftPanel />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="52" minSize="30">
            <ResizablePanelGroup orientation="vertical">
              <ResizablePanel defaultSize="56" minSize="25">
                <CanvasPlayer />
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel defaultSize="44" minSize="24">
                <Timeline />
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="25" minSize="20" maxSize="40">
            <RightPanel />
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <>
          <div className="min-h-0 flex-[11]">
            <CanvasPlayer />
          </div>
          <div className="min-h-0 flex-[9] border-t">
            <Timeline />
          </div>
          <nav className="grid shrink-0 grid-cols-2 gap-2 border-t p-2" aria-label="Panels">
            <Button variant="outline" onClick={() => setDrawer("left")}>
              <PanelLeft /> Add & style
            </Button>
            <Button variant="outline" onClick={() => setDrawer("right")}>
              <SlidersHorizontal /> Edit & export
            </Button>
          </nav>
          <Dialog open={drawer !== null} onOpenChange={(open) => !open && setDrawer(null)}>
            <DialogContent aria-describedby={undefined} className="top-auto bottom-0 left-0 flex h-[72svh] max-w-full translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-b-none p-0 pt-10 sm:max-w-full">
              <DialogTitle className="absolute top-3 left-4 text-sm">{drawer === "left" ? "Add & style" : "Edit & export"}</DialogTitle>
              <div className="min-h-0 flex-1">{drawer === "left" ? <LeftPanel /> : <RightPanel />}</div>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}

const FRAME_MS = 1000 / 30;

function KeyboardShortcuts() {
  const store = useEditorStore();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Keys dispatched on document/window have no element target.
      const target = e.target instanceof Element ? e.target : document.body;
      if (target.closest("input, textarea, select, [contenteditable=true], [role=slider], [role=combobox], [role=menu], [role=listbox]")) return;
      const s = store.getState();
      const key = e.key.toLowerCase();

      if (e.metaKey || e.ctrlKey) {
        if (key === "z") (e.shiftKey ? s.redo : s.undo)();
        else if (key === "y") s.redo();
        else if (key === "a") s.selectAll();
        else if (key === "d") s.duplicateSelected();
        else return;
        return e.preventDefault();
      }
      if (e.altKey && (key === "arrowleft" || key === "arrowright")) {
        e.preventDefault();
        return s.moveSelectedBy((e.shiftKey ? 1000 : 100) * (key === "arrowleft" ? -1 : 1));
      }
      if (e.altKey) return;

      if (key === " ") {
        if (target.closest("button")) return;
        s.togglePlay();
      } else if (key === "arrowleft" || key === "arrowright") {
        s.seek(s.currentTimeMs + (e.shiftKey ? 1000 : FRAME_MS) * (key === "arrowleft" ? -1 : 1));
      } else if (key === "home") s.seek(0);
      else if (key === "end") s.seek(timelineDuration(s.doc.segments));
      else if (key === "s") {
        if (!s.splitAtPlayhead()) toast("Move the playhead further into the clip to split it");
      } else if (key === "q") s.trimToPlayhead("start");
      else if (key === "w") s.trimToPlayhead("end");
      else if (key === "n") s.setSnapping(!s.snapping);
      else if (key === "delete" || key === "backspace") {
        if (s.selection) s.deleteSelection();
        else s.deleteSelected();
      } else if (key === "escape") {
        s.setSelection(null);
        s.select([]);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  return null;
}
