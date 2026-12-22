import { scanMarkdown, type ScannedLine } from "@/lib/markdown-scan";

/**
 * Prepares documents for an AI assistant: removes what costs tokens without adding
 * meaning, combines several documents, and splits long ones at their headings.
 */

export type AiCleanOptions = {
  /** Replaces images with their description. */
  images: boolean;
  /** Removes HTML comments, including the page markers of converted PDFs. */
  comments: boolean;
  /** Keeps the text of links and drops their addresses. */
  links: boolean;
};

export type AiExportOptions = AiCleanOptions & {
  /** The most tokens per part, or null for one text. */
  maxTokens: number | null;
};

export type AiSourceDocument = { title: string; markdown: string };

export type AiPart = {
  documentTitle: string;
  /** Headings the part starts under, outermost first. */
  path: string[];
  text: string;
  tokens: number;
};

export const AI_PART_SIZES = [2_000, 4_000, 8_000, 16_000, 32_000] as const;

/** Room kept in each part for the line that says where it comes from. */
const LABEL_TOKENS = 60;

const TOKEN_PATTERN =
  /[A-Za-z]+|\d+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|\p{L}[\p{L}\p{M}]*|\n+|[ \t]{2,}|[^\s\p{L}\d]+/gu;

/**
 * An estimate of how many tokens a language model reads. Models split text differently, so
 * this follows their shared habits: common words are one token, longer words, digits and
 * other scripts take more.
 */
export function estimateTokens(text: string) {
  let tokens = 0;
  for (const [piece] of text.matchAll(TOKEN_PATTERN)) {
    if (/^[A-Za-z]/.test(piece)) tokens += Math.ceil(piece.length / 7);
    else if (/^[\d]/.test(piece)) tokens += Math.ceil(piece.length / 3);
    else if (/^\s/.test(piece)) tokens += 1;
    else if (/^\p{L}/u.test(piece)) tokens += Math.ceil(piece.length / 3);
    else tokens += Math.ceil(piece.length / 3);
  }
  return tokens;
}

