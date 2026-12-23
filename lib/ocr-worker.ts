/** Starts a local English Tesseract worker from this site's own files. `onProgress` gets 0 to 100. */
export async function createOcrWorker(onProgress: (percent: number) => void) {
  const { createWorker } = await import("tesseract.js");
  return createWorker("eng", 1, {
    workerPath: "/tesseract/worker.min.js",
    corePath: "/tesseract/core",
    langPath: "/tessdata",
    logger(message) {
      if (message.status === "recognizing text") onProgress(Math.round((message.progress ?? 0) * 100));
    },
  });
}
