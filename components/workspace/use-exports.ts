"use client";

import type { ToastTone } from "@/components/workspace/toast";
import { safeAssetFileName } from "@/lib/converters/helpers";
import {
  downloadBlob,
  getDocumentTitle,
  prepareStandaloneBodyHtml,
  toFileName,
} from "@/lib/editor-utils";
import {
  buildPrintDocument,
  collectDocumentCss,
  DEFAULT_PDF_SETTINGS,
  normalizePdfSettings,
  pdfContentWidthMm,
  preparePrintBodyHtml,
  printHtmlDocument,
  type PdfSettings,
} from "@/lib/export/print-pdf";
import { copyRichText } from "@/lib/export/rich-text";
import { readLocalPreference, writeLocalPreference } from "@/lib/local-preference";
import { analyzeMarkdownBudget } from "@/lib/markdown-limits";
import { buildStandaloneHtmlDocument } from "@/lib/standalone-html";
import { workspaceBackupWarning } from "@/lib/workspace/backup-validation";
import { exportWorkspace, getDocumentAssets, listDocuments } from "@/lib/workspace/db";
import type { DocumentRecord } from "@/lib/workspace/types";

const PDF_SETTINGS_KEY = "markdown-lens:pdf-settings";
/** Long enough to read which documents a backup left out, or why an export was refused. */
const LONG_WARNING_DURATION = 20_000;

type UseExportsOptions = {
  markdown: string;
  activeDocument: DocumentRecord | undefined;
  /** Flushes the editor into the workspace. Resolves null when the save failed. */
  persistActiveDraft: () => Promise<DocumentRecord | null | undefined>;
  /** Resolves once the preview shows the latest text. */
  currentPreview: () => Promise<HTMLElement | null>;
  /** Runs after each export that succeeded. */
  onExported: () => void;
  notify: (notice: { message: string; tone?: ToastTone; duration?: number }) => void;
};

