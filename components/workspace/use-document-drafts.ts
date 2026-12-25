"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { ToastTone } from "@/components/workspace/toast";
import { removesMuchText } from "@/lib/document-versions";
import { getDocumentTitle } from "@/lib/editor-utils";
import {
  addDocument,
  copyDocument,
  DocumentConflictError,
  hasUnstoredChanges,
  listDocuments,
  moveDocumentToTrash,
  permanentlyDeleteDocument,
  putAssets,
  recordDocumentVersion,
  renameDocument,
  restoreDocument,
  saveDocument,
  subscribeToWorkspaceChanges,
} from "@/lib/workspace/db";
import { clearDraftJournal, draftFingerprint, writeDraftJournal } from "@/lib/workspace/draft-journal";
import { createDocumentRecord, type DocumentAsset, type DocumentRecord, type DocumentVersion } from "@/lib/workspace/types";

export type SaveState = "saved" | "saving" | "error";

const UNTITLED = "Untitled document";
const AUTOSAVE_DELAY_MS = 400;
/** Typing without a pause still saves this often. */
const AUTOSAVE_MAX_WAIT_MS = 2_000;
const TYPING_WINDOW_MS = 3_000;

/** What the editor holds: its text, and the stored record that text was typed on. */
type Draft = { session: number; document: DocumentRecord | undefined; markdown: string };
type PendingSave = { document: DocumentRecord; markdown: string };
type NewAsset = Omit<DocumentAsset, "documentId">;

type UseDocumentDraftsOptions = {
  ready: boolean;
  /** False until the workspace has loaded. */
  readyRef: RefObject<boolean>;
  notify: (notice: { message: string; tone?: ToastTone }) => void;
};

/**
 * The title `document` gets with this text. A title that came from the first heading keeps
 * following it; one that somebody typed, or a file name, stays.
 */
function titleFor(document: DocumentRecord, text: string) {
  if (document.markdown === text) return document.title;
  const automatic = document.title === UNTITLED || document.title === getDocumentTitle(document.markdown);
  return automatic ? getDocumentTitle(text) : document.title;
}

const isDirty = (draft: Draft): draft is Draft & { document: DocumentRecord } =>
  draft.document !== undefined && draft.document.markdown !== draft.markdown;

/**
 * Owns the open document and its text, and everything that saves it.
 *
 * Refs hold the current draft, because text arrives between renders. Each `openInEditor` starts
 * a new session; the editor tags its changes with the session it shows, so text typed in one
 * document can never be saved to another. Writes and list reads run one at a time in a queue.
 */
