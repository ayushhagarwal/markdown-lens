import type { PDFPageProxy } from "pdfjs-dist";
import type { PdfTextSpan } from "@/lib/pdf-to-markdown";
import type { OcrLanguage } from "@/lib/ocr-languages";
import { abortable } from "@/lib/converters/error";
import { createOcrWorker } from "@/lib/ocr-worker";

/** Pages with fewer visible characters than this are treated as scanned images. */
const MIN_TEXT_LAYER_CHARACTERS = 20;
/** About 300 DPI, which is what Tesseract is tuned for. */
const TARGET_OCR_SCALE = 300 / 72;
const MAX_OCR_CANVAS_PIXELS = 10_000_000;

type OcrBbox = { x0: number; y0: number; x1: number; y1: number };

export type OcrWordInput = { text: string; confidence: number; bbox: OcrBbox };

export type OcrLineInput = {
  /** The line as Tesseract spaces it. */
  text?: string;
  words: OcrWordInput[];
  bbox: OcrBbox;
  baseline?: { y0: number; y1: number };
  rowAttributes?: { rowHeight: number };
};

export type OcrPageResult = {
  spans: PdfTextSpan[];
  /** Mean word confidence from 0 to 100. */
  confidence: number;
  words: number;
};

function visibleCharacterCount(spans: Pick<PdfTextSpan, "text">[]) {
  return spans.reduce((total, span) => total + span.text.replace(/\s/g, "").length, 0);
}

export function hasTextLayer(spans: Pick<PdfTextSpan, "text">[]) {
  return visibleCharacterCount(spans) >= MIN_TEXT_LAYER_CHARACTERS;
}

/** Picks a render scale near 300 DPI that keeps the canvas within the pixel budget. */
export function ocrRenderScale(width: number, height: number, maxPixels = MAX_OCR_CANVAS_PIXELS) {
  const area = Math.max(1, width * height);
  return Math.max(1, Math.min(TARGET_OCR_SCALE, Math.sqrt(maxPixels / area)));
}

/**
 * Turns Tesseract lines (canvas pixels, origin top left) into PDF text spans
 * (PDF points, origin bottom left), one span per word, so the PDF layout code
 * can rebuild lines, paragraphs and table columns from their positions. Korean,
 * Chinese and Japanese words come back in pieces; pieces the line text does not
 * separate with a space become one span.
 */
export function ocrLinesToSpans(lines: OcrLineInput[], scale: number, canvasHeight: number) {
  const spans: PdfTextSpan[] = [];
  let confidenceTotal = 0;
  let words = 0;
  for (const line of lines) {
    const lineHeight = line.rowAttributes?.rowHeight || line.bbox.y1 - line.bbox.y0;
    const baseline = line.baseline ? (line.baseline.y0 + line.baseline.y1) / 2 : line.bbox.y1;
    const fontSize = Math.round((lineHeight / scale) * 2) / 2 || 12;
    let cursor = 0;
    let lineSpan: PdfTextSpan | undefined;
    for (const word of line.words) {
      const text = word.text.trim();
      if (!text) continue;
      const position = line.text?.indexOf(text, cursor) ?? -1;
      const continues = position >= 0 && position === cursor;
      if (position >= 0) cursor = position + text.length;
      // Tesseract reads specks and rules as low-confidence punctuation.
      if (word.confidence < 25 && !/[\p{L}\p{N}]/u.test(text)) continue;
      confidenceTotal += word.confidence;
      words += 1;
      if (continues && lineSpan) {
        lineSpan.text += text;
        lineSpan.width = Math.max(lineSpan.width, word.bbox.x1 / scale - lineSpan.x);
        continue;
      }
      lineSpan = {
        text,
        x: word.bbox.x0 / scale,
        y: (canvasHeight - baseline) / scale,
        width: Math.max(1, (word.bbox.x1 - word.bbox.x0) / scale),
        height: fontSize,
        fontSize,
      };
      spans.push(lineSpan);
    }
  }
  return { spans, confidence: words ? Math.round(confidenceTotal / words) : 0, words };
}

export type PdfOcrEngine = {
  recognizePage(page: PDFPageProxy, onProgress: (percent: number) => void): Promise<OcrPageResult>;
  terminate(): Promise<void>;
};

/** Starts one local Tesseract worker that is reused for every scanned page. Aborting `signal` stops it. */
export async function createPdfOcrEngine(signal: AbortSignal, language?: OcrLanguage): Promise<PdfOcrEngine> {
  let reportProgress: (percent: number) => void = () => undefined;
  const worker = await createOcrWorker((percent) => reportProgress(percent), signal, language);
  await worker.setParameters({ user_defined_dpi: "300", preserve_interword_spaces: "1" });

  return {
    async recognizePage(page, onProgress) {
      const base = page.getViewport({ scale: 1 });
      const scale = ocrRenderScale(base.width, base.height);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("This browser could not prepare a canvas for OCR.");
      try {
        const rendering = page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" });
        const stopRendering = () => rendering.cancel();
        signal.addEventListener("abort", stopRendering, { once: true });
        try {
          await abortable(signal, () => rendering.promise);
        } finally {
          signal.removeEventListener("abort", stopRendering);
        }
        reportProgress = onProgress;
        const result = await worker.recognize(canvas, {}, { blocks: true, text: false });
        const lines = (result.data.blocks ?? []).flatMap((block) =>
          block.paragraphs.flatMap((paragraph) => paragraph.lines),
        );
        return ocrLinesToSpans(lines, scale, canvas.height);
      } finally {
        reportProgress = () => undefined;
        // Release the bitmap now rather than whenever the canvas is collected.
        canvas.width = 0;
        canvas.height = 0;
      }
    },
    terminate: async () => {
      await worker.terminate().catch(() => undefined);
    },
  };
}
