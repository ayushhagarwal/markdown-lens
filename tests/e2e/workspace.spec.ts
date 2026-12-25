import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { readFile } from "node:fs/promises";
import { createScannedPdf, denseScanHtml, scannedGermanHtml } from "../fixtures/scanned-pdf";

/**
 * Replaces the editor's whole text and checks it took. On the mobile project
 * CodeMirror runs its Android input mode, which reads edits from the DOM; on a
 * busy machine it can miss `fill`'s select-all, so the text lands in front of
 * the old document instead of replacing it. Retrying once things settle works.
 */
async function replaceEditorText(editor: Locator, text: string) {
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
  await expect(async () => {
    await editor.fill(text);
    expect(normalize(await editor.innerText())).toBe(normalize(text));
  }).toPass({ timeout: 15_000 });
}

test("document list distinguishes an empty workspace from a search miss", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop document rail");
  await page.goto("/editor");
  const documents = page.getByRole("complementary", { name: "Documents" });
  await documents.getByLabel("Search documents").fill("no-such-document");
  await expect(documents.getByText("No documents match this search.")).toBeVisible();
  await documents.getByLabel("Search documents").fill("");
  await documents.getByRole("button", { name: "Actions for Welcome to Markdown Lens" }).first().click();
  await documents.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(documents.getByText("No documents yet.")).toBeVisible();
  await expect(documents.getByRole("button", { name: "New document" })).toBeVisible();
  await expect(documents.getByRole("button", { name: "Open or convert" })).toBeVisible();
});

test("welcome document shows a rendered sample instead of setup instructions", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop split preview");
  await page.goto("/editor");
  await expect(page.getByRole("complementary", { name: "Documents" }).getByRole("button", { name: /^MD Welcome to Markdown Lens/ })).toContainText("MD");
  const preview = page.locator(".markdown-body");
  await expect(preview.getByRole("table")).toContainText("Extracted text");
  await expect(preview.locator("pre")).toContainText("const workspace");
  await expect(preview.locator(".katex")).toBeVisible();
  await expect(preview.getByRole("button", { name: "Render diagram" })).toBeVisible();
});

