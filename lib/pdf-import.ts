import {
  convertPdfPagesToMarkdownWithStats,
  type PdfPageInput,
  type PdfTextSpan,
} from "@/lib/pdf-to-markdown";
import {
  DEFAULT_CONVERSION_LIMITS,
  type ConversionLimits,
} from "@/lib/converters/types";
import { ConverterError, throwIfAborted } from "@/lib/converters/error";
import { createPdfOcrEngine, hasTextLayer, type PdfOcrEngine } from "@/lib/pdf-ocr";
import { ocrLanguageLabel, type OcrLanguage } from "@/lib/ocr-languages";
import { yieldToBrowser } from "@/lib/yield-to-browser";

const PDF_SIZE_LIMIT_BYTES = 100 * 1024 * 1024;

export type PdfImportProgress = {
  currentPage: number;
  totalPages: number;
  /** Set while a scanned page is read with OCR: the page's progress from 0 to 100. */
  ocrPercent?: number;
  /** Set while the OCR engine loads. */
  loadingOcr?: boolean;
};

export type PdfImportOptions = {
  /**
   * true reads pages without a text layer with local OCR. false skips them.
   * Left out, a PDF with such pages stops with an "ocr-required" error so the
   * person can choose.
   */
  ocr?: boolean;
  /** Language OCR reads; English when left out. */
  ocrLanguage?: OcrLanguage;
};

/** A page is low confidence when Tesseract's mean word confidence is below this. */
export const LOW_OCR_CONFIDENCE = 70;

export class PdfImportError extends Error {
  code: "too-large" | "password" | "invalid" | "no-text" | "ocr-required" | "resource-limit" | "unknown";

  constructor(code: PdfImportError["code"], message: string) {
    super(message);
    this.name = "PdfImportError";
    this.code = code;
  }
}

