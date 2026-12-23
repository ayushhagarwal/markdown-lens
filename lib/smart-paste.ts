import { DEFAULT_CONVERSION_LIMITS } from "@/lib/converters/types";

/**
 * Turns formatted clipboard content (web pages, Google Docs, Word, Excel, Sheets) into
 * Markdown. Everything is parsed in an inert document: no scripts run and no images load.
 */

const FORMATTING =
  "h1,h2,h3,h4,h5,h6,a[href],strong,b,em,i,del,s,strike,ul,ol,table,pre,code,blockquote,img,hr,sup,sub,[data-tex]";

/** Plain text that is already Markdown, as copied from this app, Obsidian or a raw file. */
const MARKDOWN_SOURCE = [
  /^#{1,6} \S/m,
  /^(?:```|~~~)/m,
  /^\|.*\|[ \t]*\n\|[ \t]*:?-+/m,
  /\[[^\]\n]+\]\((?:https?:|mailto:|#|\.{0,2}\/)[^)\s]*\)/,
  /(?:^|\s)\*\*\S[^*\n]*\*\*(?=\W|$)/m,
  /^[-*+] \[[ xX]\] /m,
];

/**
 * The clipboard's HTML when converting it would add something over its plain text; null when
 * the plain text is the better source.
 */
export function formattedClipboardHtml(data: DataTransfer | null) {
  if (!data) return null;
  // Code editors put syntax colors on the clipboard; the text is what was copied.
  if ([...data.types].includes("vscode-editor-data")) return null;
  const html = data.getData("text/html");
  const text = data.getData("text/plain");
  // An image copied from a page has HTML but no text; it is pasted as a file.
  if (!html || !text.trim() || html.length > DEFAULT_CONVERSION_LIMITS.maxGeneratedHtmlChars) return null;
  return MARKDOWN_SOURCE.some((pattern) => pattern.test(text.replace(/\r\n?/g, "\n"))) ? null : html;
}

/** Markdown for clipboard HTML, or null when it carries no formatting worth converting. */
export async function clipboardHtmlToMarkdown(html: string) {
  const body = cleanClipboardHtml(html);
  if (!body) return null;
  const { htmlToMarkdown } = await import("@/lib/converters/text-converters");
  const markdown = await htmlToMarkdown(body, { compact: true });
  return markdown.replace(/\u00a0/g, " ").replace(/[ \t]+$/gm, "").trim() || null;
}

/**
 * Text to insert so that pasted blocks (headings, lists, tables) start and end on their own
 * lines, given what surrounds the insertion point.
 */
export function fitPastedMarkdown(markdown: string, before: string, after: string) {
  const isBlock = markdown.includes("\n") || /^(?:#{1,6} |[-*+] |\d+[.)] |> |\||```|\$\$|---$)/.test(markdown);
  if (!isBlock) return markdown;
  const lineBefore = before.slice(before.lastIndexOf("\n") + 1);
  const previousLine = before.slice(0, Math.max(0, before.length - lineBefore.length - 1)).split("\n").pop() ?? "";
  const lead = lineBefore.trim() ? "\n\n" : previousLine.trim() ? "\n" : "";
  const nextLines = after.split("\n", 2);
  const tail = nextLines[0].trim() ? "\n\n" : (nextLines[1] ?? "").trim() ? "\n" : "";
  return `${lead}${markdown}${tail}`;
}

