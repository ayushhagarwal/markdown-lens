import { isSafeImageAssetMimeType, normalizeMimeType } from "@/lib/asset-mime";
import { readTextFile } from "@/lib/converters/decode-text";
import { ConverterError, throwIfAborted } from "@/lib/converters/error";
import {
  assertFileAllowed,
  assertGeneratedMarkdown,
  assertNonEmpty,
  baseResult,
  escapeMarkdownText,
  fencedCodeBlock,
  markdownHeading,
  matchesFile,
  safeAssetFileName,
  titleFromFile,
} from "@/lib/converters/helpers";
import { htmlToMarkdown } from "@/lib/converters/text-converters";
import type { ConversionContext, ConversionResult, LocalConverter } from "@/lib/converters/types";

type JsonObject = Record<string, unknown>;

/** Longer text outputs are cut, so one training log cannot make a notebook too large to open. */
const MAX_OUTPUT_CHARACTERS = 50_000;
const MAX_HTML_OUTPUT_CHARACTERS = 1024 * 1024;
/** Far wider than any readable table; stops a forged span from filling memory. */
const MAX_CELL_SPAN = 200;

/** Cell magics that switch the language of the whole cell. */
const MAGIC_LANGUAGES: Record<string, string> = {
  bash: "bash",
  sh: "bash",
  html: "html",
  javascript: "javascript",
  js: "javascript",
  latex: "latex",
  markdown: "markdown",
  perl: "perl",
  r: "r",
  ruby: "ruby",
  sql: "sql",
  svg: "xml",
};

export const notebookConverter: LocalConverter = {
  id: "notebook",
  label: "Jupyter notebook",
  extensions: ["ipynb"],
  mimeTypes: ["application/x-ipynb+json"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    context.onProgress({ stage: "opening", message: `Opening notebook “${file.name}”…` });
    const { text, warning } = await readTextFile(file);
    const notebook = parseNotebook(text);
    const language = notebookLanguage(notebook.metadata);
    const images = new NotebookImages(context);
    const notes = { cut: 0, interactive: 0 };
    const sections: string[] = [];
    let codeCells = 0;
    let firstHeading = "";

    for (let index = 0; index < notebook.cells.length; index += 1) {
      if (index % 25 === 0) {
        throwIfAborted(context.signal);
        context.onProgress({
          stage: "cells",
          current: index + 1,
          total: notebook.cells.length,
          message: `Converting cell ${index + 1} of ${notebook.cells.length}…`,
        });
      }
      const cell = notebook.cells[index];
      const source = multiline(cell.source).replace(/\r\n?/g, "\n").replace(/^\n+|\s+$/g, "");
      if (cell.cell_type === "markdown") {
        if (!source) continue;
        const { heading, closingFence } = scanMarkdown(source);
        firstHeading ||= heading;
        // Jupyter renders each cell alone, so a code fence left open ends with its cell.
        sections.push(images.resolveIn(closingFence ? `${source}\n${closingFence}` : source, asObject(cell.attachments)));
      } else if (cell.cell_type === "code") {
        codeCells += 1;
        if (source) sections.push(fencedCodeBlock(cellLanguage(cell, source, language), source));
        for (const output of await convertOutputs(cell.outputs, codeCells, images, notes)) sections.push(output);
      } else if (source) {
        const format = String(asObject(cell.metadata).raw_mimetype ?? asObject(cell.metadata).format ?? "");
        sections.push(
          format === "text/markdown" ? source : fencedCodeBlock(source.startsWith("---\n") ? "yaml" : "text", source),
        );
      }
    }

    const body = sections.join("\n\n");
    assertNonEmpty(body, "Jupyter notebook");
    const metadataTitle = typeof notebook.metadata.title === "string" ? notebook.metadata.title.trim() : "";
    const title = firstHeading || metadataTitle || titleFromFile(file);
    const markdown = `${firstHeading ? "" : `${markdownHeading(1, title)}\n\n`}${body}\n`;
    assertGeneratedMarkdown(markdown, context, "Jupyter notebook");
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: "ipynb",
      title,
      markdown,
      assets: images.assets,
      warnings: [
        ...(warning ? [warning] : []),
        ...(notes.cut ? [`${counted(notes.cut, "long output was", "long outputs were")} shortened.`] : []),
        ...(notes.interactive
          ? [`${counted(notes.interactive, "interactive output", "interactive outputs")} (charts, maps or widgets) could not be converted.`]
          : []),
        ...images.warnings(),
      ],
      statistics: { cells: notebook.cells.length, codeCells, images: images.assets.length },
    });
  },
};