export async function importPdfAsMarkdown(
  file: File,
  onProgress: (progress: PdfImportProgress) => void,
  limits: ConversionLimits = DEFAULT_CONVERSION_LIMITS,
  signal: AbortSignal = new AbortController().signal,
  options: PdfImportOptions = {},
) {
  if (file.size > PDF_SIZE_LIMIT_BYTES) {
    throw new PdfImportError("too-large", "PDF files must be 100 MB or smaller.");
  }

  try {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();

    const bytes = new Uint8Array(await file.arrayBuffer());
    const loadingTask = pdfjs.getDocument({ data: bytes });
    let ocrEngine: PdfOcrEngine | null = null;

    try {
      const document = await loadingTask.promise;
      if (document.numPages > limits.maxPdfPages) {
        throw new PdfImportError(
          "resource-limit",
          `This PDF has more than ${limits.maxPdfPages.toLocaleString()} pages.`,
        );
      }
      const metadata = await document.getMetadata().catch(() => null);
      const metadataTitle =
        metadata?.info && "Title" in metadata.info && typeof metadata.info.Title === "string"
          ? metadata.info.Title
          : "";
      const usefulMetadataTitle = /^(?:untitled|document)$/i.test(metadataTitle.trim())
        ? ""
        : metadataTitle.trim();
      const title = usefulMetadataTitle || file.name.replace(/\.pdf$/i, "") || "Imported PDF";
      const pages: PdfPageInput[] = [];
      const scannedPages: number[] = [];
      const ocrConfidence = new Map<number, number>();
      const ocrPages: Array<{ pageNumber: number; confidence: number }> = [];
      let totalTextItems = 0;
      let totalAnnotations = 0;
      let totalExtractedCharacters = 0;

      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        throwIfAborted(signal);
        onProgress({ currentPage: pageNumber, totalPages: document.numPages });
        const page = await document.getPage(pageNumber);
        try {
          const viewport = page.getViewport({ scale: 1 });
          const [textContent, annotations] = await Promise.all([
            page.getTextContent(),
            page.getAnnotations({ intent: "display" }),
          ]);
          if (textContent.items.length > limits.maxPdfItemsPerPage) {
            throw new PdfImportError(
              "resource-limit",
              `PDF page ${pageNumber} contains too many text items.`,
            );
          }
          totalTextItems += textContent.items.length;
          totalAnnotations += annotations.length;
          if (
            totalTextItems > limits.maxPdfTextItems ||
            totalAnnotations > limits.maxPdfAnnotations
          ) {
            throw new PdfImportError(
              "resource-limit",
              "This PDF contains too many text items or link annotations.",
            );
          }

          const spans: PdfTextSpan[] = [];
          for (const item of textContent.items) {
            if (!("str" in item) || item.str.trim().length === 0) continue;
            totalExtractedCharacters += item.str.length;
            if (totalExtractedCharacters > limits.maxPdfExtractedCharacters) {
              throw new PdfImportError(
                "resource-limit",
                "This PDF contains too much extracted text.",
              );
            }
            const fontSize = Math.hypot(item.transform[2], item.transform[3]);
            spans.push({
              text: item.str,
              x: item.transform[4],
              y: item.transform[5],
              width: item.width,
              height: item.height,
              fontSize: fontSize || item.height || 12,
              fontName: `${item.fontName} ${textContent.styles[item.fontName]?.fontFamily ?? ""}`,
            });
          }
          if (!hasTextLayer(spans)) {
            scannedPages.push(pageNumber);
            if (options.ocr) {
              if (!ocrEngine) {
                onProgress({ currentPage: pageNumber, totalPages: document.numPages, loadingOcr: true });
                ocrEngine = await createPdfOcrEngine(signal, options.ocrLanguage);
              }
              onProgress({ currentPage: pageNumber, totalPages: document.numPages, ocrPercent: 0 });
              const recognized = await ocrEngine.recognizePage(page, (ocrPercent) => {
                onProgress({ currentPage: pageNumber, totalPages: document.numPages, ocrPercent });
              }).catch((error: unknown) => {
                throwIfAborted(signal);
                throw error;
              });
              throwIfAborted(signal);
              totalExtractedCharacters += recognized.spans.reduce((total, span) => total + span.text.length, 0);
              if (totalExtractedCharacters > limits.maxPdfExtractedCharacters) {
                throw new PdfImportError("resource-limit", "OCR produced too much text to open safely.");
              }
              spans.splice(0, spans.length, ...recognized.spans);
              if (recognized.words > 0) {
                ocrPages.push({ pageNumber, confidence: recognized.confidence });
                ocrConfidence.set(pageNumber, recognized.confidence);
              }
            }
          }
          const links = annotations.flatMap((annotation) => {
            if ("url" in annotation && typeof annotation.url === "string") {
              return [annotation.url];
            }
            return [];
          });

          pages.push({
            pageNumber,
            width: viewport.width,
            height: viewport.height,
            spans,
            links,
            ocrConfidence: ocrConfidence.get(pageNumber),
          });
        } finally {
          page.cleanup();
        }
        await yieldToBrowser();
      }

      if (options.ocr === undefined && scannedPages.length > 0) {
        throw new PdfImportError("ocr-required", scannedPageSummary(scannedPages, document.numPages));
      }

      try {
        const { markdown, tables } = convertPdfPagesToMarkdownWithStats({
          title,
          pages,
          limits: {
            maxPages: limits.maxPdfPages,
            maxTextItems: limits.maxPdfTextItems,
            maxExtractedCharacters: limits.maxPdfExtractedCharacters,
            maxOutputCharacters: limits.maxGeneratedMarkdownChars,
          },
        });
        if (markdown.length > limits.maxGeneratedMarkdownChars) {
          throw new PdfImportError(
            "resource-limit",
            "This PDF would generate more Markdown than can be opened safely.",
          );
        }
        return {
          markdown,
          title,
          pageCount: pages.length,
          tables,
          scannedPages,
          ocrPages,
          /** Scanned pages that were not read: OCR was declined or found no words. */
          unreadPages: scannedPages.filter((pageNumber) => !ocrPages.some((ocrPage) => ocrPage.pageNumber === pageNumber)),
        };
      } catch (error) {
        if (error instanceof Error && error.name === "NoExtractablePdfTextError") {
          throw new PdfImportError(
            "no-text",
            options.ocr
              ? `OCR did not find readable ${ocrLanguageLabel(options.ocrLanguage)} text in this PDF.`
              : "This PDF has no extractable text. Open it again and choose Run OCR to read its scanned pages.",
          );
        }
        throw error;
      }
    } finally {
      // Stops the OCR worker when a page fails or the job is cancelled.
      await ocrEngine?.terminate();
      await loadingTask.destroy().catch(() => undefined);
    }
  } catch (error) {
    if (error instanceof ConverterError) throw error;
    if (error instanceof PdfImportError) throw error;
    if (error instanceof Error && /password/i.test(`${error.name} ${error.message}`)) {
      throw new PdfImportError(
        "password",
        "This PDF is password-protected. Remove the password and try again.",
      );
    }
    if (
      error instanceof Error &&
      /invalid|malformed|format/i.test(`${error.name} ${error.message}`)
    ) {
      throw new PdfImportError(
        "invalid",
        "This PDF could not be read. It may be invalid or corrupt.",
      );
    }
    throw new PdfImportError("unknown", "Could not convert this PDF. Please try another file.");
  }
}

/** "3 of 12 pages are scanned images with no text layer." */
export function scannedPageSummary(scannedPages: number[], totalPages: number) {
  if (scannedPages.length === totalPages) {
    return totalPages === 1
      ? "This PDF is a scanned image with no text layer."
      : `All ${totalPages} pages of this PDF are scanned images with no text layer.`;
  }
  return `${formatPageList(scannedPages)} ${scannedPages.length === 1 ? "is a scanned image" : "are scanned images"} with no text layer.`;
}

/** "Page 4", "Pages 2, 5 and 9", "Pages 1–3 and 7". */
export function formatPageList(pageNumbers: number[]) {
  const sorted = [...new Set(pageNumbers)].sort((left, right) => left - right);
  const ranges: string[] = [];
  for (let index = 0; index < sorted.length; ) {
    let end = index;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1;
    if (end - index >= 2) ranges.push(`${sorted[index]}–${sorted[end]}`);
    else ranges.push(...sorted.slice(index, end + 1).map(String));
    index = end + 1;
  }
  const joined = ranges.length > 1 ? `${ranges.slice(0, -1).join(", ")} and ${ranges.at(-1)}` : ranges[0] ?? "";
  return `${sorted.length === 1 ? "Page" : "Pages"} ${joined}`;
}