/** Applies a change to the text of a line, leaving inline code as it is. */
function outsideInlineCode(text: string, change: (text: string) => string) {
  return text
    .split(/((?<!`)(`+)(?!`)[\s\S]*?(?<!`)\2(?!`))/)
    .map((part, index) => (index % 3 === 0 ? change(part) : index % 3 === 1 ? part : ""))
    .join("");
}

const LINK_TARGET = String.raw`\((?:<[^>\n]*>|(?:[^()\s\\]|\\.|\([^()\s]*\))*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)`;
const IMAGE = new RegExp(String.raw`!\[((?:[^\]\\]|\\.)*)\](?:${LINK_TARGET}|\[[^\]\n]*\])`, "g");
const LINK = new RegExp(String.raw`(?<!!)\[((?:[^\][\\]|\\.|\[[^\][]*\])+)\]${LINK_TARGET}`, "g");
/** Alt text that converters generate says nothing about the picture. */
const GENERIC_ALT = /^(?:image|embedded image \d+.*|image from slide \d+|pasted image|)$/i;

function describeImage(alt: string) {
  return GENERIC_ALT.test(alt.trim()) ? "" : `[Image: ${alt.trim()}]`;
}

export function cleanForAi(markdown: string, options: AiCleanOptions) {
  const output: string[] = [];
  for (const line of scanMarkdown(markdown.replace(/\r\n?/g, "\n")).lines) {
    if (line.kind === "comment" && options.comments) {
      // Text can follow the end of a comment on its last line.
      const rest = line.text.includes("-->") ? line.text.slice(line.text.lastIndexOf("-->") + 3) : "";
      if (rest.trim()) output.push(rest.trim());
      continue;
    }
    if (line.kind !== "text" && line.kind !== "html" && line.kind !== "blank") {
      output.push(line.text);
      continue;
    }
    const text = outsideInlineCode(line.text, (part) => {
      let next = part;
      if (options.comments) next = next.replace(/<!--.*?-->/g, "");
      if (options.images) {
        next = next
          .replace(IMAGE, (_match, alt: string) => describeImage(alt))
          .replace(/<img\b[^>]*>/gi, (tag) => describeImage(/\balt=(["'])(.*?)\1/i.exec(tag)?.[2] ?? ""));
      }
      if (options.links) next = next.replace(LINK, "$1");
      return next;
    }).trimEnd();
    // Nothing is left of a line that only held an image or a comment.
    if (!text.trim() && output[output.length - 1] === "") continue;
    output.push(text.trim() ? text : "");
  }
  return output.join("\n").trim();
}

type Block = { text: string; tokens: number; /** Heading level when the block starts with one. */ level: number; path: string[]; /** Headings that apply to the end of the block, for text split off it. */ innerPath: string[] };

/** Splits Markdown into blocks that belong together; a heading stays with what follows it. */
function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [];
  const path: { level: number; text: string }[] = [];
  let lines: string[] = [];
  let level = 0;
  let onlyHeadings = true;
  let start: string[] = [];

  const flush = () => {
    const text = lines.join("\n").trim();
    if (text) blocks.push({ text, tokens: estimateTokens(text) + 1, level, path: start, innerPath: path.map((item) => item.text) });
    lines = [];
    level = 0;
    onlyHeadings = true;
  };
  const { lines: scanned } = scanMarkdown(markdown);
  scanned.forEach((line: ScannedLine, index) => {
    const heading = line.role === "heading" && line.quoteDepth === 0 && line.heading && !line.heading.noSpace ? line.heading : null;
    if (heading) {
      if (!onlyHeadings || (level && heading.level <= level)) flush();
      while (path.length && path[path.length - 1].level >= heading.level) path.pop();
      if (!lines.length) {
        start = path.map((item) => item.text);
        level = heading.level;
      }
      path.push({ level: heading.level, text: heading.raw.trim() });
    } else if (line.kind === "blank") {
      const next = scanned[index + 1];
      // List items and their continuations read as one block.
      if (!onlyHeadings && !next?.listContext) flush();
    } else if (line.role !== "setext-underline") {
      if (!lines.length) start = path.map((item) => item.text);
      onlyHeadings = false;
    }
    // Blank lines between blocks belong to neither.
    if (lines.length || line.kind !== "blank") lines.push(line.text);
  });
  flush();
  return blocks;
}

/** Splits a block that is too long by itself, repeating table headers and code fences. */
function splitBlock(block: Block, limit: number): Block[] {
  if (block.tokens <= limit) return [block];
  const lines = block.text.split("\n");
  const scanned = scanMarkdown(block.text).lines;
  const pieces: string[] = [];
  let current: string[] = [];
  let size = 0;
  let fence: string | null = null;
  let tableHead: string[] = [];

  const close = () => {
    if (!current.length) return;
    pieces.push([...current, ...(fence ? [fence.match(/^\s*(`+|~+)/)?.[0] ?? "```"] : [])].join("\n"));
    current = [];
    size = 0;
  };
  lines.forEach((text, index) => {
    const line = scanned[index];
    if (line?.table?.row === "header") tableHead = [text];
    else if (line?.table?.row === "delimiter") tableHead.push(text);
    else if (!line?.table) tableHead = [];
    for (const part of splitLongLine(text, limit)) {
      const tokens = estimateTokens(part) + 1;
      if (current.length && size + tokens > limit) {
        close();
        const repeated = fence && line?.kind !== "fence-close" ? [fence] : line?.table?.row === "body" ? tableHead : [];
        current = [...repeated];
        size = estimateTokens(repeated.join("\n"));
      }
      current.push(part);
      size += tokens;
    }
    if (line?.kind === "fence-open") fence = text;
    if (line?.kind === "fence-close") fence = null;
  });
  fence = null;
  close();
  return pieces.map((text, index) => ({
    text,
    tokens: estimateTokens(text) + 1,
    level: index === 0 ? block.level : 0,
    path: index === 0 ? block.path : block.innerPath,
    innerPath: block.innerPath,
  }));
}

