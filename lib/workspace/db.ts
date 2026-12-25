import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { WELCOME_DOCUMENT_MARKDOWN, WELCOME_DOCUMENT_TITLE } from "@/lib/welcome-document";
import { nextDocumentVersions } from "@/lib/document-versions";
import { draftFingerprint, readDraftJournal, removeJournalEntry } from "@/lib/workspace/draft-journal";
import {
  createId,
  createDocumentRecord,
  type DocumentAsset,
  type DocumentRecord,
  type DocumentVersion,
  type WorkspaceBackup,
} from "@/lib/workspace/types";
import {
  fitDocumentLimits,
  validateDocumentRecord,
  validateStoredDocumentRecord,
  validateWorkspaceBackup,
} from "@/lib/workspace/backup-validation";
import { blobToDataUrl } from "@/lib/bytes";

const DATABASE_NAME = "markdown-lens-workspace";
const DATABASE_VERSION = 3;
const LEGACY_DRAFT_KEY = "markdown-lens:draft";
const MIGRATION_KEY = "markdown-lens:workspace-migrated-v1";

export type QuarantinedWorkspaceRecord = {
  id: string;
  sourceStore: "documents" | "assets";
  sourceKey: string;
  reason: string;
  quarantinedAt: number;
  record: unknown;
};

interface MarkdownLensSchema extends DBSchema {
  documents: {
    key: string;
    value: DocumentRecord;
    indexes: { "by-updated": number };
  };
  assets: {
    key: string;
    value: DocumentAsset;
    indexes: { "by-document": string };
  };
  quarantine: {
    key: string;
    value: QuarantinedWorkspaceRecord;
    indexes: { "by-quarantined": number };
  };
  versions: {
    key: string;
    value: DocumentVersion;
    indexes: { "by-document": string };
  };
}

export type WorkspaceStorageStatus =
  | { mode: "persistent"; message: null }
  | { mode: "memory"; message: string };

const memoryDocuments = new Map<string, DocumentRecord>();
const memoryAssets = new Map<string, DocumentAsset>();
const memoryVersions = new Map<string, DocumentVersion>();
const storageListeners = new Set<(status: WorkspaceStorageStatus) => void>();
let storageStatus: WorkspaceStorageStatus = { mode: "persistent", message: null };
let databasePromise: Promise<IDBPDatabase<MarkdownLensSchema> | null> | null = null;

function database() {
  if (storageStatus.mode === "memory") return Promise.resolve(null);
  if (!databasePromise) {
    try {
      databasePromise = openDB<MarkdownLensSchema>(DATABASE_NAME, DATABASE_VERSION, {
        upgrade(db, oldVersion) {
          if (oldVersion < 1) {
            const documents = db.createObjectStore("documents", { keyPath: "id" });
            documents.createIndex("by-updated", "updatedAt");
            const assets = db.createObjectStore("assets", { keyPath: "id" });
            assets.createIndex("by-document", "documentId");
          }
          if (oldVersion < 2) {
            const quarantine = db.createObjectStore("quarantine", { keyPath: "id" });
            quarantine.createIndex("by-quarantined", "quarantinedAt");
          }
          if (oldVersion < 3) {
            const versions = db.createObjectStore("versions", { keyPath: "id" });
            versions.createIndex("by-document", "documentId");
          }
        },
      }).catch(async () => {
        await activateMemoryFallback(null);
        return null;
      });
    } catch {
      void activateMemoryFallback(null);
      databasePromise = Promise.resolve(null);
    }
  }
  return databasePromise;
}

export function subscribeToWorkspaceStorage(
  listener: (status: WorkspaceStorageStatus) => void,
) {
  storageListeners.add(listener);
  listener(storageStatus);
  return () => {
    storageListeners.delete(listener);
  };
}

export async function closeWorkspaceDatabase() {
  const db = await databasePromise;
  db?.close();
  databasePromise = null;
}

let initializeQueue: Promise<unknown> = Promise.resolve();

