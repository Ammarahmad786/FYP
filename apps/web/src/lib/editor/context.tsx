"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import type { ProjectData } from "@creatorsync/core/types";
import { createEditorStore, type EditorState, type EditorStore } from "./store";

const EditorContext = createContext<EditorStore | null>(null);

export function EditorProvider({ project, clipId, children }: { project: ProjectData; clipId?: string; children: ReactNode }) {
  const [store] = useState(() => {
    const store = createEditorStore(project);
    const clip = project.clips.find((c) => c.id === clipId);
    if (clip) {
      store.getState().setActiveClip(clip.id);
      store.getState().seekSource(clip.startMs);
      store.setState({ leftTab: "clips", past: [], future: [] });
    }
    return store;
  });
  return <EditorContext.Provider value={store}>{children}</EditorContext.Provider>;
}

export function useEditorStore(): EditorStore {
  const store = useContext(EditorContext);
  if (!store) throw new Error("useEditor must be used inside <EditorProvider>");
  return store;
}

export function useEditor<T>(selector: (s: EditorState) => T): T {
  return useStore(useEditorStore(), selector);
}
