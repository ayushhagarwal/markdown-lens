import { isUnspacedPair } from "@/lib/cjk-text";
import { escapeMarkdownText, escapeTableCell, fencedCodeBlock } from "@/lib/converters/helpers";

export type PdfTextSpan = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontName?: string;
};

export type PdfPageInput = {
  pageNumber: number;
  width: number;
  height: number;
  spans: PdfTextSpan[];
  links?: string[];
  /** Mean OCR word confidence (0–100) when the page's text came from OCR. */
  ocrConfidence?: number;
};

export type PdfConversionInput = {
  title: string;
  pages: PdfPageInput[];
  limits?: {
    maxPages: number;
    maxTextItems: number;
    maxExtractedCharacters: number;
    maxOutputCharacters: number;
  };
};

/** A run of text on a line, separated from the next by a column-sized gap. */
type PdfLineSegment = {
  text: string;
  x0: number;
  x1: number;
};

type PdfLine = {
  text: string;
  segments: PdfLineSegment[];
  y: number;
  x: number;
  fontSize: number;
  monospaced: boolean;
  gapAfter: number;
};

type PreparedPage = {
  pageNumber: number;
  height: number;
  lines: PdfLine[];
  links: string[];
  ocrConfidence?: number;
};

const BULLET_PATTERN = /^[\u2022\u2023\u25e6\u2043\u2219\u25aa\u25cf\u00b7\-*]\s+/;
const NUMBERED_LIST_PATTERN = /^(\d+)[.)]\s+/;
const URL_PATTERN = /\bhttps?:\/\/[^\s<>()]+/gi;
const MONOSPACE_PATTERN = /(mono|courier|consolas|menlo|code)/i;
/** A gap this many font sizes wide separates table columns rather than words. */
const TABLE_COLUMN_GAP = 1.1;
/** Rows of one table sit closer together than this many font sizes. */
const TABLE_MAX_ROW_GAP = 2.6;
const MAX_TABLE_COLUMNS = 20;
const DEFAULT_PDF_MARKDOWN_LIMITS = {
  maxPages: 500,
  maxTextItems: 250_000,
  maxExtractedCharacters: 5_000_000,
  maxOutputCharacters: 2 * 1024 * 1024,
};

export class NoExtractablePdfTextError extends Error {
  constructor() {
    super("This PDF does not contain extractable text. Scanned PDFs need OCR.");
    this.name = "NoExtractablePdfTextError";
  }
}

export function convertPdfPagesToMarkdown(input: PdfConversionInput) {
  return convertPdfPagesToMarkdownWithStats(input).markdown;
}

export function convertPdfPagesToMarkdownWithStats({
  title,
  pages,
  limits = DEFAULT_PDF_MARKDOWN_LIMITS,
}: PdfConversionInput) {
  let textItems = 0;
  let extractedCharacters = 0;
  if (pages.length > limits.maxPages) {
    throw new ConverterError("resource-limit", "This PDF has too many pages to convert safely.");
  }
  for (const page of pages) {
    textItems += page.spans.length;
    extractedCharacters += page.spans.reduce((total, span) => total + span.text.length, 0);
    if (
      textItems > limits.maxTextItems ||
      extractedCharacters > limits.maxExtractedCharacters
    ) {
      throw new ConverterError(
        "resource-limit",
        "This PDF contains too many text items or extracted characters.",
      );
    }
  }
  const preparedPages = pages.map(preparePage);
  const safeTitle = normalizeText(title) || "Imported PDF";
  const firstLine = preparedPages[0]?.lines[0];
  if (
    firstLine &&
    preparedPages[0].lines.length > 1 &&
    normalizeText(firstLine.text).toLowerCase() === safeTitle.toLowerCase()
  ) {
    preparedPages[0].lines.shift();
  }
  const totalCharacters = preparedPages.reduce(
    (total, page) => total + page.lines.reduce((pageTotal, line) => pageTotal + line.text.length, 0),
    0,
  );

  if (totalCharacters === 0) {
    throw new NoExtractablePdfTextError();
  }

  removeRepeatedMargins(preparedPages);
  const bodyFontSize = inferBodyFontSize(preparedPages);
  const sections: string[] = [];
  const stats = { tables: 0 };
  let outputCharacters = safeTitle.length + 4;
  for (const page of preparedPages) {
    const section = pageToMarkdown(page, bodyFontSize, stats);
    outputCharacters += section.length + 7;
    if (outputCharacters > limits.maxOutputCharacters) {
      throw new ConverterError(
        "resource-limit",
        "This PDF would generate more Markdown than can be opened safely.",
      );
    }
    sections.push(section);
  }

  return {
    markdown: `# ${escapeMarkdownText(safeTitle)}\n\n${sections.join("\n\n---\n\n")}`.trim() + "\n",
    tables: stats.tables,
  };
}

