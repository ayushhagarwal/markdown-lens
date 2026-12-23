import { expect, test } from "@playwright/test";
import { majorSyntaxMarkdown, malformedMermaidMarkdown, markedMermaidDiagrams, unmarkedMermaidDiagrams } from "../fixtures/markdown";

/**
 * Writes Markdown into a fresh, empty document. Locator.fill() only selects the lines
 * CodeMirror has rendered, so filling over the long welcome document on a short (mobile)
 * viewport can leave its tail behind; an empty document makes the fill exact.
 */
async function replaceEditorContent(page: import("@playwright/test").Page, markdown: string) {
  await page.getByRole("button", { name: "New document" }).first().click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await expect(editor).not.toContainText("Welcome to Markdown Lens");
  await editor.fill(markdown);
}

async function showPreviewOnMobile(page: import("@playwright/test").Page, projectName: string) {
  if (projectName === "mobile") {
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
  }
}

test("major Markdown syntax renders with semantic output", async ({ page }, testInfo) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  await page.goto("/editor");
  await replaceEditorContent(page, majorSyntaxMarkdown);
  await showPreviewOnMobile(page, testInfo.project.name);

  const preview = page.locator(".markdown-body:visible");
  await preview.getByRole("button", { name: "Render diagram" }).click();
  await expect(preview.getByRole("heading", { level: 1, name: "Rendering fixture" })).toHaveAttribute(
    "id",
    "rendering-fixture",
  );
  await expect(preview.getByRole("table")).toContainText("Tables");
  const coveredTask = preview.getByRole("listitem").filter({ hasText: "Covered" });
  const extendableTask = preview.getByRole("listitem").filter({ hasText: "Extendable" });
  await expect(coveredTask.getByRole("checkbox")).toBeChecked();
  await expect(coveredTask.getByRole("checkbox")).toBeDisabled();
  await expect(extendableTask.getByRole("checkbox")).not.toBeChecked();
  await expect(extendableTask.getByRole("checkbox")).toBeDisabled();

  const externalLink = preview.getByRole("link", { name: "Safe external link (opens in a new tab)" });
  await expect(externalLink).toHaveAttribute("href", "https://example.com/docs");
  await expect(externalLink).toHaveAttribute("target", "_blank");
  await expect(externalLink).toHaveAttribute("rel", "noopener noreferrer");

  await expect(preview.locator("code").filter({ hasText: "const answer = 42" })).toBeVisible();
  await expect(preview.locator("pre .hljs")).toContainText("const answer: number = 42;");
  await expect(preview.locator(".katex")).toBeVisible();
  await expect(preview.getByRole("img", { name: "Mermaid diagram" })).toBeVisible();
  await expect(preview.locator("svg").last()).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test("malformed Mermaid keeps the preview usable with an explicit fallback", async ({ page }, testInfo) => {
  await page.goto("/editor");
  await replaceEditorContent(page, malformedMermaidMarkdown);
  await showPreviewOnMobile(page, testInfo.project.name);

  const preview = page.locator(".markdown-body:visible");
  await preview.getByRole("button", { name: "Render diagram" }).click();
  await expect(preview.getByText("Mermaid diagram could not be rendered.", { exact: true })).toBeVisible();
  await expect(preview.getByRole("heading", { level: 1, name: "Diagram fallback" })).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`Mermaid lines keep their arrowheads and end marks in the ${colorScheme} theme`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/editor");
    const diagrams = [...markedMermaidDiagrams, ...unmarkedMermaidDiagrams];
    await replaceEditorContent(page, diagrams.map(({ code }) => `\`\`\`mermaid\n${code}\n\`\`\``).join("\n\n"));
    await showPreviewOnMobile(page, testInfo.project.name);

    const preview = page.locator(".markdown-body:visible");
    const hosts = preview.getByRole("img", { name: "Mermaid diagram" });
    for (let index = 0; index < diagrams.length; index += 1) {
      await preview.getByRole("button", { name: "Render diagram" }).first().click();
      await expect(hosts).toHaveCount(index + 1);
      await expect(hosts.nth(index).locator("svg").first()).toBeVisible();
    }

    // A mark counts only if it has a size and a paint that differs from the panel behind it.
    const results = await hosts.evaluateAll((elements) =>
      elements.map((host) => {
        const background = getComputedStyle(host).backgroundColor;
        const marks = Array.from(host.querySelectorAll("svg svg"), (viewport) =>
          Array.from(viewport.querySelectorAll("*")).some((shape) => {
            const { width, height } = shape.getBoundingClientRect();
            const look = getComputedStyle(shape);
            const painted = (paint: string) => /^rgb\(/.test(paint) && paint !== background;
            return Math.max(width, height) >= 2 && (painted(look.fill) || (painted(look.stroke) && parseFloat(look.strokeWidth) > 0));
          }),
        );
        return { marks: marks.filter(Boolean).length, unsafe: /url\s*\(|<script|<foreignObject|data-marker/i.test(host.innerHTML) };
      }),
    );
    expect(results).toEqual(diagrams.map((diagram) => ({ marks: "marks" in diagram ? diagram.marks : 0, unsafe: false })));

    // The arrowhead of A --> B sits on the line between the two boxes, next to B.
    const tip = await hosts.first().evaluate((host) => {
      const node = (name: string) =>
        Array.from(host.querySelectorAll(".node"))
          .find((element) => element.textContent?.trim() === name)!
          .getBoundingClientRect();
      const scale = host.querySelector("svg")!.getScreenCTM()!.a;
      const mark = host.querySelector("svg svg")!.firstElementChild!.getBoundingClientRect();
      return { gap: (node("B").left - mark.right) / scale, clear: mark.left > node("A").right, inside: mark.top > node("B").top && mark.bottom < node("B").bottom };
    });
    expect(tip.gap).toBeGreaterThan(-2);
    expect(tip.gap).toBeLessThan(12);
    expect(tip).toMatchObject({ clear: true, inside: true });
  });
}

test("remote Markdown images require explicit per-image consent", async ({ page }, testInfo) => {
  const requestedUrls: string[] = [];
  await page.route("https://attacker.invalid/pixel.png", (route) => route.fulfill({
    status: 200,
    contentType: "image/png",
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  }));
  page.on("request", (request) => {
    if (request.url().includes("attacker.invalid")) requestedUrls.push(request.url());
  });

  await page.goto("/editor");
  await replaceEditorContent(page, "# Privacy check\n\n![Tracking pixel](https://attacker.invalid/pixel.png)");
  await showPreviewOnMobile(page, testInfo.project.name);

  const preview = page.locator(".markdown-body:visible");
  await expect(preview.getByText("Remote image blocked from", { exact: false })).toBeVisible();
  await expect(preview.locator('img[src*="attacker.invalid"]')).toHaveCount(0);
  expect(requestedUrls).toEqual([]);

  await preview.getByRole("button", { name: "Load image" }).click();
  await expect(preview.locator('img[src="https://attacker.invalid/pixel.png"]')).toHaveAttribute(
    "referrerpolicy",
    "no-referrer",
  );
});

test("keyboard shortcuts open commands and create an independent draft", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop keyboard workflow");
  await page.goto("/editor");
  // Shortcuts act on the workspace only after it has loaded from local storage.
  await expect(page.getByRole("button", { name: "New document" }).first()).toBeEnabled();

  await page.keyboard.press("ControlOrMeta+K");
  const commandPalette = page.getByRole("dialog", { name: "Command palette" });
  await expect(commandPalette).toBeVisible();
  await expect(commandPalette.getByPlaceholder("Type a command…")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(commandPalette).toBeHidden();

  await page.keyboard.press("ControlOrMeta+N");
  await expect(page.getByRole("complementary", { name: "Documents" }).getByText("Untitled document")).toBeVisible();
});

test("the content security policy blocks inline event handlers", async ({ page }) => {
  await page.goto("/editor");
  const blocked = await page.evaluate(async () => {
    const violation = new Promise<string>((resolve) => {
      document.addEventListener("securitypolicyviolation", (event) => resolve(event.effectiveDirective), { once: true });
    });
    const holder = document.createElement("div");
    holder.innerHTML = `<img src="data:," onerror="window.inlineHandlerRan = true">`;
    document.body.append(holder);
    return violation;
  });
  expect(blocked).toBe("script-src-attr");
  expect(await page.evaluate(() => "inlineHandlerRan" in window)).toBe(false);
});
