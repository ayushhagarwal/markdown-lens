import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("homepage puts every tool one click away", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Free Local Markdown Editor and Document Converter | Markdown Lens");
  await expect(page.getByRole("heading", { level: 1, name: "Drop a file. Get editable Markdown." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose a file", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try a sample PDF" })).toBeVisible();
  await expect(page.getByLabel("Choose a file to convert")).toHaveAttribute("accept", expect.stringContaining(".pdf"));

  const pdfLink = page.getByRole("navigation", { name: "Popular converters" }).getByRole("link", { name: "PDF" });
  await expect(pdfLink).toHaveAttribute("href", "/pdf-to-markdown");
  await pdfLink.focus();
  await expect(pdfLink).toHaveClass(/focus-visible:ring-2/);

  // Every capability is listed, filterable by stage and searchable.
  await expect(page.getByRole("heading", { level: 2, name: "Everything Markdown Lens can do" })).toBeVisible();
  await page.getByRole("group", { name: "Filter tools by stage" }).getByRole("button", { name: /Ship/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Send it out" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Export to Word/ })).toHaveAttribute("href", "/editor?tool=export-word");
  await page.getByRole("searchbox", { name: "Find a tool" }).fill("ocr");
  await expect(page.locator("#tools li")).toHaveCount(2);
  await expect(page.getByRole("button", { name: /^PDF to Markdown/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Image to Markdown/ })).toBeVisible();

  const mainStar = page.locator("main").getByRole("link", { name: "Star on GitHub: Markdown Lens (opens in a new tab)" });
  await expect(mainStar).toHaveCount(1);
  await expect(mainStar).toHaveAttribute("href", "https://github.com/ayushhagarwal/markdown-lens");

  if (testInfo.project.name === "mobile") {
    // On small screens the rail is replaced by the header and its floating menu.
    await page.getByRole("button", { name: "Open navigation" }).click();
    const menu = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect(menu.getByRole("link", { name: "Star on GitHub: Markdown Lens (opens in a new tab)" })).toHaveAttribute("href", "https://github.com/ayushhagarwal/markdown-lens");
    await expect(menu.getByRole("link", { name: "Buy me a coffee: support Markdown Lens (opens in a new tab)" })).toHaveAttribute("href", "https://buymeacoffee.com/ayushdev");
    await page.keyboard.press("Escape");
  } else {
    const rail = page.getByRole("complementary", { name: "Markdown Lens tools" });
    await expect(rail).toBeVisible();
    await rail.getByRole("button", { name: /^Check/ }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Check and compare" })).toBeVisible();
    await expect(rail.getByRole("link", { name: "Open editor" })).toHaveAttribute("href", "/editor");
    await expect(rail.getByRole("link", { name: "Buy me a coffee: support Markdown Lens (opens in a new tab)" })).toHaveAttribute("href", "https://buymeacoffee.com/ayushdev");
  }

  const footer = page.getByRole("contentinfo");
  await expect(footer.getByRole("link", { name: "Star Markdown Lens on GitHub (opens in a new tab)" })).toHaveClass(/focus-visible:ring-2/);
  await expect(footer.getByRole("link", { name: "Star the source on GitHub (opens in a new tab)" })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Report a bug (opens in a new tab)" })).toBeVisible();
  await expect(footer.getByRole("link", { name: "Request a feature (opens in a new tab)" })).toBeVisible();
  await expect(page.getByText("Quick answers")).toHaveCount(0);

  const schemas = await page.locator('script[type="application/ld+json"]').allTextContents();
  expect(schemas.join(" ")).not.toContain("FAQPage");
  expect(schemas.join(" ")).toContain('"softwareVersion":"2.5.2"');
});

test("trying the sample PDF opens it in the editor", async ({ page }, testInfo) => {
  test.setTimeout(30_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Try a sample PDF" }).click();
  await expect(page).toHaveURL(/\/editor$/);
  if (testInfo.project.name !== "mobile") {
    const handbook = page.getByRole("complementary", { name: "Documents" }).getByRole("button", { name: /^PDF Sample handbook/ });
    await expect(handbook).toBeVisible();
    await expect(handbook).toContainText("PDF");
  }
  await expect(page.getByRole("region", { name: "Preview" })).toContainText("Keep decisions written down");
  const warning = page.getByRole("button", { name: "1 warning, review before you export" });
  await expect(warning).toBeVisible();
  await warning.click();
  await expect(page.getByRole("dialog", { name: "Conversion report" })).toBeVisible();
  await page.getByRole("button", { name: "Close conversion report" }).click();
  await page.locator("#main").getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(warning).toBeHidden();
});

test("tool links open the editor with that tool running", async ({ page }) => {
  await page.goto("/editor?tool=lint");
  await expect(page.getByRole("dialog", { name: "Markdown issues" })).toBeVisible();
  await expect(page).toHaveURL(/\/editor$/);

  await page.goto("/editor?tool=export-word");
  await expect(page.getByRole("menuitem", { name: "Export Word (.docx)" })).toBeFocused();

  await page.goto("/editor?tool=not-a-tool");
  await expect(page).toHaveURL(/\/editor$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the editor lists every tool by stage", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "The Tools button sits in the desktop header.");
  await page.goto("/editor");
  await page.getByRole("button", { name: "Tools", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "All tools" });
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(["1Bring in", "2Write", "3Check", "4Ship", "5Organise"]);
  await dialog.getByRole("button", { name: "Version history" }).click();
  await expect(page.getByRole("dialog", { name: "Local versions" })).toBeVisible();
});

test("converter pages choose a file instead of only opening the editor", async ({ page }) => {
  await page.goto("/pdf-to-markdown");
  await expect(page.getByRole("button", { name: "Convert a PDF" })).toBeVisible();
  await expect(page.getByLabel("Choose a PDF to convert")).toHaveAttribute("accept", ".pdf");
  await expect(page.getByText("Or drop a file on this page. It stays in this browser.")).toBeVisible();

  await page.goto("/word-to-markdown");
  await expect(page.getByRole("button", { name: "Convert a Word document" })).toBeVisible();
  await expect(page.getByLabel("Choose a Word document to convert")).toHaveAttribute("accept", ".docx");

  await page.goto("/html-to-markdown");
  await expect(page.getByRole("button", { name: "Open or convert HTML" })).toBeVisible();
  await expect(page.getByLabel("Choose an HTML file to convert")).toHaveAttribute("accept", ".html,.htm");
});

test("primary navigation identifies the current page", async ({ page }, testInfo) => {
  await page.goto("/pdf-to-markdown");

  if (testInfo.project.name === "mobile") {
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name: "PDF" })).toHaveAttribute("aria-current", "page");
    return;
  }

  await expect(page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "PDF" })).toHaveAttribute("aria-current", "page");
});