test("workspace loads and creates a local document", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop workspace interaction");
  await page.goto("/editor");
  await expect(page.getByRole("link", { name: "Markdown Lens home" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Star Markdown Lens on GitHub (opens in a new tab)" })).toHaveAttribute("href", "https://github.com/ayushhagarwal/markdown-lens");
  await expect(page.getByRole("button", { name: "Open or convert", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New document" }).first().click();
  await expect(page.getByText("Untitled document").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByLabel("Markdown editor").first()).toBeVisible();
});

test("preview blocks executable link and image URLs", async ({ page }) => {
  await page.goto("/editor");
  await page.getByRole("button", { name: "New document" }).first().click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  // Wait until the new, empty document is active so the fill cannot land in the welcome draft.
  await expect(editor).not.toContainText("Welcome to Markdown Lens");
  await editor.fill("[unsafe link](javascript:alert(1))\n\n![unsafe image](javascript:alert(2))");
  const preview = page.locator(".markdown-body");
  await expect(preview).toContainText("unsafe link");
  await expect(preview.locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(preview.locator('img[src^="javascript:"]')).toHaveCount(0);
});

test("preview labels blocked remote images and offers explicit loading", async ({ page }, testInfo) => {
  await page.goto("/editor");
  await page.getByRole("button", { name: "New document" }).first().click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await expect(editor).not.toContainText("Welcome to Markdown Lens");
  await editor.fill("![Remote diagram](https://images.example.com/diagram.png)");
  if (testInfo.project.name === "mobile") {
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
  }
  const imageGroup = page.getByRole("group", { name: "Remote image blocked from images.example.com" });
  await expect(imageGroup).toBeVisible();
  await expect(imageGroup.getByRole("button", { name: "Load image" })).toBeVisible();
});

test("preview reports failed remote-image loads with retry", async ({ page }, testInfo) => {
  await page.route("https://images.example.com/failed.png", (route) => route.fulfill({ status: 503, contentType: "image/png", body: "" }));
  await page.goto("/editor");
  await page.getByRole("button", { name: "New document" }).first().click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await expect(editor).not.toContainText("Welcome to Markdown Lens");
  await editor.fill("![Unavailable image](https://images.example.com/failed.png)");
  if (testInfo.project.name === "mobile") await page.getByRole("tab", { name: "Preview", exact: true }).click();
  const imageGroup = page.getByRole("group", { name: "Remote image blocked from images.example.com" });
  await imageGroup.getByRole("button", { name: "Load image" }).click();
  const failure = page.getByRole("status", { name: "Remote image could not be loaded from images.example.com" });
  await expect(failure).toBeVisible();
  await expect(failure.getByRole("button", { name: "Retry image" })).toBeVisible();
});

test("preview keeps internal links in context and external links safe", async ({ page }, testInfo) => {
  await page.goto("/editor");
  await page.getByRole("button", { name: "New document" }).first().click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await expect(editor).not.toContainText("Welcome to Markdown Lens");
  await editor.fill("[Jump to section](#section)\n\n[External docs](https://example.com/docs)\n\n[Protocol-relative](//example.com/docs)\n\n## Section");
  if (testInfo.project.name === "mobile") {
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
  }
  const preview = page.locator(".markdown-body");
  const internal = preview.getByRole("link", { name: "Jump to section" });
  const external = preview.getByRole("link", { name: /External docs/ });
  await expect(internal).not.toHaveAttribute("target", "_blank");
  await expect(internal).not.toHaveAttribute("rel", /noopener/);
  await expect(external).toHaveAttribute("target", "_blank");
  await expect(external).toHaveAttribute("rel", "noopener noreferrer");
  await expect(preview.getByRole("link", { name: /Protocol-relative/ })).toHaveAttribute("target", "_blank");
});

test("editor header shows File types control on wide screens", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "wide-screen control");
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto("/editor");
  const fileTypes = page.getByRole("button", { name: "File types" });
  await expect(fileTypes).toBeVisible();
  await fileTypes.focus();
  await expect(fileTypes).toHaveClass(/focus-visible:ring-2/);
});

test("editor toolbar actions expose a visible keyboard focus treatment", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop toolbar interaction");
  await page.goto("/editor");
  const openButton = page.getByRole("button", { name: "Open or convert", exact: true });
  await openButton.focus();
  await expect(openButton).toHaveClass(/focus-visible:ring-2/);
});

test("image imports use an accessible OCR confirmation dialog", async ({ page }) => {
  await page.goto("/editor");
  const fileInput = page.getByLabel("Open or convert local documents");
  const image = {
    name: "scan.png",
    mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
  };

  await fileInput.setInputFiles(image);
  const dialog = page.getByRole("alertdialog", { name: "Run local OCR?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("scan.png");
  const language = dialog.getByLabel("Language in the document");
  await expect(language).toBeFocused();
  await expect(language).toHaveValue("eng");
  await language.selectOption("deu");
  await expect(language).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await fileInput.setInputFiles(image);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Run OCR" }).click();
  await expect(dialog).toBeHidden();
});

test("scanned PDFs are read with local OCR after asking", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "OCR is the same on every screen size; one run is enough");
  test.setTimeout(120_000);
  const pdf = await createScannedPdf(page);
  await page.goto("/editor");
  const fileInput = page.getByLabel("Open or convert local documents");
  const scan = { name: "scanned-invoice.pdf", mimeType: "application/pdf", buffer: pdf };

  // Declining OCR fails the import with a way forward.
  await fileInput.setInputFiles(scan);
  const dialog = page.getByRole("alertdialog", { name: "Run local OCR?" });
  await expect(dialog).toContainText("This PDF is a scanned image with no text layer.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("choose Run OCR to read its scanned pages").first()).toBeVisible();

  await fileInput.setInputFiles(scan);
  await dialog.getByRole("button", { name: "Run OCR" }).click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await expect(editor).toContainText("Supplier Invoice Review", { timeout: 90_000 });
  await expect(editor).toContainText(/<!-- Page 1 \(OCR, \d+% confidence\) -->/);
  await expect(editor).toContainText("| Part | Supplier | Qty |");
  await expect(editor).toContainText("| Hinge | Atlas Parts | 64 |");

  await page.getByRole("button", { name: "Conversion report" }).click();
  const report = page.getByRole("dialog", { name: "Conversion report" });
  await expect(report).toContainText("Used locally");
  await expect(report).toContainText("OCR pages");
});

test("scans in other languages are read with the chosen OCR language, which is remembered", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "OCR is the same on every screen size; one run is enough");
  test.setTimeout(120_000);
  const pdf = await createScannedPdf(page, scannedGermanHtml);
  await page.goto("/editor");
  const fileInput = page.getByLabel("Open or convert local documents");
  const scan = { name: "pruefung.pdf", mimeType: "application/pdf", buffer: pdf };
  const dialog = page.getByRole("alertdialog", { name: "Run local OCR?" });
  const language = dialog.getByLabel("Language in the document");

  // A language file that does not load fails the import instead of hanging.
  await page.context().route("**/tessdata/deu.traineddata.gz", (route) => route.abort());
  await fileInput.setInputFiles(scan);
  await language.selectOption("deu");
  await dialog.getByRole("button", { name: "Run OCR" }).click();
  await expect(page.getByText("The German OCR files could not be loaded.").first()).toBeVisible({ timeout: 30_000 });
  await page.context().unroute("**/tessdata/deu.traineddata.gz");

  await fileInput.setInputFiles(scan);
  await expect(language).toHaveValue("deu");
  await dialog.getByRole("button", { name: "Run OCR" }).click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  // Only the paragraph: the heading's "Ö" is read as "O" with some system fonts.
  await expect(editor).toContainText("Die Maße sind größer", { timeout: 60_000 });
  await expect(editor).toContainText("nächsten Übergabe");
});

test("cancelling OCR stops the job and lets the next file open", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "OCR is the same on every screen size; one run is enough");
  test.setTimeout(120_000);
  const pdf = await createScannedPdf(page, denseScanHtml);
  await page.setContent(denseScanHtml);
  const png = await page.screenshot({ fullPage: true });
  await page.goto("/editor");
  const fileInput = page.getByLabel("Open or convert local documents");
  const documents = page.getByRole("complementary", { name: "Documents" });
  const jobs = page.getByRole("list", { name: "Conversion jobs" }).getByRole("listitem");
  const notes = { name: "after.md", mimeType: "text/markdown", buffer: Buffer.from("# Opened after cancelling\n") };
  const scans = [
    { file: { name: "dense.pdf", mimeType: "application/pdf", buffer: pdf }, reading: /Reading scanned page 1 of 1 with OCR… [1-9]\d?%/ },
    { file: { name: "dense.png", mimeType: "image/png", buffer: png }, reading: /Recognizing text locally… [1-9]\d?%/ },
  ];

  for (const { file, reading } of scans) {
    await fileInput.setInputFiles([file, notes]);
    await page.getByRole("alertdialog", { name: "Run local OCR?" }).getByRole("button", { name: "Run OCR" }).click();
    const job = jobs.filter({ hasText: file.name });
    await expect(job).toContainText(reading, { timeout: 60_000 });
    await job.getByRole("button", { name: `Cancel conversion of ${file.name}` }).click();
    await expect(job).toContainText("Conversion was cancelled.", { timeout: 3_000 });
    await expect(jobs.filter({ hasText: "after.md" })).toContainText("Done");
    await expect(documents.getByRole("button", { name: "Actions for dense" })).toHaveCount(0);
    await page.getByRole("button", { name: "Clear finished" }).click();
  }

  // Stop in batch convert uses the same signal.
  await page.goto("/editor?tool=batch");
  const dialog = page.getByRole("dialog", { name: "Batch convert to ZIP" });
  await dialog.getByLabel("Files to batch convert").setInputFiles(scans.map(({ file }) => file));
  await dialog.getByRole("checkbox", { name: /OCR/ }).check();
  await dialog.getByRole("button", { name: "Convert 2 files" }).click();
  await expect(dialog).toContainText(scans[0].reading, { timeout: 60_000 });
  await dialog.getByRole("button", { name: "Stop" }).click();
  await expect(dialog.getByRole("button", { name: "Convert 2 files" })).toBeEnabled({ timeout: 3_000 });
});