export function groupPdfTextIntoLines(page: PdfPageInput): PdfLine[] {
  const spans = page.spans
    .filter((span) => normalizeText(span.text).length > 0)
    .sort((left, right) => {
      const verticalDifference = right.y - left.y;
      if (Math.abs(verticalDifference) > Math.max(left.fontSize, right.fontSize) * 0.35) {
        return verticalDifference;
      }
      return left.x - right.x;
    });

  const groups: PdfTextSpan[][] = [];

  for (const span of spans) {
    const existing = groups.find((group) => {
      const averageY = group.reduce((sum, item) => sum + item.y, 0) / group.length;
      const averageSize = group.reduce((sum, item) => sum + item.fontSize, 0) / group.length;
      return Math.abs(averageY - span.y) <= Math.max(2, averageSize * 0.4);
    });

    if (existing) {
      existing.push(span);
    } else {
      groups.push([span]);
    }
  }

  const lines = groups
    .map((group) => {
      const ordered = [...group].sort((left, right) => left.x - right.x);
      const fontSize = median(ordered.map((span) => span.fontSize));
      const y = ordered.reduce((sum, span) => sum + span.y, 0) / ordered.length;
      const text = joinSpans(ordered);
      const monospaced = ordered.some((span) => MONOSPACE_PATTERN.test(span.fontName ?? ""));

      return {
        text,
        // Aligned code is not a table, so code keeps a single segment.
        segments: monospaced ? [{ text, x0: ordered[0].x, x1: lineEnd(ordered) }] : splitSegments(ordered, fontSize),
        y,
        x: ordered[0]?.x ?? 0,
        fontSize,
        monospaced,
        gapAfter: 0,
      };
    })
    .filter((line) => line.text.length > 0)
    .sort((left, right) => right.y - left.y || left.x - right.x);

  return lines.map((line, index) => ({
    ...line,
    gapAfter: index < lines.length - 1 ? Math.max(0, line.y - lines[index + 1].y) : 0,
  }));
}

function preparePage(page: PdfPageInput): PreparedPage {
  const lines = groupPdfTextIntoLines(page);
  return {
    pageNumber: page.pageNumber,
    height: page.height,
    lines: lines.filter(
      (line) => !isStandalonePageNumber(line.text) || !isMarginLine(line, page.height),
    ),
    links: [...new Set((page.links ?? []).filter(isSafeWebUrl))],
    ocrConfidence: page.ocrConfidence,
  };
}