test("format-page breadcrumbs expose keyboard focus", async ({ page }) => {
  await page.goto("/pdf-to-markdown");
  const home = page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Home" });
  await home.focus();
  await expect(home).toHaveClass(/focus-visible:ring-2/);
});

test("supported formats links expose keyboard focus", async ({ page }) => {
  await page.goto("/supported-formats");
  const format = page.getByRole("link", { name: "PDF", exact: true }).first();
  await format.focus();
  await expect(format).toHaveClass(/focus-visible:ring-2/);
});

test("not-found recovery links expose keyboard focus", async ({ page }) => {
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.locator('meta[name="robots"][content="noindex, follow"]')).toHaveCount(1);
  const converter = page.getByRole("navigation", { name: "Popular converters" }).getByRole("link", { name: "PDF" });
  await converter.focus();
  await expect(converter).toHaveClass(/focus-visible:ring-2/);
});

test("homepage follows system color scheme and preserves a saved light preference", async ({ browser }) => {
  const darkContext = await browser.newContext({ colorScheme: "dark" });
  const darkPage = await darkContext.newPage();
  await darkPage.goto("http://127.0.0.1:3000/");
  await expect(darkPage.locator("html")).toHaveClass(/dark/);
  await darkContext.close();

  const lightContext = await browser.newContext({ colorScheme: "light" });
  const lightPage = await lightContext.newPage();
  await lightPage.goto("http://127.0.0.1:3000/");
  await expect(lightPage.locator("html")).not.toHaveClass(/dark/);
  await lightContext.close();

  const savedContext = await browser.newContext({ colorScheme: "dark" });
  await savedContext.addInitScript(() => localStorage.setItem("markdown-lens:theme", "light"));
  const savedPage = await savedContext.newPage();
  await savedPage.goto("http://127.0.0.1:3000/");
  await expect(savedPage.locator("html")).not.toHaveClass(/dark/);
  await savedContext.close();
});

test("@a11y homepage has no accessibility violations", async ({ page }) => {
  // Scroll-reveal/entrance animations leave text at partial opacity mid-transition; audit the resting state.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test("cheatsheet preview matches the editor and opens an example", async ({ page }, testInfo) => {
  await page.goto("/markdown-cheatsheet");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Markdown cheat sheet");
  await expect(page.getByRole("heading", { level: 2, name: "Heading 1", exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: /Remote image blocked from markdownlens.ayushdev.com/ })).toBeVisible();
  await page.getByRole("button", { name: "Open this example: Headings" }).click();
  await expect(page).toHaveURL(/\/editor$/);
  await expect(page.locator('.cm-content[contenteditable="true"]:visible').first()).toContainText("Heading 1");
  if (testInfo.project.name !== "mobile") {
    await expect(page.getByRole("region", { name: "Preview" })).toContainText("Heading 1");
    await expect(page.getByRole("complementary", { name: "Documents" }).getByRole("button", { name: /^MD Headings/ })).toBeVisible();
  }
});