test("batch convert packs many files into one Markdown ZIP", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop download flow");
  await page.goto("/editor?tool=batch");
  const dialog = page.getByRole("dialog", { name: "Batch convert to ZIP" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^Convert/ })).toBeDisabled();

  await dialog.getByLabel("Files to batch convert").setInputFiles([
    { name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Notes\n\nPlain text.\n") },
    { name: "prices.csv", mimeType: "text/csv", buffer: Buffer.from("Item,Price\nPen,2\n") },
    { name: "deck.key", mimeType: "application/octet-stream", buffer: Buffer.from("not supported") },
  ]);
  await expect(dialog.getByRole("status").first()).toContainText("3 files selected");
  await dialog.getByRole("button", { name: "Convert 3 files" }).click();
  await expect(dialog.getByRole("status").first()).toContainText("Converted 2 of 3 files, 1 skipped.");

  const downloadPromise = page.waitForEvent("download");
  await dialog.getByRole("button", { name: /^Download ZIP/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("markdown-lens-export-markdown.zip");
  const files = unzipSync(new Uint8Array(await readFile(await download.path())));
  expect(Object.keys(files).sort()).toEqual(["conversion-report.md", "notes.md", "prices.md"]);
  expect(strFromU8(files["prices.md"])).toContain('source: "prices.csv"');
  expect(strFromU8(files["prices.md"])).toContain("| Item | Price |");
  expect(strFromU8(files["conversion-report.md"])).toContain("- **deck.key**: Skipped: not a supported format.");

  await dialog.getByRole("button", { name: "Also add 2 to Documents" }).click();
  await expect(dialog.getByRole("button", { name: "Added 2 to Documents" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Close batch convert" }).click();
  const documents = page.getByRole("complementary", { name: "Documents" });
  await expect(documents.getByRole("button", { name: "Actions for prices" })).toBeVisible();
  await expect(documents.getByRole("button", { name: "Actions for Notes" })).toBeVisible();
});

test("workspace utility controls expose keyboard focus treatment", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop workspace utility control");
  await page.goto("/editor");
  const trashButton = page.getByRole("button", { name: "Trash", exact: true });
  await trashButton.focus();
  await expect(trashButton).toHaveClass(/focus-visible:ring-2/);
});

test("workspace toggles expose their expanded state", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop workspace toggle semantics");
  await page.goto("/editor");

  const documentsToggle = page.getByRole("button", { name: "Documents", exact: true });
  await expect(documentsToggle).toHaveAttribute("aria-expanded", "true");
  await documentsToggle.click();
  await expect(documentsToggle).toHaveAttribute("aria-expanded", "false");

  const exportToggle = page.getByRole("button", { name: "Export", exact: true });
  await expect(exportToggle).toHaveAttribute("aria-expanded", "false");
  await exportToggle.click();
  await expect(exportToggle).toHaveAttribute("aria-expanded", "true");
  const exportMenu = page.getByRole("menu", { name: "Export options" });
  await expect(exportMenu).toBeVisible();
  const menuItems = exportMenu.getByRole("menuitem");
  await expect(menuItems.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menuItems.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(menuItems.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(menuItems.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(exportMenu).toBeHidden();
  await expect(exportToggle).toBeFocused();
  await exportToggle.click();
  await exportMenu.getByRole("menuitem", { name: "Download .md" }).click();
  await expect(exportToggle).toBeFocused();
  await exportToggle.click();
  await page.locator("#main").click({ position: { x: 16, y: 16 } });
  await expect(exportMenu).toBeHidden();
  // The top bar has room for this one only on wide screens.
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(page.getByRole("button", { name: "File types", exact: true })).toHaveAttribute("aria-haspopup", "dialog");
});

test("command palette triggers identify their dialog", async ({ page }, testInfo) => {
  await page.goto("/editor");
  const trigger = testInfo.project.name === "mobile"
    ? page.getByRole("button", { name: "Open commands", exact: true })
    : page.getByRole("button", { name: /^Commands/ });
  await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("mobile workspace can create a document from the header icon", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only workspace interaction");
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: "New document" }).first()).toBeVisible();
  await page.getByRole("button", { name: "New document" }).first().click();
  await page.getByRole("tablist", { name: "Workspace panes" }).getByRole("tab", { name: "Files", exact: true }).click();
  await expect(page.getByText("Untitled document")).toBeVisible();
});

test("mobile document row actions are visible without hover", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only interaction");
  await page.goto("/editor");
  await expect(page.getByRole("main")).toBeVisible();
  await page.getByRole("button", { name: "New document" }).first().click();
  await page
    .getByRole("tablist", { name: "Workspace panes" })
    .getByRole("tab", { name: "Files", exact: true })
    .click();

  const documents = page.locator("#workspace-pane-documents");
  const row = documents.getByRole("button", { name: /^MD Untitled document/ }).first().locator("xpath=../..");
  await expect(row.getByRole("button", { name: "Actions for Untitled document" })).toBeVisible();
  await row.getByRole("button", { name: "Actions for Untitled document" }).click();
  await expect(row.getByRole("menuitem", { name: "Rename document" })).toBeVisible();
  await expect(row.getByRole("menuitem", { name: "Move to Trash" })).toBeVisible();

  await row.getByRole("menuitem", { name: "Rename document" }).click();
  const renameDialog = page.getByRole("dialog", { name: "Rename document" });
  await expect(renameDialog).toBeVisible();
  await renameDialog.getByLabel("Document name").fill("Mobile draft");
  await renameDialog.getByRole("button", { name: "Save name" }).click();
  await expect(documents.getByRole("button", { name: /^MD Mobile draft/ })).toBeVisible();

  const renamed = documents.getByRole("button", { name: /^MD Mobile draft/ }).locator("xpath=../..");
  await renamed.getByRole("button", { name: "Actions for Mobile draft" }).click();
  await renamed.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(page.getByText("moved to Trash.")).toBeVisible();
  await page.getByRole("button", { name: "Trash", exact: true }).click();
  const trashedRow = documents.getByRole("button", { name: /^MD Mobile draft/ }).first().locator("xpath=../..");
  await trashedRow.getByRole("button", { name: "Actions for Mobile draft" }).click();
  await expect(trashedRow.getByRole("menuitem", { name: "Restore document" })).toBeVisible();
  await trashedRow.getByRole("menuitem", { name: "Delete permanently" }).click();
  const deleteDialog = page.getByRole("alertdialog", { name: "Delete document permanently?" });
  await expect(deleteDialog).toBeVisible();
  await deleteDialog.getByRole("button", { name: "Cancel" }).click();
  await expect(deleteDialog).toBeHidden();
});

test("documents persist independently across immediate switches, rename, trash, and reload", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop document rail interaction");
  await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  await page.goto("/");
  await page.evaluate(() => new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase("markdown-lens-workspace");
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  }));
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  const documents = page.getByRole("complementary", { name: "Documents" });

  await page.getByRole("button", { name: "New document" }).first().click();
  await expect(documents.getByRole("button", { name: /^MD Untitled document/ })).toBeVisible();
  await editor.fill("# First independent draft");
  await expect(page.locator(".markdown-body").getByRole("heading", { name: "First independent draft" })).toBeVisible();
  await expect(page.getByRole("banner").getByText("Saved locally", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(documents.getByRole("button", { name: /^MD First independent draft/ })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "New document" }).first().click();
  await expect(documents.getByRole("button", { name: /^MD Untitled document/ })).toBeVisible();

  await editor.fill("# Second independent draft");
  await expect(page.locator(".markdown-body").getByRole("heading", { name: "Second independent draft" })).toBeVisible();
  await expect(documents.getByRole("button", { name: /^MD Second independent draft/ })).toBeVisible();
  await documents.getByRole("button", { name: /^MD First independent draft/ }).click();
  await expect(editor).toContainText("First independent draft");

  const firstRow = documents.getByRole("button", { name: /^MD First independent draft/ }).locator("xpath=../..");
  await firstRow.getByRole("button", { name: "Actions for First independent draft" }).click();
  await firstRow.getByRole("menuitem", { name: "Rename document" }).click();
  const renameDialog = page.getByRole("dialog", { name: "Rename document" });
  await renameDialog.getByLabel("Document name").fill("Renamed first draft");
  await renameDialog.getByRole("button", { name: "Save name" }).click();
  await expect(documents.getByRole("button", { name: /^MD Renamed first draft/ })).toBeVisible();

  const secondRow = documents.getByRole("button", { name: /^MD Second independent draft/ }).locator("xpath=../..");
  await secondRow.getByRole("button", { name: "Actions for Second independent draft" }).click();
  await secondRow.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(page.getByText("moved to Trash.")).toBeVisible();
  await page.getByRole("button", { name: "Trash", exact: true }).click();
  const trashedRow = documents.getByRole("button", { name: /^MD Second independent draft/ }).locator("xpath=../..");
  await trashedRow.getByRole("button", { name: "Actions for Second independent draft" }).click();
  await trashedRow.getByRole("menuitem", { name: "Restore document" }).click();
  await page.getByRole("button", { name: "Back to documents" }).click();

  await page.reload();
  await expect(documents.getByRole("button", { name: /^MD Renamed first draft/ })).toBeVisible();
  await expect(documents.getByRole("button", { name: /^MD Second independent draft/ })).toBeVisible();
  await documents.getByRole("button", { name: /^MD Second independent draft/ }).click();
  await expect(editor).toContainText("Second independent draft");
});

