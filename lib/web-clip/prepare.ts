/**
 * Picks the readable part of a web page and tidies it for Markdown conversion.
 * Pure DOM code shared by the site and the browser extension. The live page is
 * only read: every change happens on a detached copy.
 */

const CONTENT_SELECTOR = "main, article, [role='main']";
const MIN_CONTENT_CHARACTERS = 140;

/** Never content, wherever it appears. */
const ALWAYS_REMOVE = [
  "script", "style", "noscript", "template", "iframe", "object", "embed", "canvas", "svg", "link", "meta",
  "input", "select", "textarea", "dialog", "audio", "video", "map",
  "[hidden]", "[role='dialog']", "[role='alertdialog']", "[aria-modal='true']",
].join(",");

/** Page furniture, removed only when a whole page (not a selection) is converted. */
const PAGE_FURNITURE = [
  "nav", "aside", "[role='navigation']", "[role='complementary']", "[role='search']", "[role='banner']",
  "[role='contentinfo']", "[role='menu']", "[role='menubar']", "[role='toolbar']",
].join(",");

const HEADINGS = "h1,h2,h3,h4,h5,h6";
const BLOCKS = "address,article,blockquote,details,div,dl,dd,dt,figure,footer,h1,h2,h3,h4,h5,h6,header,hr,li,main,ol,p,pre,section,table,ul";

export type PrepareOptions = { baseUrl?: string; includeImages: boolean; wholePage: boolean };

const textLength = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim().length;

/** The element that holds the main content: an article, a main region, or the body. */
export function findContentRoot(body: HTMLElement): HTMLElement {
  const bodyLength = textLength(body);
  const candidates = Array.from(body.querySelectorAll<HTMLElement>(CONTENT_SELECTOR))
    .filter((element) => !isHidden(element))
    .map((element) => ({ element, length: textLength(element) }))
    .filter(({ length }) => length >= MIN_CONTENT_CHARACTERS && length >= bodyLength * 0.2);
  if (!candidates.length) return body;
  const longest = Math.max(...candidates.map(({ length }) => length));
  // Prefer the tightest region that still holds most of the text, so related-post
  // lists around an article are left out but a feed of articles is kept whole.
  return candidates.filter(({ length }) => length >= longest * 0.6).sort((left, right) => left.length - right.length)[0].element;
}

/** Copies an element, leaving out parts the page is not displaying. */
export function cloneVisible(root: HTMLElement): HTMLElement {
  const copy = root.cloneNode(true) as HTMLElement;
  const view = root.ownerDocument.defaultView;
  if (!view || !root.isConnected) return copy; // A parsed (inert) document has no layout.
  const originals = root.querySelectorAll<HTMLElement>("*");
  const copies = copy.querySelectorAll<HTMLElement>("*");
  const dropped: Element[] = [];
  let skip: Element | null = null;
  for (let index = 0; index < originals.length; index += 1) {
    const original = originals[index];
    if (skip?.contains(original)) continue;
    skip = null;
    // Formula sources are hidden visually but hold the original LaTeX.
    if (original.closest("math, .katex-mathml, .mwe-math-element, mjx-container")) continue;
    if (original instanceof view.HTMLImageElement && original.currentSrc) copies[index].setAttribute("src", original.currentSrc);
    const style = view.getComputedStyle(original);
    if (style.display === "none" || style.position === "fixed") {
      dropped.push(copies[index]);
      skip = original;
    }
  }
  dropped.forEach((element) => element.remove());
  return copy;
}

/** Cleans a detached copy in place. */
export function prepareContent(root: HTMLElement, options: PrepareOptions) {
  protectMath(root);
  flattenEditors(root);
  remove(root, ALWAYS_REMOVE);
  Array.from(root.querySelectorAll<HTMLElement>("[style]")).filter(isHidden).forEach((element) => element.remove());
  if (options.wholePage) {
    remove(root, PAGE_FURNITURE);
    // A header or footer inside an article or section belongs to the content.
    Array.from(root.querySelectorAll("header, footer"))
      .filter((element) => !element.closest("article, section, main") && !element.querySelector("h1"))
      .forEach((element) => element.remove());
    remove(root, ".sr-only, .visually-hidden, .screen-reader-text, .mw-editsection, .noprint");
  }
  unwrapButtons(root);
  removeHeadingAnchors(root);
  normalizeCode(root);
  normalizeTables(root);
  resolveImages(root, options);
  resolveLinks(root, options.baseUrl);
  return root;
}

