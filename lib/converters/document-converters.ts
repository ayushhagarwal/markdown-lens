import type { LocalConverter } from "@/lib/converters/types";
import { ConverterError } from "@/lib/converters/error";
import { assertFileAllowed, baseResult, matchesFile } from "@/lib/converters/helpers";
import { ocrLanguageLabel } from "@/lib/ocr-languages";

const pdfConverter: LocalConverter = {
  id: "pdf",
  label: "PDF document",
  extensions: ["pdf"],
  mimeTypes: ["application/pdf"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, options, context) {
    assertFileAllowed(file, context);
    const { importPdfAsMarkdown, PdfImportError, formatPageList, LOW_OCR_CONFIDENCE } = await import("@/lib/pdf-import");
    const language = ocrLanguageLabel(options.ocrLanguage);
    try {
      const result = await importPdfAsMarkdown(
        file,
        ({ currentPage, totalPages, ocrPercent, loadingOcr }) => {
          if (loadingOcr) {
            context.onProgress({ stage: "ocr", message: `Loading local ${language} OCR…` });
          } else if (ocrPercent !== undefined) {
            context.onProgress({
              stage: "ocr",
              current: currentPage,
              total: totalPages,
              message: `Reading scanned page ${currentPage} of ${totalPages} with OCR… ${ocrPercent}%`,
            });
          } else {
            context.onProgress({
              stage: "pages",
              current: currentPage,
              total: totalPages,
              message: `Converting page ${currentPage} of ${totalPages}…`,
            });
          }
        },
        context.limits,
        context.signal,
        { ocr: options.ocr, ocrLanguage: options.ocrLanguage },
      );
      const warnings: string[] = [];
      if (result.tables > 0) {
        warnings.push(
          `${result.tables === 1 ? "1 table was" : `${result.tables} tables were`} rebuilt from the page layout. Check ${result.tables === 1 ? "it" : "them"} against the original PDF.`,
        );
      }
      const lowConfidence = result.ocrPages.filter((page) => page.confidence < LOW_OCR_CONFIDENCE);
      if (lowConfidence.length > 0) {
        warnings.push(
          `${formatPageList(lowConfidence.map((page) => page.pageNumber))} had low OCR confidence (below ${LOW_OCR_CONFIDENCE}%). Check names, numbers and tables against the original. If the text is not in ${language}, open the PDF again and choose its language.`,
        );
      }
      if (result.unreadPages.length > 0) {
        warnings.push(
          options.ocr
            ? `OCR found no readable ${language} text on ${formatPageList(result.unreadPages).toLowerCase()}.`
            : `${formatPageList(result.unreadPages)} ${result.unreadPages.length === 1 ? "is a scanned image" : "are scanned images"} and ${result.unreadPages.length === 1 ? "was" : "were"} left empty. Open the PDF again and choose Run OCR to read ${result.unreadPages.length === 1 ? "it" : "them"}.`,
        );
      }
      const statistics: Record<string, number | string> = { pages: result.pageCount, tables: result.tables };
      if (result.ocrPages.length > 0) {
        statistics.ocrLanguage = language;
        statistics.ocrPages = result.ocrPages.length;
        statistics.ocrConfidence = `${Math.round(
          result.ocrPages.reduce((total, page) => total + page.confidence, 0) / result.ocrPages.length,
        )}%`;
      }
      return baseResult(file, {
        converterId: this.id,
        detectedFormat: "pdf",
        title: result.title,
        markdown: result.markdown,
        warnings,
        statistics,
        usedOcr: result.ocrPages.length > 0,
      });
    } catch (error) {
      if (error instanceof PdfImportError && (error.code === "no-text" || error.code === "ocr-required")) {
        throw new ConverterError(error.code === "no-text" ? "no-text" : "ocr-required", error.message, true);
      }
      throw error;
    }
  },
};

const wordConverter: LocalConverter = {
  id: "word",
  label: "Word document",
  extensions: ["docx"],
  mimeTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    const { importWordAsMarkdown } = await import("@/lib/word-import");
    const result = await importWordAsMarkdown(
      file,
      ({ stage }) => {
        context.onProgress({ stage, message: `${stage[0].toUpperCase()}${stage.slice(1)} “${file.name}”…` });
      },
      context.limits,
      context.signal,
    );
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: "docx",
      title: result.title,
      markdown: result.markdown,
      assets: result.assets,
      warnings: [
        ...result.warnings,
        ...(result.imageCount ? [`${result.imageCount} embedded image${result.imageCount === 1 ? " was" : "s were"} extracted as local document assets.`] : []),
      ],
      statistics: { images: result.imageCount, ...(result.equationCount ? { equations: result.equationCount } : {}) },
    });
  },
};

const legacyOfficeConverter: LocalConverter = {
  id: "legacy-office",
  label: "Legacy Office document",
  extensions: ["doc", "ppt", "xls"],
  mimeTypes: ["application/msword", "application/vnd.ms-powerpoint", "application/vnd.ms-excel"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file) {
    throw new ConverterError(
      "unsupported",
      `“${file.name}” uses a legacy binary Office format. Save or export it as DOCX, PPTX, or XLSX, then open it again.`,
    );
  },
};

export const documentConverters = [pdfConverter, wordConverter, legacyOfficeConverter];
