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
  describeImages,
  fitBackupAssets,
  fitDocumentLimits,
  validateDocumentRecord,
  validateStoredDocumentRecord,
  validateWorkspaceBackup,
} from "@/lib/workspace/backup-validation";
import { normalizeMimeType } from "@/lib/asset-mime";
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
/** Documents as this tab last read or wrote them, for when the database itself cannot be read. */
const knownDocuments = new Map<string, DocumentRecord>();
/** What the memory maps held when they took over, to find what has to be written back. */
let memoryBase = emptyMemoryState();
const storageListeners = new Set<(status: WorkspaceStorageStatus) => void>();
let storageStatus: WorkspaceStorageStatus = { mode: "persistent", message: null };
let databasePromise: Promise<IDBPDatabase<MarkdownLensSchema> | null> | null = null;
const STORAGE_RETRY_MS = 10_000;
let storageRetry: ReturnType<typeof setTimeout> | undefined;

type MemoryState = {
  documents: Map<string, DocumentRecord>;
  assets: Map<string, DocumentAsset>;
  versions: Map<string, DocumentVersion>;
};

function emptyMemoryState(): MemoryState {
  return { documents: new Map(), assets: new Map(), versions: new Map() };
}

function database() {
  if (storageStatus.mode === "memory") return Promise.resolve(null);
  if (!databasePromise) {
    try {
      databasePromise = openWorkspaceDatabase().catch(async () => {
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

function openWorkspaceDatabase() {
  return openDB<MarkdownLensSchema>(DATABASE_NAME, DATABASE_VERSION, {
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
  });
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
  knownDocuments.set(next.id, next);
  announceWorkspaceChange();
  return next;
}

/** Changes the stored record in one step, so text another tab saved meanwhile is kept. */
async function changeStoredDocument(id: string, change: (stored: DocumentRecord) => DocumentRecord) {
  const changed = (stored: DocumentRecord) =>
    fitDocumentLimits({ ...change(stored), updatedAt: Math.max(Date.now(), stored.updatedAt + 1) });
  const saved = await withStorage<DocumentRecord | undefined>(
    async (db) => {
      const transaction = db.transaction("documents", "readwrite");
      const stored = await transaction.store.get(id);
      const next = stored && changed(stored);
      if (next) await transaction.store.put(next);
      await transaction.done;
      return next;
    },
    () => {
      const stored = memoryDocuments.get(id);
      const next = stored && changed(stored);
      if (next) memoryDocuments.set(id, next);
      return next;
    },
  );
  if (saved) {
    knownDocuments.set(id, saved);
    announceWorkspaceChange();
  }
  return saved;
}

export function renameDocument(id: string, title: string) {
  return changeStoredDocument(id, (stored) => ({ ...stored, title }));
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

export function moveDocumentToTrash(id: string) {
  return changeStoredDocument(id, (stored) => ({ ...stored, deletedAt: Date.now() }));
}

export function restoreDocument(id: string) {
  return changeStoredDocument(id, withoutDeletedAt);
}

function withoutDeletedAt(document: DocumentRecord) {
  const restored = { ...document };
  delete restored.deletedAt;
  return restored;
}

export async function permanentlyDeleteDocument(id: string) {
  knownDocuments.delete(id);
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
 * Builds a workspace backup. Documents and images that a backup cannot hold are left out, and
 * the documents' titles and number of images returned so the caller can say so.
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
  const complete: WorkspaceBackup = {
    format: "markdown-lens-workspace",
    version: 1,
    exportedAt: new Date().toISOString(),
    documents: documents.map((document) => ({
      ...document,
      assetIds: document.assetIds.filter((assetId) => exportedAssetIds.has(assetId)),
    })),
    assets: await Promise.all(
      assets.map(async ({ blob, ...asset }) => {
        // Restoring needs one spelling of the type, in both places.
        const mimeType = normalizeMimeType(asset.mimeType);
        return { ...asset, mimeType, dataUrl: await blobToDataUrl(blob.slice(0, blob.size, mimeType)) };
      }),
    ),
  };
  return { ...fitBackupAssets(complete), omittedTitles };
}

export type WorkspaceImportResult = {
  /** Documents that were missing, or in Trash, and are back. */
  restored: number;
  /** Documents that differ from the one already here, added next to it. */
  copied: number;
  /** Documents that are here already with the same text. */
  unchanged: number;
  /** Images in the backup that cannot be restored, such as SVG from older versions. */
  omittedImages: number;
};

/** Adds a backup's documents to the workspace. Nothing that is already here is replaced. */
export async function importWorkspace(value: unknown): Promise<WorkspaceImportResult> {
  const { backup: fitted, omittedImages } = fitBackupAssets(value);
  const { backup } = validateWorkspaceBackup(fitted);
  const assets = backup.assets.map(({ dataUrl, ...asset }) => ({
    ...asset,
    blob: dataUrlToBlob(dataUrl),
  }));
  const result = await withStorage(
    async (db) => {
      const transaction = db.transaction(["documents", "assets"], "readwrite");
      const documentStore = transaction.objectStore("documents");
      const assetStore = transaction.objectStore("assets");
      const [stored, assetKeys] = await Promise.all([documentStore.getAll(), assetStore.getAllKeys()]);
      const plan = planImport(stored, new Set(assetKeys), backup.documents, assets);
      await Promise.all([
        ...plan.documents.map((document) => documentStore.put(document)),
        ...plan.assets.map((asset) => assetStore.put(asset)),
        transaction.done,
      ]);
      return plan.result;
    },
    () => {
      const plan = planImport([...memoryDocuments.values()], new Set(memoryAssets.keys()), backup.documents, assets);
      for (const document of plan.documents) memoryDocuments.set(document.id, document);
      for (const asset of plan.assets) memoryAssets.set(asset.id, asset);
      return plan.result;
    },
  );
  announceWorkspaceChange();
  return { ...result, omittedImages };
}

function planImport(
  stored: readonly DocumentRecord[],
  storedAssetIds: ReadonlySet<string>,
  incoming: readonly DocumentRecord[],
  incomingAssets: readonly DocumentAsset[],
) {
  const storedById = new Map(stored.map((document) => [document.id, document]));
  const documents: DocumentRecord[] = [];
  const assets: DocumentAsset[] = [];
  const result = { restored: 0, copied: 0, unchanged: 0 };

  const add = (document: DocumentRecord, source: DocumentRecord) => {
    const ids = new Map<string, string>();
    for (const asset of incomingAssets) {
      if (asset.documentId !== source.id) continue;
      const id = document.id !== source.id || storedAssetIds.has(asset.id) ? createId() : asset.id;
      ids.set(asset.id, id);
      assets.push({ ...asset, id, documentId: document.id });
    }
    documents.push(fitDocumentLimits({ ...document, assetIds: source.assetIds.map((id) => ids.get(id) ?? id) }));
  };

  for (const document of incoming) {
    const current = storedById.get(document.id);
    if (!current) {
      add(document, document);
      result.restored += 1;
    } else if (current.markdown === document.markdown) {
      if (current.deletedAt !== undefined && document.deletedAt === undefined) {
        documents.push({ ...withoutDeletedAt(current), updatedAt: Math.max(Date.now(), current.updatedAt + 1) });
        result.restored += 1;
      } else {
        result.unchanged += 1;
      }
    } else {
      const title = `${document.title} (from backup)`;
      if (stored.some((item) => item.title === title && item.markdown === document.markdown)) {
        // This backup was restored before.
        result.unchanged += 1;
        continue;
      }
      add({ ...document, id: createId(), title }, document);
      result.copied += 1;
    }
  }
  return { documents, assets, result };
}

export function describeWorkspaceImport({ restored, copied, unchanged, omittedImages }: WorkspaceImportResult) {
  const count = (amount: number) => `${amount.toLocaleString()} document${amount === 1 ? "" : "s"}`;
  const parts = [
    restored ? `Restored ${count(restored)}.` : "",
    copied ? `Added ${count(copied)} as ${copied === 1 ? "a copy" : "copies"}, because the text here is different.` : "",
    unchanged ? `${count(unchanged)} ${unchanged === 1 ? "was" : "were"} already here.` : "",
    omittedImages ? `Left out ${describeImages(omittedImages)} of a type or size that can’t be restored.` : "",
  ].filter(Boolean);
  return parts.join(" ") || "This backup has no documents.";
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
  knownDocuments.clear();
  for (const record of validRecords) knownDocuments.set(record.id, record);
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

async function withStorage<T>(
  persistent: (db: IDBPDatabase<MarkdownLensSchema>) => Promise<T>,
  memory: () => T | Promise<T>,
) {
  const db = await database();
  if (!db) return memory();
  try {
    return await persistent(db);
  } catch {
    // Browsers close idle or damaged connections, so one failure says little: try a new one.
    const reopened = await reopenDatabase(db);
    if (!reopened) return memory();
    try {
      return await persistent(reopened);
    } catch {
      await activateMemoryFallback(reopened);
      return memory();
    }
  }
}

async function reopenDatabase(failed: IDBPDatabase<MarkdownLensSchema>) {
  const current = await database();
  // Another operation may have reopened it already.
  if (current !== failed) return current;
  failed.close();
  databasePromise = null;
  return database();
}

async function activateMemoryFallback(db: IDBPDatabase<MarkdownLensSchema> | null) {
  if (storageStatus.mode === "memory") return;
  for (const [id, document] of knownDocuments) memoryDocuments.set(id, document);
  if (db) {
    try {
      const [documents, assets] = await Promise.all([
        db.getAll("documents"),
        db.getAll("assets"),
      ]);
      memoryDocuments.clear();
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
      // Keep the documents this tab already knows.
    }
    db.close();
  }
  if ((storageStatus as WorkspaceStorageStatus).mode === "memory") return;
  memoryBase = currentMemoryState();
  databasePromise = Promise.resolve(null);
  storageStatus = {
    mode: "memory",
    message:
      "Persistent browser storage is unavailable. Changes will last only until this page is closed or reloaded, unless storage starts working again. Export a workspace backup to keep a copy.",
  };
  for (const listener of storageListeners) listener(storageStatus);
  scheduleStorageRetry();
}

function currentMemoryState(): MemoryState {
  return { documents: new Map(memoryDocuments), assets: new Map(memoryAssets), versions: new Map(memoryVersions) };
}

/** True when this session holds changes that only this page's memory has. */
export function hasUnstoredChanges() {
  if (storageStatus.mode !== "memory") return false;
  for (const [id, document] of memoryDocuments) {
    if (memoryBase.documents.get(id) !== document && document.markdown !== WELCOME_DOCUMENT_MARKDOWN) return true;
  }
  return [...memoryBase.documents.keys()].some((id) => !memoryDocuments.has(id));
}

function scheduleStorageRetry() {
  clearTimeout(storageRetry);
  storageRetry = setTimeout(() => {
    void retryPersistentStorage().then((recovered) => {
      if (!recovered) scheduleStorageRetry();
    });
  }, STORAGE_RETRY_MS);
}

/** Writes what this session kept in memory to the database, and goes back to it. False while it still fails. */
export async function retryPersistentStorage() {
  if (storageStatus.mode !== "memory") return true;
  let db: IDBPDatabase<MarkdownLensSchema> | undefined;
  try {
    db = await openWorkspaceDatabase();
    let target: MemoryState;
    do {
      target = currentMemoryState();
      await writeMemoryChanges(db, memoryBase, target);
      memoryBase = target;
      // Repeats when something was saved to memory while this was writing.
    } while (!sameEntries(target.documents, memoryDocuments) || !sameEntries(target.assets, memoryAssets) || !sameEntries(target.versions, memoryVersions));
  } catch {
    db?.close();
    return false;
  }
  clearTimeout(storageRetry);
  databasePromise = Promise.resolve(db);
  storageStatus = { mode: "persistent", message: null };
  memoryDocuments.clear();
  memoryAssets.clear();
  memoryVersions.clear();
  memoryBase = emptyMemoryState();
  for (const listener of storageListeners) listener(storageStatus);
  announceWorkspaceChange();
  return true;
}

function sameEntries<T>(left: Map<string, T>, right: Map<string, T>) {
  return left.size === right.size && [...left].every(([key, value]) => right.get(key) === value);
}

async function writeMemoryChanges(db: IDBPDatabase<MarkdownLensSchema>, base: MemoryState, target: MemoryState) {
  const transaction = db.transaction(["documents", "assets", "versions"], "readwrite");
  const documents = transaction.objectStore("documents");
  const assets = transaction.objectStore("assets");
  const versions = transaction.objectStore("versions");
  const stored = new Map((await documents.getAll()).map((document) => [document.id, document]));
  const writes: Promise<unknown>[] = [];

  for (const [id, document] of target.documents) {
    const before = base.documents.get(id);
    if (before === document) continue;
    // The welcome text this session started with has no place among documents that were there all along.
    if (!before && stored.size && document.markdown === WELCOME_DOCUMENT_MARKDOWN) continue;
    const current = stored.get(id);
    if (current && current.updatedAt !== before?.updatedAt && current.markdown !== document.markdown) {
      const copy = { ...document, id: createId(), title: `${document.title} (edited in another tab)` };
      const copiedAssets = [...target.assets.values()]
        .filter((asset) => asset.documentId === id && document.assetIds.includes(asset.id))
        .map((asset) => ({ ...asset, id: createId(), documentId: copy.id }));
      copy.assetIds = copiedAssets.map((asset) => asset.id);
      writes.push(documents.put(copy), ...copiedAssets.map((asset) => assets.put(asset)));
      continue;
    }
    writes.push(documents.put(document));
  }
  for (const [id, document] of base.documents) {
    if (!target.documents.has(id) && stored.get(id)?.updatedAt === document.updatedAt) writes.push(documents.delete(id));
  }
  for (const [store, from, to] of [[assets, base.assets, target.assets], [versions, base.versions, target.versions]] as const) {
    for (const [id, value] of to) if (from.get(id) !== value) writes.push(store.put(value as never));
    for (const id of from.keys()) if (!to.has(id)) writes.push(store.delete(id));
  }
  await Promise.all([...writes, transaction.done]);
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