function pageToMarkdown(page: PreparedPage, bodyFontSize: number, stats: { tables: number }) {
  if (page.lines.length === 0) {
    return `<!-- Page ${page.pageNumber}: no extractable text -->`;
  }

  const marker =
    page.ocrConfidence === undefined
      ? `<!-- Page ${page.pageNumber} -->`
      : `<!-- Page ${page.pageNumber} (OCR, ${page.ocrConfidence}% confidence) -->`;
  const blocks: string[] = [marker];
  let paragraph: PdfLine[] = [];
  let codeLines: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push(joinParagraphLines(paragraph));
    paragraph = [];
  };

  const flushCode = () => {
    if (codeLines.length === 0) return;
    blocks.push(fencedCodeBlock("text", codeLines.join("\n")));
    codeLines = [];
  };

  for (let index = 0; index < page.lines.length; index += 1) {
    const table = detectTable(page.lines, index);
    if (table) {
      flushParagraph();
      flushCode();
      blocks.push(table.markdown);
      stats.tables += 1;
      index = table.end;
      continue;
    }
    const line = page.lines[index];
    const headingLevel = inferHeadingLevel(line, bodyFontSize);
    const listItem = normalizeListItem(line.text);

    if (line.monospaced && !headingLevel && !listItem) {
      flushParagraph();
      codeLines.push(line.text);
      continue;
    }

    flushCode();

    if (headingLevel) {
      flushParagraph();
      blocks.push(`${"#".repeat(headingLevel)} ${escapeMarkdownText(line.text)}`);
      continue;
    }

    if (listItem) {
      flushParagraph();
      blocks.push(listItem);
      continue;
    }

    paragraph.push(line);
    const paragraphBreak = line.gapAfter > Math.max(bodyFontSize * 1.75, line.fontSize * 1.55);
    if (paragraphBreak || /[.!?:;]["')\]]?$/.test(line.text)) {
      flushParagraph();
    }
  }

  flushParagraph();
  flushCode();

  const pageText = page.lines.map((line) => line.text).join(" ");
  const additionalLinks = page.links.filter((link) => !pageText.includes(link));
  if (additionalLinks.length > 0) {
    blocks.push(
      ["**Links from this page**", ...additionalLinks.map((link) => `- <${link}>`)].join("\n"),
    );
  }

  return blocks.join("\n\n");
}

/**
 * Finds a table that starts at lines[start]: consecutive lines split into
 * segments by wide gaps, whose segments line up in shared columns. Columns are
 * the horizontal bands that some segment covers, separated by gaps no row
 * crosses, so left-, right- and centre-aligned columns all work.
 */
function detectTable(lines: PdfLine[], start: number) {
  const first = lines[start];
  if (!first || first.segments.length < 2) return null;

  let end = start;
  while (end + 1 < lines.length) {
    if (lines[end].gapAfter > lines[end].fontSize * TABLE_MAX_ROW_GAP) break;
    const next = lines[end + 1];
    if (next.segments.length >= 2) {
      end += 1;
      continue;
    }
    // A one-cell line (a wrapped cell or an empty-column row) between two rows.
    const after = lines[end + 2];
    if (after && after.segments.length >= 2 && next.gapAfter <= next.fontSize * TABLE_MAX_ROW_GAP) {
      end += 1;
      continue;
    }
    break;
  }

  const candidate = lines.slice(start, end + 1);
  const multi = candidate.filter((line) => line.segments.length >= 2);
  if (multi.length < 2) return null;

  const columns = mergeIntervals(
    multi.flatMap((line) => line.segments.map((segment) => ({ x0: segment.x0, x1: segment.x1 }))),
    median(candidate.map((line) => line.fontSize)) * 0.25,
  );
  if (columns.length < 2 || columns.length > MAX_TABLE_COLUMNS) return null;

  const rows: string[][] = [];
  for (const line of candidate) {
    const cells = columns.map(() => "");
    for (const segment of line.segments) {
      const matches = columns.flatMap((column, columnIndex) =>
        segment.x0 < column.x1 && segment.x1 > column.x0 ? [columnIndex] : [],
      );
      // A segment across a column gap means this is not a grid after all.
      if (matches.length !== 1) return null;
      cells[matches[0]] = cells[matches[0]] ? `${cells[matches[0]]} ${segment.text}` : segment.text;
    }
    const previous = rows.at(-1);
    const filled = cells.filter(Boolean).length;
    const continuesPrevious =
      previous &&
      rows.length > 1 &&
      !cells[0] &&
      filled < previous.filter(Boolean).length &&
      cells.every((cell, cellIndex) => !cell || previous[cellIndex]);
    if (continuesPrevious) {
      cells.forEach((cell, cellIndex) => {
        if (cell) previous[cellIndex] = `${previous[cellIndex]} ${cell}`;
      });
    } else {
      rows.push(cells);
    }
  }

  const cellLengths = rows.flat().filter(Boolean).map((cell) => cell.length);
  const gridRows = rows.filter((row) => row.filter(Boolean).length >= 2).length;
  const looksTabular =
    rows.length >= 2 &&
    gridRows / rows.length >= 0.6 &&
    // Two columns of long text is a two-column page layout, not a table.
    (columns.length >= 3 ? median(cellLengths) <= 60 : rows.length >= 3 && median(cellLengths) <= 30);
  if (!looksTabular) return null;

  const renderRow = (row: string[]) => `| ${row.map(escapeTableCell).join(" | ")} |`;
  const [header, ...body] = rows;
  const markdown = [
    renderRow(header),
    `| ${columns.map(() => "---").join(" | ")} |`,
    ...body.map(renderRow),
  ].join("\n");
  return { markdown, end };
}

