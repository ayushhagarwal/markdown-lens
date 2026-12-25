"use client";

import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";

/**
 * A component whose code downloads when it is first shown. `next/dynamic` throws while rendering
 * when that download fails (offline, or files from before an update), which replaces the whole
 * page. This reports the failure instead, and tries again the next time it is shown.
 */
export function lazyComponent<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  { loading = null, failed = null }: { loading?: ReactNode; failed?: ReactNode } = {},
) {
  let loaded: ComponentType<Props> | null = null;
  const preload = async () => {
    loaded ??= await load();
    return loaded;
  };

  function LazyComponent({ onLoadError, ...props }: Props & { onLoadError?: () => void }) {
    const [Component, setComponent] = useState<ComponentType<Props> | null>(() => loaded);
    const [error, setError] = useState(false);
    const onLoadErrorRef = useRef(onLoadError);
    useEffect(() => {
      onLoadErrorRef.current = onLoadError;
    });
    useEffect(() => {
      let cancelled = false;
      preload().then(
        (component) => {
          if (!cancelled) setComponent(() => component);
        },
        () => {
          if (cancelled) return;
          setError(true);
          onLoadErrorRef.current?.();
        },
      );
      return () => {
        cancelled = true;
      };
    }, []);
    if (Component) return <Component {...(props as unknown as Props)} />;
    return error ? failed : loading;
  }

  return Object.assign(LazyComponent, { preload });
}
