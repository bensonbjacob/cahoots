"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type ShareSettings } from "@/lib/share/settings";

// One shared copy per page, so every component using the hook sees the same settings.
let current: ShareSettings | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => (current ??= loadSettings());
// The server render has no localStorage; hydration starts from the defaults, then switches to the saved settings.
const getServerSnapshot = () => DEFAULT_SETTINGS;

function update(next: ShareSettings) {
  current = next;
  saveSettings(next);
  for (const listener of listeners) listener();
}

/** Share settings, read from localStorage after hydration and saved on change. */
export function useShareSettings(): [ShareSettings, (next: ShareSettings) => void] {
  return [useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot), update];
}
