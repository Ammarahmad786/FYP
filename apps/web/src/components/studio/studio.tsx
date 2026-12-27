"use client";

import { useEffect } from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { EditorProvider, useEditorStore } from "@/lib/editor/context";
import type { ProjectData } from "@creatorsync/core/types";
import { LeftPanel } from "./left-panel";
import { CanvasPlayer } from "./player/canvas-player";
import { RightPanel } from "./right-panel";
import { Timeline } from "./timeline";
import { TopBar } from "./top-bar";

export function Studio({ project, clipId }: { project: ProjectData; clipId?: string }) {
  return (
    <EditorProvider project={project} clipId={clipId}>
      <div className="flex h-svh flex-col overflow-hidden bg-background">
        <TopBar />
        <KeyboardShortcuts />
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel defaultSize="24" minSize="18" maxSize="34">
            <LeftPanel />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="48" minSize="30">
            <ResizablePanelGroup orientation="vertical">
              <ResizablePanel defaultSize="66" minSize="35">
                <CanvasPlayer />
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel defaultSize="34" minSize="20">
                <Timeline />
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="28" minSize="22" maxSize="40">
            <RightPanel />
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </EditorProvider>
  );
}

function KeyboardShortcuts() {
  const store = useEditorStore();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Keys dispatched on document/window have no element target.
      const target = e.target instanceof Element ? e.target : document.body;
      if (target.closest("input, textarea, select, [contenteditable=true], [role=slider], [role=combobox]")) return;
      const s = store.getState();
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        s.redo();
      } else if (e.key === " " && !target.closest("button")) {
        e.preventDefault();
        s.togglePlay();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const step = (e.shiftKey ? 5000 : 1000) * (e.key === "ArrowLeft" ? -1 : 1);
        s.seek(s.currentTimeMs + step);
      } else if ((e.key === "Delete" || e.key === "Backspace") && s.selection) {
        e.preventDefault();
        s.deleteSelection();
      } else if (e.key === "Escape") {
        s.setSelection(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  return null;
}