function parseNotebook(text: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ConverterError("invalid", "This notebook is not valid JSON. It may be incomplete or have unresolved merge conflicts.");
  }
  const notebook = asObject(parsed);
  if (Array.isArray(notebook.worksheets)) {
    throw new ConverterError("unsupported", "This notebook uses a format from before 2015. Open it in Jupyter, save it, and try again.");
  }
  if (!Array.isArray(notebook.cells)) {
    throw new ConverterError("invalid", "This file is not a Jupyter notebook: it has no cells.");
  }
  return { cells: notebook.cells.map(asObject), metadata: asObject(notebook.metadata) };
}

async function convertOutputs(
  value: unknown,
  cellNumber: number,
  images: NotebookImages,
  notes: { cut: number; interactive: number },
) {
  const blocks: string[] = [];
  const textBlock = (text: string) => {
    let clean = terminalText(text);
    if (!clean.trim()) return;
    if (clean.length > MAX_OUTPUT_CHARACTERS) {
      notes.cut += 1;
      clean = `${clean.slice(0, MAX_OUTPUT_CHARACTERS)}\n… (output shortened)`;
    }
    blocks.push(fencedCodeBlock("text", clean));
  };

  const outputs = Array.isArray(value) ? value.map(asObject) : [];
  for (let index = 0; index < outputs.length; index += 1) {
    const output = outputs[index];
    if (output.output_type === "stream") {
      // Jupyter often saves one printed text as several pieces.
      let text = multiline(output.text);
      while (outputs[index + 1]?.output_type === "stream" && outputs[index + 1].name === output.name) {
        index += 1;
        text += multiline(outputs[index].text);
      }
      textBlock(text);
    } else if (output.output_type === "error") {
      const traceback = Array.isArray(output.traceback) ? output.traceback.join("\n") : "";
      textBlock(traceback || [output.ename, output.evalue].filter(Boolean).join(": "));
    } else {
      const data = asObject(output.data);
      const converted = await convertRichOutput(data, asObject(output.metadata), cellNumber, images);
      if (converted) blocks.push(converted);
      else if (isInteractive(data)) notes.interactive += 1;
      else if (data["image/svg+xml"]) images.svg += 1;
      else textBlock(multiline(data["text/plain"]));
    }
  }
  return blocks;
}