function remove(root: Element, selector: string) {
  root.querySelectorAll(selector).forEach((element) => element.remove());
}

function unwrap(element: Element) {
  element.replaceWith(...Array.from(element.childNodes));
}

function isHidden(element: HTMLElement) {
  return element.style?.display === "none" || element.style?.visibility === "hidden" || element.hidden;
}

/** Swaps rendered formulas (KaTeX, MathJax, MediaWiki, MathML) for their LaTeX source. */
function protectMath(root: HTMLElement) {
  for (const annotation of Array.from(root.querySelectorAll("annotation[encoding='application/x-tex']"))) {
    const tex = annotation.textContent?.trim();
    const math = annotation.closest("math");
    if (!tex || !math) continue;
    const display = math.closest(".katex-display") ?? (math.getAttribute("display") === "block" ? math : null);
    const outer = math.closest(".katex-display") ?? math.closest(".katex, .mwe-math-element, mjx-container") ?? math;
    if (!root.contains(outer) || outer === root) continue;
    const holder = root.ownerDocument.createElement("code");
    holder.setAttribute("data-clip-math", display ? "block" : "inline");
    holder.textContent = tex;
    outer.replaceWith(holder);
  }
}

/** Keeps task-list state before form controls are dropped. */
function flattenEditors(root: HTMLElement) {
  for (const box of Array.from(root.querySelectorAll<HTMLInputElement>("li input[type='checkbox']"))) {
    const holder = root.ownerDocument.createElement("code");
    holder.setAttribute("data-clip-task", box.checked || box.hasAttribute("checked") ? "x" : " ");
    holder.textContent = "task";
    box.replaceWith(holder);
  }
}

function unwrapButtons(root: HTMLElement) {
  for (const button of Array.from(root.querySelectorAll("button, [role='button']"))) {
    if (button.matches("summary") || button.closest(`${HEADINGS}, summary`)) unwrap(button);
    else if (button.matches("button")) button.remove();
  }
}