function cleanClipboardHtml(html: string) {
  const document = new DOMParser().parseFromString(html, "text/html");
  const { body } = document;
  if (isCopiedCode(body)) return null;

  const each = (selector: string, action: (element: HTMLElement) => void) =>
    body.querySelectorAll<HTMLElement>(selector).forEach(action);

  each(".katex-display, .katex", (element) => replaceMath(element));
  each("script, style, meta, link, title, template, noscript, colgroup, svg, button, [hidden]", (element) => element.remove());
  each("[style]", (element) => {
    if (/display:\s*none|mso-hide:\s*all/i.test(element.getAttribute("style") ?? "")) element.remove();
  });
  buildWordLists(body);
  each("b, strong, span, i, em", applyInlineStyles);
  each("a", cleanLink);
  each("img", (image) => {
    // Embedded and file:// pictures cannot be linked to from Markdown.
    if (!/^https?:/i.test(image.getAttribute("src") ?? "")) image.remove();
  });
  each("pre", (pre) => {
    if (pre.querySelector("code")) return;
    pre.querySelectorAll("br").forEach((lineBreak) => lineBreak.replaceWith("\n"));
    const code = document.createElement("code");
    code.textContent = pre.textContent;
    pre.replaceChildren(code);
  });
  each("ul > ul, ul > ol, ol > ul, ol > ol", (list) => {
    // Google Docs nests lists beside the item they belong to.
    if (list.previousElementSibling?.nodeName === "LI") list.previousElementSibling.append(list);
  });
  each("li", (item) => {
    item.querySelectorAll(":scope > p, :scope > div").forEach((block, index) => {
      if (index === 0) unwrap(block);
    });
  });
  // Innermost first, so a layout table is unwrapped after the tables inside it are rebuilt.
  [...body.querySelectorAll("table")].reverse().forEach(rebuildTable);

  return body.querySelector(FORMATTING) ? body : null;
}

/** Code editors and terminals copy one monospaced, pre-formatted block. */
function isCopiedCode(body: HTMLElement) {
  const blocks = [...body.children].filter((element) => element.nodeName !== "META" && element.nodeName !== "STYLE");
  if (blocks.length !== 1) return false;
  const style = blocks[0].getAttribute("style") ?? "";
  return blocks[0].nodeName === "PRE" || (/white-space:\s*pre/i.test(style) && /mono|menlo|consolas|courier/i.test(style));
}

/** Rendered math repeats each formula as MathML and as layout; its TeX source is what to keep. */
function replaceMath(element: HTMLElement) {
  if (!element.isConnected) return;
  const tex = element.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
  if (!tex) return;
  const display = element.classList.contains("katex-display");
  const replacement = element.ownerDocument.createElement(display ? "div" : "span");
  replacement.dataset.tex = tex;
  replacement.textContent = tex;
  element.replaceWith(replacement);
}

/** Google Docs and some editors express bold, italic and strikethrough only as styles. */
function applyInlineStyles(element: HTMLElement) {
  const style = element.getAttribute("style") ?? "";
  const weight = /font-weight:\s*(\w+)/i.exec(style)?.[1].toLowerCase();
  const isBoldTag = element.nodeName === "B" || element.nodeName === "STRONG";
  if (isBoldTag) {
    // Google Docs wraps everything it copies in <b style="font-weight:normal">.
    if (weight === "normal" || weight === "400" || element.closest("h1,h2,h3,h4,h5,h6")) unwrap(element);
    return;
  }
  if (element.nodeName !== "SPAN" || !element.textContent?.trim()) return;
  const wrappers: string[] = [];
  if ((weight === "bold" || Number(weight) >= 600) && !element.closest("b,strong,h1,h2,h3,h4,h5,h6,th")) wrappers.push("strong");
  if (/font-style:\s*italic/i.test(style) && !element.closest("i,em")) wrappers.push("em");
  if (/text-decoration[\w-]*:[^;]*line-through/i.test(style) && !element.closest("s,del,strike")) wrappers.push("del");
  for (const name of wrappers) {
    const wrapper = element.ownerDocument.createElement(name);
    wrapper.append(...element.childNodes);
    element.append(wrapper);
  }
}

function cleanLink(link: HTMLElement) {
  const href = link.getAttribute("href") ?? "";
  if (!link.textContent?.trim() && !link.querySelector("img")) link.remove();
  // In-page and local links lead nowhere once pasted.
  else if (!/^(?:https?:|mailto:|tel:)/i.test(href)) unwrap(link);
  else link.removeAttribute("title");
}

