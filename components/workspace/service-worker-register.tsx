"use client";

import { useEffect, useRef } from "react";
import { preloadMermaid } from "@/lib/mermaid-preload";

export function ServiceWorkerRegister({
  onUpdate,
  preload,
}: {
  onUpdate: (applyUpdate: () => void) => void;
  /** Loads parts of the editor that are not on screen yet, so they are cached for offline use too. */
  preload: () => Promise<void>;
}) {
  const onUpdateRef = useRef(onUpdate);
  const preloadRef = useRef(preload);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
    preloadRef.current = preload;
  }, [onUpdate, preload]);

  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;

    let registration: ServiceWorkerRegistration | null = null;
    let applyingUpdate = false;
    let disposed = false;

    const applyUpdate = () => {
      if (!registration?.waiting) return;
      applyingUpdate = true;
      registration.waiting.postMessage({ type: "SKIP_WAITING" });
    };
    const announceWaitingUpdate = () => {
      if (registration?.waiting && navigator.serviceWorker.controller) onUpdateRef.current(applyUpdate);
    };
    const handleControllerChange = () => {
      if (applyingUpdate) window.location.reload();
    };

    navigator.serviceWorker.addEventListener("controllerchange", handleControllerChange);
    void navigator.serviceWorker
      .register("/sw.js")
      .then(async (next) => {
        if (disposed) return;
        registration = next;
        announceWaitingUpdate();
        registration.addEventListener("updatefound", () => {
          // `registration.installing` is already null once the worker is installed, so keep a reference.
          const worker = registration?.installing;
          worker?.addEventListener("statechange", () => {
            if (worker.state === "installed") announceWaitingUpdate();
          });
        });
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
          await new Promise<void>((resolve) => {
            navigator.serviceWorker.addEventListener("controllerchange", () => resolve(), { once: true });
          });
        }
        if (!disposed) {
          await Promise.all([preloadMermaid().catch(() => undefined), preloadRef.current()]);
          const loadedAssets = performance
            .getEntriesByType("resource")
            .map((entry) => entry.name)
            .filter((url) => {
              const parsed = new URL(url);
              return parsed.origin === window.location.origin && parsed.pathname.startsWith("/_next/static/");
            });
          registration.active?.postMessage({ type: "CACHE_URLS", urls: loadedAssets });
        }
        if (navigator.onLine) void registration.update();
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      navigator.serviceWorker.removeEventListener("controllerchange", handleControllerChange);
    };
  }, []);

  return null;
}
