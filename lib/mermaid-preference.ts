"use client";

import { useSyncExternalStore } from "react";

const MERMAID_AUTO_KEY = "markdown-lens:render-diagrams";
const mermaidAutoListeners = new Set<() => void>();

/** Whether the user chose to render Mermaid diagrams without a click each time. Off by default. */
export function readMermaidAutoRender() {
  try {
    return window.localStorage.getItem(MERMAID_AUTO_KEY) === "1";
  } catch {
    return false;
  }
}

export function setMermaidAutoRender(enabled: boolean) {
  try {
    if (enabled) window.localStorage.setItem(MERMAID_AUTO_KEY, "1");
    else window.localStorage.removeItem(MERMAID_AUTO_KEY);
  } catch {
    // Without storage the choice lasts until the page reloads.
  }
  mermaidAutoListeners.forEach((listener) => listener());
}

export function useMermaidAutoRender() {
  return useSyncExternalStore(
    (listener) => {
      mermaidAutoListeners.add(listener);
      return () => {
        mermaidAutoListeners.delete(listener);
      };
    },
    readMermaidAutoRender,
    () => false,
  );
}
