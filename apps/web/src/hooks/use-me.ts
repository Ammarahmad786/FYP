"use client";

import { useEffect, useState } from "react";
import { getMe, type Me } from "@/lib/api";

// One request shared by every component on the page; `refreshMe()` re-fetches after a change.
let cached: Promise<Me | null> | null = null;
const listeners = new Set<(me: Me | null) => void>();

function load() {
  cached = getMe().catch(() => null);
  void cached.then((me) => listeners.forEach((l) => l(me)));
  return cached;
}

export function refreshMe() {
  void load();
}

/** The signed-in user, workspace and plan usage; null while loading or if the API is down. */
export function useMe(): Me | null {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    listeners.add(setMe);
    void (cached ?? load()).then(setMe);
    return () => {
      listeners.delete(setMe);
    };
  }, []);
  return me;
}
