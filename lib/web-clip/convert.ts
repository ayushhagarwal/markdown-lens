import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { cloneVisible, findContentRoot, prepareContent } from "./prepare";

export type ClipOptions = {
  /** Keep image references (as remote URLs). */
  includeImages?: boolean;
  /** Add a "Source:" line under the title. */
  includeSource?: boolean;
};

export type WebClip = {
  title: string;
  markdown: string;
  url?: string;
  /** Characters in the page's HTML before conversion, for a before/after comparison. */
  htmlCharacters: number;
};

type ClipContext = ClipOptions & { title?: string; url?: string; baseUrl?: string; wholePage: boolean; htmlCharacters: number };

/** Converts a page that is open in the browser, or the user's selection in it. */
export function clipDocument(document: Document, options: ClipOptions & { selectionOnly?: boolean } = {}): WebClip {
  const url = document.location?.href;
  const context = { ...options, title: pageTitle(document), url, baseUrl: document.baseURI };
  if (options.selectionOnly) {
    const selected = selectedContent(document);
    if (!selected) throw new Error("Select some text on the page first.");
    return build(selected, { ...context, wholePage: false, htmlCharacters: selected.innerHTML.length });
  }
  const copy = cloneVisible(findContentRoot(document.body));
  return build(copy, { ...context, wholePage: true, htmlCharacters: document.documentElement.outerHTML.length });
}

/** Converts HTML text: a paste from a web page, or a saved .html file. Nothing in it runs or loads. */
export function clipHtml(html: string, options: ClipOptions & { wholePage?: boolean; url?: string } = {}): WebClip {
  const document = new DOMParser().parseFromString(html, "text/html");
  const base = document.querySelector("base")?.getAttribute("href");
  const canonical = document.querySelector("link[rel='canonical']")?.getAttribute("href") ?? undefined;
  const url = options.url ?? savedFrom(html) ?? (canonical && /^https?:/i.test(canonical) ? canonical : undefined);
  const wholePage = options.wholePage ?? false;
  const root = wholePage ? findContentRoot(document.body) : document.body;
  const baseUrl = base && /^https?:/i.test(base) ? base : url;
  return build(root, { ...options, title: pageTitle(document), url, baseUrl, wholePage, htmlCharacters: html.length });
}

function build(root: HTMLElement, context: ClipContext): WebClip {
  prepareContent(root, { baseUrl: context.baseUrl, includeImages: context.includeImages ?? true, wholePage: context.wholePage });
  const body = tidy(createService().turndown(root));
  if (!body) throw new Error("No readable text was found to convert.");
  const heading = /^# (.+)$/m.exec(stripFences(body))?.[1];
  const title = context.title || (heading ? plain(heading) : "") || "Web page";
  const source = context.includeSource !== false && context.url && /^https?:/i.test(context.url) ? `Source: <${context.url}>` : "";
  let markdown = body;
  if (context.wholePage && !heading) markdown = [`# ${title}`, source, body].filter(Boolean).join("\n\n");
  else if (source && context.wholePage) markdown = body.replace(/^# .+$/m, (line) => `${line}\n\n${source}`);
  else if (source) markdown = `${body}\n\n${source}`;
  return { title, markdown: `${markdown}\n`, url: context.url, htmlCharacters: context.htmlCharacters };
}

function createService() {
  const service = new TurndownService({
    headingStyle: "atx",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    strongDelimiter: "**",
    hr: "---",
  });
  service.use(gfm);
  service.addRule("clipMath", {
    filter: (node) => node.nodeName === "CODE" && node.hasAttribute("data-clip-math"),
    replacement: (_content, node) => {
      const element = node as HTMLElement;
      const tex = (element.textContent ?? "").trim();
      return element.getAttribute("data-clip-math") === "block" ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex.replace(/\s*\n\s*/g, " ")}$`;
    },
  });
  service.addRule("clipTask", {
    filter: (node) => node.nodeName === "CODE" && node.hasAttribute("data-clip-task"),
    replacement: (_content, node) => `[${(node as HTMLElement).getAttribute("data-clip-task")}] `,
  });
  service.addRule("clipListItem", {
    filter: "li",
    replacement: (content, node) => {
      const parent = node.parentNode as HTMLElement | null;
      let marker = "- ";
      if (parent?.nodeName === "OL") {
        const start = Number(parent.getAttribute("start") ?? 1);
        const items = Array.from(parent.children).filter((child) => child.nodeName === "LI");
        marker = `${(Number.isFinite(start) ? start : 1) + items.indexOf(node as HTMLElement)}. `;
      }
      const text = content.trim().replace(/^(\[[ x]\]) +/, "$1 ").replace(/\n/g, `\n${" ".repeat(marker.length)}`).replace(/^[ \t]+$/gm, "");
      return text ? `${marker}${text}${node.nextSibling ? "\n" : ""}` : "";
    },
  });
  service.addRule("clipFence", {
    filter: (node) => node.nodeName === "PRE" && node.firstChild?.nodeName === "CODE",
    replacement: (_content, node) => {
      const code = node.firstChild as HTMLElement;
      const text = code.textContent ?? "";
      const language = /language-(\S+)/.exec(code.className)?.[1] ?? "";
      const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length));
      const ticks = "`".repeat(Math.max(3, longest + 1));
      return `\n\n${ticks}${language}\n${text}\n${ticks}\n\n`;
    },
  });
  service.addRule("clipTable", {
    filter: "table",
    replacement: (_content, node) => tableMarkdown(node as HTMLTableElement, service),
  });
  return service;
}

