"use client";

import { useCallback, useRef, useState, type RefObject } from "react";
import type { ToastTone } from "@/components/workspace/toast";
import { ConverterError } from "@/lib/converters/error";
import { convertLocalFile, describeSkippedFiles } from "@/lib/converters/registry";
import type { ConversionResult, ConverterProgress } from "@/lib/converters/types";
import { readOcrLanguage } from "@/lib/ocr-languages";
import { addPendingImports } from "@/lib/pending-import";
import { addDocumentWithAssets } from "@/lib/workspace/db";
import { createDocumentRecord, createId, type DocumentRecord } from "@/lib/workspace/types";

export type ImportJob = {
  id: string;
  fileName: string;
  file: File;
  state: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress?: ConverterProgress;
  error?: string;
  /** What an archive left out, when the rest of it opened. */
  note?: string;
  /** Why it failed; decides whether Retry or the format guide is offered. */
  failure?: "unsupported" | "retryable" | "final";
};

/** Callbacks must be stable: `importFiles` keeps one identity across renders. */
type UseImportsOptions = {
  /** False until the workspace has loaded; files that arrive earlier wait. */
  readyRef: RefObject<boolean>;
  refreshDocuments: () => Promise<void>;
  /** Shows the last document a file produced, and what was left out of an archive. */
  openDocument: (document: DocumentRecord, note: string) => void;
  onConverted: (outcome: { warned: boolean }) => void;
  notify: (notice: { message: string; tone?: ToastTone }) => void;
};

/** Converts files into workspace documents one at a time, tracking a job for each. */
export function useImports({ readyRef, refreshDocuments, openDocument, onConverted, notify }: UseImportsOptions) {
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [ocrTarget, setOcrTarget] = useState<{ file: File; message: string } | null>(null);
  const abortControllers = useRef(new Map<string, AbortController>());
  const ocrResolution = useRef<((useOcr: boolean) => void) | null>(null);

  const importFiles = useCallback(async (files: File[]) => {
    if (!readyRef.current) {
      addPendingImports(files);
      return;
    }
    for (const file of files) {
      const id = createId();
      const controller = new AbortController();
      abortControllers.current.set(id, controller);
      setJobs((current) => [...current, { id, fileName: file.name, file, state: "queued" }]);
      try {
        if (controller.signal.aborted) throw new ConverterError("cancelled", "Conversion was cancelled.");
        const askForOcr = (message: string) => new Promise<boolean>((resolve) => {
          if (controller.signal.aborted) {
            resolve(false);
            return;
          }
          const onAbort = () => {
            ocrResolution.current = null;
            setOcrTarget(null);
            resolve(false);
          };
          controller.signal.addEventListener("abort", onAbort, { once: true });
          ocrResolution.current = (value) => {
            controller.signal.removeEventListener("abort", onAbort);
            resolve(value);
          };
          setOcrTarget({ file, message });
        });
        const isImage = file.type.startsWith("image/");
        const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
        // PDFs are read first; the converter asks for OCR only if it finds scanned pages.
        let useOcr: boolean | undefined = isImage
          ? await askForOcr(`Read the text in “${file.name}” with OCR? The image stays in this browser and is not uploaded.`)
          : isPdf ? undefined : false;
        if (controller.signal.aborted) throw new ConverterError("cancelled", "Conversion was cancelled.");
        setJobs((current) => current.map((job) => (job.id === id ? { ...job, state: "running" } : job)));
        const convert = () => convertLocalFile(
          file,
          // The OCR prompt saves the chosen language before it answers.
          { ocr: useOcr, ocrLanguage: readOcrLanguage() },
          {
            signal: controller.signal,
            onProgress(progress) {
              setJobs((current) => current.map((job) => (job.id === id ? { ...job, progress } : job)));
            },
          },
        );
        let result: ConversionResult;
        try {
          result = await convert();
        } catch (error) {
          if (!(error instanceof ConverterError && error.code === "ocr-required")) throw error;
          setJobs((current) => current.map((job) => (job.id === id ? { ...job, state: "queued", progress: undefined } : job)));
          useOcr = await askForOcr(
            `${error.message} Read “${file.name}” with OCR? The PDF stays in this browser and is not uploaded. OCR takes a few seconds per page.`,
          );
          if (controller.signal.aborted) throw new ConverterError("cancelled", "Conversion was cancelled.");
          setJobs((current) => current.map((job) => (job.id === id ? { ...job, state: "running" } : job)));
          result = await convert();
        }
        const results = result.children?.length ? result.children : [result];
        let lastDocument: DocumentRecord | null = null;
        for (const converted of results) lastDocument = await persistConversion(converted);
        await refreshDocuments();
        const note = describeSkippedFiles(file.name, result.skipped);
        if (lastDocument) openDocument(lastDocument, note);
        setJobs((current) => current.map((job) => (job.id === id ? { ...job, state: "completed", note } : job)));
        onConverted({ warned: Boolean(note) || results.some((converted) => converted.warnings.length > 0) });
      } catch (error) {
        const cancelled = error instanceof ConverterError && error.code === "cancelled";
        setJobs((current) =>
          current.map((job) =>
            job.id === id
              ? {
                  ...job,
                  state: cancelled ? "cancelled" : "failed",
                  error: error instanceof Error ? error.message : "Conversion failed.",
                  failure: importFailureKind(error),
                }
              : job,
          ),
        );
        if (!cancelled) {
          // The job list sits in the Documents panel, which may be closed or off screen on mobile.
          const reason = error instanceof Error ? error.message : "Conversion failed.";
          notify({ message: reason.includes(file.name) ? reason : `Couldn’t open “${file.name}”. ${reason}`, tone: "error" });
        }
      } finally {
        abortControllers.current.delete(id);
      }
    }
  }, [notify, onConverted, openDocument, readyRef, refreshDocuments]);

  // Stable, so the open prompt keeps focus where it is while the app re-renders.
  const answerOcr = useCallback((useOcr: boolean) => {
    ocrResolution.current?.(useOcr);
    ocrResolution.current = null;
    setOcrTarget(null);
  }, []);

  function cancelJob(id: string) {
    abortControllers.current.get(id)?.abort();
  }

  function clearFinishedJobs() {
    setJobs((current) => current.filter((job) => job.state === "running" || job.state === "queued"));
  }

  return { jobs, ocrTarget, importFiles, answerOcr, cancelJob, clearFinishedJobs };
}

/** Saves one conversion as a new workspace document, with its images. */
export async function persistConversion(result: ConversionResult) {
  const duration = Number(result.statistics.durationMs ?? 0);
  const completedAt = Date.now();
  const document = createDocumentRecord({
    title: result.title,
    markdown: result.markdown,
    source: result.source,
    conversion: {
      converterId: result.converterId,
      startedAt: completedAt - duration,
      completedAt,
      warnings: result.warnings,
      omitted: result.omitted,
      statistics: result.statistics,
      usedOcr: result.usedOcr,
    },
  });
  const assets = result.assets.map((asset) => ({ ...asset, id: createId(), documentId: document.id }));
  document.assetIds = assets.map((asset) => asset.id);
  await addDocumentWithAssets(document, assets);
  return document;
}

/**
 * Retry is offered only when trying again could work: unexpected errors, storage
 * failures and OCR files that did not download. A file that is unsupported, corrupt, empty, encrypted or
 * over a limit fails the same way every time.
 */
function importFailureKind(error: unknown): ImportJob["failure"] {
  if (!(error instanceof ConverterError)) return "retryable";
  if (error.code === "unsupported") return "unsupported";
  if (error.code === "storage" || error.code === "ocr-unavailable") return "retryable";
  return "final";
}