export function initializeWorkspace() {
  const run = initializeQueue.then(() => initializeWorkspaceOnce());
  initializeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function initializeWorkspaceOnce() {
  await restoreQuarantinedDocuments();
  await recoverJournaledDrafts();
  const records = await listDocuments({ includeDeleted: true });
  const migrationComplete = readLocalStorage(MIGRATION_KEY) === "1";
  const legacyDraft = migrationComplete ? null : readLocalStorage(LEGACY_DRAFT_KEY);

  if (
    legacyDraft !== null &&
    !records.some((record) => record.markdown === legacyDraft && record.deletedAt === undefined)
  ) {
    await addDocument(
      createDocumentRecord({
        title: titleFromMarkdown(legacyDraft),
        markdown: legacyDraft,
      }),
    );
  } else if (records.length === 0) {
    await addDocument(
      createDocumentRecord({
        title: WELCOME_DOCUMENT_TITLE,
        markdown: WELCOME_DOCUMENT_MARKDOWN,
      }),
    );
  }

  writeLocalStorage(MIGRATION_KEY, "1");
  return storageStatus;
}

/**
 * Puts back text that an earlier page could not save before it closed. If the document was
 * changed elsewhere since, the text becomes a separate document, so nothing is replaced.
 */
async function recoverJournaledDrafts() {
  const entries = readDraftJournal();
  // Session-only storage would lose the text again; leave the notes for a start that can keep it.
  if (!entries.length || !(await database())) return;
  for (const { key, draft } of entries) {
    try {
      const stored = await getDocument(draft.documentId);
      if (!stored) {
        const document = createDocumentRecord({ title: draft.title, markdown: draft.markdown });
        await addDocument({ ...document, id: draft.documentId });
      } else if (stored.markdown !== draft.markdown) {
        const ownBase =
          stored.updatedAt === draft.baseUpdatedAt || draftFingerprint(stored.markdown) === draft.savingFingerprint;
        if (ownBase) {
          await saveDocument(
            { ...stored, title: draft.title, markdown: draft.markdown },
            { expectedUpdatedAt: stored.updatedAt },
          );
          await recordDocumentVersion(stored.id, stored.markdown, stored.updatedAt);
        } else {
          await copyDocument(stored, { title: `${draft.title} (recovered draft)`, markdown: draft.markdown });
        }
      }
      if (storageStatus.mode === "persistent") removeJournalEntry(key);
    } catch {
      // The note stays; the next start tries again.
    }
  }
}

export async function listDocuments({ includeDeleted = false } = {}) {
  const records = await withStorage(
    (db) => readValidDocuments(db),
    () => readValidMemoryDocuments(),
  );
  return records
    .filter((record) => includeDeleted || record.deletedAt === undefined)
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

export async function getDocument(id: string) {
  const records = await listDocuments({ includeDeleted: true });
  return records.find((record) => record.id === id);
}

/** Thrown by `saveDocument` when another tab saved the record after this tab last read it. */
export class DocumentConflictError extends Error {
  readonly current: DocumentRecord;

  constructor(current: DocumentRecord) {
    super("This document was changed in another tab.");
    this.name = "DocumentConflictError";
    this.current = current;
  }
}

/**
 * Saves a document. Pass `expectedUpdatedAt` (the `updatedAt` this tab last
 * read) to refuse the write when another tab has saved the record since; the
 * call then throws `DocumentConflictError` carrying the stored record.
 */
export async function saveDocument(
  document: DocumentRecord,
  options: { expectedUpdatedAt?: number } = {},
) {
  // Strictly increasing, so two saves in the same millisecond stay distinguishable.
  const updatedAt = Number.isFinite(document.updatedAt)
    ? Math.max(Date.now(), document.updatedAt + 1)
    : Date.now();
  const next = fitDocumentLimits({ ...document, updatedAt });
  const conflicts = (stored: DocumentRecord | undefined): stored is DocumentRecord =>
    options.expectedUpdatedAt !== undefined &&
    stored !== undefined &&
    stored.updatedAt !== options.expectedUpdatedAt;
  // Conflicts are returned, not thrown: withStorage treats a throw as a storage failure.
  const conflict = await withStorage<DocumentRecord | undefined>(
    async (db) => {
      const transaction = db.transaction("documents", "readwrite");
      const stored = await transaction.store.get(next.id);
      if (conflicts(stored)) {
        await transaction.done;
        return stored;
      }
      await transaction.store.put(next);
      await transaction.done;
      return undefined;
    },
    () => {
      const stored = memoryDocuments.get(next.id);
      if (conflicts(stored)) return stored;
      memoryDocuments.set(next.id, next);
      return undefined;
    },
  );
  if (conflict) throw new DocumentConflictError(conflict);
  announceWorkspaceChange();
  return next;
}

export async function addDocument(input: DocumentRecord) {
  const document = fitDocumentLimits(input);
  await withStorage(
    async (db) => {
      await db.put("documents", document);
    },
    () => {
      memoryDocuments.set(document.id, document);
    },
  );
  announceWorkspaceChange();
  return document;
}

const WORKSPACE_CHANNEL = "markdown-lens:workspace";
const TAB_ID = createId();

type WorkspaceChangeMessage = { type: "workspace-changed"; source: string };

/** Tells other open tabs that stored documents changed, so they can reload them. */
export function announceWorkspaceChange() {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(WORKSPACE_CHANNEL);
    channel.postMessage({ type: "workspace-changed", source: TAB_ID } satisfies WorkspaceChangeMessage);
    channel.close();
  } catch {
    // Another tab simply will not refresh until it reloads.
  }
}

/** Calls `listener` when another tab changes stored documents. Changes made by this tab are ignored. */
export function subscribeToWorkspaceChanges(listener: () => void) {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const channel = new BroadcastChannel(WORKSPACE_CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const message = event.data as Partial<WorkspaceChangeMessage> | null;
    if (message?.type === "workspace-changed" && message.source !== TAB_ID) listener();
  };
  return () => channel.close();
}

export async function addDocumentWithAssets(input: DocumentRecord, assets: DocumentAsset[]) {
  const document = fitDocumentLimits(input);
  await withStorage(
    async (db) => {
      const transaction = db.transaction(["documents", "assets"], "readwrite");
      await transaction.objectStore("documents").put(document);
      for (const asset of assets) await transaction.objectStore("assets").put(asset);
      await transaction.done;
    },
    () => {
      memoryDocuments.set(document.id, document);
      for (const asset of assets) memoryAssets.set(asset.id, asset);
    },
  );
  announceWorkspaceChange();
  return document;
}

export function duplicateDocument(document: DocumentRecord) {
  return copyDocument(document, { title: `${document.title} copy`, markdown: document.markdown });
}

/**
 * Moves documents that an earlier, stricter version quarantined back into the workspace if
 * they are valid now. A copy whose ID is in use again stays quarantined, so nothing is replaced.
 */
async function restoreQuarantinedDocuments() {
  const db = await database();
  if (!db) return;
  try {
    const transaction = db.transaction(["documents", "quarantine"], "readwrite");
    const documents = transaction.objectStore("documents");
    const quarantine = transaction.objectStore("quarantine");
    const entries = (await quarantine.getAll())
      .filter((entry) => entry.sourceStore === "documents")
      .sort((left, right) => right.quarantinedAt - left.quarantinedAt);
    for (const entry of entries) {
      let document: DocumentRecord;
      try {
        document = validateStoredDocumentRecord(entry.record);
      } catch {
        continue;
      }
      if ((await documents.getKey(document.id)) !== undefined) continue;
      await documents.put(document);
      await quarantine.delete(entry.id);
    }
    await transaction.done;
  } catch {
    // The copies stay quarantined; the next start tries again.
  }
}

/** Adds a new document with `document`'s source, conversion report and assets, under a new title and text. */
export async function copyDocument(
  document: DocumentRecord,
  { title, markdown }: { title: string; markdown: string },
) {
  const copy = createDocumentRecord({
    title,
    markdown,
    source: document.source,
    conversion: document.conversion,
  });
  const assets = await getDocumentAssets(document.id, document.assetIds);
  const copiedAssets = assets.map((asset) => ({
    ...asset,
    id: createId(),
    documentId: copy.id,
  }));
  copy.assetIds = copiedAssets.map((asset) => asset.id);
  await addDocument(copy);
  await putAssets(copiedAssets);
  return copy;
}

export async function moveDocumentToTrash(id: string) {
  const document = await getDocument(id);
  if (!document) return undefined;
  return saveDocument({ ...document, deletedAt: Date.now() });
}

export async function restoreDocument(id: string) {
  const document = await getDocument(id);
  if (!document) return undefined;
  const restored = { ...document };
  delete restored.deletedAt;
  return saveDocument(restored);
}

export async function permanentlyDeleteDocument(id: string) {
  await withStorage(
    async (db) => {
      const transaction = db.transaction(["documents", "assets", "versions", "quarantine"], "readwrite");
      const [assets, versions, quarantined] = await Promise.all([
        transaction.objectStore("assets").index("by-document").getAllKeys(id),
        transaction.objectStore("versions").index("by-document").getAllKeys(id),
        transaction.objectStore("quarantine").getAll(),
      ]);
      await Promise.all([
        transaction.objectStore("documents").delete(id),
        ...assets.map((assetId) => transaction.objectStore("assets").delete(assetId)),
        ...versions.map((versionId) => transaction.objectStore("versions").delete(versionId)),
        // An older quarantined copy would otherwise come back on the next start.
        ...quarantined
          .filter((entry) => entry.sourceStore === "documents" && entry.sourceKey === id)
          .map((entry) => transaction.objectStore("quarantine").delete(entry.id)),
        transaction.done,
      ]);
    },
    () => {
      memoryDocuments.delete(id);
      for (const [assetId, asset] of memoryAssets) {
        if (asset.documentId === id) memoryAssets.delete(assetId);
      }
      for (const [versionId, version] of memoryVersions) {
        if (version.documentId === id) memoryVersions.delete(versionId);
      }
    },
  );
  announceWorkspaceChange();
}

export async function listDocumentVersions(documentId: string) {
  const records = await withStorage(
    (db) => db.getAllFromIndex("versions", "by-document", documentId),
    () => [...memoryVersions.values()].filter((version) => version.documentId === documentId),
  );
  return records.sort((left, right) => right.savedAt - left.savedAt);
}

export async function recordDocumentVersion(
  documentId: string,
  markdown: string,
  savedAt: number,
  options?: { force?: boolean },
) {
  const existing = await listDocumentVersions(documentId);
  const next = nextDocumentVersions(existing, {
    id: createId(),
    documentId,
    markdown,
    savedAt,
  }, savedAt, options);
  if (next === existing) return existing;
  await replaceDocumentVersions(documentId, next);
  return next;
}

export async function putAssets(assets: DocumentAsset[]) {
  if (assets.length === 0) return;
  await withStorage(
    async (db) => {
      const transaction = db.transaction("assets", "readwrite");
      await Promise.all([...assets.map((asset) => transaction.store.put(asset)), transaction.done]);
    },
    () => {
      for (const asset of assets) memoryAssets.set(asset.id, asset);
    },
  );
}

export async function getDocumentAssets(documentId: string, assetIds: readonly string[]) {
  const records = await withStorage(
    (db) => db.getAllFromIndex("assets", "by-document", documentId),
    () => [...memoryAssets.values()].filter((asset) => asset.documentId === documentId),
  );
  const allowedIds = new Set(assetIds);
  return records.filter(
    (asset) =>
      allowedIds.has(asset.id) &&
      asset.documentId === documentId &&
      isStoredDocumentAsset(asset),
  );
}

/**
 * Builds a workspace backup. Documents that a backup cannot hold are left out, and their
 * titles returned so the caller can say so.
 */
export async function exportWorkspace() {
  const [rawDocuments, rawAssets] = await withStorage(
    (db) => Promise.all([db.getAll("documents"), db.getAll("assets")]),
    () => [[...memoryDocuments.values()], [...memoryAssets.values()]],
  );
  const omittedTitles: string[] = [];
  const documents = rawDocuments.flatMap((document) => {
    try {
      return [validateDocumentRecord(fitDocumentLimits(document))];
    } catch {
      omittedTitles.push(typeof document?.title === "string" && document.title ? document.title : "Untitled");
      return [];
    }
  });
  const documentById = new Map(documents.map((document) => [document.id, document]));
  const assets = rawAssets.filter((asset) => {
    if (!isStoredDocumentAsset(asset)) return false;
    const owner = documentById.get(asset.documentId);
    return owner?.assetIds.includes(asset.id) ?? false;
  });
  const exportedAssetIds = new Set(assets.map((asset) => asset.id));
  const backup: WorkspaceBackup = {
    format: "markdown-lens-workspace",
    version: 1,
    exportedAt: new Date().toISOString(),
    documents: documents.map((document) => ({
      ...document,
      assetIds: document.assetIds.filter((assetId) => exportedAssetIds.has(assetId)),
    })),
    assets: await Promise.all(
      assets.map(async ({ blob, ...asset }) => ({ ...asset, dataUrl: await blobToDataUrl(blob) })),
    ),
  };
  return { backup, omittedTitles };
}

export async function importWorkspace(value: unknown) {
  const { backup } = validateWorkspaceBackup(value);
  const assets = backup.assets.map(({ dataUrl, ...asset }) => ({
    ...asset,
    blob: dataUrlToBlob(dataUrl),
  }));

  const db = await database();
  if (!db) {
    importIntoMemory(backup.documents, assets);
    return;
  }
  await importIntoDatabase(db, backup.documents, assets);
  announceWorkspaceChange();
}

async function importIntoDatabase(
  db: IDBPDatabase<MarkdownLensSchema>,
  documents: DocumentRecord[],
  assets: DocumentAsset[],
) {
  try {
    const transaction = db.transaction(["documents", "assets"], "readwrite");
    const [documentKeys, assetKeys] = await Promise.all([
      transaction.objectStore("documents").getAllKeys(),
      transaction.objectStore("assets").getAllKeys(),
    ]);
    assertNoImportCollisions(
      documents,
      assets,
      new Set([...documentKeys, ...assetKeys]),
    );
    try {
      for (const document of documents) {
        await transaction.objectStore("documents").put(document);
      }
      for (const asset of assets) await transaction.objectStore("assets").put(asset);
      await transaction.done;
    } catch (error) {
      transaction.abort();
      throw error;
    }
  } catch (error) {
    if (error instanceof WorkspaceImportCollisionError) throw error;
    await activateMemoryFallback(db);
    importIntoMemory(documents, assets);
  }
}

class WorkspaceImportCollisionError extends Error {
  constructor() {
    super(
      "This backup contains IDs that already exist in the workspace. No records were restored.",
    );
    this.name = "WorkspaceImportCollisionError";
  }
}

async function readValidDocuments(db: IDBPDatabase<MarkdownLensSchema>) {
  const transaction = db.transaction(["documents", "quarantine"], "readwrite");
  const documentStore = transaction.objectStore("documents");
  const quarantineStore = transaction.objectStore("quarantine");
  const [records, keys] = await Promise.all([
    documentStore.getAll() as Promise<unknown[]>,
    documentStore.getAllKeys(),
  ]);
  const validRecords: DocumentRecord[] = [];

  for (const [index, record] of records.entries()) {
    try {
      validRecords.push(validateStoredDocumentRecord(record));
    } catch (error) {
      await quarantineStore.put(
        createQuarantinedRecord(
          "documents",
          String(keys[index]),
          record,
          error instanceof Error ? error.message : "Document schema validation failed.",
        ),
      );
      await documentStore.delete(keys[index]);
    }
  }
  await transaction.done;
  return validRecords;
}

function readValidMemoryDocuments() {
  const validRecords: DocumentRecord[] = [];
  for (const [key, record] of memoryDocuments) {
    try {
      validRecords.push(validateStoredDocumentRecord(record));
    } catch {
      memoryDocuments.delete(key);
    }
  }
  return validRecords;
}

function createQuarantinedRecord(
  sourceStore: QuarantinedWorkspaceRecord["sourceStore"],
  sourceKey: string,
  record: unknown,
  reason: string,
): QuarantinedWorkspaceRecord {
  return {
    id: createId(),
    sourceStore,
    sourceKey,
    reason,
    quarantinedAt: Date.now(),
    record,
  };
}

function isStoredDocumentAsset(value: unknown): value is DocumentAsset {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const asset = value as Record<string, unknown>;
  return (
    typeof asset.id === "string" &&
    asset.id.length > 0 &&
    typeof asset.documentId === "string" &&
    asset.documentId.length > 0 &&
    typeof asset.name === "string" &&
    typeof asset.mimeType === "string" &&
    asset.blob !== undefined &&
    asset.blob !== null &&
    (asset.altText === undefined || typeof asset.altText === "string") &&
    (asset.sourceLocation === undefined || typeof asset.sourceLocation === "string")
  );
}

function assertNoImportCollisions(
  documents: DocumentRecord[],
  assets: DocumentAsset[],
  existingIds: Set<string>,
) {
  if (
    documents.some((document) => existingIds.has(document.id)) ||
    assets.some((asset) => existingIds.has(asset.id))
  ) {
    throw new WorkspaceImportCollisionError();
  }
}

async function replaceDocumentVersions(documentId: string, versions: readonly DocumentVersion[]) {
  await withStorage(
    async (db) => {
      const transaction = db.transaction("versions", "readwrite");
      const keep = new Set(versions.map((version) => version.id));
      const keys = await transaction.store.index("by-document").getAllKeys(documentId);
      await Promise.all([
        ...keys.filter((key) => !keep.has(String(key))).map((key) => transaction.store.delete(key)),
        ...versions.map((version) => transaction.store.put(version)),
        transaction.done,
      ]);
    },
    () => {
      for (const [id, version] of memoryVersions) {
        if (version.documentId === documentId) memoryVersions.delete(id);
      }
      for (const version of versions) memoryVersions.set(version.id, version);
    },
  );
}

function isStoredDocumentVersion(value: unknown): value is DocumentVersion {
  if (!value || typeof value !== "object") return false;
  const version = value as Partial<DocumentVersion>;
  return typeof version.id === "string"
    && typeof version.documentId === "string"
    && typeof version.markdown === "string"
    && typeof version.savedAt === "number";
}

function importIntoMemory(documents: DocumentRecord[], assets: DocumentAsset[]) {
  assertNoImportCollisions(
    documents,
    assets,
    new Set([...memoryDocuments.keys(), ...memoryAssets.keys()]),
  );
  for (const document of documents) memoryDocuments.set(document.id, document);
  for (const asset of assets) memoryAssets.set(asset.id, asset);
}

async function withStorage<T>(
  persistent: (db: IDBPDatabase<MarkdownLensSchema>) => Promise<T>,
  memory: () => T | Promise<T>,
) {
  const db = await database();
  if (!db) return memory();
  try {
    return await persistent(db);
  } catch {
    await activateMemoryFallback(db);
    return memory();
  }
}

async function activateMemoryFallback(db: IDBPDatabase<MarkdownLensSchema> | null) {
  if (storageStatus.mode === "memory") return;
  if (db) {
    try {
      const [documents, assets] = await Promise.all([
        db.getAll("documents"),
        db.getAll("assets"),
      ]);
      for (const document of documents as unknown[]) {
        try {
          const validated = validateStoredDocumentRecord(document);
          memoryDocuments.set(validated.id, validated);
        } catch {
          // Leave the malformed record in IndexedDB; it is quarantined on the next persistent read.
        }
      }
      const versions = await db.getAll("versions").catch(() => []);
      for (const version of versions) {
        if (isStoredDocumentVersion(version)) memoryVersions.set(version.id, version);
      }
      for (const asset of assets as unknown[]) {
        if (isStoredDocumentAsset(asset)) memoryAssets.set(asset.id, asset);
      }
    } catch {
      // Retain any records already copied into the in-memory workspace.
    }
    db.close();
  }
  databasePromise = Promise.resolve(null);
  storageStatus = {
    mode: "memory",
    message:
      "Persistent browser storage is unavailable. Changes will last only until this page is closed or reloaded. Export a workspace backup to keep a copy.",
  };
  for (const listener of storageListeners) listener(storageStatus);
}

function readLocalStorage(key: string) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeLocalStorage(key: string, value: string) {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // IndexedDB remains authoritative when preference storage is unavailable.
  }
}

function dataUrlToBlob(value: string) {
  const [header, body] = value.split(",", 2);
  const mimeType = header.match(/^data:([^;]+)/)?.[1] ?? "application/octet-stream";
  const bytes = Uint8Array.from(atob(body), (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: mimeType });
}

function titleFromMarkdown(markdown: string) {
  return markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || "Imported draft";
}
