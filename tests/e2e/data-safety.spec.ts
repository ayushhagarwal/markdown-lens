import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { strToU8, unzipSync, strFromU8, zipSync } from "fflate";

const editorOf = (page: Page) => page.locator('.cm-content[contenteditable="true"]:visible').first();
const newDocument = (page: Page) => page.getByRole("button", { name: "New document" }).first().click();
const row = (page: Page, title: string) =>
  page.getByRole("complementary", { name: "Documents" }).getByRole("button", { name: new RegExp(`^MD ${title}`) });

/** Text of every stored document, read from IndexedDB rather than the screen. */
async function storedTexts(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("markdown-lens-workspace");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise<{ markdown: string }[]>((resolve) => {
      const request = db.transaction("documents").objectStore("documents").getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return records.map((record) => record.markdown).filter((text) => !text.startsWith("# Welcome to Markdown Lens"));
  });
}

async function openEditor(page: Page) {
  await page.goto("/editor");
  await expect(editorOf(page)).toContainText("Welcome to Markdown Lens");
}

async function openFile(page: Page, name: string, text: string) {
  await page.getByLabel("Open or convert local documents").setInputFiles({
    name,
    mimeType: "text/markdown",
    buffer: Buffer.from(text),
  });
}

test("typing across a document switch never mixes two documents", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop document rail");
  await openEditor(page);
  await newDocument(page);
  await expect(editorOf(page)).toHaveText("");
  await editorOf(page).click();
  await page.keyboard.type("Alpha text");
  await newDocument(page);
  await editorOf(page).click();
  await page.keyboard.type("Beta text");
  await expect(editorOf(page)).toHaveText("Beta text");

  // Straight back to an existing document, and type there at once.
  await row(page, "Untitled document").last().click();
  await editorOf(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(" plus");
  await expect.poll(async () => (await storedTexts(page)).sort()).toEqual(["Alpha text plus", "Beta text"]);
  await expect(editorOf(page)).toHaveText("Alpha text plus");
});

test("undo stops at the document it is used in", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop document rail");
  await openEditor(page);
  await newDocument(page);
  await expect(editorOf(page)).toHaveText("");
  await editorOf(page).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editorOf(page)).toHaveText("");
  await page.keyboard.type("Mine");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editorOf(page)).toHaveText("");
  await row(page, "Welcome to Markdown Lens").click();
  await expect(editorOf(page)).toContainText("Welcome to Markdown Lens");
  await editorOf(page).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editorOf(page)).toContainText("Welcome to Markdown Lens");
});

test("a file that finishes importing while someone types waits to be opened", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop document rail");
  await openEditor(page);
  await newDocument(page);
  await expect(editorOf(page)).toHaveText("");
  await editorOf(page).click();
  await page.keyboard.type("My notes. ");
  const typing = page.keyboard.type("the quick brown fox jumps over the lazy dog", { delay: 60 });
  await openFile(page, "handbook.md", "# Handbook\n\nImported body");
  // The message stays while the pointer is on it.
  await page.getByText("“Handbook” is ready in Documents.").hover();
  await typing;
  await expect.poll(async () => (await storedTexts(page)).sort()).toEqual([
    "# Handbook\n\nImported body",
    "My notes. the quick brown fox jumps over the lazy dog",
  ]);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(editorOf(page)).toContainText("Imported body");
});

test("text typed just before a reload is still there", async ({ page }) => {
  await openEditor(page);
  await newDocument(page);
  await expect(editorOf(page)).toHaveText("");
  await editorOf(page).click();
  await page.keyboard.type("Kept text and the LAST WORDS");
  await page.reload();
  await expect(editorOf(page)).toHaveText("Kept text and the LAST WORDS");
  await expect.poll(() => storedTexts(page)).toEqual(["Kept text and the LAST WORDS"]);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("unsaved-draft")))).toEqual([]);
});

test("typing without a pause is saved along the way", async ({ page }) => {
  await openEditor(page);
  await newDocument(page);
  await expect(editorOf(page)).toHaveText("");
  await editorOf(page).click();
  const typing = page.keyboard.type("word ".repeat(16), { delay: 80 });
  await expect.poll(async () => (await storedTexts(page))[0]?.length ?? 0, { timeout: 5_000 }).toBeGreaterThan(5);
  expect((await storedTexts(page))[0].length).toBeLessThan(80);
  await typing;
});

