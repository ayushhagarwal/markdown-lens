import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import { deleteDB, openDB } from "idb";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import {
  addDocument,
  announceWorkspaceChange,
  closeWorkspaceDatabase,
  copyDocument,
  DocumentConflictError,
  duplicateDocument,
  exportWorkspace,
  getDocument,
  getDocumentAssets,
  importWorkspace,
  initializeWorkspace,
  listDocuments,
  listDocumentVersions,
  moveDocumentToTrash,
  permanentlyDeleteDocument,
  putAssets,
  recordDocumentVersion,
  renameDocument,
  restoreDocument,
  saveDocument,
  subscribeToWorkspaceChanges,
} from "@/lib/workspace/db";
import { createDocumentRecord, type DocumentRecord, type WorkspaceBackup } from "@/lib/workspace/types";

const DATABASE_NAME = "markdown-lens-workspace";

describe("IndexedDB workspace", () => {
  beforeAll(async () => {
    await closeWorkspaceDatabase();
    await deleteDB(DATABASE_NAME);
    localStorage.clear();
  });

  afterAll(async () => {
    await closeWorkspaceDatabase();
    await deleteDB(DATABASE_NAME);
    localStorage.clear();
  });

  test("migrates the legacy draft once and survives a new database connection", async () => {
    localStorage.setItem("markdown-lens:draft", "# Migrated draft\n\nKept locally.");

    expect((await initializeWorkspace()).mode).toBe("persistent");
    expect(localStorage.getItem("markdown-lens:workspace-migrated-v1")).toBe("1");

    let documents = await listDocuments();
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({
      title: "Migrated draft",
      markdown: "# Migrated draft\n\nKept locally.",
    });

    await closeWorkspaceDatabase();
    documents = await listDocuments();
    expect(documents).toHaveLength(1);
    expect(documents[0].markdown).toContain("Kept locally.");

    await initializeWorkspace();
    expect(await listDocuments()).toHaveLength(1);
  });

  test("persists independent documents, trash state, assets, and backups", async () => {
    const first = createDocumentRecord({ title: "First", markdown: "first body" });
    const second = createDocumentRecord({ title: "Second", markdown: "second body" });
    await addDocument(first);
    await addDocument(second);

    const savedFirst = await saveDocument({ ...first, markdown: "first body updated" });
    expect((await getDocument(first.id))?.markdown).toBe("first body updated");
    expect((await getDocument(second.id))?.markdown).toBe("second body");

    const copy = await duplicateDocument(savedFirst);
    expect(copy.id).not.toBe(first.id);
    expect(copy).toMatchObject({ title: "First copy", markdown: "first body updated" });

    await moveDocumentToTrash(second.id);
    expect((await listDocuments()).some((document) => document.id === second.id)).toBe(false);
    expect((await listDocuments({ includeDeleted: true })).find((document) => document.id === second.id)?.deletedAt).toBeTypeOf("number");

    await restoreDocument(second.id);
    expect((await getDocument(second.id))?.deletedAt).toBeUndefined();

    await putAssets([
      {
        id: "asset-1",
        documentId: first.id,
        name: "diagram.png",
        mimeType: "image/png",
        blob: new NodeBlob(["asset body"], { type: "image/png" }) as unknown as Blob,
      },
    ]);
    await saveDocument({ ...savedFirst, assetIds: ["asset-1"] });
    expect(await getDocumentAssets(first.id, ["asset-1"])).toHaveLength(1);
    expect(await getDocumentAssets(first.id, [])).toEqual([]);

    const large = await addDocument(createDocumentRecord({ title: "Large", markdown: "x".repeat(8 * 1024 * 1024 + 1) }));
    const { backup, omittedTitles } = await exportWorkspace();
    expect(omittedTitles).toEqual(["Large"]);
    expect(backup.documents.some((document) => document.id === large.id)).toBe(false);
    await permanentlyDeleteDocument(large.id);
    expect(backup.documents.some((document) => document.id === first.id)).toBe(true);
    expect(backup.assets[0].dataUrl).toMatch(/^data:image\/png;base64,/);

    await permanentlyDeleteDocument(first.id);
    expect(await getDocument(first.id)).toBeUndefined();
    expect(await getDocumentAssets(first.id, ["asset-1"])).toEqual([]);
  });

  test("an image a backup cannot hold does not stop the rest from being restored", async () => {
    const document = await addDocument({
      ...createDocumentRecord({ title: "Pictures", markdown: "![a](assets/a.png)" }),
      assetIds: ["old-svg", "long-alt"],
    });
    const blob = (type: string) => new NodeBlob(["image"], { type }) as unknown as Blob;
    await putAssets([
      { id: "old-svg", documentId: document.id, name: "a.svg", mimeType: "image/svg+xml", blob: blob("image/svg+xml") },
      { id: "long-alt", documentId: document.id, name: "a.png", mimeType: "IMAGE/PNG", altText: "a".repeat(2_000), blob: blob("") },
    ]);
    const { backup, omittedImages } = await exportWorkspace();
    expect(omittedImages).toBe(1);
    await permanentlyDeleteDocument(document.id);
    expect(await importWorkspace(backup)).toMatchObject({ restored: 1, omittedImages: 0 });
    expect((await getDocument(document.id))?.assetIds).toEqual(["long-alt"]);

    // A backup downloaded before images were checked on export.
    await permanentlyDeleteDocument(document.id);
    const image = { documentId: document.id, name: "a", altText: "a".repeat(2_000) };
    const older = {
      format: "markdown-lens-workspace",
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: [document],
      assets: [
        { ...image, id: "old-svg", mimeType: "image/svg+xml", dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" },
        { ...image, id: "long-alt", mimeType: "image/png", dataUrl: "data:image/png;base64,aGVsbG8=" },
      ],
    };
    expect(await importWorkspace(older)).toMatchObject({ restored: 1, omittedImages: 1 });
    const assets = await getDocumentAssets(document.id, ["old-svg", "long-alt"]);
    expect(assets.map((asset) => asset.altText?.length)).toEqual([1_024]);
    await permanentlyDeleteDocument(document.id);
  });

  test("validates and restores versioned workspace backups", async () => {
    const imported = {
      ...createDocumentRecord({ title: "Imported backup", markdown: "restored" }),
      assetIds: ["asset-imported"],
    };
    const backup: WorkspaceBackup = {
      format: "markdown-lens-workspace",
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: [imported],
      assets: [
        {
          id: "asset-imported",
          documentId: imported.id,
          name: "note.txt",
          mimeType: "image/png",
          dataUrl: "data:image/png;base64,aGVsbG8=",
        },
      ],
    };

    await importWorkspace(backup);
    expect(await getDocument(imported.id)).toMatchObject({ title: "Imported backup", markdown: "restored" });
    expect(await getDocumentAssets(imported.id, imported.assetIds)).toHaveLength(1);

    await expect(
      importWorkspace({ ...backup, version: 2 } as unknown as WorkspaceBackup),
    ).rejects.toThrow("not a supported");
  });

  test("rejects malformed nested records before changing the workspace", async () => {
    const existing = createDocumentRecord({
      title: "Keep this document",
      markdown: "safe local content",
    });
    await addDocument(existing);
    const malformed = {
      ...createDocumentRecord({ title: "Malformed", markdown: "not imported" }),
      title: null,
      updatedAt: Number.NaN,
    };

    await expect(
      importWorkspace({
        format: "markdown-lens-workspace",
        version: 1,
        exportedAt: new Date().toISOString(),
        documents: [malformed],
        assets: [],
      }),
    ).rejects.toThrow("Invalid workspace backup");

    expect(await getDocument(existing.id)).toMatchObject({ markdown: "safe local content" });
    expect(await getDocument(malformed.id)).toBeUndefined();
  });

  test("merges a backup into a workspace that still has some of its documents", async () => {
    const backup = (documents: DocumentRecord[], assets: unknown[] = []) => ({
      format: "markdown-lens-workspace",
      version: 1,
      exportedAt: new Date().toISOString(),
      documents,
      assets,
    });
    const image = { name: "a.png", mimeType: "image/png", dataUrl: "data:image/png;base64,aGVsbG8=" };
    const same = await addDocument(createDocumentRecord({ title: "Same", markdown: "same" }));
    const changed = await addDocument(createDocumentRecord({ title: "Changed", markdown: "new text" }));
    const trashed = await addDocument(createDocumentRecord({ title: "Trashed", markdown: "bin" }));
    await moveDocumentToTrash(trashed.id);
    await putAssets([{ id: "taken", documentId: changed.id, name: "a.png", mimeType: "image/png", blob: new Blob(["x"]) }]);
    const missing = { ...createDocumentRecord({ title: "Missing", markdown: "gone" }), assetIds: ["taken-too"] };
    const contents = backup(
      [same, { ...changed, markdown: "old text", assetIds: ["taken"] }, trashed, missing],
      [{ ...image, id: "taken", documentId: changed.id }, { ...image, id: "taken-too", documentId: missing.id }],
    );

    expect(await importWorkspace(contents)).toEqual({ restored: 2, copied: 1, unchanged: 1, omittedImages: 0 });
    expect((await getDocument(changed.id))?.markdown).toBe("new text");
    expect((await getDocument(trashed.id))?.deletedAt).toBeUndefined();
    expect(await getDocument(missing.id)).toMatchObject({ markdown: "gone", assetIds: ["taken-too"] });
    const copy = (await listDocuments()).find((document) => document.title === "Changed (from backup)");
    expect(copy?.markdown).toBe("old text");
    expect(copy?.assetIds).not.toEqual(["taken"]);
    expect(await getDocumentAssets(copy!.id, copy!.assetIds)).toHaveLength(1);

    // The same backup again adds nothing.
    expect(await importWorkspace(contents)).toEqual({ restored: 0, copied: 0, unchanged: 4, omittedImages: 0 });
  });

  test("renaming keeps text another tab saved since", async () => {
    const original = await addDocument(createDocumentRecord({ title: "Old name", markdown: "first" }));
    await saveDocument({ ...original, markdown: "first and more" });
    await renameDocument(original.id, "New name");
    expect(await getDocument(original.id)).toMatchObject({ title: "New name", markdown: "first and more" });
  });

  test("rejects dangling, unlisted, and cross-workspace asset relationships", async () => {
    const externalDocument = createDocumentRecord({
      title: "Existing outside backup",
      markdown: "local",
    });
    await addDocument(externalDocument);
    const incoming = createDocumentRecord({ title: "Incoming", markdown: "restore" });
    const asset = {
      id: "relationship-asset",
      documentId: incoming.id,
      name: "note.txt",
      mimeType: "image/png",
      dataUrl: "data:image/png;base64,aGVsbG8=",
    };
    const invalidBackups = [
      {
        documents: [],
        assets: [{ ...asset, documentId: externalDocument.id }],
      },
      {
        documents: [{ ...incoming, assetIds: [asset.id] }],
        assets: [],
      },
      {
        documents: [incoming],
        assets: [asset],
      },
    ];

    for (const invalidBackup of invalidBackups) {
      await expect(
        importWorkspace({
          format: "markdown-lens-workspace",
          version: 1,
          exportedAt: new Date().toISOString(),
          ...invalidBackup,
        }),
      ).rejects.toThrow("Invalid workspace backup");
    }
    expect(await getDocument(incoming.id)).toBeUndefined();
    expect(await getDocument(externalDocument.id)).toMatchObject({ markdown: "local" });
  });

  test("keeps documents whose title, warnings or text exceed the backup limits", async () => {
    const conversion = {
      converterId: "pdf",
      startedAt: 1,
      completedAt: 2,
      warnings: ["w".repeat(5_000)],
      omitted: [],
      statistics: { note: "s".repeat(5_000) },
      usedOcr: false,
    };
    const added = await addDocument(createDocumentRecord({ title: "t".repeat(2_000), markdown: "added text", conversion }));
    expect(added.title).toHaveLength(512);
    const saved = await saveDocument({ ...added, title: "r".repeat(2_000), markdown: "saved text" });
    expect(saved.title).toHaveLength(512);

    // Records written before limits were applied on save.
    const long = { ...createDocumentRecord({ title: "o".repeat(2_000), markdown: "older text", conversion }), id: "older-long" };
    const large = { ...createDocumentRecord({ title: "Large", markdown: "x".repeat(8 * 1024 * 1024 + 1) }), id: "older-large" };
    await closeWorkspaceDatabase();
    const rawDb = await openDB(DATABASE_NAME, 3);
    await rawDb.put("documents", long);
    await rawDb.put("documents", large);
    rawDb.close();

    expect((await getDocument(added.id))?.markdown).toBe("saved text");
    expect((await getDocument("older-long"))?.markdown).toBe("older text");
    expect((await getDocument("older-large"))?.markdown).toHaveLength(large.markdown.length);
    await permanentlyDeleteDocument("older-large");
  });

  test("quarantines a legacy malformed record while preserving valid documents", async () => {
    const valid = createDocumentRecord({ title: "Still readable", markdown: "valid" });
    await addDocument(valid);
    await closeWorkspaceDatabase();
    const rawDb = await openDB(DATABASE_NAME, 3);
    await rawDb.put("documents", {
      ...createDocumentRecord({ title: "Corrupt", markdown: "invalid" }),
      id: "corrupt-document",
      title: 42,
    });
    rawDb.close();

    const documents = await listDocuments({ includeDeleted: true });
    expect(documents.some((document) => document.id === valid.id)).toBe(true);
    expect(documents.some((document) => document.id === "corrupt-document")).toBe(false);
    expect(await getDocument("corrupt-document")).toBeUndefined();
    const versioned = createDocumentRecord({ title: "Versioned", markdown: "original note" });
    await addDocument(versioned);
    await recordDocumentVersion(versioned.id, "original note", versioned.updatedAt);
    await recordDocumentVersion(versioned.id, "edited note", versioned.updatedAt + 3 * 60 * 1000);
    expect((await listDocumentVersions(versioned.id)).map((version) => version.markdown)).toEqual(["edited note", "original note"]);
    await permanentlyDeleteDocument(versioned.id);
    expect(await listDocumentVersions(versioned.id)).toEqual([]);

    await closeWorkspaceDatabase();
    const inspectDb = await openDB(DATABASE_NAME, 3);
    const quarantined = await inspectDb.getAll("quarantine");
    inspectDb.close();
    expect(quarantined).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceStore: "documents",
          sourceKey: "corrupt-document",
          record: expect.objectContaining({ id: "corrupt-document", title: 42 }),
        }),
      ]),
    );
  });

  test("returns quarantined documents that are valid now, without replacing or reviving any", async () => {
    const hidden = { ...createDocumentRecord({ title: "h".repeat(2_000), markdown: "hidden text" }), id: "hidden" };
    const current = await addDocument(createDocumentRecord({ title: "Current", markdown: "current text" }));
    const quarantined = (id: string, record: unknown, sourceKey: string) => ({
      id, sourceStore: "documents", sourceKey, reason: "Too long", quarantinedAt: 1, record,
    });
    await closeWorkspaceDatabase();
    const rawDb = await openDB(DATABASE_NAME, 3);
    await rawDb.put("quarantine", quarantined("q-hidden", hidden, "hidden"));
    await rawDb.put("quarantine", quarantined("q-old", { ...current, markdown: "old text" }, current.id));
    await rawDb.put("quarantine", quarantined("q-bad", { ...hidden, id: "bad", title: 42 }, "bad"));
    rawDb.close();

    await initializeWorkspace();
    expect(await getDocument("hidden")).toMatchObject({ markdown: "hidden text" });
    expect((await getDocument(current.id))?.markdown).toBe("current text");
    expect(await getDocument("bad")).toBeUndefined();

    // Deleting a document for good also removes its quarantined copy.
    await permanentlyDeleteDocument(current.id);
    await permanentlyDeleteDocument("hidden");
    await initializeWorkspace();
    expect(await getDocument(current.id)).toBeUndefined();
    expect(await getDocument("hidden")).toBeUndefined();

    await closeWorkspaceDatabase();
    const inspectDb = await openDB(DATABASE_NAME, 3);
    const left = (await inspectDb.getAll("quarantine")).map((entry) => entry.id);
    inspectDb.close();
    expect(left).toContain("q-bad");
    expect(left).not.toContain("q-old");
    expect(left).not.toContain("q-hidden");
  });
});