/** Downloads, clipboard and print output for the open document and the whole workspace. */
export function useExports({ markdown, activeDocument, persistActiveDraft, currentPreview, onExported, notify }: UseExportsOptions) {
  function downloadMarkdown() {
    if (!markdown.trim()) return false;
    downloadBlob(new Blob([markdown], { type: "text/markdown;charset=utf-8" }), `${toFileName(activeDocument?.title ?? getDocumentTitle(markdown))}.md`);
    return true;
  }

  function downloadMarkdownExport() {
    if (downloadMarkdown()) onExported();
  }

  async function saveAndDownload() {
    const saved = await persistActiveDraft();
    if (!saved) return;
    if (markdown.trim()) downloadMarkdown();
    notify({ message: markdown.trim() ? "Saved on this device. Downloaded a copy." : "Saved on this device.", tone: "success" });
    if (markdown.trim()) onExported();
  }

  /** The preview to export, or null with a notice when it shows only part of the document. */
  async function exportablePreview() {
    const budget = analyzeMarkdownBudget(markdown);
    if (budget.allowed) return currentPreview();
    notify({
      message: `Nothing was exported, because the preview is paused and part of the text would be missing. ${budget.reason} Download it as Markdown or Word instead.`,
      tone: "error",
      duration: LONG_WARNING_DURATION,
    });
    return null;
  }

  async function exportHtml() {
    const preview = await exportablePreview();
    if (!preview) return;
    const html = buildStandaloneHtmlDocument({
      title: activeDocument?.title ?? getDocumentTitle(markdown),
      bodyHtml: await prepareStandaloneBodyHtml(preview),
    });
    downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), `${toFileName(activeDocument?.title ?? "document")}.html`);
    onExported();
  }

  async function exportDocx() {
    const title = activeDocument?.title ?? getDocumentTitle(markdown);
    try {
      const [{ markdownToDocx }, assets] = await Promise.all([
        import("@/lib/export/markdown-to-docx"),
        activeDocument ? getDocumentAssets(activeDocument.id, activeDocument.assetIds) : Promise.resolve([]),
      ]);
      const images: Record<string, { data: Uint8Array; mimeType: string }> = {};
      for (const asset of assets) {
        images[`assets/${asset.name}`] = { data: new Uint8Array(await asset.blob.arrayBuffer()), mimeType: asset.mimeType };
      }
      const pageSize = readPdfSettings().paperSize === "a4" ? "a4" : "letter";
      downloadBlob(await markdownToDocx(markdown, { title, images, pageSize }), `${toFileName(title)}.docx`);
      onExported();
    } catch {
      notify({ message: "The Word document could not be created.", tone: "error" });
    }
  }

  async function printDocument(settings: PdfSettings) {
    writeLocalPreference(PDF_SETTINGS_KEY, JSON.stringify(settings));
    const preview = await exportablePreview();
    if (!preview) return;
    const title = activeDocument?.title ?? getDocumentTitle(markdown);
    try {
      const html = buildPrintDocument({
        title,
        bodyHtml: await preparePrintBodyHtml(preview),
        settings,
        extraCss: collectDocumentCss(),
      });
      await printHtmlDocument(html, { title, contentWidthMm: pdfContentWidthMm(settings) });
      onExported();
    } catch {
      notify({ message: "The print dialog could not be opened.", tone: "error" });
    }
  }

  async function copyAsRichText() {
    const preview = await exportablePreview();
    if (!preview) return;
    copyRichText(preview, markdown).then(() => {
      notify({ message: "Copied as rich text. Paste into Docs, Gmail, Notion or Word.", tone: "success" });
      onExported();
    }, () => {
      notify({ message: "Rich text could not be copied. Check browser clipboard permissions.", tone: "error" });
    });
  }

  async function downloadWorkspaceBackup() {
    if (!(await persistActiveDraft()) && activeDocument) return;
    const { backup, omittedTitles, omittedImages } = await exportWorkspace();
    const file = new Blob([JSON.stringify(backup)], { type: "application/json" });
    downloadBlob(
      file,
      `markdown-lens-workspace-${new Date().toISOString().slice(0, 10)}.markdownlens.json`,
    );
    const warning = workspaceBackupWarning({ backup, omittedTitles, omittedImages, fileBytes: file.size });
    if (warning) notify({ message: warning, tone: "error", duration: LONG_WARNING_DURATION });
  }

  /** Every document as a .md file in one ZIP, each with its images in assets/<document>/. */
  async function exportAllDocuments() {
    if (!(await persistActiveDraft()) && activeDocument) return;
    const records = await listDocuments();
    if (!records.length) {
      notify({ message: "There are no documents to export yet.", tone: "info" });
      return;
    }
    const { buildMarkdownZip } = await import("@/lib/batch-export");
    const documents = await Promise.all(
      records.map(async (record) => ({
        sourcePath: `${toFileName(record.title)}.md`,
        title: record.title,
        markdown: record.markdown,
        assets: record.assetIds.length ? await getDocumentAssets(record.id, record.assetIds) : [],
      })),
    );
    const { bytes } = await buildMarkdownZip(documents, [], { linkStyle: "markdown", frontMatter: false, report: false });
    downloadBlob(
      new Blob([bytes as BlobPart], { type: "application/zip" }),
      `markdown-lens-documents-${new Date().toISOString().slice(0, 10)}.zip`,
    );
    notify({ message: `Exported ${records.length} document${records.length === 1 ? "" : "s"} as Markdown.`, tone: "success" });
    onExported();
  }

  async function exportDocumentBundle() {
    if (!activeDocument) return;
    const [{ zipSync, strToU8 }, assets] = await Promise.all([
      import("fflate"),
      getDocumentAssets(activeDocument.id, activeDocument.assetIds),
    ]);
    const entries: Record<string, Uint8Array> = {
      [`${toFileName(activeDocument.title)}.md`]: strToU8(markdown),
    };
    const usedAssetNames = new Set<string>();
    for (const asset of assets) {
      const fileName = safeAssetFileName(asset.name, usedAssetNames);
      entries[`assets/${fileName}`] = new Uint8Array(await asset.blob.arrayBuffer());
    }
    downloadBlob(
      new Blob([zipSync(entries)], { type: "application/zip" }),
      `${toFileName(activeDocument.title)}-bundle.zip`,
    );
    onExported();
  }

  return {
    downloadMarkdown,
    downloadMarkdownExport,
    saveAndDownload,
    exportHtml,
    exportDocx,
    printDocument,
    copyAsRichText,
    downloadWorkspaceBackup,
    exportAllDocuments,
    exportDocumentBundle,
  };
}

export function readPdfSettings(): PdfSettings {
  const raw = readLocalPreference(PDF_SETTINGS_KEY);
  if (!raw) return DEFAULT_PDF_SETTINGS;
  try {
    return normalizePdfSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_PDF_SETTINGS;
  }
}
