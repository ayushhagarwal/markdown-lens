import { afterEach, describe, expect, it } from "vitest";
import { clipDocument, clipHtml } from "./convert";

const long = "This paragraph is long enough to count as the main content of the page. ".repeat(4).trim();
const paste = (html: string) => clipHtml(html).markdown.trim();

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

describe("clipHtml", () => {
  it("converts pasted structure", () => {
    expect(paste("<h2>Setup</h2><p>Run <strong>one</strong> <em>command</em>.</p><ul><li>First</li><li>Second<ol><li>Inner</li></ol></li></ul>")).toBe(
      "## Setup\n\nRun **one** *command*.\n\n- First\n- Second\n  1. Inner",
    );
  });

  it("drops scripts, forms, and unsafe links", () => {
    const markdown = paste("<p>Hi <a href='java\nscript:alert(1)'>bad</a> <a href='data:text/html,x'>worse</a></p><script>alert(1)</script><iframe src='https://x.test'></iframe><button>Buy</button>");
    expect(markdown).toBe("Hi bad worse");
  });

  it("keeps code languages and code text exactly", () => {
    const markdown = paste("<pre class='highlight'><button>Copy</button><code class='language-js'>const a = 1;\n\n\n\nconst b = `x`;</code></pre>");
    expect(markdown).toBe("```js\nconst a = 1;\n\n\n\nconst b = `x`;\n```");
  });

  it("uses a longer fence for code that contains a fence", () => {
    expect(paste("<pre><code>```js\nx\n```</code></pre>")).toBe("````\n```js\nx\n```\n````");
  });

  it("restores line breaks from line-per-element highlighters", () => {
    expect(paste("<pre><code><div>one</div><div>two</div></code></pre>")).toBe("```\none\ntwo\n```");
    expect(paste("<pre><code><span class='line'>one</span>\n<span class='line'>two</span></code></pre>")).toBe("```\none\ntwo\n```");
  });

  it("makes tables without header cells, escapes pipes, and keeps cells on one line", () => {
    expect(paste("<table><tr><td>Flag</td><td>Use</td></tr><tr><td><code>a|b</code></td><td><p>One</p><ul><li>x</li><li>y</li></ul></td></tr></table>")).toBe(
      "| Flag | Use |\n| --- | --- |\n| `a\\|b` | One x; y |",
    );
  });

  it("keeps column alignment when cells span columns", () => {
    expect(paste("<table><tr><th colspan='2'>Both</th><th>C</th></tr><tr><td>1</td><td>2</td><td>3</td></tr></table>")).toBe(
      "| Both |  | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |",
    );
  });

  it("flattens layout tables", () => {
    expect(paste("<table role='presentation'><tr><td><p>Left</p></td><td><p>Right</p></td></tr></table>")).toBe("Left\n\nRight");
  });

  it("keeps task list state", () => {
    expect(paste("<ul><li><input type='checkbox' checked> Done</li><li><input type='checkbox'> Open</li></ul>")).toBe("- [x] Done\n- [ ] Open");
  });

  it("turns rendered formulas back into LaTeX", () => {
    const katex = (tex: string) => `<span class="katex"><span class="katex-mathml"><math><semantics><mi>x</mi><annotation encoding="application/x-tex">${tex}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">x</span></span>`;
    expect(paste(`<p>Let ${katex("a_i^2")} be.</p><span class="katex-display">${katex("\\frac{a}{b}")}</span>`)).toBe("Let $a_i^2$ be.\n\n$$\n\\frac{a}{b}\n$$");
  });

  it("turns linked cards into one link", () => {
    expect(paste("<a href='https://x.test/a'><div><h3>Title</h3><p>Text</p></div></a>")).toBe("### [Title](https://x.test/a)\n\nText");
    expect(paste("<a href='https://x.test/a'><div>One</div><div>Two</div></a>")).toBe("[One Two](https://x.test/a)");
  });

  it("removes heading permalinks", () => {
    expect(paste("<h2>Install<a href='#install'>#</a></h2><h3><a href='#use'>Use</a></h3>")).toBe("## Install\n\n### Use");
  });

  it("finds the content of a saved page and its address", () => {
    const clip = clipHtml(
      `<!-- saved from url=(0024)https://example.com/docs/ --><title>Docs | Example</title><nav>Menu</nav><main><h1>Docs</h1><p>${long}</p><a href="../x">X</a><img src="/i.png" alt="I"></main><footer>Legal</footer>`,
      { wholePage: true },
    );
    expect(clip.markdown).toBe(`# Docs\n\nSource: <https://example.com/docs/>\n\n${long}\n\n[X](https://example.com/x)![I](https://example.com/i.png)\n`);
    expect(clip.title).toBe("Docs | Example");
  });

  it("can leave out images and the source line", () => {
    const clip = clipHtml(`<main><h1>T</h1><p>${long}<img src="https://x.test/i.png"></p></main>`, { wholePage: true, includeImages: false, includeSource: false, url: "https://x.test/" });
    expect(clip.markdown).toBe(`# T\n\n${long}\n`);
  });

  it("drops inline image data and tracking pixels", () => {
    expect(paste("<p>Text<img src='data:image/png;base64,AAAA'><img src='https://t.test/p.gif' width='1'></p>")).toBe("Text");
  });

  it("rejects empty input", () => {
    expect(() => clipHtml("<nav></nav>")).toThrow("No readable text");
  });

  it("does not treat a comment in code as the page title", () => {
    const clip = clipHtml(`<title>Install guide</title><main><p>${long}</p><pre><code># not a title</code></pre></main>`, { wholePage: true });
    expect(clip.markdown.startsWith("# Install guide\n\n")).toBe(true);
  });
});

describe("clipDocument", () => {
  it("reads the main content without changing the page", () => {
    document.title = "Page";
    document.body.innerHTML = `<header>Top</header><nav>Menu</nav><article><h1>Story</h1><p>${long}</p><p style="display:none">Secret</p><aside>Ads</aside></article><div role="dialog">Cookies</div>`;
    const before = document.body.innerHTML;
    const { markdown } = clipDocument(document, { includeSource: false });
    expect(markdown).toBe(`# Story\n\n${long}\n`);
    expect(document.body.innerHTML).toBe(before);
  });

  it("keeps a feed of articles whole", () => {
    document.body.innerHTML = `<main>${["A", "B", "C"].map((name) => `<article><h2>${name}</h2><p>${long}</p></article>`).join("")}</main>`;
    const { markdown } = clipDocument(document, { includeSource: false });
    expect(markdown.match(/^## /gm)).toHaveLength(3);
  });

  it("falls back to the body when there is no main region", () => {
    document.title = "Plain";
    document.body.innerHTML = `<div class="x"><p>${long}</p></div>`;
    expect(clipDocument(document, { includeSource: false }).markdown).toBe(`# Plain\n\n${long}\n`);
  });

  it("converts only the selection", () => {
    document.body.innerHTML = "<p>Before</p><ul><li id='a'>One</li><li id='b'>Two</li><li>Three</li></ul>";
    const range = document.createRange();
    range.setStartBefore(document.getElementById("a")!);
    range.setEndAfter(document.getElementById("b")!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    expect(clipDocument(document, { selectionOnly: true, includeSource: false }).markdown).toBe("- One\n- Two\n");
  });

  it("asks for a selection when there is none", () => {
    document.getSelection()!.removeAllRanges();
    expect(() => clipDocument(document, { selectionOnly: true })).toThrow("Select some text");
  });
});
