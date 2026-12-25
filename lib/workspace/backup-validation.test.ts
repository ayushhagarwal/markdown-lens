import { describe, expect, test, vi } from "vitest";
import {
  fitDocumentLimits,
  MAX_WORKSPACE_BACKUP_DOCUMENTS,
  MAX_WORKSPACE_BACKUP_FILE_BYTES,
  parseWorkspaceBackupFile,
  validateDocumentRecord,
  validateStoredDocumentRecord,
  validateWorkspaceBackup,
  workspaceBackupWarning,
} from "@/lib/workspace/backup-validation";
import { createDocumentRecord } from "@/lib/workspace/types";

describe("workspace backup validation", () => {
  test("rejects an oversized file before reading its text", async () => {
    const text = vi.fn(async () => "{}");
    await expect(
      parseWorkspaceBackupFile({
        size: MAX_WORKSPACE_BACKUP_FILE_BYTES + 1,
        text,
      }),
    ).rejects.toThrow("too large");
    expect(text).not.toHaveBeenCalled();
  });

  test("accepts a fully linked backup and reports decoded asset bytes", () => {
    const document = {
      ...createDocumentRecord({ title: "Valid", markdown: "restored" }),
      assetIds: ["asset-valid"],
    };
    const result = validateWorkspaceBackup({
      format: "markdown-lens-workspace",
      version: 1,
      exportedAt: new Date().toISOString(),
      documents: [document],
      assets: [
        {
          id: "asset-valid",
          documentId: document.id,
          name: "hello.png",
          mimeType: "image/png",
          dataUrl: "data:image/png;base64,aGVsbG8=",
        },
      ],
    });
    expect(result.decodedAssetBytes).toBe(5);
    expect(result.backup.documents[0].assetIds).toEqual(["asset-valid"]);
  });

  test("shortens long details to fit a backup without touching the text or accepting a wrong shape", () => {
    const document = createDocumentRecord({
      title: `${"t".repeat(510)}😀😀`,
      markdown: "text",
      source: { name: "n".repeat(3_000), mimeType: "", size: 1 },
    });
    expect(() => validateDocumentRecord(document)).toThrow("title");
    const fitted = validateDocumentRecord(fitDocumentLimits(document));
    expect(fitted.title).toBe(`${"t".repeat(510)}…`);
    expect(fitted.source?.name).toHaveLength(1_024);
    expect(fitted.markdown).toBe("text");
    expect(() => validateStoredDocumentRecord({ ...document, title: 42 })).toThrow("title");
  });

  test("accepts a file dated before 1970", () => {
    const source = { name: "old.docx", mimeType: "", size: 1, lastModified: -86_400_000 };
    const document = createDocumentRecord({ title: "Old", markdown: "text", source });
    expect(validateStoredDocumentRecord(document).source).toEqual(source);
    expect(() => validateStoredDocumentRecord({ ...document, updatedAt: -1 })).toThrow("updatedAt");
  });

  test("rejects unknown fields and malformed Base64", () => {
    const document = {
      ...createDocumentRecord({ title: "Invalid", markdown: "not restored" }),
      assetIds: ["asset-invalid"],
    };
    expect(() =>
      validateWorkspaceBackup({
        format: "markdown-lens-workspace",
        version: 1,
        exportedAt: new Date().toISOString(),
        documents: [{ ...document, unexpected: true }],
        assets: [],
      }),
    ).toThrow("unexpected");
    expect(() =>
      validateWorkspaceBackup({
        format: "markdown-lens-workspace",
        version: 1,
        exportedAt: new Date().toISOString(),
        documents: [document],
        assets: [
          {
            id: "asset-invalid",
            documentId: document.id,
            name: "invalid.png",
            mimeType: "image/png",
            dataUrl: "data:image/png;base64,not-valid!",
          },
        ],
      }),
    ).toThrow("Base64");
  });

  test.each(["image/svg+xml", "text/html", "application/xhtml+xml", "IMAGE/PNG"])(
    "rejects asset MIME type %s that is not a safe raster image",
    (mimeType) => {
      const document = {
        ...createDocumentRecord({ title: "Scriptable", markdown: "![x](assets/x)" }),
        assetIds: ["asset-script"],
      };
      expect(() =>
        validateWorkspaceBackup({
          format: "markdown-lens-workspace",
          version: 1,
          exportedAt: new Date().toISOString(),
          documents: [document],
          assets: [
            {
              id: "asset-script",
              documentId: document.id,
              name: "x",
              mimeType,
              dataUrl: `data:${mimeType};base64,PHN2Zz4=`,
            },
          ],
        }),
      ).toThrow("mimeType");
    },
  );

  test("enforces the document-count budget", () => {
    const documents = Array.from(
      { length: MAX_WORKSPACE_BACKUP_DOCUMENTS + 1 },
      (_, index) => ({
        ...createDocumentRecord({ title: `Document ${index}`, markdown: "" }),
        id: `document-${index}`,
      }),
    );
    expect(() =>
      validateWorkspaceBackup({
        format: "markdown-lens-workspace",
        version: 1,
        exportedAt: new Date().toISOString(),
        documents,
        assets: [],
      }),
    ).toThrow(`at most ${MAX_WORKSPACE_BACKUP_DOCUMENTS.toLocaleString()}`);
  });

  test("warns when a backup leaves documents out or is over the restore limits", () => {
    const backup = (documents: ReturnType<typeof createDocumentRecord>[]) => ({
      format: "markdown-lens-workspace" as const,
      version: 1 as const,
      exportedAt: new Date().toISOString(),
      documents,
      assets: [],
    });
    const small = backup([createDocumentRecord({ title: "Small", markdown: "text" })]);
    expect(workspaceBackupWarning({ backup: small, omittedTitles: [], omittedImages: 0, fileBytes: 100 })).toBeNull();
    expect(workspaceBackupWarning({ backup: small, omittedTitles: ["A", "B", "C", "D"], omittedImages: 0, fileBytes: 100 })).toContain(
      "leaves out “A”, “B”, “C” and 1 more",
    );
    expect(workspaceBackupWarning({ backup: small, omittedTitles: [], omittedImages: 1, fileBytes: 100 })).toContain("leaves out 1 image of a type or size");
    expect(
      workspaceBackupWarning({ backup: small, omittedTitles: [], omittedImages: 0, fileBytes: MAX_WORKSPACE_BACKUP_FILE_BYTES + 1 }),
    ).toContain("can’t restore it");
    // Each document fits, but together they pass the total Markdown limit.
    const large = Array.from({ length: 4 }, (_, index) => ({
      ...createDocumentRecord({ title: "Large", markdown: "x".repeat(7 * 1024 * 1024) }),
      id: `large-${index}`,
    }));
    expect(workspaceBackupWarning({ backup: backup(large), omittedTitles: [], omittedImages: 0, fileBytes: 100 })).toContain("can’t restore it");
  });
});