test("typing only names the untitled document it is typed in", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop document rail interaction");
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  const documents = page.getByRole("complementary", { name: "Documents" });
  const untitled = documents.getByRole("button", { name: /^MD Untitled document/ });
  const newDocument = page.getByRole("button", { name: "New document" }).first();

  // With two empty documents, typing in the second leaves the first alone.
  await newDocument.click();
  await expect(untitled).toHaveCount(1);
  await newDocument.click();
  await expect(untitled).toHaveCount(2);
  await editor.click();
  await page.keyboard.insertText("# Second");
  await expect(documents.getByRole("button", { name: /^MD Second/ })).toHaveCount(1);
  await expect(untitled).toHaveCount(1);

  // A name chosen for an empty document stays.
  await untitled.click();
  await expect(editor).not.toContainText("Second");
  await documents.getByRole("button", { name: "Actions for Untitled document" }).click();
  await documents.getByRole("menuitem", { name: "Rename document" }).click();
  const renameDialog = page.getByRole("dialog", { name: "Rename document" });
  await renameDialog.getByLabel("Document name").fill("Mine");
  await renameDialog.getByRole("button", { name: "Save name" }).click();
  await expect(documents.getByRole("button", { name: /^MD Mine/ })).toBeVisible();
  await editor.click();
  await page.keyboard.insertText("# Heading text");
  await expect(page.locator(".markdown-body").getByRole("heading", { name: "Heading text" })).toBeVisible();
  await expect(documents.getByRole("button", { name: /^MD Mine/ })).toBeVisible();
  await expect(documents.getByRole("button", { name: /^MD Heading text/ })).toHaveCount(0);
});

test("blocked IndexedDB falls back to an actionable session workspace", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", {
      configurable: true,
      value: {
        open() {
          throw new DOMException("Blocked for this browser profile.", "SecurityError");
        },
      },
    });
  });
  await page.goto("/editor");

  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByText("Persistent browser storage is unavailable.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Export backup" })).toBeVisible();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.fill("# Session-only draft");
  await expect(editor).toContainText("Session-only draft");
});

test("malformed workspace backups are rejected without replacing local content", async ({ page }) => {
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.fill("# Keep this local draft");
  const malformedDocument = {
    id: "malformed-document",
    title: null,
    markdown: "must not be restored",
    createdAt: Date.now(),
    updatedAt: Date.now(),
    assetIds: [],
    schemaVersion: 1,
  };

  await page.getByLabel("Restore Markdown Lens workspace backup").setInputFiles({
    name: "malformed.markdownlens.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        format: "markdown-lens-workspace",
        version: 1,
        exportedAt: new Date().toISOString(),
        documents: [malformedDocument],
        assets: [],
      }),
    ),
  });

  await expect(page.getByText("Invalid workspace backup:")).toBeVisible();
  await expect(editor).toContainText("Keep this local draft");
  await expect(page.getByText("must not be restored")).toHaveCount(0);
});

