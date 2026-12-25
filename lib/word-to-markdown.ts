import { fencedCodeBlock } from "@/lib/converters/helpers";

export class NoExtractableWordTextError extends Error {
  constructor() {
    super("This Word document does not contain extractable text.");
    this.name = "NoExtractableWordTextError";
  }
}

const DATA_URI_PATTERN = /!\[[^\]]*]\(data:[^)]+\)/gi;
const TOC_ANCHOR_PATTERN = /\]\(#_(?:Toc|heading)[^)]+\)/gi;
const EXCESSIVE_BLANK_LINES_PATTERN = /\n{3,}/g;
const BARE_URL_PATTERN = /(^|[\s(])((?:https?:\/\/)[^\s<>()]+)(?=$|[\s).,;:!?])/gi;

export type HtmlToMarkdownDependencies = {
  TurndownService: typeof import("turndown");
  gfm: import("turndown").Plugin;
};

export function convertWordHtmlToMarkdown({
  html,
  title,
  dependencies,
  imageCount = 0,
  escapeDollars = false,
}: {
  html: string;
  title: string;
  dependencies: HtmlToMarkdownDependencies;
  imageCount?: number;
  /** Keeps prices such as "$5" from pairing up with the document's `$` math delimiters. */
  escapeDollars?: boolean;
}) {
  const normalizedHtml = preprocessWordHtml(html, imageCount);
  const turndown = new dependencies.TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    strongDelimiter: "**",
    linkStyle: "inlined",
  });

  turndown.use(dependencies.gfm);
  addWordMarkdownRules(turndown);
  const escapeMarkdown = turndown.escape.bind(turndown);
  turndown.escape = (text) => {
    // Text such as "<name>" would be read as an HTML tag and disappear.
    const escaped = escapeMarkdown(text).replace(/<(?=[a-z/!?])/gi, "\\<");
    return escapeDollars ? escaped.replace(/\$/g, "\\$") : escaped;
  };

  const markdown = cleanupWordMarkdown(turndown.turndown(normalizedHtml));
  if (markdown.replace(/<!--[\s\S]*?-->/g, "").trim().length === 0) {
    throw new NoExtractableWordTextError();
  }

  return ensureMarkdownTitle(markdown, title);
}

