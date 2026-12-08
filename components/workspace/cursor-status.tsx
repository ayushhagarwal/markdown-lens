"use client";

import { useSyncExternalStore } from "react";

export type CursorPosition = { line: number; column: number };

/**
 * Holds the editor's cursor position outside React state, so a cursor move
 * re-renders only the status-bar label and never the workspace (which would
 * disturb CodeMirror's search panel while it selects matches).
 */
export function createCursorStore() {
  let position: CursorPosition = { line: 1, column: 1 };
  const listeners = new Set<() => void>();
  return {
    get: () => position,
    set(next: CursorPosition) {
      if (next.line === position.line && next.column === position.column) return;
      position = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type CursorStore = ReturnType<typeof createCursorStore>;

export function CursorStatus({ store, className }: { store: CursorStore; className?: string }) {
  const position = useSyncExternalStore(store.subscribe, store.get, store.get);
  return <span className={className}>Ln {position.line}, Col {position.column}</span>;
}