test("desktop split persists keyboard resizing and can be reset", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop workspace interaction");
  await page.addInitScript(() => {
    if (!localStorage.getItem("markdown-lens:split-ratio")) {
      localStorage.setItem("markdown-lens:split-ratio", "62");
    }
  });
  await page.goto("/editor");

  const separator = page.getByRole("separator", { name: "Resize editor and preview" });
  await expect(separator).toHaveAttribute("aria-orientation", "vertical");
  await expect(separator).toHaveAttribute("aria-valuenow", "62");
  await expect(separator).toHaveAttribute("aria-valuetext", "62% editor, 38% preview");
  await separator.focus();
  await page.keyboard.press("ArrowRight");
  await expect(separator).toHaveAttribute("aria-valuenow", "64");
  await expect(separator).toHaveAttribute("aria-valuetext", "64% editor, 36% preview");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("markdown-lens:split-ratio"))).toBe("64");

  await page.reload();
  await expect(separator).toHaveAttribute("aria-valuenow", "64");
  await page.getByRole("button", { name: "Reset split" }).click();
  await expect(separator).toHaveAttribute("aria-valuenow", "50");
  await expect(separator).toHaveAttribute("aria-valuetext", "50% editor, 50% preview");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("markdown-lens:split-ratio"))).toBeNull();
});

test("fenced code blocks copy their source and announce success", async ({ page }, testInfo) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  // Typing before the workspace has loaded races the welcome document into the editor.
  await expect(editor).toContainText("Welcome to Markdown Lens");
  await replaceEditorText(editor, "Inline `code` stays inline.\n\n```js\nconst answer = 42;\n```");
  if (testInfo.project.name === "mobile") {
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
  }

  const copyButton = page.getByRole("button", { name: "Copy code block" });
  await expect(copyButton).toHaveCount(1);
  await expect(copyButton).toBeVisible();
  if (testInfo.project.name === "mobile") await expect(copyButton).toHaveCSS("opacity", "1");
  await copyButton.click();

  await expect(page.getByText("Code copied to clipboard.", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("const answer = 42;");
});

test("fenced code blocks announce clipboard failures", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("Clipboard unavailable")) },
    });
  });
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.fill("```text\nCopy me\n```");
  if (testInfo.project.name === "mobile") {
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
  }
  await page.getByRole("button", { name: "Copy code block" }).click();

  await expect(page.getByText("Code could not be copied.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy code block" })).toContainText("Copy failed");
});

test("@a11y editor has no accessibility violations", async ({ page }) => {
  await page.goto("/editor");
  await expect(page.getByRole("main")).toBeVisible();
  const results = await new AxeBuilder({ page }).exclude(".cm-content").exclude(".cm-scroller").analyze();
  expect(results.violations).toEqual([]);
});

test("mobile switches between editor and preview", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only interaction");
  await page.goto("/editor");
  await page.getByRole("tab", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("region", { name: "Preview" })).toBeVisible();
});

test("mobile workspace panes use explicit labels and switch content", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "mobile-only interaction");
  await page.goto("/editor");

  const paneNav = page.getByRole("tablist", { name: "Workspace panes" });
  await expect(paneNav.getByRole("tab", { name: "Files", exact: true })).toBeVisible();
  await expect(paneNav.getByRole("tab", { name: "Edit", exact: true })).toBeVisible();
  await expect(paneNav.getByRole("tab", { name: "Preview", exact: true })).toBeVisible();
  await expect(paneNav.getByRole("tab", { name: "Outline", exact: true })).toBeVisible();

  await paneNav.getByRole("tab", { name: "Files", exact: true }).click();
  const documents = page.locator("#workspace-pane-documents");
  await expect(documents).toBeVisible();
  await expect(documents.getByPlaceholder("Search documents")).toBeVisible();

  await paneNav.getByRole("tab", { name: "Edit", exact: true }).click();
  await expect(page.locator('.cm-content[contenteditable="true"]:visible').first()).toBeVisible();
});

