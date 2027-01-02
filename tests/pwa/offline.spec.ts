import { expect, test } from "@playwright/test";

const OFFLINE_MARKDOWN = [
  "# Offline proof",
  "",
  "```js",
  "const pwaUserDocumentSecret = true;",
  "```",
  "",
  "$$x^2 + y^2 = z^2$$",
  "",
  "```mermaid",
  "graph TD",
  "  Cached --> Offline",
  "```",
].join("\n");

test("production editor and core rendering work offline without caching user Markdown", async ({ page, context }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.goto("/editor");
  await expect(page.getByRole("main")).toBeVisible();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));

  const manifest = await page.evaluate(async () => {
    const response = await fetch("/manifest.webmanifest");
    return response.json();
  });
  expect(manifest).toMatchObject({
    id: "/editor",
    start_url: "/editor",
    display: "standalone",
  });
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sizes: "192x192" }),
      expect.objectContaining({ sizes: "512x512" }),
    ]),
  );

  const editor = page.locator('.cm-content[contenteditable="true"]:visible');
  await editor.fill(OFFLINE_MARKDOWN);
  await expect(page.locator(".markdown-body .hljs")).toBeVisible();
  await expect(page.locator(".markdown-body .katex")).toBeVisible();
  await expect(page.locator(".markdown-body svg").last()).toBeVisible();
  await page.waitForTimeout(700);

  await expect
    .poll(() =>
      page.evaluate(async () => {
        const cacheNames = await caches.keys();
        const requests = await Promise.all(
          cacheNames
            .filter((name) => name.startsWith("markdown-lens-"))
            .map(async (name) => (await caches.open(name)).keys()),
        );
        return requests.flat().filter((request) => request.url.includes("/_next/static/")).length;
      }),
    )
    .toBeGreaterThan(0);

  const cachedUrls = await page.evaluate(async () => {
    const cacheNames = await caches.keys();
    const requests = await Promise.all(
      cacheNames
        .filter((name) => name.startsWith("markdown-lens-"))
        .map(async (name) => (await caches.open(name)).keys()),
    );
    return requests.flat().map((request) => request.url);
  });
  expect(cachedUrls.some((url) => url.includes("pwaUserDocumentSecret"))).toBe(false);

  // The other diagram types download in the background.
  const cachedCount = () => page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith("markdown-lens-"));
    return (await Promise.all(names.map(async (name) => (await (await caches.open(name)).keys()).length))).reduce((sum, count) => sum + count, 0);
  });
  await expect(async () => {
    const before = await cachedCount();
    await page.waitForTimeout(1_500);
    expect(await cachedCount()).toBe(before);
  }).toPass();

  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await page.reload({ waitUntil: "domcontentloaded" });

  await expect(page.getByRole("main")).toBeVisible();
  // Playwright 1.62 Chromium can report navigator.onLine === true after reload
  // even when the context is offline. Re-emit the event so the app banner matches.
  await page.evaluate(() => {
    if (navigator.onLine) window.dispatchEvent(new Event("offline"));
  });
  await expect(page.getByRole("status", { name: "Offline. Changes remain on this device." })).toBeVisible();
  await expect(page.locator('.cm-content[contenteditable="true"]:visible')).toContainText("pwaUserDocumentSecret");
  await expect(page.locator(".markdown-body .hljs")).toBeVisible();
  await expect(page.locator(".markdown-body .katex")).toBeVisible();
  await expect(page.locator(".markdown-body svg").last()).toBeVisible();

  // So are all diagram types. None was drawn online: diagrams wait until asked for.
  await page.getByRole("button", { name: "Always render" }).click();
  await expect(page.locator(".markdown-body svg").filter({ hasText: "Cached" })).toBeVisible();
  for (const [code, label] of [
    ["sequenceDiagram\n  Ann->>Bob: Hello offline", "Hello offline"],
    ["gantt\n  dateFormat YYYY-MM-DD\n  section Work\n  Offline task :a1, 2026-01-01, 5d", "Offline task"],
    ["stateDiagram-v2\n  [*] --> Drafted", "Drafted"],
    ['pie title Offline share\n  "One" : 5\n  "Two" : 3', "Offline share"],
    ["mindmap\n  root((Offline map))\n    Branch", "Offline map"],
    ["---\nconfig:\n  layout: swimlane\n  theme: forest\n---\nflowchart LR\n  Laned --> Out", "Laned"],
    ["flowchart LR\n  mermaid inner {\n    flowchart LR\n      Nested --> Inside\n  }\n  inner --> Out", "Nested"],
  ]) {
    await page.locator('.cm-content[contenteditable="true"]:visible').fill(`\`\`\`mermaid\n${code}\n\`\`\``);
    await expect(page.locator(".markdown-body svg").filter({ hasText: label }).first()).toBeVisible();
  }

  // Dialogs that were never opened online are cached too.
  for (const [command, dialog] of [
    ["Compare", "Compare"],
    ["Insert or edit table", "table"],
    ["Print", "PDF"],
    ["Prepare for AI", "Prepare for AI"],
  ]) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").locator("input").fill(command);
    await page.keyboard.press("Enter");
    const opened = page.getByRole("dialog", { name: new RegExp(dialog, "i") });
    await expect(opened).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(opened).toBeHidden();
  }
  expect(consoleErrors).toEqual([]);
});
