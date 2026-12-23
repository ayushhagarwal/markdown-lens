import type { LocalConverter } from "@/lib/converters/types";
import { mainPageContent } from "@/lib/converters/page-content";
import { readTextFile } from "@/lib/converters/decode-text";
import { ConverterError } from "@/lib/converters/error";
import {
  assertFileAllowed,
  assertGeneratedMarkdown,
  assertNonEmpty,
  baseResult,
  fencedCodeBlock,
  markdownHeading,
  matchesFile,
  matrixToMarkdown,
  titleFromFile,
} from "@/lib/converters/helpers";

export type HtmlToMarkdownOptions = {
  /** Writes the Markdown for an image, given its `src` and alt text. */
  image?: (source: string, altText: string) => string;
  /** Tight list markers, escaped table pipes and TeX kept from `data-tex`, for pasted content. */
  compact?: boolean;
};

export async function htmlToMarkdown(html: string | HTMLElement, { image, compact }: HtmlToMarkdownOptions = {}) {
  const [{ default: TurndownService }, { gfm }] = await Promise.all([
    import("turndown"),
    import("turndown-plugin-gfm"),
  ]);
  const service = new TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    strongDelimiter: "**",
  });
  service.use(gfm);
  service.remove(["script", "style", "noscript", "iframe", "object", "embed", "form"]);
  if (image) {
    service.addRule("resolvedImages", {
      filter: "img",
      replacement: (_content, node) => {
        const element = node as HTMLElement;
        return image(element.getAttribute("src") ?? "", element.getAttribute("alt") ?? "");
      },
    });
  }
  if (compact) addCompactRules(service);
  return service
    .turndown(html)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function addCompactRules(service: import("turndown")) {
  service.addRule("compactListItem", {
    filter: "li",
    replacement(content, node) {
      const list = node.parentNode as HTMLElement | null;
      const items = [...(list?.children ?? [])].filter((item) => item.nodeName === "LI");
      const start = Number(list?.getAttribute("start") || 1);
      const marker = list?.nodeName === "OL" ? `${start + items.indexOf(node as HTMLElement)}. ` : "- ";
      const text = content.trim();
      return `${marker}${text.replace(/\n(?=[^\n])/g, `\n${" ".repeat(marker.length)}`)}${node.nextSibling ? "\n" : ""}`;
    },
  });
  service.addRule("escapedTableCell", {
    filter: ["th", "td"],
    replacement(content, node) {
      const isFirst = !node.previousSibling;
      return `${isFirst ? "| " : " "}${content.replace(/\s+/g, " ").trim().replace(/\|/g, "\\|")} |`;
    },
  });
  service.addRule("doubleTildeStrikethrough", {
    filter: (node) => ["DEL", "S", "STRIKE"].includes(node.nodeName),
    replacement: (content) => (content.trim() ? `~~${content}~~` : content),
  });
  service.addRule("texSource", {
    filter: (node) => node.hasAttribute("data-tex"),
    replacement(_content, node) {
      const tex = (node as HTMLElement).getAttribute("data-tex") ?? "";
      return node.nodeName === "DIV" ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex.replace(/\s+/g, " ")}$`;
    },
  });
}

const markdownConverter: LocalConverter = {
  id: "markdown",
  label: "Markdown or text",
  extensions: ["md", "markdown", "txt"],
  mimeTypes: ["text/markdown", "text/plain"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    assertTextFileSize(file, context.limits.maxGeneratedMarkdownChars, "Markdown");
    context.onProgress({ stage: "reading", message: `Opening “${file.name}” locally…` });
    // An empty .md or .txt is a document someone is about to write, so it opens blank.
    const { text: markdown, warning } = await readTextFile(file);
    assertGeneratedMarkdown(markdown, context, "Markdown document");
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: file.name.endsWith(".txt") ? "plain-text" : "markdown",
      title: markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || titleFromFile(file),
      markdown,
      warnings: warning ? [warning] : [],
      statistics: { characters: markdown.length },
    });
  },
};

export const htmlConverter: LocalConverter = {
  id: "html",
  label: "HTML",
  extensions: ["html", "htm"],
  mimeTypes: ["text/html", "application/xhtml+xml"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    assertTextFileSize(file, context.limits.maxGeneratedHtmlChars, "HTML");
    context.onProgress({ stage: "converting", message: `Converting “${file.name}” from HTML…` });
    const { text: html, warning } = await readTextFile(file, "html");
    const content = mainPageContent(html);
    const markdown = await htmlToMarkdown(content.html);
    assertNonEmpty(markdown, "HTML");
    const parsedTitle = htmlTitle(html);
    const title = parsedTitle || titleFromFile(file);
    const output = /^#\s+/m.test(markdown)
      ? `${markdown}\n`
      : `${markdownHeading(1, title)}\n\n${markdown}\n`;
    assertGeneratedMarkdown(output, context, "HTML document");
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: "html",
      title,
      markdown: output,
      warnings: [
        ...(warning ? [warning] : []),
        ...(content.removed ? ["Menus, banners and footers around the main content were left out."] : []),
      ],
      statistics: { characters: markdown.length },
    });
  },
};

const MAX_TITLE_SOURCE_LENGTH = 2_000;

/**
 * Text of the first `<title>`. Each step scans the file once: a single pattern for the whole
 * element rescans from every `<title` and freezes on a file full of unclosed ones.
 */
export function htmlTitle(html: string) {
  const start = html.search(/<title[\s>]/i);
  if (start < 0) return "";
  const open = html.indexOf(">", start);
  if (open < 0) return "";
  const rest = html.slice(open + 1);
  const end = rest.search(/<\/title>/i);
  if (end < 0) return "";
  return rest.slice(0, Math.min(end, MAX_TITLE_SOURCE_LENGTH)).replace(/<[^>]+>/g, "").trim();
}

export const csvConverter: LocalConverter = {
  id: "csv",
  label: "CSV or TSV",
  extensions: ["csv", "tsv"],
  mimeTypes: ["text/csv", "text/tab-separated-values"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    assertTextFileSize(file, context.limits.maxGeneratedHtmlChars, "CSV");
    context.onProgress({ stage: "converting", message: `Building a Markdown table from “${file.name}”…` });
    const [{ default: Papa }, { text, warning }] = await Promise.all([import("papaparse"), readTextFile(file)]);
    const result = Papa.parse<string[]>(text, {
      delimiter: file.name.toLowerCase().endsWith(".tsv") ? "\t" : "",
      skipEmptyLines: "greedy",
    });
    const rows = result.data;
    const title = titleFromFile(file);
    const warnings = [
      ...(warning ? [warning] : []),
      ...result.errors.slice(0, 8).map((error) => `Row ${error.row ?? "?"}: ${error.message}`),
    ];
    const markdown = `${markdownHeading(1, title)}\n\n${matrixToMarkdown(rows, context.limits)}\n`;
    assertGeneratedMarkdown(markdown, context, "CSV document");
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: file.name.toLowerCase().endsWith(".tsv") ? "tsv" : "csv",
      title,
      markdown,
      warnings,
      statistics: { rows: rows.length, columns: Math.max(0, ...rows.map((row) => row.length)) },
    });
  },
};

export const jsonConverter: LocalConverter = {
  id: "json",
  label: "JSON",
  extensions: ["json"],
  mimeTypes: ["application/json", "text/json"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    assertTextFileSize(file, context.limits.maxGeneratedHtmlChars, "JSON");
    const { text, warning } = await readTextFile(file);
    const parsed = JSON.parse(text) as unknown;
    const title = titleFromFile(file);
    const formatted = JSON.stringify(parsed, null, 2);
    const markdown = `${markdownHeading(1, title)}\n\n${fencedCodeBlock("json", formatted)}\n`;
    assertGeneratedMarkdown(markdown, context, "JSON document");
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: "json",
      title,
      markdown,
      warnings: warning ? [warning] : [],
      statistics: { characters: formatted.length },
    });
  },
};

export const xmlConverter: LocalConverter = {
  id: "xml",
  label: "XML",
  extensions: ["xml"],
  mimeTypes: ["application/xml", "text/xml"],
  canConvert(file, hints) {
    return matchesFile(file, this.extensions, this.mimeTypes, hints);
  },
  async convert(file, _options, context) {
    assertFileAllowed(file, context);
    assertTextFileSize(file, context.limits.maxGeneratedHtmlChars, "XML");
    const [{ XMLParser, XMLBuilder, XMLValidator }, { text, warning }] = await Promise.all([
      import("fast-xml-parser"),
      readTextFile(file, "xml"),
    ]);
    const validation = XMLValidator.validate(text);
    if (validation !== true) throw new Error(`Invalid XML near line ${validation.err.line}.`);
    const parsed = new XMLParser({ ignoreAttributes: false }).parse(text);
    const formatted = new XMLBuilder({ ignoreAttributes: false, format: true }).build(parsed);
    const title = titleFromFile(file);
    const markdown = `${markdownHeading(1, title)}\n\n${fencedCodeBlock("xml", formatted)}\n`;
    assertGeneratedMarkdown(markdown, context, "XML document");
    return baseResult(file, {
      converterId: this.id,
      detectedFormat: "xml",
      title,
      markdown,
      warnings: warning ? [warning] : [],
      statistics: { characters: formatted.length },
    });
  },
};

export const textConverters = [
  markdownConverter,
  htmlConverter,
  csvConverter,
  jsonConverter,
  xmlConverter,
];

function assertTextFileSize(file: File, maximumBytes: number, format: string) {
  if (file.size > maximumBytes) {
    throw new ConverterError(
      "resource-limit",
      `${format} files must be ${Math.floor(maximumBytes / 1024 / 1024)} MiB or smaller.`,
    );
  }
}
