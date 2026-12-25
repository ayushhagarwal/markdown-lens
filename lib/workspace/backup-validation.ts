import { isSafeImageAssetMimeType, normalizeMimeType } from "@/lib/asset-mime";
import type {
  ConversionReport,
  DocumentRecord,
  DocumentSource,
  WorkspaceBackup,
} from "@/lib/workspace/types";

export const MAX_WORKSPACE_BACKUP_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_WORKSPACE_BACKUP_DOCUMENTS = 1_000;
const MAX_WORKSPACE_BACKUP_ASSETS = 2_000;
const MAX_WORKSPACE_BACKUP_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_WORKSPACE_BACKUP_TOTAL_ASSET_BYTES = 48 * 1024 * 1024;

const MAX_ID_LENGTH = 256;
const MAX_TITLE_LENGTH = 512;
const MAX_MARKDOWN_LENGTH = 8 * 1024 * 1024;
const MAX_TOTAL_MARKDOWN_LENGTH = 24 * 1024 * 1024;
const MAX_SHORT_TEXT_LENGTH = 1_024;
const MAX_REPORT_ITEMS = 1_000;
const MAX_STATISTICS = 256;

type UnknownRecord = Record<string, unknown>;

export type ValidatedWorkspaceBackup = {
  backup: WorkspaceBackup;
  decodedAssetBytes: number;
};

export async function parseWorkspaceBackupFile(file: Pick<File, "size" | "text">) {
  if (file.size > MAX_WORKSPACE_BACKUP_FILE_BYTES) {
    throw invalid("This workspace backup is too large to restore safely.");
  }
  try {
    return JSON.parse(await file.text()) as unknown;
  } catch {
    throw invalid("This workspace backup is not valid JSON.");
  }
}

export function validateWorkspaceBackup(value: unknown): ValidatedWorkspaceBackup {
  const backup = expectRecord(value, "backup");
  expectExactKeys(backup, ["format", "version", "exportedAt", "documents", "assets"], "backup");
  if (backup.format !== "markdown-lens-workspace" || backup.version !== 1) {
    throw invalid("This is not a supported Markdown Lens workspace backup.");
  }
  expectIsoDate(backup.exportedAt, "backup.exportedAt");

  const rawDocuments = expectArray(
    backup.documents,
    "backup.documents",
    MAX_WORKSPACE_BACKUP_DOCUMENTS,
  );
  const rawAssets = expectArray(backup.assets, "backup.assets", MAX_WORKSPACE_BACKUP_ASSETS);
  const documents = rawDocuments.map((document, index) =>
    validateDocumentRecord(document, `backup.documents[${index}]`),
  );

  let totalMarkdownLength = 0;
  for (const document of documents) {
    totalMarkdownLength += document.markdown.length;
    if (totalMarkdownLength > MAX_TOTAL_MARKDOWN_LENGTH) {
      throw invalid("Backup Markdown content exceeds the restore limit.");
    }
  }

  let decodedAssetBytes = 0;
  const assets = rawAssets.map((asset, index) => {
    const validated = validateBackupAsset(asset, `backup.assets[${index}]`);
    decodedAssetBytes += validated.decodedBytes;
    if (decodedAssetBytes > MAX_WORKSPACE_BACKUP_TOTAL_ASSET_BYTES) {
      throw invalid("Backup assets exceed the aggregate restore limit.");
    }
    return validated.asset;
  });

  validateBackupRelationships(documents, assets);

  return {
    backup: {
      format: "markdown-lens-workspace",
      version: 1,
      exportedAt: backup.exportedAt as string,
      documents,
      assets,
    },
    decodedAssetBytes,
  };
}

/**
 * Leaves out images that `validateWorkspaceBackup` refuses for their type (older versions stored
 * SVG) or size, and shortens long image details, so that one image cannot block every document.
 * Malformed values are left for validation to reject.
 */