test("@a11y Markdown cheatsheet has no accessibility violations", async ({ page }) => {
  test.setTimeout(60_000);
  // Scroll-reveal/entrance animations leave text at partial opacity mid-transition; audit the resting state.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/markdown-cheatsheet");
  await expect(page.getByRole("heading", { level: 1, name: "Markdown cheat sheet" })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test("@a11y public converter pages have no accessibility violations", async ({ page }) => {
  test.setTimeout(120_000);
  // Scroll-reveal/entrance animations leave text at partial opacity mid-transition; audit the resting state.
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const path of [
    "/supported-formats",
    "/pdf-to-markdown",
    "/word-to-markdown",
    "/pptx-to-markdown",
    "/excel-to-markdown",
    "/html-to-markdown",
    "/csv-to-markdown",
    "/json-to-markdown",
    "/xml-to-markdown",
    "/epub-to-markdown",
    "/jupyter-to-markdown",
    "/image-to-markdown",
    "/zip-to-markdown",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations, path).toEqual([]);
  }
});

test("@a11y not-found recovery page has no accessibility violations", async ({ page }) => {
  // Scroll-reveal/entrance animations leave text at partial opacity mid-transition; audit the resting state.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const response = await page.goto("/this-page-does-not-exist");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

test("public converter pages fit the mobile viewport", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only responsive smoke test");
  for (const path of [
    "/pdf-to-markdown",
    "/word-to-markdown",
    "/pptx-to-markdown",
    "/excel-to-markdown",
    "/html-to-markdown",
    "/csv-to-markdown",
    "/json-to-markdown",
    "/xml-to-markdown",
    "/epub-to-markdown",
    "/jupyter-to-markdown",
    "/image-to-markdown",
    "/zip-to-markdown",
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const viewport = await page.evaluate(() => ({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth }));
    expect(viewport.scrollWidth, `${path} overflows the mobile viewport`).toBeLessThanOrEqual(viewport.innerWidth);
  }
});

test("homepage fits the mobile viewport", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only responsive smoke test");
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Drop a file. Get editable Markdown." })).toBeVisible();
  const viewport = await page.evaluate(() => ({ innerWidth: window.innerWidth, scrollWidth: document.documentElement.scrollWidth }));
  expect(viewport.scrollWidth, "homepage overflows the mobile viewport").toBeLessThanOrEqual(viewport.innerWidth);
});

test("supported formats uses cards on small screens and a table from md up", async ({ page }, testInfo) => {
  await page.goto("/supported-formats");
  await expect(page.getByRole("heading", { level: 1, name: "Supported Markdown and document formats" })).toBeVisible();
  const cards = page.getByRole("list", { name: "Supported formats" });
  const table = page.getByRole("table");

  if (testInfo.project.name === "mobile") {
    await expect(cards).toBeVisible();
    await expect(table).toBeHidden();
    await expect(cards.getByRole("link", { name: "PDF" })).toHaveAttribute("href", "/pdf-to-markdown");
    await expect(cards).toContainText("Scans use optional local OCR in 10 languages; complex layout needs review.");
    return;
  }

  await expect(table).toBeVisible();
  await expect(cards).toBeHidden();
  await expect(table.getByRole("link", { name: "PDF" })).toHaveAttribute("href", "/pdf-to-markdown");
  await expect(table).toContainText("Scans use optional local OCR in 10 languages; complex layout needs review.");
});

test("format landing FAQs show an open/close affordance", async ({ page }) => {
  await page.goto("/html-to-markdown");
  const item = page.locator("details").filter({ hasText: "Does Markdown Lens execute scripts?" });
  await expect(item.locator("summary")).toBeVisible();
  await expect(item.locator("summary [aria-hidden]")).toHaveText("+");
  await expect(item.getByText("No. Script, style, frame, object, and form elements are removed before Markdown conversion.")).toBeHidden();
  await item.locator("summary").click();
  await expect(item.getByText("No. Script, style, frame, object, and form elements are removed before Markdown conversion.")).toBeVisible();
});

test("mobile navigation and preview tabs respond", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only interaction");
  await page.goto("/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
  // Tap the backdrop below the menu: its centre sits under the menu panel.
  await page.locator('button[aria-label="Close navigation"]').last().click({ position: { x: 20, y: 640 } });
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeFocused();

  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeFocused();

  for (const path of ["/supported-formats", "/markdown-cheatsheet"]) {
    await page.goto(path);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name: "Convert a file" })).toHaveAttribute("href", "/");
  }
});

test("the theme button works when the browser blocks site data", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
  });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const root = page.locator("html");
  await expect(root).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Switch to dark mode" }).filter({ visible: true }).first().click();
  await expect(root).toHaveClass(/dark/);
  expect(errors).toEqual([]);
});