/** Word copies lists as paragraphs that carry their level and a typed-out marker. */
function buildWordLists(body: HTMLElement) {
  let open: { list: HTMLElement; level: number }[] = [];
  let previous: Element | null = null;
  for (const paragraph of body.querySelectorAll<HTMLElement>("p[style*='mso-list']")) {
    const level = Number(/mso-list:[^;]*\blevel(\d+)/i.exec(paragraph.getAttribute("style") ?? "")?.[1]);
    if (!level) continue;
    if (paragraph.previousElementSibling !== previous || !previous) open = [];
    const marker = [...paragraph.querySelectorAll<HTMLElement>("span")].find((span) => /mso-list:\s*ignore/i.test(span.getAttribute("style") ?? ""));
    const ordered = /^\s*\(?(?:\d+|[a-z]{1,5})[.)]/i.test(marker?.textContent ?? "");
    marker?.remove();

    const item = body.ownerDocument.createElement("li");
    item.append(...paragraph.childNodes);
    while (open.length && open[open.length - 1].level > level) open.pop();
    const current = open[open.length - 1];
    if (current?.level === level) {
      current.list.append(item);
      paragraph.remove();
    } else {
      const list = body.ownerDocument.createElement(ordered ? "ol" : "ul");
      list.append(item);
      const parentItem = current?.list.lastElementChild;
      if (parentItem) {
        parentItem.append(list);
        paragraph.remove();
      } else {
        paragraph.replaceWith(list);
        previous = list;
      }
      open.push({ list, level });
    }
  }
}

/**
 * Rebuilds a table in the only shape Markdown has: a header row, then rows of single-line
 * cells. Tables used for layout are replaced by their content.
 */
function rebuildTable(table: HTMLTableElement) {
  const document = table.ownerDocument;
  const rows = [...table.rows].filter((row) => row.cells.length);
  const isLayout = table.getAttribute("role") === "presentation" || table.querySelector("table") || rows.every((row) => row.cells.length === 1 && rows.length === 1);
  if (isLayout) {
    const content = document.createElement("div");
    for (const cell of rows.flatMap((row) => [...row.cells])) {
      const block = document.createElement("div");
      block.append(...cell.childNodes);
      content.append(block);
    }
    table.replaceWith(content);
    return;
  }

  const rebuilt = document.createElement("table");
  const head = rebuilt.createTHead();
  const tableBody = rebuilt.createTBody();
  const width = Math.max(...rows.map((row) => [...row.cells].reduce((total, cell) => total + span(cell.colSpan), 0)));
  /** Columns still covered by a cell from an earlier row. */
  const covered = new Array<number>(width).fill(0);
  rows.forEach((row, index) => {
    const target = (index === 0 ? head : tableBody).insertRow();
    const add = (cell?: HTMLTableCellElement) => {
      const copy = document.createElement(index === 0 ? "th" : "td");
      if (cell) {
        flattenCell(cell);
        copy.append(...cell.childNodes);
        const align = cell.getAttribute("align") || /text-align:\s*(left|right|center)/i.exec(cell.getAttribute("style") ?? "")?.[1];
        if (align) copy.setAttribute("align", align.toLowerCase());
      }
      target.append(copy);
    };
    const cells = [...row.cells];
    for (let column = 0; column < width; ) {
      if (covered[column] > 0) {
        covered[column] -= 1;
        add();
        column += 1;
        continue;
      }
      const cell = cells.shift();
      add(cell);
      const columns = cell ? Math.min(span(cell.colSpan), width - column) : 1;
      const extraRows = cell ? span(cell.rowSpan) - 1 : 0;
      for (let offset = 0; offset < columns; offset += 1) {
        if (offset) add();
        covered[column + offset] = extraRows;
      }
      column += columns;
    }
  });
  const caption = table.caption?.textContent?.trim();
  if (caption) {
    const paragraph = document.createElement("p");
    paragraph.textContent = caption;
    table.before(paragraph);
  }
  table.replaceWith(rebuilt);
}

function span(value: number) {
  return Math.min(Math.max(1, value || 1), 1_000);
}

/** A Markdown table cell is one line, so line breaks and blocks become spaces. */
function flattenCell(cell: HTMLElement) {
  cell.querySelectorAll("br").forEach((lineBreak) => lineBreak.replaceWith(" "));
  cell.querySelectorAll("p, div, ul, ol, li, h1, h2, h3, h4, h5, h6, blockquote, pre, hr").forEach((block) => {
    block.after(" ");
    unwrap(block);
  });
}

function unwrap(element: Element) {
  element.replaceWith(...element.childNodes);
}