export function fitBackupAssets<T>(value: T): { backup: T; omittedImages: number } {
  if (!isRecord(value) || !Array.isArray(value.documents) || !Array.isArray(value.assets)) {
    return { backup: value, omittedImages: 0 };
  }
  const omittedIds = new Set<unknown>();
  const assets = value.assets.flatMap((asset: unknown) => {
    if (!isRecord(asset)) return [asset];
    const { mimeType, dataUrl } = asset;
    const unsafe = typeof mimeType === "string" && !isSafeImageAssetMimeType(mimeType);
    const tooLarge = typeof dataUrl === "string" && decodedSize(dataUrl) > MAX_WORKSPACE_BACKUP_ASSET_BYTES;
    if (unsafe || tooLarge) {
      omittedIds.add(asset.id);
      return [];
    }
    const fitted = { ...asset };
    for (const key of ["name", "altText", "sourceLocation"]) {
      if (key in fitted) fitted[key] = truncate(fitted[key], MAX_SHORT_TEXT_LENGTH);
    }
    return [fitted];
  });
  if (!omittedIds.size) return { backup: { ...value, assets }, omittedImages: 0 };
  const documents = value.documents.map((document: unknown) =>
    isRecord(document) && Array.isArray(document.assetIds)
      ? { ...document, assetIds: document.assetIds.filter((id: unknown) => !omittedIds.has(id)) }
      : document,
  );
  return { backup: { ...value, documents, assets }, omittedImages: omittedIds.size };
}

/**
 * What to tell the user about a backup that was just downloaded: what it leaves out, or
 * that it is too big for `parseWorkspaceBackupFile` and `validateWorkspaceBackup` to restore.
 */
export function workspaceBackupWarning({
  backup,
  omittedTitles,
  omittedImages,
  fileBytes,
}: {
  backup: WorkspaceBackup;
  omittedTitles: readonly string[];
  omittedImages: number;
  fileBytes: number;
}) {
  const advice = "Use “Export all as Markdown (.zip)” to keep a full copy.";
  if (!canRestoreBackup(backup, fileBytes)) {
    return `This backup is over the restore limits, so Markdown Lens can’t restore it. ${advice}`;
  }
  const problems: string[] = [];
  if (omittedTitles.length) {
    const named = omittedTitles.slice(0, 3).map((title) => `“${truncate(title, 60)}”`).join(", ");
    const rest = omittedTitles.length > 3 ? ` and ${omittedTitles.length - 3} more` : "";
    problems.push(`The backup leaves out ${named}${rest}: too large for a backup file.`);
  }
  if (omittedImages) {
    problems.push(`The backup leaves out ${describeImages(omittedImages)} of a type or size it can’t hold, such as SVG.`);
  }
  return problems.length ? `${problems.join(" ")} ${advice}` : null;
}

export function describeImages(count: number) {
  return `${count.toLocaleString()} image${count === 1 ? "" : "s"}`;
}

function canRestoreBackup(backup: WorkspaceBackup, fileBytes: number) {
  if (fileBytes > MAX_WORKSPACE_BACKUP_FILE_BYTES) return false;
  try {
    validateWorkspaceBackup(backup);
    return true;
  } catch {
    return false;
  }
}

/**
 * Shortens titles, source details and conversion messages to the lengths `validateDocumentRecord`
 * accepts. Values of the wrong type are left for validation to reject.
 */
export function fitDocumentLimits<T>(value: T): T {
  if (!isRecord(value)) return value;
  const document: UnknownRecord = { ...value };
  document.title = truncate(document.title, MAX_TITLE_LENGTH);
  if (isRecord(document.source)) {
    document.source = mapValues(document.source, (item) => truncate(item, MAX_SHORT_TEXT_LENGTH));
  }
  if (isRecord(document.conversion)) {
    const { warnings, omitted, statistics } = document.conversion;
    document.conversion = {
      ...document.conversion,
      warnings: truncateList(warnings),
      omitted: truncateList(omitted),
      statistics: isRecord(statistics)
        ? mapValues(statistics, (item) => truncate(item, MAX_SHORT_TEXT_LENGTH))
        : statistics,
    };
  }
  return document as T;
}

/**
 * Validates a document already in this browser's storage. Size alone never rejects it: that
 * would hide the user's own text. Only a record with the wrong shape is refused.
 */
