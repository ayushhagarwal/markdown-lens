import { ConverterError } from "@/lib/converters/error";
import { DEFAULT_OCR_LANGUAGE, ocrLanguageLabel, type OcrLanguage } from "@/lib/ocr-languages";

/**
 * Starts a local Tesseract worker for one language from this site's own files.
 * The language file is downloaded the first time it is used and then kept on the
 * device. `onProgress` gets 0 to 100.
 */
export async function createOcrWorker(
  onProgress: (percent: number) => void,
  language: OcrLanguage = DEFAULT_OCR_LANGUAGE,
) {
  const { createWorker } = await import("tesseract.js");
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
  const worker = createWorker(language, 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/core",
    langPath: "/tessdata",
    logger(message) {
      if (message.status === "recognizing text") onProgress(Math.round((message.progress ?? 0) * 100));
    },
    errorHandler: () => failLoading(),
  });
  return Promise.race([worker, loadingFailed]);
}