test("outline follows rendered headings and focuses the selected target", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop outline interaction");
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.fill(
    [
      "Document title",
      "==============",
      "",
      "```md",
      "# Not a heading",
      "```",
      "",
      "## Details",
      "",
      "## Details",
    ].join("\n"),
  );

  await expect(page.getByRole("button", { name: "Document title, heading level 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not a heading, heading level 1" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Details, heading level 2" })).toHaveCount(2);

  const outlineHeading = page.getByRole("button", { name: "Document title, heading level 1" });
  await outlineHeading.focus();
  await expect(outlineHeading).toHaveClass(/focus-visible:ring-2/);
  await outlineHeading.click();
  await expect(page.getByRole("heading", { level: 1, name: "Document title" })).toBeFocused();
  await expect(page.getByRole("heading", { level: 2, name: "Details" })).toHaveCount(2);
  await expect(page.locator("#details-1")).toHaveCount(1);
});

test("editor and preview stay aligned and the outline follows the preview", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop split preview");
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  const sections = Array.from({ length: 24 }, (_, index) => `## Section ${index}\n\nParagraph ${index}.`).join("\n\n");
  await editor.fill(sections);
  await expect(page.getByRole("button", { name: "Section 23, heading level 2" })).toBeVisible();

  await page.locator("#section-10").evaluate((element) => element.scrollIntoView({ block: "start" }));
  await expect(page.locator('[aria-label="Document outline"] [aria-current="location"]')).toHaveAccessibleName(/Section (9|10|11), heading level 2/);
  await expect.poll(() => page.locator(".cm-scroller:visible").first().evaluate((element) => element.scrollTop)).toBeGreaterThan(40);

  await page.getByRole("heading", { name: "Section 10" }).click();
  await expect(page.getByText("Ln 41, Col 1")).toBeVisible();
});

test("writing controls keep focus, type size, search hits, and local versions", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop writing controls");
  // Exercise the download fallback used by browsers without the File System Access API.
  await page.addInitScript(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker;
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
  });
  await page.goto("/editor");
  const documents = page.getByRole("complementary", { name: "Documents" });
  await documents.getByLabel("Search documents").fill("real renderer");
  await expect(documents.locator("mark")).toContainText("real renderer");

  await page.getByRole("button", { name: "Focus", exact: true }).click();
  await expect(documents).toBeHidden();
  await expect(page.getByRole("complementary", { name: "Outline" })).toBeHidden();
  await page.reload();
  await expect(page.getByRole("complementary", { name: "Documents" })).toBeHidden();
  await page.getByRole("button", { name: "Focus", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Documents" })).toBeVisible();

  const editorSurface = page.locator(".cm-editor:visible").first();
  const editorContent = page.locator(".cm-content:visible").first();
  await expect(editorSurface).toHaveCSS("font-size", "13.5px");
  await page.getByRole("button", { name: "Increase font size" }).click();
  await expect(editorSurface).toHaveCSS("font-size", "15px");
  await expect(editorContent).toHaveClass(/cm-lineWrapping/);
  await page.getByRole("button", { name: "Wrap", exact: true }).click();
  await expect(editorContent).not.toHaveClass(/cm-lineWrapping/);

  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await page.getByRole("button", { name: "New document" }).first().click();
  await expect(documents.getByRole("button", { name: /^MD Untitled document/ })).toBeVisible();
  await editor.fill("# Version one");
  await expect(page.getByRole("banner").getByText("Saved locally", { exact: true })).toBeVisible();
  await editor.fill("# Version two");
  await expect(page.getByRole("heading", { name: "Version two" })).toBeVisible();
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  const versions = page.getByRole("dialog", { name: "Local versions" });
  await expect(versions).toBeVisible();
  await versions.getByRole("button", { name: /Restore / }).click();
  await expect(editor).toContainText("Version one");

  const download = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  await download;
  await expect(page.getByText("Saved on this device. Downloaded a copy.")).toBeVisible();
});

test("find and replace reports match position and honors search options", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop editor interaction");
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.fill("Alpha alpha alphabet");
  await editor.press(process.platform === "darwin" ? "Meta+f" : "Control+f");

  const find = page.getByRole("textbox", { name: "Find" });
  await find.pressSequentially("alpha");
  await page.getByRole("button", { name: "next", exact: true }).click();
  await expect(page.getByText("1 of 3 matches", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "next", exact: true }).click();
  await expect(page.getByText("2 of 3 matches", { exact: true })).toBeVisible();

  await page.getByRole("checkbox", { name: "by word" }).check();
  await expect(page.getByText("2 of 2 matches", { exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "match case" }).check();
  await expect(page.getByText("1 of 1 matches", { exact: true })).toBeVisible();

  await page.getByRole("textbox", { name: "Replace" }).pressSequentially("gamma");
  // CodeMirror clears an announcement after 200 ms, so record them from before the click.
  const announcements = await page.evaluateHandle(() => {
    const seen: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) seen.push(node.textContent ?? "");
    });
    for (const region of document.querySelectorAll(".cm-announced")) observer.observe(region, { childList: true });
    return seen;
  });
  await page.getByRole("button", { name: "replace all", exact: true }).click();
  await expect(editor).toContainText("Alpha gamma alphabet");
  await expect.poll(() => announcements.jsonValue()).toContain("replaced 1 matches.");
});

test("share links require explicit consent and preserve existing local drafts", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const requestedUrls: string[] = [];
  page.on("request", (request) => requestedUrls.push(request.url()));

  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.fill("# Shared payload\n\nVisible only in the fragment.");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Create share link" })).toHaveAttribute("aria-haspopup", "dialog");
  await page.getByRole("menuitem", { name: "Create share link" }).click();

  const createDialog = page.getByRole("dialog", { name: "Create share link" });
  await expect(createDialog).toContainText("This link contains the full text.");
  await expect(createDialog).toContainText("Pasting it into a chat or email publishes the document.");
  await expect(createDialog).toContainText("Anyone with this URL can read and copy the document.");
  await expect(createDialog.getByText(/[\d,]+ characters/)).toBeVisible();
  await createDialog.getByRole("button", { name: "Copy share link" }).click();

  const shareUrl = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(shareUrl).hash).toMatch(/^#v1:/);
  await expect(page.getByText("Share link copied. Anyone with the URL can read this document.")).toBeVisible();

  await editor.fill("# Existing local draft");
  await page.waitForTimeout(600);
  await page.goto(shareUrl);

  const openDialog = page.getByRole("dialog", { name: "Open shared document?" });
  await expect(openDialog).toContainText("Shared payload");
  await expect(openDialog).toContainText("adds a new document");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(editor).toContainText("Existing local draft");
  await openDialog.getByRole("button", { name: "Open document" }).click();

  await expect(editor).toContainText("Shared payload");
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");
  expect(requestedUrls.every((url) => !url.includes("#v1:"))).toBe(true);
});