export function useDocumentDrafts({ ready, readyRef, notify }: UseDocumentDraftsOptions) {
  /** As stored; only the open document's title can be ahead of its record. */
  const [records, setDocuments] = useState<DocumentRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [editorSession, setEditorSession] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [versions, setVersions] = useState<readonly DocumentVersion[]>([]);

  const draftRef = useRef<Draft>({ session: 0, document: undefined, markdown: "" });
  /** The document shown before this one, for a keystroke that arrives while the editor switches. */
  const previousDraftRef = useRef<Draft | null>(null);
  /** Text of documents that were left before it was saved. */
  const pendingSavesRef = useRef(new Set<PendingSave>());
  /** Documents already on screen whose first write is still queued. */
  const unstoredIdsRef = useRef(new Set<string>());
  const savedRecordsRef = useRef(new Map<string, DocumentRecord>());
  const savingRef = useRef<{ documentId: string; markdown: string } | null>(null);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const unsavedSinceRef = useRef<number | null>(null);
  const lastEditRef = useRef(0);

  const activeRecord = useMemo(() => records.find((document) => document.id === activeId), [activeId, records]);
  // Deferred: finding the heading parses the text, which must not hold up typing.
  const titledMarkdown = useDeferredValue(markdown);
  const activeTitle = useMemo(
    () => (activeRecord ? titleFor(activeRecord, titledMarkdown) : UNTITLED),
    [activeRecord, titledMarkdown],
  );
  const activeDocument = useMemo(
    () => (activeRecord && activeRecord.title !== activeTitle ? { ...activeRecord, title: activeTitle } : activeRecord),
    [activeRecord, activeTitle],
  );
  const documents = useMemo(
    () => (activeDocument === activeRecord ? records : records.map((item) => (item === activeRecord ? activeDocument! : item))),
    [activeDocument, activeRecord, records],
  );

  /** Runs storage work after everything queued before it. Queued work must not wait for the queue. */
  const enqueue = useCallback(<T,>(task: () => Promise<T>) => {
    const run = queueRef.current.then(task);
    queueRef.current = run.then(() => undefined, () => undefined);
    return run;
  }, []);

  /** The record as this tab last saved it, if that is newer than `document`. */
  const newestRecord = useCallback((document: DocumentRecord) => {
    const saved = savedRecordsRef.current.get(document.id);
    return saved && saved.updatedAt > document.updatedAt ? saved : document;
  }, []);

  /** Takes over a record this tab just wrote. */
  const adoptSaved = useCallback((saved: DocumentRecord) => {
    savedRecordsRef.current.set(saved.id, saved);
    if (draftRef.current.document?.id === saved.id) draftRef.current.document = saved;
    setDocuments((current) => current.map((document) => (document.id === saved.id ? saved : document)));
  }, []);

  /** Drops the note about a document's unsaved text, unless newer text than `saved` is still waiting. */
  const settleJournal = useCallback((id: string, saved: string) => {
    const waiting = [draftRef.current, ...pendingSavesRef.current];
    if (!waiting.some((draft) => draft.document?.id === id && draft.markdown !== saved)) clearDraftJournal(id);
  }, []);

  /** Saves text, and any new files, as `document`. Returns the stored record, or null when it could not be saved. */
  const writeDraft = useCallback(async (
    document: DocumentRecord,
    text: string,
    files: readonly NewAsset[] = [],
  ): Promise<DocumentRecord | null> => {
    // The same list when there are no files: a new one makes the preview load its images and draw its diagrams again.
    const withFiles = (record: DocumentRecord) =>
      files.length ? { ...record, assetIds: [...record.assetIds, ...files.map((file) => file.id)] } : record;
    // Before the text, so that a file that cannot be stored leaves the document as it was.
    const storeFiles = (documentId: string) => putAssets(files.map((file) => ({ ...file, documentId })));
    let base = newestRecord(document);
    if (base.markdown === text && !files.length) {
      settleJournal(base.id, text);
      setSaveState((state) => (state === "saving" ? "saved" : state));
      return base;
    }
    setSaveState("saving");
    savingRef.current = { documentId: base.id, markdown: text };
    try {
      const save = () =>
        saveDocument(withFiles({ ...base, title: titleFor(base, text), markdown: text }), { expectedUpdatedAt: base.updatedAt });
      await storeFiles(base.id);
      const saved = await save().catch((error: unknown) => {
        // Another tab renamed or trashed it: the text is still the one this draft was typed on.
        if (!(error instanceof DocumentConflictError) || error.current.markdown !== base.markdown) throw error;
        base = error.current;
        return save();
      });
      adoptSaved(saved);
      settleJournal(saved.id, text);
      if (base.markdown !== text) {
        const history = await recordDocumentVersion(saved.id, base.markdown, saved.updatedAt, {
          force: removesMuchText(base.markdown, text),
        });
        if (draftRef.current.document?.id === saved.id) setVersions(history);
      }
      setSaveState("saved");
      return saved;
    } catch (error) {
      if (error instanceof DocumentConflictError) {
        // Another tab saved this document first. Keep both: theirs stays, ours becomes a copy.
        try {
          let copy = await copyDocument(base, { title: `${base.title} (edited in another tab)`, markdown: text });
          if (files.length) {
            copy = await saveDocument(withFiles(copy));
            await storeFiles(copy.id);
          }
          savedRecordsRef.current.set(copy.id, copy);
          clearDraftJournal(base.id, text);
          // Text still waiting to be saved was typed on ours, so it follows the copy.
          for (const pending of pendingSavesRef.current) {
            if (pending.document.id === base.id) pending.document = copy;
          }
          if (previousDraftRef.current?.document?.id === base.id) previousDraftRef.current.document = copy;
          setDocuments((current) => [
            copy,
            ...current.map((item) => (item.id === error.current.id ? error.current : item)),
          ]);
          if (draftRef.current.document?.id === base.id) {
            // Same session: the editor already shows this text, and may hold newer keystrokes.
            draftRef.current.document = copy;
            setActiveId(copy.id);
          }
          setSaveState("saved");
          notify({
            message: `“${base.title}” was also changed in another tab. Your edits here are kept in “${copy.title}”.`,
            tone: "info",
          });
          return copy;
        } catch {
          // Fall through to the generic save error.
        }
      }
      setSaveState("error");
      notify({ message: "This draft could not be saved. Export a workspace backup before leaving the page.", tone: "error" });
      return null;
    } finally {
      savingRef.current = null;
    }
  }, [adoptSaved, newestRecord, notify, settleJournal]);

  /**
   * Flushes the document open now into the workspace, even if another is open by the time the
   * queue gets to it. Resolves null when the save failed, undefined with no document open.
   */
  const persistActiveDraft = useCallback(() => {
    const draft = draftRef.current;
    return enqueue<DocumentRecord | null | undefined>(async () => {
      const { document, markdown: text } = draft;
      if (!readyRef.current || !document) return document;
      return writeDraft(document, text);
    });
  }, [enqueue, readyRef, writeDraft]);

  /** Saves the text of a document the editor no longer shows. */
  const saveInBackground = useCallback((document: DocumentRecord, text: string) => {
    for (const other of pendingSavesRef.current) {
      if (other.document.id === document.id) pendingSavesRef.current.delete(other);
    }
    const pending: PendingSave = { document, markdown: text };
    pendingSavesRef.current.add(pending);
    void enqueue(async () => {
      if (!pendingSavesRef.current.has(pending)) return;
      // A failed save stays pending, so reopening the document or leaving the page still has it.
      if (await writeDraft(pending.document, pending.markdown)) pendingSavesRef.current.delete(pending);
    });
  }, [enqueue, writeDraft]);

  /** Shows a document, or nothing. Unsaved text of the one shown before is saved unless discarded. */
  const openInEditor = useCallback((next: DocumentRecord | null, { discard = false } = {}) => {
    const current = draftRef.current;
    const document = next ? newestRecord(next) : undefined;
    let text = document?.markdown ?? "";
    for (const pending of pendingSavesRef.current) {
      if (pending.document.id !== document?.id) continue;
      // Reopened before its own save ran: carry on from that text.
      text = pending.markdown;
      pendingSavesRef.current.delete(pending);
    }
    if (document && current.document?.id === document.id && current.markdown === text) {
      current.document = document;
      return;
    }
    if (!discard && isDirty(current)) saveInBackground(current.document, current.markdown);
    previousDraftRef.current = discard ? null : current;
    draftRef.current = { session: current.session + 1, document, markdown: text };
    unsavedSinceRef.current = null;
    lastEditRef.current = 0;
    setActiveId(document?.id ?? null);
    setMarkdown(text);
    setEditorSession(current.session + 1);
  }, [newestRecord, saveInBackground]);

  /** Stores a document that is already on screen. */
  const storeNewDocument = useCallback((document: DocumentRecord) => {
    unstoredIdsRef.current.add(document.id);
    void enqueue(() => addDocument(document))
      // If this fails, the first autosave stores the document, or reports that it cannot.
      .catch(() => undefined)
      .finally(() => unstoredIdsRef.current.delete(document.id));
  }, [enqueue]);

  /** Lists a stored document that is not in the list yet, and shows it. */
  const openNewDocument = useCallback((document: DocumentRecord) => {
    setDocuments((current) => [document, ...current]);
    openInEditor(document);
  }, [openInEditor]);

  /** Creates an empty document and shows it at once, so typing straight after goes into it. */
  const createDocument = useCallback(() => {
    const document = createDocumentRecord();
    openNewDocument(document);
    storeNewDocument(document);
  }, [openNewDocument, storeNewDocument]);

  /** Replaces the open document's text from outside the editor. */
  const replaceText = useCallback((text: string) => {
    draftRef.current.markdown = text;
    setMarkdown(text);
  }, []);

  /** Text typed in the editor. `session` is the one that editor showed when it was typed. */
  const updateMarkdown = useCallback((text: string, session: number) => {
    if (session !== draftRef.current.session) {
      const previous = previousDraftRef.current;
      if (previous?.document && previous.session === session) saveInBackground(previous.document, text);
      return;
    }
    if (!readyRef.current) return;
    lastEditRef.current = Date.now();
    draftRef.current.markdown = text;
    setMarkdown(text);
    if (draftRef.current.document || !text) return;
    // Nothing was open, so the text needs a document to be saved in.
    const created = createDocumentRecord();
    draftRef.current.document = created;
    setDocuments((current) => [created, ...current]);
    setActiveId(created.id);
    storeNewDocument(created);
  }, [readyRef, saveInBackground, storeNewDocument]);

  /**
   * Shows the stored list. The open document follows its stored text only while it has no
   * unsaved edits here; with unsaved edits the old record stays as the save base, so the next
   * autosave reports a conflict instead of overwriting another tab's text.
   */
  const refreshDocuments = useCallback(
    () => enqueue(async () => {
      const records = await listDocuments({ includeDeleted: true });
      const draft = draftRef.current;
      const local = draft.document;
      const stored = local && records.find((record) => record.id === local.id);
      const keepLocal = isDirty(draft) ? stored?.updatedAt !== local?.updatedAt : !stored;
      if (local && keepLocal && (isDirty(draft) || unstoredIdsRef.current.has(local.id))) {
        setDocuments(stored ? records.map((record) => (record.id === local.id ? local : record)) : [local, ...records]);
        return;
      }
      setDocuments(records);
      if (!local) return;
      if (!stored) {
        openInEditor(records.find((record) => record.deletedAt === undefined) ?? null, { discard: true });
        return;
      }
      const clean = !isDirty(draft);
      draft.document = stored;
      if (clean && stored.markdown !== draft.markdown) replaceText(stored.markdown);
    }),
    [enqueue, openInEditor, replaceText],
  );

  const renameDocumentTo = useCallback(async (document: DocumentRecord, title: string) => {
    if (draftRef.current.document?.id === document.id && !(await persistActiveDraft())) return false;
    const renamed = await enqueue(() => renameDocument(document.id, title));
    if (renamed) adoptSaved(renamed);
    await refreshDocuments();
    return true;
  }, [adoptSaved, enqueue, persistActiveDraft, refreshDocuments]);

  /** The document to show once `id` is gone. */
  const nextDocument = useCallback(
    (id: string) => documents.find((item) => item.id !== id && item.deletedAt === undefined) ?? null,
    [documents],
  );

  const trashDocument = useCallback(async (id: string) => {
    if (draftRef.current.document?.id === id && !(await persistActiveDraft())) return false;
    const trashed = await enqueue(() => moveDocumentToTrash(id));
    if (trashed) adoptSaved(trashed);
    if (draftRef.current.document?.id === id) openInEditor(nextDocument(id));
    await refreshDocuments();
    return true;
  }, [adoptSaved, enqueue, nextDocument, openInEditor, persistActiveDraft, refreshDocuments]);

  const untrashDocument = useCallback(async (id: string) => {
    const restored = await enqueue(() => restoreDocument(id));
    if (restored) adoptSaved(restored);
    await refreshDocuments();
    return restored;
  }, [adoptSaved, enqueue, refreshDocuments]);

  const deleteDocument = useCallback(async (id: string) => {
    if (draftRef.current.document?.id === id) openInEditor(nextDocument(id), { discard: true });
    if (previousDraftRef.current?.document?.id === id) previousDraftRef.current = null;
    for (const pending of pendingSavesRef.current) {
      if (pending.document.id === id) pendingSavesRef.current.delete(pending);
    }
    await enqueue(() => permanentlyDeleteDocument(id));
    savedRecordsRef.current.delete(id);
    clearDraftJournal(id);
    await refreshDocuments();
  }, [enqueue, nextDocument, openInEditor, refreshDocuments]);

  /** Adds files to the open document. False when no document is open or the save failed. */
  const addAssets = useCallback((files: readonly NewAsset[]) => {
    const draft = draftRef.current;
    return enqueue(async () => {
      const { document, markdown: text } = draft;
      return document !== undefined && (await writeDraft(document, text, files)) !== null;
    });
  }, [enqueue, writeDraft]);

  /**
   * Puts the text on screen in the version list, then replaces it with `text`. False, with
   * nothing replaced, when `documentId` is not the open document by then.
   */
  const replaceKeepingDraft = useCallback((documentId: string, text: string) => enqueue(async () => {
    let kept: string | null = null;
    // Again if more was typed while the version was being stored.
    while (draftRef.current.document?.id === documentId && draftRef.current.markdown !== kept) {
      kept = draftRef.current.markdown;
      const history = await recordDocumentVersion(documentId, kept, Date.now(), { force: true });
      if (draftRef.current.document?.id === documentId) setVersions(history);
    }
    if (draftRef.current.document?.id !== documentId) return false;
    replaceText(text);
    return true;
  }), [enqueue, replaceText]);

  /** True while someone is typing, when the editor should not change under them. */
  const isTyping = useCallback(() => Date.now() - lastEditRef.current < TYPING_WINDOW_MS, []);

  useEffect(() => {
    if (!ready || !activeDocument) return;
    if (activeDocument.markdown === markdown) {
      // The edit was undone, or the document changed, before the pending save
      // ran: its timer was cleared, so clear the status it set too.
      unsavedSinceRef.current = null;
      settleJournal(activeDocument.id, markdown);
      setSaveState((state) => (state === "saving" ? "saved" : state));
      return;
    }
    setSaveState("saving");
    const now = Date.now();
    unsavedSinceRef.current ??= now;
    const delay = Math.max(0, Math.min(AUTOSAVE_DELAY_MS, unsavedSinceRef.current + AUTOSAVE_MAX_WAIT_MS - now));
    const timeout = window.setTimeout(() => {
      unsavedSinceRef.current = null;
      void persistActiveDraft();
    }, delay);
    return () => window.clearTimeout(timeout);
  }, [activeDocument, markdown, persistActiveDraft, ready, settleJournal]);

  // Another tab saved, trashed, added or deleted documents.
  useEffect(() => {
    if (!ready) return;
    return subscribeToWorkspaceChanges(() => void refreshDocuments());
  }, [ready, refreshDocuments]);

  // A closing page drops IndexedDB writes, so unsaved text is also noted synchronously.
  useEffect(() => {
    if (!ready) return;
    const noteUnsaved = () => {
      const unsaved: PendingSave[] = [...pendingSavesRef.current];
      if (isDirty(draftRef.current)) unsaved.push(draftRef.current);
      const saving = savingRef.current;
      return writeDraftJournal(unsaved.map(({ document, markdown: text }) => ({
        documentId: document.id,
        title: titleFor(document, text),
        markdown: text,
        baseUpdatedAt: newestRecord(document).updatedAt,
        savingFingerprint: saving?.documentId === document.id ? draftFingerprint(saving.markdown) : undefined,
      })));
    };
    const flush = () => {
      noteUnsaved();
      void persistActiveDraft();
    };
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    const warnIfUnsaved = (event: BeforeUnloadEvent) => {
      if (!noteUnsaved() || hasUnstoredChanges()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warnIfUnsaved);
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("beforeunload", warnIfUnsaved);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flushWhenHidden);
      // The page stays, so the queued save completes.
      void persistActiveDraft();
    };
  }, [newestRecord, persistActiveDraft, ready]);

  return {
    documents,
    setDocuments,
    activeId,
    activeDocument,
    markdown,
    editorSession,
    saveState,
    versions,
    setVersions,
    persistActiveDraft,
    openInEditor,
    openNewDocument,
    createDocument,
    updateMarkdown,
    refreshDocuments,
    renameDocumentTo,
    trashDocument,
    untrashDocument,
    deleteDocument,
    addAssets,
    replaceKeepingDraft,
    isTyping,
  };
}