test("typing with no document open starts one, and deleting the open document closes it", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop document rail");
  await openEditor(page);
  const documents = page.getByRole("complementary", { name: "Documents" });
  await documents.getByRole("button", { name: "Actions for Welcome to Markdown Lens" }).click();
  await documents.getByRole("menuitem", { name: "Move to Trash" }).click();
  await expect(documents.getByText("No documents yet.")).toBeVisible();
  await editorOf(page).click();
  await page.keyboard.type("Typed into nothing");
  await expect.poll(() => storedTexts(page)).toEqual(["Typed into nothing"]);

  await documents.getByRole("button", { name: "Trash", exact: true }).click();
  await row(page, "Welcome to Markdown Lens").click();
  await expect(editorOf(page)).toContainText("Welcome to Markdown Lens");
  await documents.getByRole("button", { name: "Actions for Welcome to Markdown Lens" }).click();
  await documents.getByRole("menuitem", { name: /Delete permanently/ }).click();
  // Slow frames, so that anything still moving focus after the dialog closes does it while typing.
  await page.evaluate(() => {
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) => request(() => window.setTimeout(() => callback(performance.now()), 100));
  });
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  // Without waiting: focus is there as soon as the dialog is gone, and does not move later.
  expect(await documents.locator(":focus").count()).toBe(1);
  await expect(editorOf(page)).toHaveText("Typed into nothing");
  await editorOf(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.type(", and more", { delay: 40 });
  await expect.poll(() => storedTexts(page)).toEqual(["Typed into nothing, and more"]);
});

test("reloading from disk keeps the replaced draft in Versions", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "needs the File System Access API");
  // Files in the origin's private file system are real handles, without a native picker.
  await page.addInitScript(() => {
    const file = async () => (await navigator.storage.getDirectory()).getFileHandle("notes.md", { create: true });
    const write = async (text: string) => {
      const stream = await (await file()).createWritable();
      await stream.write(text);
      await stream.close();
    };
    Object.assign(window, { writeNotes: write, showOpenFilePicker: async () => [await file()] });
  });
  const writeNotes = (text: string) =>
    page.evaluate((value) => (window as unknown as { writeNotes: (text: string) => Promise<void> }).writeNotes(value), text);
  await openEditor(page);
  await writeNotes("From disk");
  await page.getByRole("button", { name: "Open file", exact: true }).click();
  await expect(editorOf(page)).toHaveText("From disk");
  await editorOf(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  // Two saved edits within two minutes: only the first is old enough to become a version by itself.
  await page.keyboard.type(", first edit");
  await expect.poll(() => storedTexts(page)).toEqual(["From disk, first edit"]);
  await page.keyboard.type(", second edit");
  await expect.poll(() => storedTexts(page)).toEqual(["From disk, first edit, second edit"]);
  await writeNotes("Changed outside the app");
  await page.keyboard.press("ControlOrMeta+s");
  await page.getByRole("alertdialog").getByRole("button", { name: "Reload from disk" }).click();
  await expect(editorOf(page)).toHaveText("Changed outside the app");
  await page.getByRole("button", { name: "Versions", exact: true }).click();
  await page.getByRole("dialog", { name: "Local versions" }).getByRole("button", { name: /^Restore / }).first().click();
  await expect(editorOf(page)).toHaveText("From disk, first edit, second edit");
});

test("saving writes the document it was used in, even when another opens at once", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "needs the File System Access API");
  await page.addInitScript(() => {
    const file = async () => (await navigator.storage.getDirectory()).getFileHandle("notes.md", { create: true });
    Object.assign(window, {
      readNotes: async () => (await (await file()).getFile()).text(),
      showOpenFilePicker: async () => [await file()],
    });
  });
  const onDisk = () => page.evaluate(() => (window as unknown as { readNotes: () => Promise<string> }).readNotes());
  await openEditor(page);
  await page.getByRole("button", { name: "Open file", exact: true }).click();
  await expect(editorOf(page)).toHaveText("");
  await editorOf(page).click();
  await page.keyboard.type("My notes");
  await page.getByRole("button", { name: "New document" }).first().evaluate((button) => {
    const mac = navigator.platform.startsWith("Mac");
    const save = new KeyboardEvent("keydown", { key: "s", code: "KeyS", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(save);
    (button as HTMLElement).click();
  });
  await expect(page.getByText("Saved to notes.md.")).toBeVisible();
  expect(await onDisk()).toBe("My notes");
  await expect(editorOf(page)).toHaveText("");
});