export function validateStoredDocumentRecord(value: unknown) {
  return validateDocumentRecord(fitDocumentLimits(value), "stored document", {
    maxMarkdownLength: Number.POSITIVE_INFINITY,
    maxAssetIds: Number.POSITIVE_INFINITY,
  });
}

export function validateDocumentRecord(
  value: unknown,
  path = "document",
  { maxMarkdownLength = MAX_MARKDOWN_LENGTH, maxAssetIds = MAX_WORKSPACE_BACKUP_ASSETS } = {},
): DocumentRecord {
  const document = expectRecord(value, path);
  expectExactKeys(
    document,
    [
      "id",
      "title",
      "markdown",
      "createdAt",
      "updatedAt",
      "deletedAt",
      "source",
      "conversion",
      "assetIds",
      "schemaVersion",
    ],
    path,
  );

  const id = expectString(document.id, `${path}.id`, 1, MAX_ID_LENGTH);
  const title = expectString(document.title, `${path}.title`, 0, MAX_TITLE_LENGTH);
  const markdown = expectString(
    document.markdown,
    `${path}.markdown`,
    0,
    maxMarkdownLength,
  );
  const createdAt = expectTimestamp(document.createdAt, `${path}.createdAt`);
  const updatedAt = expectTimestamp(document.updatedAt, `${path}.updatedAt`);
  const deletedAt =
    document.deletedAt === undefined
      ? undefined
      : expectTimestamp(document.deletedAt, `${path}.deletedAt`);
  if (document.schemaVersion !== 1) {
    throw invalid(`${path}.schemaVersion is not supported.`);
  }

  const rawAssetIds = expectArray(document.assetIds, `${path}.assetIds`, maxAssetIds);
  const assetIds = rawAssetIds.map((assetId, index) =>
    expectString(assetId, `${path}.assetIds[${index}]`, 1, MAX_ID_LENGTH),
  );
  if (new Set(assetIds).size !== assetIds.length) {
    throw invalid(`${path}.assetIds contains duplicate IDs.`);
  }

  const source =
    document.source === undefined
      ? undefined
      : validateDocumentSource(document.source, `${path}.source`);
  const conversion =
    document.conversion === undefined
      ? undefined
      : validateConversionReport(document.conversion, `${path}.conversion`);

  return {
    id,
    title,
    markdown,
    createdAt,
    updatedAt,
    ...(deletedAt === undefined ? {} : { deletedAt }),
    ...(source === undefined ? {} : { source }),
    ...(conversion === undefined ? {} : { conversion }),
    assetIds,
    schemaVersion: 1,
  };
}

function validateDocumentSource(value: unknown, path: string): DocumentSource {
  const source = expectRecord(value, path);
  expectExactKeys(
    source,
    ["name", "mimeType", "size", "lastModified", "detectedFormat"],
    path,
  );
  return {
    name: expectString(source.name, `${path}.name`, 0, MAX_SHORT_TEXT_LENGTH),
    mimeType: expectString(source.mimeType, `${path}.mimeType`, 0, MAX_SHORT_TEXT_LENGTH),
    size: expectNonNegativeInteger(source.size, `${path}.size`),
    ...(source.lastModified === undefined
      ? {}
      : { lastModified: expectFileTime(source.lastModified, `${path}.lastModified`) }),
    ...(source.detectedFormat === undefined
      ? {}
      : {
          detectedFormat: expectString(
            source.detectedFormat,
            `${path}.detectedFormat`,
            0,
            MAX_SHORT_TEXT_LENGTH,
          ),
        }),
  };
}

