import type { Element, ElementContent, Root, RootContent } from "hast";
import type { Options as MarkdownOptions } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from "rehype-sanitize";
import rehypeSlug from "rehype-slug";

/**
 * What raw HTML in Markdown may produce in the preview: GitHub's own allow-list
 * (no scripts, styles, event handlers, iframes or forms; comments dropped;
 * `id`/`name` prefixed with `user-content-`), plus the math classes that
 * remark-math puts on code so KaTeX can still find them.
 */
export const previewSanitizeSchema: SanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [["className", /^language-./, "math-inline", "math-display"]],
  },
};

const ALERT_MARKER = /^\[!(note|tip|important|warning|caution)\][ \t]*(\r?\n|$)/i;

const ALERT_TITLES: Record<string, string> = {
  note: "Note",
  tip: "Tip",
  important: "Important",
  warning: "Warning",
  caution: "Caution",
};

/**
 * Turns GitHub alert blockquotes (`> [!NOTE]` on its own first line) into
 * `div.markdown-alert.markdown-alert-<type>` with a title, as GitHub renders them.
 */
export function rehypeGithubAlerts() {
  return (tree: Root) => {
    visitElements(tree, (element) => {
      if (element.tagName !== "blockquote") return;
      const type = takeAlertMarker(element);
      if (!type) return;
      element.tagName = "div";
      element.properties = { className: ["markdown-alert", `markdown-alert-${type}`] };
      element.children.unshift({
        type: "element",
        tagName: "p",
        properties: { className: ["markdown-alert-title"] },
        children: [{ type: "text", value: ALERT_TITLES[type] }],
      });
    });
  };
}

function takeAlertMarker(blockquote: Element) {
  const paragraph = blockquote.children.find((child): child is Element => child.type === "element");
  if (!paragraph || paragraph.tagName !== "p") return null;
  const first = paragraph.children[0];
  if (first?.type !== "text") return null;
  const match = ALERT_MARKER.exec(first.value);
  if (!match) return null;
  const rest = first.value.slice(match[0].length);
  const next = paragraph.children[1];
  // `[!NOTE]` must stand alone on its line: `[!NOTE] **text**` stays a quote.
  if (!match[2] && rest === "" && next && !(next.type === "text" && /^\r?\n/.test(next.value))) return null;

  if (rest) first.value = rest;
  else paragraph.children.shift();
  const lead = paragraph.children[0];
  if (lead?.type === "text") lead.value = lead.value.replace(/^\r?\n/, "");
  if (paragraph.children.every((child) => child.type === "text" && !child.value.trim())) {
    blockquote.children.splice(blockquote.children.indexOf(paragraph), 1);
  }
  return match[1].toLowerCase();
}

/**
 * The sanitizer prefixes ids (`fn-1` becomes `user-content-fn-1`) but not the
 * links that point at them. Point same-page links at the prefixed id when only
 * that one exists, so footnotes and `<a href="#x">` to `<div id="x">` still work.
 */
export function rehypeFragmentLinks(prefix = "user-content-") {
  return (tree: Root) => {
    const ids = new Set<string>();
    visitElements(tree, (element) => {
      if (typeof element.properties.id === "string") ids.add(element.properties.id);
    });
    visitElements(tree, (element) => {
      const href = element.properties.href;
      if (element.tagName !== "a" || typeof href !== "string" || !href.startsWith("#")) return;
      let target: string;
      try {
        target = decodeURIComponent(href.slice(1));
      } catch {
        return;
      }
      if (!target || ids.has(target) || !ids.has(`${prefix}${target}`)) return;
      element.properties.href = `#${prefix}${href.slice(1)}`;
    });
  };
}

function visitElements(node: Root | ElementContent | RootContent, visit: (element: Element) => void) {
  if (node.type === "element") visit(node);
  if ("children" in node) for (const child of node.children) visitElements(child, visit);
}

export const previewRemarkPlugins: NonNullable<MarkdownOptions["remarkPlugins"]> = [remarkGfm, remarkMath];

/** The sanitizer adds the `user-content-` prefix; adding it in remark-rehype too would double it. */
export const previewRemarkRehypeOptions: NonNullable<MarkdownOptions["remarkRehypeOptions"]> = { clobberPrefix: "" };

export const previewRehypePlugins: NonNullable<MarkdownOptions["rehypePlugins"]> = [
  // Raw HTML (<br>, <details>, <kbd>, <img>…) is parsed, then cut down to GitHub's
  // allow-list before anything else runs. HTML comments are dropped.
  rehypeRaw,
  [rehypeSanitize, previewSanitizeSchema],
  rehypeFragmentLinks,
  rehypeGithubAlerts,
  [rehypeKatex, { throwOnError: false, strict: false }],
  rehypeHighlight,
  rehypeSlug,
];