test("export menu separates this document from the workspace", async ({ page }, testInfo) => {
  await page.goto("/editor");
  if (testInfo.project.name !== "mobile") {
    await expect(page.getByRole("button", { name: "Print or save as PDF", exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Export options" });
  const documentGroup = menu.getByRole("group", { name: "This document" });
  const workspaceGroup = menu.getByRole("group", { name: "Workspace" });
  await expect(documentGroup.getByRole("menuitem", { name: "Create share link" })).toContainText("Contains the full text");
  await expect(documentGroup.getByRole("menuitem", { name: "Print / save PDF" })).toBeVisible();
  await expect(workspaceGroup.getByRole("menuitem", { name: "Restore workspace backup" })).toBeVisible();
  await expect(documentGroup.getByRole("menuitem", { name: "Restore workspace backup" })).toHaveCount(0);
  await expect(workspaceGroup.getByRole("menuitem", { name: "Create share link" })).toHaveCount(0);
});

test("slash menu inserts a table, lint flags issues, and format fixes them", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop editor interaction");
  await page.goto("/editor");
  await page.getByRole("button", { name: "New document" }).first().click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.click();
  await page.keyboard.type("#Title\n\n/tab");
  await expect(page.getByRole("option", { name: /^Table/ }).first()).toBeVisible();
  // CodeMirror ignores Enter for its completion interactionDelay (75ms) after the menu opens.
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  const tableDialog = page.getByRole("dialog", { name: "Insert table" });
  await expect(tableDialog).toBeVisible();
  await tableDialog.getByRole("textbox").first().fill("Name");
  await tableDialog.getByRole("button", { name: "Insert table" }).click();
  await expect(page.getByRole("table").first()).toContainText("Name");

  const issues = page.getByRole("button", { name: /Markdown issues?$/ });
  await expect(issues).toHaveAccessibleName(/^[1-9]\d* Markdown issues?$/);
  await issues.click();
  const panel = page.getByRole("dialog", { name: "Markdown issues" });
  await expect(panel).toContainText('Add a space after "#"');
  await panel.getByRole("button", { name: "Format document" }).click();
  await expect(editor).toContainText("# Title");
  await expect(page.getByRole("heading", { name: "Title", level: 1 })).toBeVisible();
});

test("an edit undone before autosave does not leave the status on Saving", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop editor fill");
  await page.goto("/editor");
  const documents = page.getByRole("complementary", { name: "Documents" });
  await page.getByRole("button", { name: "New document" }).first().click();
  await expect(documents.getByRole("button", { name: /^MD Untitled document/ })).toBeVisible();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.fill("# Draft");
  await expect(page.getByRole("banner").getByText("Saved locally", { exact: true })).toBeVisible();
  await editor.press("End");
  await editor.press("x");
  await editor.press("Backspace");
  await expect(page.getByRole("banner").getByText("Saved locally", { exact: true })).toBeVisible();
});

test("versions open a side-by-side comparison", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop dialog layout");
  await page.goto("/editor");
  const documents = page.getByRole("complementary", { name: "Documents" });
  await page.getByRole("button", { name: "New document" }).first().click();
  await expect(documents.getByRole("button", { name: /^MD Untitled document/ })).toBeVisible();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await editor.fill("# Version one");
  await expect(page.getByRole("banner").getByText("Saved locally", { exact: true })).toBeVisible();
  await editor.fill("# Version two");
  await expect(page.getByRole("heading", { name: "Version two" })).toBeVisible();
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.getByRole("dialog", { name: "Local versions" }).getByRole("button", { name: /^Compare / }).click();
  const compare = page.getByRole("dialog", { name: "Compare" });
  await expect(compare).toContainText("# Version one");
  await expect(compare).toContainText("# Version two");
});

test("a document that cannot fit in a share link offers a download", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop editor fill");
  test.setTimeout(60_000);
  await page.goto("/editor");
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  const markdown = await page.evaluate(() => {
    let state = 0x12345678;
    let text = "";
    while (text.length < 50_000) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      text += (state >>> 0).toString(36);
    }
    return text.slice(0, 50_000);
  });
  await editor.fill(markdown);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Export options" });
  await expect(menu).toContainText("This document is too large for a share link.");
  await expect(menu.getByRole("menuitem", { name: "Create share link" })).toHaveCount(0);
  const downloadPromise = page.waitForEvent("download");
  await menu.getByRole("menuitem", { name: "Download .md instead", exact: true }).click();
  expect((await downloadPromise).suggestedFilename()).toMatch(/\.md$/);
});

test("editor follows the system theme until a choice is saved", async ({ browser }) => {
  const lightContext = await browser.newContext({ colorScheme: "light" });
  const lightPage = await lightContext.newPage();
  await lightPage.goto("http://127.0.0.1:3000/editor");
  await expect(lightPage.locator("html")).not.toHaveClass(/dark/);
  await expect(lightPage.getByRole("button", { name: "Switch to dark mode" })).toBeVisible();
  await lightPage.reload();
  await expect(lightPage.locator("html")).not.toHaveClass(/dark/);
  await lightPage.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(lightPage.locator("html")).toHaveClass(/dark/);
  await lightPage.reload();
  await expect(lightPage.locator("html")).toHaveClass(/dark/);
  await lightContext.close();

  const darkContext = await browser.newContext({ colorScheme: "dark" });
  const darkPage = await darkContext.newPage();
  await darkPage.goto("http://127.0.0.1:3000/editor");
  await expect(darkPage.locator("html")).toHaveClass(/dark/);
  await expect(darkPage.getByRole("button", { name: "Switch to light mode" })).toBeVisible();
  await darkContext.close();

  const savedContext = await browser.newContext({ colorScheme: "dark" });
  await savedContext.addInitScript(() => localStorage.setItem("markdown-lens:theme", "light"));
  const savedPage = await savedContext.newPage();
  await savedPage.goto("http://127.0.0.1:3000/editor");
  await expect(savedPage.locator("html")).not.toHaveClass(/dark/);
  await expect(savedPage.getByRole("button", { name: "Switch to dark mode" })).toBeVisible();
  await savedContext.close();
});

test("command palette hints match platform modifier", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop command hints");
  await page.goto("/editor");

  const isApple = await page.evaluate(() =>
    /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent),
  );
  const modPrefix = isApple ? "⌘" : "Ctrl+";

  const commandsButton = page.getByRole("button", { name: /Commands/ });
  await expect(commandsButton.locator("kbd")).toHaveText(`${modPrefix}K`);

  await commandsButton.click();
  const commandPalette = page.getByRole("dialog", { name: "Command palette" });
  await expect(commandPalette).toBeVisible();
  await expect(commandPalette.locator("kbd", { hasText: `${modPrefix}O` })).toBeVisible();
  // Browsers keep Ctrl/⌘ N for a new window, so the palette does not advertise it outside the installed app.
  await expect(commandPalette.locator("kbd", { hasText: `${modPrefix}N` })).toHaveCount(0);
});