/** The best Markdown for an output that is saved in several formats; empty when only plain text fits. */
async function convertRichOutput(data: JsonObject, metadata: JsonObject, cellNumber: number, images: NotebookImages) {
  const html = multiline(data["text/html"]);
  if (/<table[\s>]/i.test(html)) {
    const table = await outputHtmlToMarkdown(html, cellNumber, images);
    if (table) return table;
  }

  const latex = multiline(data["text/latex"]).trim();
  if (latex && !/\\begin\{(?:tabular|table|longtable)/.test(latex)) {
    const formula = latex.replace(/^\${1,2}|\${1,2}$/g, "").trim();
    // More dollar signs inside mean prose with several formulas, not one formula.
    if (formula) return formula.includes("$") ? latex : `$$\n${formula}\n$$`;
  }

  const imageType = Object.keys(data).find((type) => isSafeImageAssetMimeType(type));
  if (imageType) {
    const altText = asObject(metadata[imageType]).alt;
    const alt = typeof altText === "string" && altText.trim() ? altText.trim() : `Output of code cell ${cellNumber}`;
    return images.add(multiline(data[imageType]), imageType, `output-${cellNumber}`, alt);
  }
  if (data["image/svg+xml"]) return "";

  const markdown = multiline(data["text/markdown"]).trim();
  if (markdown) {
    const { closingFence } = scanMarkdown(markdown);
    return images.resolveIn(closingFence ? `${markdown}\n${closingFence}` : markdown, {});
  }
  if (html && !isInteractive(data)) return outputHtmlToMarkdown(html, cellNumber, images);
  return "";
}

async function outputHtmlToMarkdown(html: string, cellNumber: number, images: NotebookImages) {
  if (html.length > MAX_HTML_OUTPUT_CHARACTERS) return "";
  // A parsed document is inert: its scripts do not run and its images do not load.
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // Colab adds buttons and icons beside every table.
  for (const element of body.querySelectorAll("button, svg, style, script, .colab-df-buttons")) element.remove();
  for (const table of body.querySelectorAll("table")) flattenTable(table);
  return htmlToMarkdown(body, {
    compact: true,
    image(source, altText) {
      const embedded = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(source);
      if (embedded) return images.add(embedded[2], embedded[1], `output-${cellNumber}`, altText || `Output of code cell ${cellNumber}`);
      return /^https?:\/\/[^\s()<>]+$/i.test(source) ? `![${escapeMarkdownText(altText)}](${source})` : "";
    },
  });
}

/**
 * Markdown tables have one header row and no merged cells. pandas uses both for grouped
 * data, so header rows are joined per column and merged cells become blank ones.
 */
function flattenTable(table: HTMLTableElement) {
  const head = [...(table.tHead?.rows ?? [])];
  if (head.length < 2 && !table.querySelector("[colspan], [rowspan]")) return;
  const document = table.ownerDocument;
  const spacer = (tag: string) => document.createElement(tag);

  const headers: string[][] = [];
  const expand = (rows: HTMLTableRowElement[], visit: (row: number, column: number, cell: HTMLTableCellElement, first: boolean) => void) => {
    const covered = new Map<string, HTMLTableCellElement>();
    rows.forEach((row, rowIndex) => {
      let column = 0;
      const skipCovered = () => {
        for (let cell = covered.get(`${rowIndex}:${column}`); cell; cell = covered.get(`${rowIndex}:${column}`)) {
          visit(rowIndex, column, cell, false);
          column += 1;
        }
      };
      for (const cell of [...row.cells]) {
        skipCovered();
        const width = Math.min(Math.max(1, cell.colSpan), MAX_CELL_SPAN);
        const height = Math.min(Math.max(1, cell.rowSpan), MAX_CELL_SPAN, rows.length - rowIndex);
        for (let across = 0; across < width; across += 1) {
          visit(rowIndex, column + across, cell, across === 0);
          for (let down = 1; down < height; down += 1) covered.set(`${rowIndex + down}:${column + across}`, cell);
        }
        column += width;
      }
      skipCovered();
    });
  };

  expand(head, (_row, column, cell) => {
    const text = (cell.textContent ?? "").trim();
    const labels = (headers[column] ??= []);
    if (text && labels.at(-1) !== text) labels.push(text);
  });
  if (headers.length) {
    const row = document.createElement("tr");
    for (const labels of headers) row.append(Object.assign(spacer("th"), { textContent: (labels ?? []).join(" ") }));
    table.tHead?.replaceChildren(row);
  }

  for (const section of table.tBodies) {
    const rows = [...section.rows];
    const cells: HTMLElement[][] = rows.map(() => []);
    expand(rows, (row, column, cell, first) => {
      cells[row][column] = first ? cell : spacer("td");
    });
    rows.forEach((row, index) => row.replaceChildren(...cells[index]));
    for (const cell of section.querySelectorAll("[colspan], [rowspan]")) {
      cell.removeAttribute("colspan");
      cell.removeAttribute("rowspan");
    }
  }
}

/** Charts, maps and widgets that need JavaScript, which leave only an object description behind. */
function isInteractive(data: JsonObject) {
  return (
    Object.keys(data).some((type) => /^application\/(?:vnd\.(?!dataresource|google\.colaboratory)|javascript)/.test(type)) ||
    /<(?:script|iframe)[\s>]/i.test(multiline(data["text/html"]))
  );
}

/** Stores the notebook's embedded images as document assets, within the converter's limits. */
class NotebookImages {
  readonly assets: ConversionResult["assets"] = [];
  svg = 0;
  private readonly usedNames = new Set<string>();
  private totalBytes = 0;
  private skipped = 0;
  private missing = 0;

  constructor(private readonly context: ConversionContext) {}

  /** Markdown for the image, or an empty string when it cannot be stored. */
  add(base64: string, type: string, name: string, altText: string) {
    const link = this.store(base64, type, name, altText);
    return link ? `![${escapeMarkdownText(altText)}](${link})` : "";
  }

  /** Points pasted (`attachment:`) and inline (`data:`) images of a Markdown cell at stored assets. */
  resolveIn(markdown: string, attachments: JsonObject) {
    const links = new Map<string, string>();
    return markdown
      .replace(/\]\(data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)\)/gi, (_match, type: string, base64: string) => {
        const link = this.store(base64, type, "image", "Image from notebook");
        return `](${link})`;
      })
      .replace(/attachment:([^\s)"'<>]+)/g, (match, encodedName: string) => {
        const name = decodeName(encodedName);
        const known = links.get(name);
        if (known) return known;
        const bundle = Object.hasOwn(attachments, name) ? asObject(attachments[name]) : {};
        const type = Object.keys(bundle).find((key) => isSafeImageAssetMimeType(key));
        if (!type) {
          this.missing += 1;
          return match;
        }
        const link = this.store(multiline(bundle[type]), type, name, name);
        if (link) links.set(name, link);
        return link || match;
      });
  }

  warnings() {
    return [
      ...(this.svg ? [`${counted(this.svg, "SVG image was", "SVG images were")} left out. Save plots as PNG to keep them.`] : []),
      ...(this.skipped
        ? [`${counted(this.skipped, "image", "images")} could not be stored because of the type, the size or damaged data.`]
        : []),
      ...(this.missing ? [`${counted(this.missing, "pasted image is", "pasted images are")} missing from the notebook file.`] : []),
    ];
  }

  private store(base64: string, type: string, name: string, altText: string) {
    const { limits } = this.context;
    const mimeType = normalizeMimeType(type);
    const bytes = isSafeImageAssetMimeType(mimeType) ? decodeBase64(base64, limits.maxAssetBytes) : null;
    if (!bytes || this.assets.length >= limits.maxAssets || this.totalBytes + bytes.byteLength > limits.maxTotalAssetBytes) {
      this.skipped += 1;
      return "";
    }
    this.totalBytes += bytes.byteLength;
    const extension = mimeType === "image/jpeg" ? "jpg" : mimeType.slice("image/".length);
    const fileName = safeAssetFileName(`${name.replace(/\.[a-z]{3,4}$/i, "")}.${extension}`, this.usedNames);
    this.assets.push({
      name: fileName,
      mimeType,
      blob: new Blob([bytes], { type: mimeType }),
      altText,
      sourceLocation: name,
    });
    return `assets/${fileName}`;
  }
}