function validateConversionReport(value: unknown, path: string): ConversionReport {
  const report = expectRecord(value, path);
  expectExactKeys(
    report,
    [
      "converterId",
      "startedAt",
      "completedAt",
      "warnings",
      "omitted",
      "statistics",
      "usedOcr",
    ],
    path,
  );
  const statistics = expectRecord(report.statistics, `${path}.statistics`);
  const statisticEntries = Object.entries(statistics);
  if (statisticEntries.length > MAX_STATISTICS) {
    throw invalid(`${path}.statistics has too many entries.`);
  }
  const validatedStatistics: ConversionReport["statistics"] = {};
  for (const [key, statistic] of statisticEntries) {
    if (key.length === 0 || key.length > MAX_SHORT_TEXT_LENGTH) {
      throw invalid(`${path}.statistics contains an invalid key.`);
    }
    if (
      typeof statistic !== "boolean" &&
      !(typeof statistic === "number" && Number.isFinite(statistic)) &&
      !(typeof statistic === "string" && statistic.length <= MAX_SHORT_TEXT_LENGTH)
    ) {
      throw invalid(`${path}.statistics.${key} has an invalid value.`);
    }
    validatedStatistics[key] = statistic;
  }

  return {
    converterId: expectString(
      report.converterId,
      `${path}.converterId`,
      1,
      MAX_SHORT_TEXT_LENGTH,
    ),
    startedAt: expectTimestamp(report.startedAt, `${path}.startedAt`),
    completedAt: expectTimestamp(report.completedAt, `${path}.completedAt`),
    warnings: validateStringArray(report.warnings, `${path}.warnings`, MAX_REPORT_ITEMS),
    omitted: validateStringArray(report.omitted, `${path}.omitted`, MAX_REPORT_ITEMS),
    statistics: validatedStatistics,
    usedOcr: expectBoolean(report.usedOcr, `${path}.usedOcr`),
  };
}

function validateBackupAsset(value: unknown, path: string) {
  const asset = expectRecord(value, path);
  expectExactKeys(
    asset,
    ["id", "documentId", "name", "mimeType", "altText", "sourceLocation", "dataUrl"],
    path,
  );
  const mimeType = expectString(asset.mimeType, `${path}.mimeType`, 1, MAX_SHORT_TEXT_LENGTH);
  if (!isSafeImageAssetMimeType(mimeType) || mimeType !== normalizeMimeType(mimeType)) {
    throw invalid(`${path}.mimeType must be a PNG, JPEG, GIF, WebP, AVIF, or BMP image type.`);
  }
  const dataUrl = expectString(
    asset.dataUrl,
    `${path}.dataUrl`,
    1,
    Math.ceil((MAX_WORKSPACE_BACKUP_ASSET_BYTES * 4) / 3) + MAX_SHORT_TEXT_LENGTH,
  );
  const decodedBytes = validateDataUrl(dataUrl, mimeType, path);
  return {
    decodedBytes,
    asset: {
      id: expectString(asset.id, `${path}.id`, 1, MAX_ID_LENGTH),
      documentId: expectString(asset.documentId, `${path}.documentId`, 1, MAX_ID_LENGTH),
      name: expectString(asset.name, `${path}.name`, 1, MAX_SHORT_TEXT_LENGTH),
      mimeType,
      ...(asset.altText === undefined
        ? {}
        : {
            altText: expectString(
              asset.altText,
              `${path}.altText`,
              0,
              MAX_SHORT_TEXT_LENGTH,
            ),
          }),
      ...(asset.sourceLocation === undefined
        ? {}
        : {
            sourceLocation: expectString(
              asset.sourceLocation,
              `${path}.sourceLocation`,
              0,
              MAX_SHORT_TEXT_LENGTH,
            ),
          }),
      dataUrl,
    },
  };
}

function decodedSize(dataUrl: string) {
  const padding = dataUrl.endsWith("==") ? 2 : dataUrl.endsWith("=") ? 1 : 0;
  return ((dataUrl.length - dataUrl.indexOf(",") - 1) / 4) * 3 - padding;
}

function validateDataUrl(value: string, expectedMimeType: string, path: string) {
  const match = /^data:([^;,]{1,1024});base64,([A-Za-z0-9+/]*={0,2})$/.exec(value);
  if (!match || match[2].length % 4 !== 0 || match[1] !== expectedMimeType) {
    throw invalid(`${path}.dataUrl is not valid Base64 data for its MIME type.`);
  }
  const decodedBytes = decodedSize(value);
  if (decodedBytes > MAX_WORKSPACE_BACKUP_ASSET_BYTES) {
    throw invalid(`${path}.dataUrl exceeds the per-asset restore limit.`);
  }
  return decodedBytes;
}

