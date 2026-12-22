import { expect, test } from "vitest";
import { mainPageContent } from "@/lib/converters/page-content";

const text = (result: ReturnType<typeof mainPageContent>) =>
  (typeof result.html === "string" ? result.html : (result.html.textContent ?? "")).replace(/\s+/g, " ").trim();
const long = "Body text. ".repeat(30).trim();

test("keeps the main region and drops the menus inside and around it", () => {
  const result = mainPageContent(
    `<header>Site</header><nav>Menu</nav><main><header><h1>Title</h1></header><div role="navigation">Tabs</div><p>${long}</p><aside>Note</aside></main><footer>Legal</footer>`,
  );
  expect(result.removed).toBe(true);
  expect(text(result)).toBe(`Title${long}Note`);
});

test("keeps the whole body when there is no single, substantial main region", () => {
  expect(text(mainPageContent(`<nav>Menu</nav><article>One</article><article>Two</article><footer>Legal</footer>`))).toBe("OneTwo");
  expect(text(mainPageContent(`<main>Hi</main><div>${long}</div>`))).toContain(long);
});

test("leaves ordinary documents unchanged", () => {
  for (const html of ["<h1>Report</h1><p>Text</p>", "<header><h1>Report</h1></header><p>Text</p>", "<nav>Only links</nav>"]) {
    expect(mainPageContent(html)).toEqual({ html, removed: false });
  }
});