function decodeBase64(value: string, maximumBytes: number) {
  const compact = value.replace(/\s+/g, "");
  if (!compact || compact.length * 0.75 > maximumBytes + 2) return null;
  try {
    const binary = atob(compact);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

/** The first level-one heading outside code, and the fence needed to close a block left open. */
function scanMarkdown(markdown: string) {
  let heading = "";
  let fence = "";
  for (const line of markdown.split("\n")) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
    } else if (marker && !(marker[1][0] === "`" && marker[2].includes("`"))) {
      fence = marker[1];
    } else if (!heading) {
      heading = (/^ {0,3}#[ \t]+(.*)$/.exec(line)?.[1] ?? "").replace(/[ \t]#+[ \t]*$/, "").replace(/<[^>]*>|[*_`]/g, "").trim();
    }
  }
  return { heading, closingFence: fence };
}

function notebookLanguage(metadata: JsonObject) {
  const name = asObject(metadata.language_info).name ?? asObject(metadata.kernelspec).language;
  return fenceLanguage(typeof name === "string" ? name : "python");
}

function cellLanguage(cell: JsonObject, source: string, notebookDefault: string) {
  const magic = /^%%([a-z]+)/i.exec(source)?.[1].toLowerCase() ?? "";
  if (Object.hasOwn(MAGIC_LANGUAGES, magic)) return MAGIC_LANGUAGES[magic];
  const own = asObject(asObject(cell.metadata).vscode).languageId;
  return typeof own === "string" ? fenceLanguage(own) : notebookDefault;
}

function fenceLanguage(name: string) {
  const normalized = name.trim().toLowerCase();
  if (/^(?:c\+\+|cpp)/.test(normalized)) return "cpp";
  if (normalized === "c#") return "csharp";
  if (normalized === "f#") return "fsharp";
  if (normalized === "ipython") return "python";
  return /^[a-z0-9_-]{1,30}$/.test(normalized) ? normalized : "";
}

/** Drops terminal colors, and keeps only the last state of lines that progress bars redraw. */
function terminalText(text: string) {
  return text
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.includes("\r") ? line.split("\r").filter(Boolean).at(-1) ?? "" : line))
    .join("\n")
    .replace(/^\n+|\s+$/g, "");
}

/** Notebooks store text as one string or as a list of lines. */
function multiline(value: unknown): string {
  if (typeof value === "string") return value;
  return Array.isArray(value) ? value.filter((part) => typeof part === "string").join("") : "";
}

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};
}

function decodeName(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function counted(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}
