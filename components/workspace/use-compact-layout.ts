"use client";

import { useSyncExternalStore } from "react";

const QUERY = "(max-width: 1023.98px)";

function subscribe(listener: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/** True where the workspace shows one pane at a time (below Tailwind's `lg`). */
export function useCompactLayout() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}