const pasteImage = (page: Page) =>
  editorOf(page).evaluate((element) => {
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" }));
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });

test("text typed while a pasted image is saved stays", async ({ page }) => {
  // Keeps the image's transaction open until the typing is done.
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      const wait = () => {
        if (!("typingDone" in window)) this.count().onsuccess = wait;
      };
      if (this.name === "assets") wait();
      return put.apply(this, args);
    };
  });
  await openEditor(page);
  await newDocument(page);
  await expect(editorOf(page)).toHaveText("");
  await editorOf(page).click();
  await page.keyboard.type("Replace me");
  await page.keyboard.press("ControlOrMeta+a");
  await pasteImage(page);
  await page.keyboard.type("Typed meanwhile");
  await expect(editorOf(page)).toHaveText("Typed meanwhile");
  await page.evaluate(() => Object.assign(window, { typingDone: true }));
  await expect.poll(() => storedTexts(page)).toEqual(["![Pasted image](assets/shot.png)\nTyped meanwhile"]);
});

test("pasting an image keeps what another tab saved", async ({ page }) => {
  await openEditor(page);
  await newDocument(page);
  await expect(editorOf(page)).toHaveText("");
  await editorOf(page).click();
  await page.keyboard.type("Mine");
  await expect.poll(() => storedTexts(page)).toEqual(["Mine"]);
  // Another tab's save, before this one hears about it.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("markdown-lens-workspace");
      request.onsuccess = () => resolve(request.result);
    });
    const transaction = db.transaction("documents", "readwrite");
    const store = transaction.objectStore("documents");
    const all = store.getAll();
    all.onsuccess = () => {
      const mine = all.result.find((record) => record.markdown === "Mine");
      store.put({ ...mine, markdown: "Theirs", updatedAt: mine.updatedAt + 1_000 });
    };
    await new Promise((resolve) => { transaction.oncomplete = resolve; });
    db.close();
  });
  await pasteImage(page);
  await expect.poll(async () => (await storedTexts(page)).sort()).toEqual(["Mine\n![Pasted image](assets/shot.png)\n", "Theirs"]);
});

test("a dialog that cannot be downloaded leaves the editor open", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop command palette");
  await openEditor(page);
  const compare = async () => {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").locator("input").fill("compare");
    await page.keyboard.press("Enter");
  };
  await page.route(/\/_next\/static\/.*\.js/, (route) => route.abort());
  await compare();
  await expect(page.getByText("That window could not be downloaded.")).toBeVisible();
  await expect(editorOf(page)).toContainText("Welcome to Markdown Lens");

  // Back online, the same command downloads it again.
  await page.unrouteAll();
  await compare();
  await expect(page.getByRole("dialog", { name: "Compare" })).toBeVisible();
});

test("HTML export is complete with many diagrams, and refuses a document it would cut off", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop export menu");
  await openEditor(page);
  const diagrams = Array.from({ length: 9 }, (_, index) => `\`\`\`mermaid\ngraph TD\nA${index}-->B\n\`\`\``).join("\n\n");
  await openFile(page, "big.md", `# Many diagrams\n\n${diagrams}\n\n${"Filler text here.\n\n".repeat(1_500)}LAST LINE`);
  const preview = page.locator(".markdown-body:visible");
  await expect(preview).toContainText("LAST LINE");
  await expect(preview.getByRole("button", { name: "Render diagram" })).toHaveCount(9);
  const exportHtml = async () => {
    await page.getByRole("button", { name: "More export options" }).click();
    await page.getByRole("menuitem", { name: /Export HTML/ }).click();
  };
  const download = page.waitForEvent("download");
  await exportHtml();
  const html = await readFile(await (await download).path(), "utf8");
  expect(html).toContain("LAST LINE");
  expect(html).not.toContain("excerpt truncated");

  // "Always render" covers the first eight; the ninth still waits for a click.
  await preview.getByRole("button", { name: "Always render" }).first().click();
  await expect(preview.getByRole("img", { name: "Mermaid diagram" })).toHaveCount(8, { timeout: 30_000 });
  await expect(preview.getByRole("button", { name: "Render diagram" })).toHaveCount(1);

  await openFile(page, "math.md", `# Too much math\n\n${"$a$ ".repeat(2_600)}`);
  await expect(page.getByText("Interactive preview paused").filter({ visible: true })).toBeVisible();
  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  await exportHtml();
  await expect(page.getByText("Nothing was exported, because the preview is paused")).toBeVisible();
  expect(downloads).toBe(0);
});