/** Cuts a very long line at sentence ends, then at spaces, then anywhere. */
function splitLongLine(text: string, limit: number) {
  if (estimateTokens(text) <= limit) return [text];
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const sentence of text.match(/[^.!?。！？]+(?:[.!?。！？]+\s*|$)|[.!?。！？]+\s*/gu) ?? [text]) {
    const pieces = estimateTokens(sentence) <= limit ? [sentence] : (sentence.match(/\S{1,200}\s*|\s+/gu) ?? [sentence]);
    for (const piece of pieces) {
      const tokens = estimateTokens(piece);
      if (current && size + tokens > limit) {
        parts.push(current.trimEnd());
        current = "";
        size = 0;
      }
      current += piece;
      size += tokens;
    }
  }
  if (current.trim()) parts.push(current.trimEnd());
  return parts;
}

/** Splits cleaned Markdown into parts of at most `maxTokens`, preferring to break at headings. */
export function splitMarkdown(markdown: string, maxTokens: number): { text: string; path: string[] }[] {
  const limit = Math.max(50, maxTokens - LABEL_TOKENS);
  if (estimateTokens(markdown) <= limit) return markdown.trim() ? [{ text: markdown.trim(), path: [] }] : [];
  const blocks = blocksOf(markdown);
  const parts: { text: string; path: string[] }[] = [];
  let current: Block[] = [];
  let size = 0;
  const close = () => {
    if (current.length) parts.push({ text: current.map((block) => block.text).join("\n\n"), path: current[0].path });
    current = [];
    size = 0;
  };

  blocks.forEach((block, index) => {
    if (block.level && size >= limit / 2 && size + sectionTokens(blocks, index, limit) > limit) close();
    for (const piece of splitBlock(block, limit)) {
      if (size + piece.tokens > limit) close();
      current.push(piece);
      size += piece.tokens;
    }
  });
  close();
  return parts;
}

/** Tokens from a heading to the next one of the same or a higher level; stops counting past the limit. */
function sectionTokens(blocks: readonly Block[], start: number, limit: number) {
  let total = blocks[start].tokens;
  for (let index = start + 1; index < blocks.length && total <= limit; index += 1) {
    if (blocks[index].level && blocks[index].level <= blocks[start].level) break;
    total += blocks[index].tokens;
  }
  return total;
}

/** Builds the text to give an assistant: one text, or parts that each say where they belong. */
export function prepareForAi(documents: readonly AiSourceDocument[], options: AiExportOptions): AiPart[] {
  const cleaned = documents
    .map((document) => ({ title: document.title.trim() || "Untitled document", markdown: cleanForAi(document.markdown, options) }))
    .filter((document) => document.markdown);

  if (options.maxTokens === null) {
    if (!cleaned.length) return [];
    const text = cleaned.length === 1 ? cleaned[0].markdown : cleaned.map(wrapDocument).join("\n\n");
    return [{ documentTitle: cleaned.length === 1 ? cleaned[0].title : `${cleaned.length} documents`, path: [], text, tokens: estimateTokens(text) }];
  }

  const maxTokens = options.maxTokens;
  return cleaned.flatMap((document) => {
    const parts = splitMarkdown(document.markdown, maxTokens);
    return parts.map(({ text, path }, index) => {
      const label = parts.length > 1 || cleaned.length > 1 ? `${partLabel(document.title, index + 1, parts.length, path)}\n\n` : "";
      const labelled = label + text;
      return { documentTitle: document.title, path, text: labelled, tokens: estimateTokens(labelled) };
    });
  });
}

function wrapDocument({ title, markdown }: AiSourceDocument) {
  const name = title.replace(/\s+/g, " ").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return `<document title="${name}">\n${markdown}\n</document>`;
}

function partLabel(title: string, number: number, total: number, path: readonly string[]) {
  const shorten = (text: string) => (text.length > 80 ? `${text.slice(0, 79)}…` : text);
  // The outermost heading usually repeats the title.
  const headings = path.filter((heading) => heading !== title).slice(-2);
  const place = [title, ...headings].map((text) => shorten(text.replace(/\s+/g, " "))).join(" › ");
  return total > 1 ? `[Part ${number} of ${total}: ${place}]` : `[Document: ${place}]`;
}

/** "about 1,200": two significant digits, which is as exact as an estimate should look. */
export function formatTokens(tokens: number) {
  if (tokens < 100) return String(tokens);
  const unit = 10 ** (Math.floor(Math.log10(tokens)) - 1);
  return (Math.round(tokens / unit) * unit).toLocaleString("en-US");
}
