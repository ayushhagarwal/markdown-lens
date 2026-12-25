import "fake-indexeddb/auto";
import { deleteDB } from "idb";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  addDocument,
  closeWorkspaceDatabase,
  initializeWorkspace,
  listDocuments,
  listDocumentVersions,
  saveDocument,
} from "@/lib/workspace/db";
import { clearDraftJournal, draftFingerprint, readDraftJournal, writeDraftJournal } from "@/lib/workspace/draft-journal";
import { createDocumentRecord } from "@/lib/workspace/types";

async function reset() {
  await closeWorkspaceDatabase();
  await deleteDB("markdown-lens-workspace");
  localStorage.clear();
}

describe("unsaved draft journal", () => {
  beforeEach(reset);
  afterEach(async () => {
    vi.restoreAllMocks();
    await reset();
  });

  test("puts back text that was not saved before the page closed, and keeps the older text as a version", async () => {
    const stored = await addDocument(createDocumentRecord({ title: "Notes", markdown: "Before" }));
    writeDraftJournal([{ documentId: stored.id, title: "Notes", markdown: "Before and after", baseUpdatedAt: stored.updatedAt }]);

    await initializeWorkspace();

    expect(await listDocuments()).toMatchObject([{ id: stored.id, title: "Notes", markdown: "Before and after" }]);
    expect(await listDocumentVersions(stored.id)).toMatchObject([{ markdown: "Before" }]);
    expect(readDraftJournal()).toEqual([]);
  });

  test("recognises its own save that finished after the note was written", async () => {
    const stored = await addDocument(createDocumentRecord({ title: "Notes", markdown: "A" }));
    writeDraftJournal([{
      documentId: stored.id,
      title: "Notes",
      markdown: "A B C",
      baseUpdatedAt: stored.updatedAt,
      savingFingerprint: draftFingerprint("A B"),
    }]);
    await saveDocument({ ...stored, markdown: "A B" });

    await initializeWorkspace();

    expect(await listDocuments()).toMatchObject([{ id: stored.id, markdown: "A B C" }]);
  });

  test("never replaces text saved elsewhere since", async () => {
    const stored = await addDocument(createDocumentRecord({ title: "Notes", markdown: "Shared" }));
    writeDraftJournal([{ documentId: stored.id, title: "Notes", markdown: "Shared, mine", baseUpdatedAt: stored.updatedAt }]);
    await saveDocument({ ...stored, markdown: "Shared, theirs" });

    await initializeWorkspace();

    const documents = await listDocuments();
    expect(documents.map(({ title, markdown }) => [title, markdown]).sort()).toEqual([
      ["Notes (recovered draft)", "Shared, mine"],
      ["Notes", "Shared, theirs"],
    ]);
  });

  test("restores a document whose first save never happened", async () => {
    writeDraftJournal([{ documentId: "new-document", title: "New", markdown: "Only here", baseUpdatedAt: 1 }]);
    await initializeWorkspace();
    expect(await listDocuments()).toMatchObject([{ id: "new-document", title: "New", markdown: "Only here" }]);
  });

  test("clears a note only for the text it holds, and reports a full store", () => {
    const draft = { documentId: "a", title: "A", markdown: "newer", baseUpdatedAt: 1 };
    expect(writeDraftJournal([draft])).toBe(true);
    clearDraftJournal("a", "older");
    expect(readDraftJournal()).toHaveLength(1);
    clearDraftJournal("a", "newer");
    expect(readDraftJournal()).toEqual([]);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(writeDraftJournal([draft])).toBe(false);
  });
});
