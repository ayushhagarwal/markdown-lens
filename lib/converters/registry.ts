import { ConverterError, throwIfAborted } from "@/lib/converters/error";
import {
  assertGeneratedMarkdown,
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

async function convertArchive(file: File, options: ConversionOptions, context: ConversionContext) {
  context.onProgress({ stage: "archive", message: `Inspecting “${file.name}” safely…` });
  const { entries, expandedBytes } = await extractBoundedZip(
    file,
    context,
    (entry) => !entry.directory && !entry.name.startsWith("__MACOSX/"),
  );
  const paths = Object.keys(entries);
  const children: ConversionResult[] = [];
  const warnings: string[] = [];
  for (let index = 0; index < paths.length; index += 1) {
    throwIfAborted(context.signal);
    const path = paths[index];
    if (extensionOf(path) === "zip") {
      warnings.push(`Nested archive skipped: ${path}`);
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
      warnings.push(`Unsupported archive entry skipped: ${path}`);
      continue;
    }
    try {
      const child = await converter.convert(nestedFile, options, context);
      if (child.markdown.trim()) children.push(child);
      else warnings.push(`Empty file skipped: ${path}`);
    } catch (error) {
      throwIfAborted(context.signal);
      warnings.push(`${path}: ${error instanceof Error ? error.message : "conversion failed"}`);
    }
  }
  if (children.length === 0) throw new ConverterError("no-text", "This ZIP contains no supported readable documents.");
  const title = titleFromFile(file);
  const markdown = `# ${title}\n\n${children.map((child) => child.markdown).join("\n\n---\n\n")}`;
  assertGeneratedMarkdown(markdown, context, "ZIP archive");
  return baseResult(file, {
    converterId: "archive",
    detectedFormat: "zip",
    title,
    markdown,
    children,
    warnings,
    statistics: { entries: paths.length, converted: children.length, expandedBytes },
  });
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
