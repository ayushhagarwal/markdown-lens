"use client";

import { useCallback, useDeferredValue, useEffect, useRef, useState } from "react";

/** Below this the preview follows every key press. */
const LIVE_PREVIEW_CHARACTERS = 20_000;
const MAX_PREVIEW_DELAY_MS = 1_500;

/** How long to wait for a pause in typing before the preview of a text this long is rebuilt. */
function previewDelay(characters: number) {
  if (characters < LIVE_PREVIEW_CHARACTERS) return 0;
  return Math.min(MAX_PREVIEW_DELAY_MS, Math.max(150, characters / 400));
}

/**
 * The text the preview, outline and counts show. In long documents it follows a pause in typing,
 * because parsing them on every key press would hold up the next one. `whenShown` waits until
 * the preview shows the latest text, for exports that read it.
 */
export function usePreviewMarkdown(markdown: string, session: number) {
  const [settled, setSettled] = useState({ markdown, session });
  const delay = previewDelay(markdown.length);
  // Another document shows at once.
  const waiting = delay > 0 && settled.session === session;
  const shown = useDeferredValue(waiting ? settled.markdown : markdown);

  useEffect(() => {
    if (settled.markdown === markdown && settled.session === session) return;
    const timer = window.setTimeout(() => setSettled({ markdown, session }), settled.session === session ? delay : 0);
    return () => window.clearTimeout(timer);
  }, [delay, markdown, session, settled]);

  const latest = useRef({ markdown, session, shown });
  useEffect(() => {
    latest.current = { markdown, session, shown };
  });
  const whenShown = useCallback(async () => {
    if (latest.current.shown === latest.current.markdown) return;
    setSettled({ markdown: latest.current.markdown, session: latest.current.session });
    const deadline = Date.now() + 10_000;
    while (latest.current.shown !== latest.current.markdown && Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 30));
    }
  }, []);

  return { previewMarkdown: shown, whenShown };
}
