"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { ApiError, saveEditor } from "@/lib/api";
import { useEditorStore } from "./context";

const DELAY_MS = 800;
const RETRY_MS = 5000;

/**
 * Saves the timeline shortly after each change, one request at a time. If another tab or device saved
 * in between, saving stops and the person chooses, rather than one copy silently replacing the other.
 */
export function useAutosave() {
  const store = useEditorStore();
  useEffect(() => {
    let timer: number | undefined;
    let sending = false;
    const later = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void save(), ms);
    };
    const save = async (closing = false) => {
      window.clearTimeout(timer);
      const { doc, revision, project, saveState } = store.getState();
      if (sending || saveState === "saved" || saveState === "conflict") return;
      sending = true;
      store.setState({ saveState: "saving" });
      try {
        const saved = await saveEditor(project.id, doc, revision, closing);
        const changed = store.getState().doc !== doc;
        store.setState({ revision: saved.revision, saveState: changed ? "unsaved" : "saved" });
        if (changed) later(DELAY_MS);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          store.setState({ saveState: "conflict" });
          toast.error("This project was changed somewhere else", { description: "Reload to get that version. Changes made here since then won't be kept.", duration: Infinity, action: { label: "Reload", onClick: () => window.location.reload() } });
        } else {
          store.setState({ saveState: "error" });
          later(RETRY_MS);
        }
      } finally {
        sending = false;
      }
    };
    const unsubscribe = store.subscribe((s, prev) => {
      if (s.doc !== prev.doc) later(DELAY_MS);
    });
    const onHide = () => void save(true);
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!["saved", "conflict"].includes(store.getState().saveState)) e.preventDefault();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("beforeunload", onLeave);
      void save(true); // Leaving the editor inside the app.
    };
  }, [store]);
}