test("a ZIP says which of its files were not opened", async ({ page }) => {
  const bundle = {
    name: "bundle.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(zipSync({ "notes.md": strToU8("# Notes\n\nKept"), "old.doc": strToU8("x"), "broken.json": strToU8("{") })),
  };
  await openEditor(page);
  await page.locator('input[type="file"]').first().setInputFiles(bundle);
  // Also in the list of imports, which phones keep in a closed panel.
  await expect(page.getByText("2 files in “bundle.zip” were not opened: “old.doc”, “broken.json”.").filter({ visible: true }).first()).toBeVisible();
  expect(await storedTexts(page)).toEqual(["# Notes\n\nKept"]);

  await page.goto("/editor?tool=batch");
  const dialog = page.getByRole("dialog", { name: "Batch convert to ZIP" });
  await dialog.getByLabel("Files to batch convert").setInputFiles(bundle);
  await dialog.getByRole("button", { name: /^Convert/ }).click();
  await expect(dialog.getByText("1 document · 2 not converted")).toBeVisible();
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: /^Download/ }).click();
  const files = unzipSync(new Uint8Array(await readFile(await (await downloading).path())));
  expect(strFromU8(files["conversion-report.md"])).toContain("old.doc**: It is not a supported format.");
});

test("batch convert asks before closing with a ZIP that was not saved", async ({ page }) => {
  await page.goto("/editor?tool=batch");
  const dialog = page.getByRole("dialog", { name: "Batch convert to ZIP" });
  await dialog.getByLabel("Files to batch convert").setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Notes\n") });
  await dialog.getByRole("button", { name: "Convert 1 file" }).click();
  const download = dialog.getByRole("button", { name: /^Download ZIP/ });
  await expect(download).toBeVisible();

  const confirm = page.getByRole("alertdialog", { name: "Close without downloading?" });
  await page.keyboard.press("Escape");
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  await expect(download).toBeFocused();
  await dialog.getByRole("button", { name: "Close batch convert" }).click();
  await confirm.getByRole("button", { name: "Keep open" }).click();

  // Once it is saved there is nothing to lose.
  const downloading = page.waitForEvent("download");
  await download.click();
  await downloading;
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("links to other files keep the editor open", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop split preview");
  await openEditor(page);
  await openFile(page, "links.md", "# Links\n\n[other](notes.md) [root](/docs) [empty]() [part](#target)\n\n## Target\n");
  const preview = page.locator(".markdown-body");
  const url = page.url();
  for (const [name, message] of [["other", "“notes.md” links to another file"], ["root", "“/docs” links to another file"], ["empty", "This link has no address yet."]]) {
    await preview.getByRole("link", { name }).click();
    await expect(page.getByText(message).filter({ visible: true }).first()).toBeVisible();
    expect(page.url()).toBe(url);
  }
  await preview.getByRole("link", { name: "part" }).click();
  await expect(page).toHaveURL(/#.*target$/);
  await expect(editorOf(page)).toContainText("Links");
});

test("images added while one is asking about OCR each get their own question", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "desktop document rail");
  await openEditor(page);
  const buffer = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const input = page.getByLabel("Open or convert local documents");
  const dialog = page.getByRole("alertdialog", { name: "Run local OCR?" });
  const jobs = page.getByRole("list", { name: "Conversion jobs" }).getByRole("listitem");
  for (const name of ["first.png", "second.png", "third.png"]) {
    await input.setInputFiles({ name, mimeType: "image/png", buffer });
    await expect(jobs.filter({ hasText: name })).toContainText("Queued");
  }
  // Cancelling one that is still waiting leaves the open question alone.
  await jobs.filter({ hasText: "second.png" }).getByRole("button", { name: /^Cancel/, includeHidden: true }).dispatchEvent("click");
  await expect(jobs.filter({ hasText: "second.png" })).toContainText("cancelled");
  for (const name of ["first.png", "third.png"]) {
    await expect(dialog).toContainText(name);
    await page.keyboard.press("Escape");
    await expect(jobs.filter({ hasText: name })).not.toContainText("Queued");
  }
  await expect(dialog).toBeHidden();
});
