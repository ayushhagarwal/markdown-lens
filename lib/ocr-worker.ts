import type { Worker } from "tesseract.js";
import { abortable, ConverterError, throwIfAborted } from "@/lib/converters/error";
import { DEFAULT_OCR_LANGUAGE, ocrLanguageLabel, type OcrLanguage } from "@/lib/ocr-languages";

export type OcrWorker = Pick<Worker, "setParameters" | "recognize" | "terminate">;

/**
 * Starts a local Tesseract worker for one language from this site's own files.
 * The language file is downloaded the first time it is used and then kept on the
 * device. `onProgress` gets 0 to 100. Aborting `signal` stops the worker, also while
 * it is still starting, and rejects whatever is waiting for it as cancelled.
 */
export async function createOcrWorker(
  onProgress: (percent: number) => void,
  signal: AbortSignal,
  language: OcrLanguage = DEFAULT_OCR_LANGUAGE,
): Promise<OcrWorker> {
  const { createWorker } = await abortable(signal, () => import("tesseract.js"));
  // When a language file cannot be loaded, createWorker's promise never settles;
  // the error handler is the only signal.
  let failLoading: () => void = () => undefined;
  const loadingFailed = new Promise<never>((_, reject) => {
    failLoading = () =>
      reject(
        new ConverterError(
          "ocr-unavailable",
          `The ${ocrLanguageLabel(language)} OCR files could not be loaded. Check your connection and try again.`,
          true,
        ),
      );
  });
  loadingFailed.catch(() => undefined);
  const starting = createWorker(language, 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/core",
    langPath: "/tessdata",
    logger(message) {
      if (message.status === "recognizing text") onProgress(Math.round((message.progress ?? 0) * 100));
    },
    errorHandler: () => failLoading(),
  });
  let worker: Worker;
  try {
    worker = await abortable(signal, () => Promise.race([starting, loadingFailed]));
    throwIfAborted(signal);
  } catch (error) {
    // There is nothing to terminate until it has started.
    void starting.then((late) => late.terminate()).catch(() => undefined);
    throw error;
  }

  const terminate: OcrWorker["terminate"] = async (jobId) => {
    signal.removeEventListener("abort", stop);
    return worker.terminate(jobId);
  };
  // Tesseract cannot interrupt a page, and its promises never settle once the worker is
  // terminated, so every call also races the signal.
  const stop = () => void terminate().catch(() => undefined);
  signal.addEventListener("abort", stop, { once: true });
  return {
    setParameters: (...args) => abortable(signal, () => worker.setParameters(...args)),
    recognize: (...args) => abortable(signal, () => worker.recognize(...args)),
    terminate,
  };
}