/** Removes the "#" or "¶" permalinks that documentation sites add to headings. */
function removeHeadingAnchors(root: HTMLElement) {
  for (const link of Array.from(root.querySelectorAll("h1 a, h2 a, h3 a, h4 a, h5 a, h6 a"))) {
    const text = link.textContent?.trim() ?? "";
    if (/^[#¶§🔗\u200b]*$/u.test(text)) link.remove();
    else if (link.getAttribute("href")?.startsWith("#")) unwrap(link);
  }
}

function normalizeCode(root: HTMLElement) {
  for (const pre of Array.from(root.querySelectorAll("pre"))) {
    pre.querySelectorAll("button, .lineno, .line-number, .line-numbers, .linenos, .gutter").forEach((element) => element.remove());
    pre.querySelectorAll("br").forEach((element) => element.replaceWith("\n"));
    const language = codeLanguage(pre);
    // Some highlighters put each line in its own block with no newline between them.
    const lines = Array.from(pre.querySelectorAll("div, .line, [data-line]")).filter((line) => !line.querySelector("div, .line, [data-line]"));
    if (lines.length > 1 && !lines.some((line) => /\n/.test(line.textContent ?? "") || /\n/.test(siblingText(line)))) {
      lines.slice(0, -1).forEach((line) => line.append("\n"));
    }
    const code = root.ownerDocument.createElement("code");
    if (language) code.className = `language-${language}`;
    code.textContent = (pre.textContent ?? "").replace(/\u00a0/g, " ").replace(/^\n+|\s+$/g, "");
    if (!code.textContent) pre.remove();
    else pre.replaceChildren(code);
  }
}

const siblingText = (element: Element) => (element.nextSibling?.nodeType === 3 ? element.nextSibling.textContent ?? "" : "");

function codeLanguage(pre: Element) {
  const sources = [pre, pre.querySelector("code"), pre.parentElement, pre.parentElement?.parentElement];
  for (const element of sources) {
    if (!element) continue;
    const named = element.getAttribute("data-lang") ?? element.getAttribute("data-language");
    if (named && /^[\w+#.-]{1,24}$/.test(named)) return named.toLowerCase();
    const match = /(?:^|\s)(?:language|lang|highlight-source|brush:)-?\s?([\w+#-]{1,24})/.exec(element.getAttribute("class") ?? "");
    if (match) return match[1].toLowerCase();
  }
  return "";
}

/** Turns layout tables into plain blocks; data tables stay. */
function normalizeTables(root: HTMLElement) {
  for (const table of Array.from(root.querySelectorAll("table")).reverse()) {
    const rows = Array.from(table.rows);
    const layout = /^(presentation|none)$/.test(table.getAttribute("role") ?? "")
      || table.querySelector("table")
      || (rows.length > 0 && rows.every((row) => row.cells.length <= 1));
    if (!layout) continue;
    const block = root.ownerDocument.createElement("div");
    for (const cell of Array.from(table.querySelectorAll("caption, td, th")).filter((cell) => cell.closest("table") === table)) {
      const part = root.ownerDocument.createElement("div");
      part.append(...Array.from(cell.childNodes));
      block.append(part);
    }
    table.replaceWith(block);
  }
}

function resolveImages(root: HTMLElement, options: PrepareOptions) {
  for (const image of Array.from(root.querySelectorAll("img"))) {
    const raw = [image.getAttribute("src"), image.getAttribute("data-src"), image.getAttribute("data-original"), firstSrcset(image)]
      .find((value) => value && !/^(data|blob|javascript):/i.test(value.trim()));
    const url = raw ? resolveUrl(raw, options.baseUrl) : null;
    const pixel = image.getAttribute("width") === "1" || image.getAttribute("height") === "1";
    if (!options.includeImages || !url || pixel) {
      image.remove();
      continue;
    }
    image.setAttribute("src", url.replace(/\(/g, "%28").replace(/\)/g, "%29"));
    image.setAttribute("alt", (image.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim());
    image.removeAttribute("title");
  }
}

function firstSrcset(image: Element) {
  return (image.getAttribute("srcset") ?? image.getAttribute("data-srcset"))?.trim().split(/\s+/)[0];
}

function resolveLinks(root: HTMLElement, baseUrl?: string) {
  for (const link of Array.from(root.querySelectorAll("a"))) {
    const href = link.getAttribute("href");
    const url = href ? resolveUrl(href, baseUrl) : null;
    if (!url || (!link.textContent?.trim() && !link.querySelector("img"))) {
      unwrap(link);
      continue;
    }
    link.setAttribute("href", url);
    link.removeAttribute("title");
    if (link.querySelector(BLOCKS)) flattenBlockLink(link);
  }
}

/** Markdown links cannot span blocks, so a linked card becomes one linked heading or line. */
function flattenBlockLink(link: HTMLAnchorElement) {
  const inner = link.querySelector(HEADINGS) ?? (link.querySelectorAll("p").length === 1 ? link.querySelector("p") : null);
  if (inner) {
    const replacement = link.cloneNode(false) as HTMLAnchorElement;
    replacement.append(...Array.from(inner.childNodes));
    inner.append(replacement);
    unwrap(link);
    return;
  }
  const text = Array.from(link.querySelectorAll(BLOCKS))
    .filter((block) => !block.querySelector(BLOCKS))
    .map((block) => block.textContent?.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
  link.textContent = text || (link.textContent ?? "").replace(/\s+/g, " ").trim();
  const block = root(link).createElement("p");
  link.replaceWith(block);
  block.append(link);
}

const root = (element: Element) => element.ownerDocument;

/** Absolute http(s)/mailto/tel URL, or null for anything that should not become a link. */
export function resolveUrl(value: string, baseUrl?: string): string | null {
  const trimmed = value.trim();
  // Control characters and spaces can disguise a scheme ("java\nscript:").
  const compact = Array.from(trimmed).filter((character) => character.charCodeAt(0) > 32).join("");
  if (/^[a-z][a-z0-9+.-]*:/i.test(compact)) {
    if (!/^(https?|mailto|tel):/i.test(compact)) return null;
    try {
      return new URL(trimmed).href;
    } catch {
      return null;
    }
  }
  if (!baseUrl) return compact || null;
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return null;
  }
}
