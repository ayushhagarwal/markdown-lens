export type ConverterErrorCode =
  | "unsupported"
  | "too-large"
  | "invalid"
  | "encrypted"
  | "no-text"
  | "cancelled"
  | "archive-limit"
  | "resource-limit"
  | "ocr-required"
  | "ocr-unavailable"
  | "storage";

export class ConverterError extends Error {
  constructor(
    public readonly code: ConverterErrorCode,
    message: string,
    public readonly recoverable = false,
  ) {
    super(message);
    this.name = "ConverterError";
  }
}

export function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw cancelledError();
}

/**
 * Runs `work`, but rejects as cancelled as soon as `signal` aborts. For work that
 * cannot be interrupted, or that never settles once it is stopped.
 */
export async function abortable<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  throwIfAborted(signal);
  const running = work();
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(cancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([running, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

function cancelledError() {
  return new ConverterError("cancelled", "Conversion was cancelled.", true);
}