function validateBackupRelationships(
  documents: DocumentRecord[],
  assets: WorkspaceBackup["assets"],
) {
  const documentById = new Map<string, DocumentRecord>();
  const assetById = new Map<string, WorkspaceBackup["assets"][number]>();
  const allIds = new Set<string>();

  for (const document of documents) {
    if (documentById.has(document.id) || allIds.has(document.id)) {
      throw invalid("Backup contains duplicate record IDs.");
    }
    documentById.set(document.id, document);
    allIds.add(document.id);
  }
  for (const asset of assets) {
    if (assetById.has(asset.id) || allIds.has(asset.id)) {
      throw invalid("Backup contains duplicate record IDs.");
    }
    assetById.set(asset.id, asset);
    allIds.add(asset.id);
  }

  for (const document of documents) {
    for (const assetId of document.assetIds) {
      const asset = assetById.get(assetId);
      if (!asset || asset.documentId !== document.id) {
        throw invalid(`Document ${document.id} has an invalid asset reference.`);
      }
    }
  }
  for (const asset of assets) {
    const owner = documentById.get(asset.documentId);
    if (!owner || !owner.assetIds.includes(asset.id)) {
      throw invalid(`Asset ${asset.id} is not owned by its declared document.`);
    }
  }
}

function validateStringArray(value: unknown, path: string, maximum: number) {
  return expectArray(value, path, maximum).map((item, index) =>
    expectString(item, `${path}[${index}]`, 0, MAX_SHORT_TEXT_LENGTH),
  );
}

function truncate(value: unknown, maximumLength: number) {
  if (typeof value !== "string" || value.length <= maximumLength) return value;
  // Do not leave half of a surrogate pair before the ellipsis.
  return `${value.slice(0, maximumLength - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
}

function truncateList(value: unknown) {
  if (!Array.isArray(value)) return value;
  return value.slice(0, MAX_REPORT_ITEMS).map((item) => truncate(item, MAX_SHORT_TEXT_LENGTH));
}

function mapValues(record: UnknownRecord, transform: (value: unknown) => unknown) {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, transform(value)]));
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectRecord(value: unknown, path: string): UnknownRecord {
  if (!isRecord(value)) throw invalid(`${path} must be an object.`);
  return value;
}

function expectExactKeys(value: UnknownRecord, allowedKeys: string[], path: string) {
  const allowed = new Set(allowedKeys);
  const unknownKey = Object.keys(value).find((key) => !allowed.has(key));
  if (unknownKey) throw invalid(`${path}.${unknownKey} is not supported.`);
}

function expectArray(value: unknown, path: string, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw invalid(`${path} must contain at most ${maximum.toLocaleString()} items.`);
  }
  return value;
}

function expectString(
  value: unknown,
  path: string,
  minimumLength: number,
  maximumLength: number,
) {
  if (
    typeof value !== "string" ||
    value.length < minimumLength ||
    value.length > maximumLength
  ) {
    throw invalid(`${path} has an invalid string value.`);
  }
  return value;
}

function expectTimestamp(value: unknown, path: string) {
  const timestamp = expectNonNegativeInteger(value, path);
  if (timestamp > 8_640_000_000_000_000) {
    throw invalid(`${path} is outside the supported date range.`);
  }
  return timestamp;
}

/** A file's own date, which unlike the app's timestamps can be before 1970. */
function expectFileTime(value: unknown, path: string) {
  return typeof value === "number" && value < 0 ? -expectTimestamp(-value, path) : expectTimestamp(value, path);
}

function expectNonNegativeInteger(value: unknown, path: string) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw invalid(`${path} must be a non-negative integer.`);
  }
  return value;
}

function expectIsoDate(value: unknown, path: string) {
  const text = expectString(value, path, 1, 64);
  if (!Number.isFinite(Date.parse(text))) throw invalid(`${path} must be a valid date.`);
  return text;
}

function expectBoolean(value: unknown, path: string) {
  if (typeof value !== "boolean") throw invalid(`${path} must be a boolean.`);
  return value;
}

function invalid(message: string) {
  return new Error(`Invalid workspace backup: ${message}`);
}