function tableMarkdown(table: HTMLTableElement, service: TurndownService) {
  const rows = Array.from(table.rows).map((row) =>
    Array.from(row.cells).flatMap((cell) => {
      const span = Math.min(Math.max(1, cell.colSpan || 1), 50);
      return [cellMarkdown(cell, service), ...Array.from({ length: span - 1 }, () => "")];
    }),
  ).filter((row) => row.some(Boolean));
  if (!rows.length) return "";
  const width = Math.max(...rows.map((row) => row.length));
  const line = (row: string[]) => `| ${Array.from({ length: width }, (_, index) => row[index] ?? "").join(" | ")} |`;
  const caption = table.caption?.textContent?.replace(/\s+/g, " ").trim();
  const [head, ...rest] = rows;
  return `\n\n${caption ? `${service.escape(caption)}\n\n` : ""}${[line(head), line(Array.from({ length: width }, () => "---")), ...rest.map(line)].join("\n")}\n\n`;
}

function cellMarkdown(cell: HTMLTableCellElement, service: TurndownService) {
  const copy = cell.cloneNode(true) as HTMLElement;
  // A cell is one line: code blocks become inline code and list items are separated.
  copy.querySelectorAll("pre").forEach((pre) => {
    const code = copy.ownerDocument.createElement("code");
    code.textContent = (pre.textContent ?? "").replace(/\s+/g, " ").trim();
    pre.replaceWith(code);
  });
  copy.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach((heading) => {
    const strong = copy.ownerDocument.createElement("strong");
    strong.append(...Array.from(heading.childNodes));
    heading.replaceWith(strong, " ");
  });
  copy.querySelectorAll("ul, ol").forEach((list) => {
    const items = Array.from(list.children).filter((child) => child.nodeName === "LI");
    const block = copy.ownerDocument.createElement("span");
    items.forEach((item, index) => block.append(index ? "; " : "", ...Array.from(item.childNodes)));
    list.replaceWith(" ", block, " ");
  });
  return service.turndown(copy).replace(/\s+/g, " ").trim().replace(/(^|[^\\])\|/g, "$1\\|").replace(/(^|[^\\])\|/g, "$1\\|");
}

function tidy(markdown: string) {
  // Leave fenced code exactly as it was.
  return markdown
    .split(/(^(`{3,})[^\n]*\n[\s\S]*?^\2[ \t]*$)/m)
    .filter((_, index) => index % 3 !== 2)
    .map((part, index) => (index % 2 ? part : part.replace(/\u00a0/g, " ").replace(/[\u200b\ufeff]/g, "").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n")))
    .join("")
    .trim();
}

const stripFences = (markdown: string) => markdown.replace(/^(`{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "");

const plain = (markdown: string) => markdown.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`\\]/g, "").trim();

function pageTitle(document: Document) {
  const og = document.querySelector("meta[property='og:title']")?.getAttribute("content");
  return (og || document.title || "").replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Chrome and Edge write the original address at the top of a saved page. */
function savedFrom(html: string) {
  return /<!--\s*saved from url=\(\d+\)(https?:\/\/\S+?)\s*-->/i.exec(html.slice(0, 2_000))?.[1];
}

export function hasSelection(document: Document) {
  const selection = document.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim());
}

function selectedContent(document: Document) {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || !selection.toString().trim()) return null;
  const holder = document.createElement("div");
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const range = selection.getRangeAt(index);
    const fragment = range.cloneContents();
    const ancestor = range.commonAncestorContainer;
    const element = ancestor.nodeType === 1 ? (ancestor as Element) : ancestor.parentElement;
    // Keep the wrapper when the selection sits inside one list, table, or code block.
    const wrapper = element?.closest("pre, table, ul, ol, blockquote");
    if (wrapper) {
      const shell = wrapper.cloneNode(false) as Element;
      shell.append(fragment);
      holder.append(shell);
    } else holder.append(fragment);
  }
  return holder;
}