function mergeIntervals(intervals: Array<{ x0: number; x1: number }>, tolerance: number) {
  const sorted = [...intervals].sort((left, right) => left.x0 - right.x0);
  const merged: Array<{ x0: number; x1: number }> = [];
  for (const interval of sorted) {
    const last = merged.at(-1);
    if (last && interval.x0 <= last.x1 + tolerance) {
      last.x1 = Math.max(last.x1, interval.x1);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

/** Splits a line's spans wherever the gap is wide enough to separate table columns. */
function splitSegments(spans: PdfTextSpan[], fontSize: number): PdfLineSegment[] {
  const groups: PdfTextSpan[][] = [];
  for (const span of spans) {
    if (!normalizeText(span.text)) continue;
    const current = groups.at(-1);
    const gap = current ? span.x - lineEnd(current) : 0;
    if (current && gap < Math.max(fontSize, 1) * TABLE_COLUMN_GAP) {
      current.push(span);
    } else {
      groups.push([span]);
    }
  }
  return groups
    .map((group) => ({ text: joinSpans(group), x0: group[0].x, x1: lineEnd(group) }))
    .filter((segment) => segment.text.length > 0);
}

function lineEnd(spans: PdfTextSpan[]) {
  return Math.max(...spans.map((span) => span.x + span.width));
}

function inferHeadingLevel(line: PdfLine, bodyFontSize: number) {
  const text = line.text.trim();
  if (
    text.length === 0 ||
    text.length > 140 ||
    BULLET_PATTERN.test(text) ||
    NUMBERED_LIST_PATTERN.test(text)
  ) {
    return 0;
  }

  const ratio = line.fontSize / Math.max(bodyFontSize, 1);
  if (ratio >= 1.65) return 2;
  if (ratio >= 1.35) return 3;
  if (ratio >= 1.15) return 4;
  return 0;
}

function inferBodyFontSize(pages: PreparedPage[]) {
  const sizes = pages.flatMap((page) =>
    page.lines
      .filter((line) => line.text.length >= 30 && !line.monospaced)
      .map((line) => Math.round(line.fontSize * 2) / 2),
  );
  const fallback = pages.flatMap((page) => page.lines.map((line) => line.fontSize));
  return median(sizes.length > 0 ? sizes : fallback) || 12;
}

function removeRepeatedMargins(pages: PreparedPage[]) {
  if (pages.length < 2) return;

  const occurrences = new Map<string, Set<number>>();
  pages.forEach((page, pageIndex) => {
    const candidates = page.lines.filter((line) => isMarginLine(line, page.height));
    for (const line of candidates) {
      const key = normalizeRepeatedLine(line.text);
      if (key.length < 3) continue;
      const pageNumbers = occurrences.get(key) ?? new Set<number>();
      pageNumbers.add(pageIndex);
      occurrences.set(key, pageNumbers);
    }
  });

  const threshold = Math.max(2, Math.ceil(pages.length * 0.5));
  const repeated = new Set(
    [...occurrences.entries()]
      .filter(([, pageNumbers]) => pageNumbers.size >= threshold)
      .map(([text]) => text),
  );

  for (const page of pages) {
    page.lines = page.lines.filter(
      (line) =>
        !isMarginLine(line, page.height) || !repeated.has(normalizeRepeatedLine(line.text)),
    );
  }
}

function isMarginLine(line: PdfLine, pageHeight: number) {
  return line.y >= pageHeight * 0.88 || line.y <= pageHeight * 0.12;
}

function joinSpans(spans: PdfTextSpan[]) {
  let output = "";
  let previous: PdfTextSpan | undefined;

  for (const span of spans) {
    const text = normalizeText(span.text);
    if (!text) continue;

    if (previous) {
      const previousEnd = previous.x + previous.width;
      const gap = span.x - previousEnd;
      const averageCharacterWidth =
        previous.text.length > 0 ? previous.width / previous.text.length : previous.fontSize * 0.5;
      const needsSpace =
        // Chinese and Japanese characters are often set or recognized slightly apart.
        gap > (isUnspacedPair(output, text) ? previous.fontSize * 0.9 : Math.max(1, averageCharacterWidth * 0.3)) &&
        !/[\s([{/"'-]$/.test(output) &&
        !/^[,.;:!?%)}\]/]/.test(text);
      if (needsSpace) output += " ";
    }

    output += text;
    previous = span;
  }

  return output.replace(/\s+/g, " ").trim();
}

function joinParagraphLines(lines: PdfLine[]) {
  return lines.reduce((output, line, index) => {
    const text = linkBareUrls(line.text);
    if (index === 0) return text;
    if (output.endsWith("-") && /^[a-z]/.test(line.text)) {
      return output.slice(0, -1) + text;
    }
    return isUnspacedPair(output, text) ? output + text : `${output} ${text}`;
  }, "");
}

function normalizeListItem(text: string) {
  if (BULLET_PATTERN.test(text)) {
    return `- ${linkBareUrls(text.replace(BULLET_PATTERN, "").trim())}`;
  }

  const numbered = text.match(NUMBERED_LIST_PATTERN);
  if (numbered) {
    return `${numbered[1]}. ${linkBareUrls(text.replace(NUMBERED_LIST_PATTERN, "").trim())}`;
  }

  return null;
}

function linkBareUrls(text: string) {
  const matches = [...text.matchAll(URL_PATTERN)];
  if (matches.length === 0) return escapeMarkdownText(text);

  let output = "";
  let cursor = 0;
  for (const match of matches) {
    const index = match.index ?? cursor;
    const url = match[0];
    const trailing = url.match(/[.,;:!?]+$/)?.[0] ?? "";
    const cleanUrl = trailing ? url.slice(0, -trailing.length) : url;
    output += escapePdfTextSegment(text.slice(cursor, index));
    output += isSafeWebUrl(cleanUrl)
      ? `<${cleanUrl}>`
      : escapeMarkdownText(cleanUrl);
    output += escapeMarkdownText(trailing);
    cursor = index + url.length;
  }
  return output + escapePdfTextSegment(text.slice(cursor));
}

function escapePdfTextSegment(value: string) {
  const escaped = escapeMarkdownText(value);
  if (!escaped) return /\s/.test(value) ? " " : "";
  return `${/^\s/.test(value) ? " " : ""}${escaped}${/\s$/.test(value) ? " " : ""}`;
}

function isStandalonePageNumber(text: string) {
  return /^(?:page\s+)?\d+(?:\s+(?:of|\/)\s+\d+)?$/i.test(text.trim());
}

function normalizeRepeatedLine(text: string) {
  return normalizeText(text)
    .toLowerCase()
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ");
}

function normalizeText(text: string) {
  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function isSafeWebUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function median(values: number[]) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}
import { ConverterError } from "@/lib/converters/error";
