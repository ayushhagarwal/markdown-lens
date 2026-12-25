import { createId } from "@/lib/workspace/types";

/**
 * Text that had not reached IndexedDB when the page went away. IndexedDB writes are
 * asynchronous and are dropped when a tab closes; localStorage writes are not, so the
 * leaving page notes its unsaved text here and the next start puts it back.
 */
export type JournaledDraft = {
  documentId: string;
  title: string;
  markdown: string;
  /** `updatedAt` of the stored record the text was typed on. */
  baseUpdatedAt: number;
  /** Fingerprint of an older draft whose save had started and may still have finished. */
  savingFingerprint?: string;
};

const JOURNAL_PREFIX = "markdown-lens:unsaved-draft:";
const JOURNAL_TAB = createId();

const journalKey = (documentId: string) => `${JOURNAL_PREFIX}${JOURNAL_TAB}:${documentId}`;

/** Length plus a 32-bit FNV-1a hash: enough to recognise text this tab was saving. */
export function draftFingerprint(markdown: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < markdown.length; index += 1) {
    hash = Math.imul(hash ^ markdown.charCodeAt(index), 0x01000193);
  }
  return `${markdown.length}:${(hash >>> 0).toString(36)}`;
}

/** Notes unsaved drafts. False when any could not be stored, for example over the quota. */
export function writeDraftJournal(drafts: readonly JournaledDraft[]) {
  let complete = true;
  for (const draft of drafts) {
    try {
      window.localStorage.setItem(journalKey(draft.documentId), JSON.stringify(draft));
    } catch {
      complete = false;
    }
  }
  return complete;
}

/** Drops this tab's note for a document. With `markdown`, only if that is the text it holds. */
export function clearDraftJournal(documentId: string, markdown?: string) {
  try {
    const key = journalKey(documentId);
    const value = window.localStorage.getItem(key);
    if (value === null) return;
    if (markdown !== undefined && parseDraft(value)?.markdown !== markdown) return;
    window.localStorage.removeItem(key);
  } catch {
    // Without storage there is nothing to clear.
  }
}

/** Every readable note left by any tab. */
export function readDraftJournal() {
  const entries: { key: string; draft: JournaledDraft }[] = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key?.startsWith(JOURNAL_PREFIX)) continue;
      const draft = parseDraft(window.localStorage.getItem(key));
      if (draft) entries.push({ key, draft });
    }
  } catch {
    // Blocked storage holds no notes.
  }
  return entries;
}

export function removeJournalEntry(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // The entry is checked again on the next start.
  }
}

function parseDraft(value: string | null): JournaledDraft | null {
  if (!value) return null;
  try {
    const draft = JSON.parse(value) as Partial<JournaledDraft> | null;
    return typeof draft?.documentId === "string" &&
      typeof draft.title === "string" &&
      typeof draft.markdown === "string" &&
      typeof draft.baseUpdatedAt === "number"
      ? (draft as JournaledDraft)
      : null;
  } catch {
    return null;
  }
}