test("malformed and unsupported share links show safe errors", async ({ page }) => {
  await page.goto("/editor#v2:unsupported");
  await expect(page.getByText("This Markdown Lens share-link version is not supported.")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");

  await page.goto("/editor#v1:not-valid-compressed-data");
  await expect(page.getByText("This Markdown Lens share link is malformed.")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");
});

test("PDF and HTML exports use the preview on screen after an import", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop split preview");
  // Record the document handed to print() instead of opening the print dialog.
  await page.addInitScript(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      get(this: HTMLIFrameElement) {
        if (!this.hasAttribute("data-markdown-lens-print-frame")) return descriptor?.get?.call(this);
        const doc = this.contentDocument as Document;
        const table = doc.querySelector("table") as HTMLTableElement;
        const print = () => {
          (window as unknown as { printed: unknown }).printed = {
            body: doc.body.innerHTML,
            diagram: doc.querySelector("[role='img'] svg")?.textContent ?? "",
            arrowheads: Array.from(doc.querySelectorAll("[role='img'] svg path.marker"), (path) => path.getBoundingClientRect().width),
            title: document.title,
            fonts: Array.from(doc.fonts).filter((font) => font.status === "loaded").map((font) => font.family),
            tableOverflow: table.offsetWidth - (table.parentElement as HTMLElement).clientWidth,
          };
        };
        return { addEventListener() {}, focus() {}, print };
      },
    });
  });
  await page.goto("/editor");
  await expect(page.getByRole("button", { name: "Open or convert", exact: true })).toBeVisible();
  const columns = Array.from({ length: 16 }, (_, index) => `Column${index}`);
  const markdown = [
    "# Print probe",
    "Math $E = mc^2$.",
    "```mermaid\nflowchart LR\n  A[Order placed] --> B[Shipped]\n```",
    `| ${columns.join(" | ")} |\n|${"---|".repeat(16)}\n| ${columns.join(" | ")} |`,
  ].join("\n\n");
  await page.getByLabel("Open or convert local documents").setInputFiles({ name: "probe.md", mimeType: "text/markdown", buffer: Buffer.from(markdown) });
  const preview = page.locator(".markdown-body:visible");
  await expect(preview.getByRole("heading", { name: "Print probe" })).toBeVisible();
  await preview.getByRole("button", { name: "Render diagram" }).click();
  await expect(preview.getByRole("img", { name: "Mermaid diagram" })).toContainText("Order placed");

  await page.getByRole("button", { name: "Export", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export HTML" }).click();
  const chunks: Buffer[] = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(chunk as Buffer);
  const exportedHtml = Buffer.concat(chunks).toString();
  expect(exportedHtml).toMatch(/<rect[^>]*fill="rgb\(/);
  const arrowhead = /<path(?=[^>]*class="marker")(?=[^>]*fill="rgb\()[^>]*>/g;
  expect(exportedHtml.match(arrowhead)).toHaveLength(1);

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /Print \/ save PDF/ }).click();
  await page.getByRole("button", { name: "Print / save as PDF" }).click();
  type Printed = { body: string; diagram: string; arrowheads: number[]; title: string; fonts: string[]; tableOverflow: number };
  await page.waitForFunction(() => "printed" in window);
  const printed = await page.evaluate(() => (window as unknown as { printed: Printed }).printed);
  expect(printed.title).toBe("Print probe");
  expect(printed.diagram).toContain("Order placed");
  expect(printed.arrowheads).toHaveLength(1);
  expect(printed.arrowheads[0]).toBeGreaterThan(5);
  expect(printed.arrowheads[0]).toBeLessThan(15);
  expect(printed.body.match(arrowhead)).toHaveLength(1);
  expect(printed.body).not.toContain("paused until you choose");
  expect(printed.body).toMatch(/<rect[^>]*fill="rgb\(/);
  expect(printed.body).not.toMatch(/<(?:style|script|foreignObject)/i);
  expect(printed.fonts).toContain("KaTeX_Math");
  expect(printed.tableOverflow).toBeLessThanOrEqual(1);
});

test("pastes formatted content as Markdown, with a way back to plain text", async ({ page }) => {
  await page.goto("/editor");
  await page.getByRole("button", { name: "New document" }).first().click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await expect(editor).not.toContainText("Welcome to Markdown Lens");
  await editor.click();
  const paste = (flavours: Record<string, string>) =>
    editor.evaluate((element, data) => {
      const clipboardData = new DataTransfer();
      for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
      element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, flavours);
  const lines = async () => (await editor.locator(".cm-line").allTextContents()).join("\n").trim();
  const table = {
    "text/html": "<table><tr><td>Name</td><td>Total</td></tr><tr><td>Ana</td><td>3</td></tr></table>",
    "text/plain": "Name\tTotal\nAna\t3",
  };

  await paste(table);
  await expect.poll(lines).toBe("| Name | Total |\n| --- | --- |\n| Ana | 3 |");
  await page.getByRole("button", { name: "Use plain text" }).click();
  await expect.poll(lines).toBe("Name\tTotal\nAna\t3");

  await editor.fill("");
  await paste(table);
  await expect.poll(lines).toContain("| --- | --- |");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(lines).toBe("Name\tTotal\nAna\t3");

  await editor.fill("```\n\n```");
  await editor.locator(".cm-line").nth(1).click();
  await paste({ "text/html": "<h2>Title</h2>", "text/plain": "Title" });
  await expect.poll(lines).toBe("```\nTitle\n```");
});

test("prepares a document for AI with clean-up, a token estimate and parts @a11y", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/editor");
  await page.getByRole("button", { name: "New document" }).first().click();
  const editor = page.locator('.cm-content[contenteditable="true"]:visible').first();
  await expect(editor).not.toContainText("Welcome to Markdown Lens");
  const section = (name: string) => `## ${name}\n\n${"Plain words for the reader. ".repeat(260)}`;
  await editor.fill(`<!-- Page 1 -->\n\n# Field guide\n\n![Sales chart](assets/a.png)\n\n${section("One")}\n\n${section("Two")}`);
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("menuitem", { name: /Prepare for AI/ }).click();

  const dialog = page.getByRole("dialog", { name: "Prepare for AI" });
  await expect(dialog.getByRole("status")).toContainText(/About [\d,]+ tokens/);
  await dialog.getByRole("button", { name: "Copy text" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  const whole = await page.evaluate(() => navigator.clipboard.readText());
  expect(whole).toContain("# Field guide\n\n[Image: Sales chart]\n\n## One");
  expect(whole).not.toContain("Page 1");

  await dialog.getByLabel("Split into parts").selectOption({ label: "Up to about 2,000 tokens each" });
  await expect(dialog.getByRole("status")).toContainText("in 2 parts");
  await expect(dialog.getByRole("button", { name: "Download parts (.zip)" })).toBeEnabled();
  // The button fades to its new color; contrast is only meaningful once it settles.
  await dialog.evaluate((element) => Promise.allSettled(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
  const accessibility = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(accessibility.violations).toEqual([]);
  await dialog.getByRole("button", { name: "Copy part 2" }).click();
  await expect(dialog.getByRole("button", { name: "Copied part 2" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^\[Part 2 of 2: .*\]\n\n## Two/);

  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download parts (.zip)" }).click();
  expect((await download).suggestedFilename()).toMatch(/^markdown-for-ai-.*\.zip$/);
});
