import { ConverterError, throwIfAborted } from "@/lib/converters/error";
import {
  baseResult,
  extensionOf,
  titleFromFile,
} from "@/lib/converters/helpers";
import { extractBoundedZip } from "@/lib/converters/bounded-zip";
import {
  DEFAULT_CONVERSION_LIMITS,
  type ConversionContext,
  type ConversionOptions,
  type ConversionResult,
  type ConverterProgress,
  type LocalConverter,
  type SkippedFile,
} from "@/lib/converters/types";
import { copyBytes } from "@/lib/bytes";

export const converterCapabilities = [
  { label: "Markdown", extensions: "MD, MARKDOWN, TXT" },
  { label: "Documents", extensions: "PDF, DOCX, HTML, EPUB, IPYNB" },
  { label: "Office", extensions: "PPTX, XLSX" },
  { label: "Structured data", extensions: "CSV, TSV, JSON, XML" },
  { label: "Images", extensions: "PNG, JPG, WEBP, BMP + local OCR" },
  { label: "Archives", extensions: "ZIP (safe, bounded import)" },
] as const;

let convertersPromise: Promise<LocalConverter[]> | null = null;

async function converters() {
  convertersPromise ??= Promise.all([
    import("@/lib/converters/text-converters"),
    import("@/lib/converters/document-converters"),
    import("@/lib/converters/office-converters"),
    import("@/lib/converters/image-converter"),
    import("@/lib/converters/notebook-converter"),
  ]).then(([text, documents, office, image, notebook]) => [
    // First, because browsers may report .ipynb files as JSON.
    notebook.notebookConverter,
    ...text.textConverters,
    ...documents.documentConverters,
    ...office.officeConverters,
    image.imageConverter,
  ]);
  return convertersPromise;
}

export async function findConverter(file: File) {
  return (await converters()).find((converter) => converter.canConvert(file));
}

export async function convertLocalFile(
  file: File,
  options: ConversionOptions = {},
  input: { signal?: AbortSignal; onProgress?: (progress: ConverterProgress) => void } = {},
): Promise<ConversionResult> {
  const signal = input.signal ?? new AbortController().signal;
  const context: ConversionContext = {
    signal,
    onProgress: input.onProgress ?? (() => undefined),
    limits: DEFAULT_CONVERSION_LIMITS,
  };
  throwIfAborted(signal);
  if (extensionOf(file.name) === "zip" || file.type === "application/zip") {
    return convertArchive(file, options, context);
  }
  const converter = await findConverter(file);
  if (!converter) {
    throw new ConverterError(
      "unsupported",
      `“${file.name}” isn’t a file type Markdown Lens can open.`,
    );
  }
  const startedAt = performance.now();
  const result = await converter.convert(file, options, context);
  return {
    ...result,
    statistics: { ...result.statistics, durationMs: Math.round(performance.now() - startedAt) },
  };
}

const SYSTEM_FILE = /(?:^|\/)(?:\.[^/]*|Thumbs\.db|desktop\.ini)$/i;

async function convertArchive(file: File, options: ConversionOptions, context: ConversionContext) {
  context.onProgress({ stage: "archive", message: `Inspecting “${file.name}” safely…` });
  const { entries, expandedBytes } = await extractBoundedZip(
    file,
    context,
    (entry) => !entry.directory && !entry.name.startsWith("__MACOSX/"),
  );
  const paths = Object.keys(entries);
  const children: ConversionResult[] = [];
  const skipped: SkippedFile[] = [];
  for (let index = 0; index < paths.length; index += 1) {
    throwIfAborted(context.signal);
    const path = paths[index];
    if (extensionOf(path) === "zip") {
      skipped.push({ path, message: "It is a ZIP inside a ZIP." });
      continue;
    }
    context.onProgress({
      stage: "archive",
      current: index + 1,
      total: paths.length,
      message: `Converting archive entry ${index + 1} of ${paths.length}: ${path}`,
    });
    const nestedFile = new File([copyBytes(entries[path])], path, { type: guessMimeType(path) });
    const converter = await findConverter(nestedFile);
    if (!converter || converter.id === "legacy-office") {
      // Nobody put .DS_Store or Thumbs.db there on purpose, so leaving them out is not news.
      if (!SYSTEM_FILE.test(path)) skipped.push({ path, message: "It is not a supported format." });
      continue;
    }
    try {
      const child = await converter.convert(nestedFile, options, context);
      if (child.markdown.trim()) children.push(child);
      else skipped.push({ path, message: "It is empty." });
    } catch (error) {
      throwIfAborted(context.signal);
      skipped.push({ path, message: error instanceof Error ? error.message : "Conversion failed." });
    }
  }
  if (children.length === 0) throw new ConverterError("no-text", "This ZIP contains no supported readable documents.");
  return baseResult(file, {
    converterId: "archive",
    detectedFormat: "zip",
    title: titleFromFile(file),
    // Each file opens as its own document, from `children`.
    markdown: "",
    children,
    skipped,
    statistics: { entries: paths.length, converted: children.length, expandedBytes },
  });
}

/** Says which files of an archive were left out, in one line; empty when none were. */
export function describeSkippedFiles(archiveName: string, skipped: readonly SkippedFile[] = []) {
  if (skipped.length === 0) return "";
  if (skipped.length === 1) return `“${skipped[0].path}” in “${archiveName}” was not opened. ${skipped[0].message}`;
  const names = skipped.slice(0, 3).map(({ path }) => `“${path}”`).join(", ");
  const more = skipped.length > 3 ? ` and ${skipped.length - 3} more` : "";
  return `${skipped.length} files in “${archiveName}” were not opened: ${names}${more}.`;
}

function guessMimeType(path: string) {
  const extension = extensionOf(path);
  return extension === "md"
    ? "text/markdown"
    : extension === "html"
      ? "text/html"
      : extension === "json"
        ? "application/json"
        : extension === "csv"
          ? "text/csv"
          : "application/octet-stream";
}
