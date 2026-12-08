import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { describe, expect, it } from "vitest";
import { previewRehypePlugins, previewRemarkPlugins, previewRemarkRehypeOptions } from "@/lib/markdown-html";

function render(markdown: string) {
  return renderToStaticMarkup(
    createElement(
      ReactMarkdown,
      {
        remarkPlugins: previewRemarkPlugins,
        remarkRehypeOptions: previewRemarkRehypeOptions,
        rehypePlugins: previewRehypePlugins,
      },
      markdown,
    ),
  );
}

describe("raw HTML in the preview", () => {
  it("renders the HTML GitHub allows", () => {
    const html = render("Line one<br>line two\n\n<details><summary>More</summary>\n\nHidden **text**\n\n</details>\n\nPress <kbd>Ctrl</kbd>");
    expect(html).toContain("Line one<br/>line two");
    expect(html).toContain("<details><summary>More</summary>");
    expect(html).toContain("<strong>text</strong>");
    expect(html).toContain("<kbd>Ctrl</kbd>");
    expect(html).not.toContain("&lt;");
  });

  it("drops HTML comments, including PDF page markers", () => {
    const html = render("# Handbook\n\n<!-- Page 1 -->\n\nBody <!-- inline --> text");
    expect(html).not.toContain("Page 1");
    expect(html).not.toContain("inline");
    expect(html).not.toContain("&lt;!--");
    expect(html).toContain("Body");
  });

  it("strips scripts, event handlers, styles, iframes and javascript: links", () => {
    const html = render(
      '<script>alert(1)</script>\n\n<img src="x.png" onerror="alert(2)" style="position:fixed">\n\n<iframe src="https://example.com"></iframe>\n\n<a href="javascript:alert(3)">x</a>\n\n<form action="/x"><input name="q"></form>',
    );
    expect(html).not.toMatch(/<script|alert\(|onerror|style=|<iframe|javascript:|<form|name="q"/i);
    expect(html).toContain('src="x.png"');
  });

  it("prefixes ids from raw HTML and keeps links to them working", () => {
    const html = render('<div id="target">here</div>\n\n<a href="#target">jump</a>');
    expect(html).toContain('id="user-content-target"');
    expect(html).toContain('href="#user-content-target"');
  });

  it("keeps footnote links, heading anchors, task lists, math and code highlighting", () => {
    const html = render("# Title\n\nClaim[^1] and [up](#title).\n\n- [x] done\n\n$E=mc^2$\n\n```js\nconst a = 1;\n```\n\n[^1]: Note.");
    expect(html).toContain('<h1 id="title">');
    expect(html).toContain('href="#title"');
    expect(html).toContain('href="#user-content-fn-1"');
    expect(html).toContain('id="user-content-fn-1"');
    expect(html).toContain('href="#user-content-fnref-1"');
    expect(html).toContain('id="user-content-fnref-1"');
    expect(html).not.toContain("user-content-user-content");
    expect(html).toMatch(/<input type="checkbox"[^>]*checked=""/);
    expect(html).toContain('class="katex"');
    expect(html).toContain("hljs-keyword");
  });
});

describe("GitHub alerts", () => {
  it.each(["NOTE", "Tip", "important", "WARNING", "CAUTION"])("renders > [!%s] as an alert", (type) => {
    const html = render(`> [!${type}]\n> Useful information.`);
    const kind = type.toLowerCase();
    expect(html).toContain(`<div class="markdown-alert markdown-alert-${kind}">`);
    expect(html).toContain(`<p class="markdown-alert-title">${kind[0].toUpperCase()}${kind.slice(1)}</p>`);
    expect(html).toContain("<p>Useful information.</p>");
    expect(html).not.toContain("[!");
    expect(html).not.toContain("<blockquote");
  });

  it("keeps later paragraphs and formatting inside the alert", () => {
    const html = render("> [!WARNING]\n> **Careful** here.\n>\n> Second paragraph.");
    expect(html).toContain("<strong>Careful</strong> here.");
    expect(html).toContain("<p>Second paragraph.</p>");
  });

  it("handles a marker alone in the first paragraph", () => {
    const html = render("> [!NOTE]\n>\n> Body.");
    expect(html).toContain('class="markdown-alert markdown-alert-note"');
    expect(html).toContain("<p>Body.</p>");
    expect(html).not.toContain("<p></p>");
  });

  it("leaves ordinary quotes and unknown markers alone", () => {
    expect(render("> Just a quote")).toContain("<blockquote>");
    expect(render("> [!DANGER]\n> Not a GitHub type")).toContain("<blockquote>");
    expect(render("> [!NOTE] same line")).toContain("<blockquote>");
  });
});