test("falls back to a usable in-memory workspace when IndexedDB is blocked", async () => {
  await closeWorkspaceDatabase();
  const originalIndexedDB = globalThis.indexedDB;
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: {
      open() {
        throw new DOMException("Blocked for this browser profile.", "SecurityError");
      },
    },
  });
  vi.resetModules();

  try {
    const fallback = await import("@/lib/workspace/db");
    const status = await fallback.initializeWorkspace();
    expect(status.mode).toBe("memory");
    expect(status.message).toContain("Export a workspace backup");

    const document = createDocumentRecord({ title: "Session draft", markdown: "still editable" });
    await fallback.addDocument(document);
    expect(await fallback.getDocument(document.id)).toMatchObject({ markdown: "still editable" });
    expect((await fallback.exportWorkspace()).backup.documents.some((item) => item.id === document.id)).toBe(true);
  } finally {
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      value: originalIndexedDB,
    });
    vi.resetModules();
  }
});

test("recovers from failed writes, and stores what the session kept in memory", async () => {
  vi.resetModules();
  const db = await import("@/lib/workspace/db");
  await db.initializeWorkspace();
  const statuses: string[] = [];
  db.subscribeToWorkspaceStorage((status) => statuses.push(status.mode));
  const document = await db.addDocument(createDocumentRecord({ title: "Draft", markdown: "one" }));

  // One failure is retried on a new connection.
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  put.mockImplementationOnce(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  const second = await db.saveDocument({ ...document, markdown: "two" });
  expect(statuses).toEqual(["persistent"]);

  // Lasting failures move the session to memory, with everything still listed.
  put.mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  await db.saveDocument({ ...second, markdown: "three" });
  expect(statuses).toEqual(["persistent", "memory"]);
  expect((await db.getDocument(document.id))?.markdown).toBe("three");
  expect(db.hasUnstoredChanges()).toBe(true);
  expect(await db.retryPersistentStorage()).toBe(false);

  put.mockRestore();
  expect(await db.retryPersistentStorage()).toBe(true);
  expect(statuses).toEqual(["persistent", "memory", "persistent"]);
  expect(db.hasUnstoredChanges()).toBe(false);
  expect((await db.getDocument(document.id))?.markdown).toBe("three");
  await db.closeWorkspaceDatabase();
  vi.resetModules();
});

describe("saving from more than one tab", () => {
  test("refuses to overwrite a document another tab saved since it was read", async () => {
    const original = await addDocument(createDocumentRecord({ title: "Shared", markdown: "base" }));
    const fromTabB = await saveDocument({ ...original, markdown: "tab B text" }, { expectedUpdatedAt: original.updatedAt });

    const attempt = saveDocument({ ...original, markdown: "tab A text" }, { expectedUpdatedAt: original.updatedAt });
    await expect(attempt).rejects.toBeInstanceOf(DocumentConflictError);
    await expect(attempt).rejects.toMatchObject({ current: { markdown: "tab B text" } });
    expect((await getDocument(original.id))?.markdown).toBe("tab B text");

    const followUp = await saveDocument({ ...fromTabB, markdown: "tab B again" }, { expectedUpdatedAt: fromTabB.updatedAt });
    expect(followUp.updatedAt).toBeGreaterThan(fromTabB.updatedAt);
    expect((await getDocument(original.id))?.markdown).toBe("tab B again");
  });

  test("copies a document's text into a new document", async () => {
    const original = await addDocument(createDocumentRecord({ title: "Notes", markdown: "stored" }));
    const copy = await copyDocument(original, { title: "Notes (edited in another tab)", markdown: "mine" });
    expect(copy.id).not.toBe(original.id);
    expect(await getDocument(copy.id)).toMatchObject({ title: "Notes (edited in another tab)", markdown: "mine" });
    expect((await getDocument(original.id))?.markdown).toBe("stored");
  });

  test("tells other tabs, but not this one, that documents changed", async () => {
    const ownTab = vi.fn();
    const stopOwn = subscribeToWorkspaceChanges(ownTab);
    vi.resetModules();
    const otherTab = await import("@/lib/workspace/db");
    const heard = new Promise<void>((resolve) => {
      const stop = otherTab.subscribeToWorkspaceChanges(() => {
        stop();
        resolve();
      });
    });

    announceWorkspaceChange();
    await heard;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ownTab).not.toHaveBeenCalled();
    stopOwn();
  });
});