/** A code block as `fencedCodeBlock` writes it. Backticks in ordinary text are escaped. */
const CODE_BLOCK_PATTERN = /^(`{3,})text\n[\s\S]*?\n\1$/gm;

export function cleanupWordMarkdown(markdown: string) {
  // Code is set aside so that nothing below rewrites it. XML cannot contain the marker.
  const codeBlocks: string[] = [];
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(CODE_BLOCK_PATTERN, (block) => `\0${codeBlocks.push(block) - 1}\0`)
    .replace(TOC_ANCHOR_PATTERN, "](#)")
    .replace(DATA_URI_PATTERN, "> [Image omitted: embedded image]")
    .replace(BARE_URL_PATTERN, (match, prefix: string, url: string) => {
      if (prefix.endsWith("(")) return match;
      const trailing = url.match(/[.,;:!?]+$/)?.[0] ?? "";
      const cleanUrl = trailing ? url.slice(0, -trailing.length) : url;
      return `${prefix}<${cleanUrl}>${trailing}`;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/^([ \t]*[-*+])\s{2,}/gm, "$1 ")
    .replace(/^([ \t]*\d+\.)\s{2,}/gm, "$1 ")
    .replace(/\n{2,}(\s*[-*+]\s+)/g, "\n$1")
    .replace(/\n{2,}(\s*\d+\.\s+)/g, "\n$1")
    .replace(EXCESSIVE_BLANK_LINES_PATTERN, "\n\n")
    .trim()
    .replace(/\0(\d+)\0/g, (_match, index: string) => codeBlocks[Number(index)]);
}

function preprocessWordHtml(html: string, imageCount: number) {
  let output = html
    .replace(/<\?xml[\s\S]*?\?>/gi, "")
    .replace(/<\/?(?:w|o|v|m):[^>]*>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<object[\s\S]*?<\/object>/gi, "")
    .replace(/<embed[\s\S]*?<\/embed>/gi, "");

  output = output.replace(/<body[^>]*>([\s\S]*?)<\/body>/i, "$1");

  let imageIndex = 0;
  output = output.replace(/<img\b([^>]*)>/gi, (match, attributes: string) => {
    imageIndex += 1;
    const src = extractAttribute(attributes, "src");
    if (src.startsWith("assets/")) return match;
    const alt = extractAttribute(attributes, "alt");
    // An attribute's text is escaped already.
    const label = alt ? `: ${alt.replace(/</g, "&lt;")}` : "";
    return `<p data-markdown-lens-image="true">Image omitted${label}</p>`;
  });

  if (imageIndex === 0 && imageCount > 0) {
    output += `\n<p data-markdown-lens-image="true">${imageCount} embedded image${
      imageCount === 1 ? " was" : "s were"
    } omitted</p>`;
  }

  return output;
}

function addWordMarkdownRules(turndown: import("turndown")) {
  /** Each table cell's Markdown, ready for the table that holds it. */
  const cells = new WeakMap<Node, string>();

  turndown.addRule("wordImages", {
    filter: "img",
    replacement: (_content, node) => imageMarkdown(node as HTMLElement),
  });

  turndown.addRule("wordImagePlaceholders", {
    filter(node) {
      return node.nodeName === "P" && node.getAttribute("data-markdown-lens-image") === "true";
    },
    replacement(content, node) {
      const cleanContent = content.trim() || "Image omitted";
      if (isInTableCell(node)) return `\n[${cleanContent}]\n`;
      return `\n\n> [${cleanContent}]\n\n`;
    },
  });

  turndown.addRule("wordTables", {
    filter: ["table"],
    replacement(_content, node) {
      const rows = tableRows(node).map((row) => row.map((cell) => cells.get(cell) ?? ""));
      // A table cannot hold another one, so an inner table becomes lines of text.
      if (isInTableCell(node)) {
        return `\n${rows.map((row) => row.filter(Boolean).join(" ")).join("\n")}\n`;
      }
      const table = tableMarkdown(rows);
      return table ? `\n\n${table}\n\n` : "";
    },
  });

  turndown.addRule("wordTableCells", {
    filter: ["td", "th"],
    replacement(content, node) {
      cells.set(node, cellMarkdown(content, isInTableCell(node)));
      return "";
    },
  });

  turndown.addRule("superscript", {
    filter: ["sup"],
    replacement(content) {
      const cleanContent = content.trim();
      // A minus sign is escaped as if it could start a list.
      return cleanContent ? `^${cleanContent.replace(/^\\-/, "-")}^` : "";
    },
  });

  turndown.addRule("subscript", {
    filter: ["sub"],
    replacement(content) {
      const cleanContent = content.trim();
      return cleanContent ? `~${cleanContent}~` : "";
    },
  });

  turndown.addRule("underline", {
    filter: ["u"],
    replacement(content) {
      return content;
    },
  });

  turndown.addRule("strikethrough", {
    filter(node) {
      return ["DEL", "S", "STRIKE"].includes(node.nodeName);
    },
    replacement(content) {
      const cleanContent = content.trim();
      return cleanContent ? `~~${cleanContent}~~` : "";
    },
  });

  turndown.addRule("preCode", {
    filter(node) {
      return (
        node.nodeName === "PRE" ||
        (node.nodeName === "P" && /(?:code|source|preformatted)/i.test(node.className))
      );
    },
    replacement(_content, node) {
      // The text itself, not Markdown: backslash escapes would show up inside the block.
      const code = codeText(node).trimEnd().replace(/^(?:[ \t]*\n)+/, "");
      // A code block cannot hold a picture, so any follow it.
      const images = Array.from((node as HTMLElement).getElementsByTagName("img")).map(imageMarkdown);
      if (isInTableCell(node)) {
        return `\n${[...code.split("\n").filter((line) => line.trim()).map(inlineCode), ...images].join("\n")}\n`;
      }
      return `\n\n${[...(code ? [fencedCodeBlock("text", code)] : []), ...images].join("\n\n")}\n\n`;
    },
  });
}

function imageMarkdown(image: HTMLElement) {
  const alt = (image.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
  return `![${alt.replace(/([\\`*_[\]<>])/g, "\\$1")}](${image.getAttribute("src") ?? ""})`;
}

function codeText(node: Node): string {
  if (node.nodeName === "BR") return "\n";
  if (node.nodeType === 3) return node.nodeValue ?? "";
  return Array.from(node.childNodes).map(codeText).join("");
}

function inlineCode(code: string) {
  const longestRun = Math.max(0, ...[...code.matchAll(/`+/g)].map((match) => match[0].length));
  const mark = "`".repeat(longestRun + 1);
  return longestRun ? `${mark} ${code} ${mark}` : `${mark}${code}${mark}`;
}

function isInTableCell(node: Node) {
  for (let parent = node.parentNode; parent; parent = parent.parentNode) {
    if (parent.nodeName === "TD" || parent.nodeName === "TH") return true;
  }
  return false;
}

/** A cell's Markdown on one line. An inner table's cell keeps its pipes for the outer one to escape. */
function cellMarkdown(content: string, nested: boolean) {
  const text = content
    .split("\n")
    // A cell cannot hold a heading; "#" typed as text is escaped.
    .map((line) => line.trim().replace(/^#{1,6} /, "").replace(/^([-*+]|\d+\.) {2,}/, "$1 "))
    .filter(Boolean)
    .join("<br>");
  return nested ? text : text.replace(/\|/g, "\\|");
}

/** The table's own rows of cells, without those of a table inside it. */
function tableRows(table: Node) {
  const children = (node: Node, names: string[]) => Array.from(node.childNodes).filter((child) => names.includes(child.nodeName));
  return children(table, ["THEAD", "TBODY", "TFOOT", "TR"])
    .flatMap((part) => (part.nodeName === "TR" ? [part] : children(part, ["TR"])))
    .map((row) => children(row, ["TD", "TH"]));
}

function tableMarkdown(allRows: string[][]) {
  const rows = allRows.filter((row) => row.some((cell) => cell.length > 0));
  if (rows.length === 0) return "";

  const columnCount = Math.max(...rows.map((row) => row.length));
  const [header, ...body] = rows.map((row) => [...row, ...Array.from({ length: columnCount - row.length }, () => "")]);
  const delimiter = Array.from({ length: columnCount }, () => "---");
  return [header, delimiter, ...body].map((row) => `| ${row.join(" | ")} |`).join("\n");
}

function ensureMarkdownTitle(markdown: string, title: string) {
  const safeTitle = title.trim() || "Imported Word Document";
  if (/^#\s+.+$/m.test(markdown)) {
    return `${markdown}\n`;
  }
  return `# ${escapeMarkdownHeading(safeTitle)}\n\n${markdown}`.trim() + "\n";
}

function extractAttribute(attributes: string, name: string) {
  const match = attributes.match(new RegExp(`\\b${name}=(["'])(.*?)\\1`, "i"));
  return match?.[2]?.trim() ?? "";
}

function escapeMarkdownHeading(text: string) {
  return text.replace(/^#+\s*/, "").trim();
}
