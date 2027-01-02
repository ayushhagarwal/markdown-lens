"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckCircle2, CircleSlash, Download, FileStack, FolderOpen, Loader2, TriangleAlert, X } from "lucide-react";
import { DialogShell, dialogCancelButton, dialogConfirmButton, dialogDangerButton } from "@/components/workspace/dialog-shell";
import {
  MAX_BATCH_FILES,
  batchSourcePath,
  buildMarkdownZip,
  selectBatchFiles,
  type ExportDocument,
  type ExportFailure,
  type LinkStyle,
} from "@/lib/batch-export";
import { OcrLanguageSelect } from "@/components/workspace/ocr-language-select";
import { readOcrLanguage, writeOcrLanguage, type OcrLanguage } from "@/lib/ocr-languages";
import { ConverterError } from "@/lib/converters/error";
import { extensionOf } from "@/lib/converters/helpers";
import { convertLocalFile, findConverter } from "@/lib/converters/registry";
import type { ConversionResult } from "@/lib/converters/types";
import { downloadBlob } from "@/lib/editor-utils";
import { WORKSPACE_IMPORT_ACCEPT } from "@/lib/import-accept";
import { cn } from "@/lib/utils";
import { formatBytes } from "@/lib/bytes";

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";
const pickButton = cn(
  "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium transition-colors hover:bg-muted",
  focusRing,
);

type ItemState = "queued" | "running" | "done" | "failed" | "skipped";
type Item = { path: string; state: ItemState; message?: string };
type Phase = "choose" | "running" | "done";
type Settings = { linkStyle: LinkStyle; frontMatter: boolean; ocr: boolean; ocrLanguage: OcrLanguage };

/**
 * Converts many files, or a whole folder, in one go and packs the Markdown into
 * a ZIP that mirrors the folder structure. Everything runs in this browser.
 */
export function BatchConvertDialog({
  onClose,
  onAddToWorkspace,
}: {
  onClose: () => void;
  /** Saves the converted documents as workspace documents. */
  onAddToWorkspace: (results: ConversionResult[]) => Promise<void>;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<Phase>("choose");
  const [files, setFiles] = useState<File[]>([]);
  const [tooMany, setTooMany] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [current, setCurrent] = useState<string>("");
  const [settings, setSettings] = useState<Settings>(() => ({ linkStyle: "markdown", frontMatter: true, ocr: false, ocrLanguage: readOcrLanguage() }));
  const [zip, setZip] = useState<{ blob: Blob; name: string } | null>(null);
  const [results, setResults] = useState<ConversionResult[]>([]);
  const [added, setAdded] = useState<"no" | "adding" | "yes">("no");
  const [error, setError] = useState("");
  const [downloaded, setDownloaded] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const downloadButton = useRef<HTMLButtonElement>(null);

  // React has no prop for folder picking.
  useEffect(() => {
    folderInput.current?.setAttribute("webkitdirectory", "");
  }, []);

  // Closing mid-run cancels the run.
  useEffect(() => () => controller.current?.abort(), []);

  const choose = (picked: FileList | null) => {
    const selected = selectBatchFiles(Array.from(picked ?? []));
    setTooMany(Math.max(0, selected.length - MAX_BATCH_FILES));
    setFiles(selected.slice(0, MAX_BATCH_FILES));
    setError(selected.length ? "" : "No files to convert in that selection.");
  };

  const update = (index: number, patch: Partial<Item>) =>
    setItems((list) => list.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)));

  const run = useCallback(async () => {
    const abort = new AbortController();
    controller.current = abort;
    setPhase("running");
    setItems(files.map((file) => ({ path: batchSourcePath(file), state: "queued" })));
    const documents: ExportDocument[] = [];
    const failures: ExportFailure[] = [];
    const converted: ConversionResult[] = [];

    for (let index = 0; index < files.length; index += 1) {
      if (abort.signal.aborted) break;
      const file = files[index];
      const path = batchSourcePath(file);
      const isZip = extensionOf(file.name) === "zip";
      if (!isZip && !(await findConverter(file))) {
        failures.push({ sourcePath: path, message: "Skipped: not a supported format." });
        update(index, { state: "skipped", message: "Not a supported format" });
        continue;
      }
      update(index, { state: "running" });
      setCurrent(path);
      try {
        const result = await convertLocalFile(
          file,
          // false, not undefined: a batch must not stop to ask about each scanned PDF.
          { ocr: settings.ocr, ocrLanguage: settings.ocrLanguage },
          { signal: abort.signal, onProgress: (progress) => update(index, { message: progress.message }) },
        );
        const parts = result.children?.length ? result.children : [result];
        const folder = path.replace(/\.zip$/i, "");
        for (const part of parts) {
          converted.push(part);
          documents.push({
            sourcePath: result.children?.length ? `${folder}/${part.source.name}` : path,
            title: part.title,
            markdown: part.markdown,
            assets: part.assets,
            converterId: part.converterId,
            warnings: part.warnings,
          });
        }
        const skipped = result.skipped ?? [];
        for (const entry of skipped) failures.push({ sourcePath: `${folder}/${entry.path}`, message: entry.message });
        const warnings = parts.reduce((total, part) => total + part.warnings.length, 0);
        update(index, {
          state: "done",
          message: [
            result.children?.length ? `${parts.length} document${parts.length === 1 ? "" : "s"}` : "",
            skipped.length ? `${skipped.length} not converted` : "",
            warnings ? `${warnings} warning${warnings === 1 ? "" : "s"}` : "",
          ].filter(Boolean).join(" · ") || undefined,
        });
      } catch (caught) {
        if (caught instanceof ConverterError && caught.code === "cancelled") {
          update(index, { state: "queued", message: undefined });
          break;
        }
        const message = caught instanceof Error ? caught.message : "Conversion failed.";
        failures.push({ sourcePath: path, message });
        update(index, { state: "failed", message });
      }
    }

    controller.current = null;
    setCurrent("");
    if (abort.signal.aborted) {
      setPhase("choose");
      setItems([]);
      return;
    }
    setResults(converted);
    if (documents.length) {
      const { bytes } = await buildMarkdownZip(documents, failures, { ...settings, report: true });
      setZip({ blob: new Blob([bytes as BlobPart], { type: "application/zip" }), name: zipName(files) });
    }
    setPhase("done");
  }, [files, settings]);

  // Closing throws the results away, so ask while they are not saved anywhere.
  const requestClose = () => {
    if (zip && !downloaded && added !== "yes") setConfirmingClose(true);
    else onClose();
  };
  const keepOpen = () => {
    setConfirmingClose(false);
    downloadButton.current?.focus();
  };

  const counts = {
    done: items.filter((item) => item.state === "done").length,
    failed: items.filter((item) => item.state === "failed").length,
    skipped: items.filter((item) => item.state === "skipped").length,
  };
  const finished = counts.done + counts.failed + counts.skipped;

  return (
    <>
    <DialogShell
      onClose={requestClose}
      labelledBy={titleId}
      describedBy={descriptionId}
      dismissOnBackdrop={phase === "choose"}
      className="flex max-h-[90vh] max-w-xl flex-col p-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id={titleId} className="text-lg font-semibold tracking-[-0.02em]">Batch convert to ZIP</h2>
          <p id={descriptionId} className="mt-1 text-sm leading-6 text-muted-foreground">
            Convert many files or a whole folder, then download the Markdown as one ZIP. Files stay in this browser.
          </p>
        </div>
        <button
          type="button"
          onClick={requestClose}
          aria-label="Close batch convert"
          className={cn("-mr-2 -mt-1.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", focusRing)}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      {phase === "choose" ? (
        <form
          className="mt-5 overflow-y-auto"
          onSubmit={(event) => {
            event.preventDefault();
            if (files.length) void run();
          }}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className={pickButton} onClick={() => fileInput.current?.click()}>
              <FileStack aria-hidden="true" className="h-4 w-4" />
              Choose files
            </button>
            <button type="button" className={pickButton} onClick={() => folderInput.current?.click()}>
              <FolderOpen aria-hidden="true" className="h-4 w-4" />
              Choose a folder
            </button>
          </div>
          <input ref={fileInput} type="file" multiple accept={WORKSPACE_IMPORT_ACCEPT} className="sr-only" tabIndex={-1} aria-label="Files to batch convert" onChange={(event) => { choose(event.target.files); event.target.value = ""; }} />
          <input ref={folderInput} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Folder to batch convert" onChange={(event) => { choose(event.target.files); event.target.value = ""; }} />

          <p role="status" className="mt-3 min-h-6 text-sm text-muted-foreground">
            {files.length
              ? `${files.length} file${files.length === 1 ? "" : "s"} selected${tooMany ? ` (the first ${MAX_BATCH_FILES}; ${tooMany} more left out)` : ""}. Unsupported files are skipped and listed in the report.`
              : error || "Nothing selected yet."}
          </p>

          <fieldset className="mt-4">
            <legend className="text-sm font-medium">Image links</legend>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {([
                ["markdown", "Standard Markdown", "GitHub, Docusaurus and most editors"],
                ["obsidian", "Obsidian embeds", "![[assets/…]]"],
              ] as const).map(([value, label, hint]) => (
                <label key={value} className="relative">
                  <input type="radio" name={`${id}-links`} value={value} checked={settings.linkStyle === value} onChange={() => setSettings((current) => ({ ...current, linkStyle: value }))} className="peer sr-only" />
                  <span className="inline-flex min-h-10 cursor-pointer flex-col justify-center rounded-lg border border-border bg-surface px-3 py-1.5 text-sm transition-colors hover:bg-muted peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                    <span className="font-medium">{label}</span>
                    <span className="text-xs text-muted-foreground">{hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="mt-4 space-y-2 rounded-xl border border-border bg-surface p-3.5">
            <Toggle id={`${id}-front-matter`} label="Add front matter (title, source file and date)" checked={settings.frontMatter} onChange={(checked) => setSettings((current) => ({ ...current, frontMatter: checked }))} />
            <Toggle id={`${id}-ocr`} label="Read scanned PDFs and images with OCR (slower)" checked={settings.ocr} onChange={(checked) => setSettings((current) => ({ ...current, ocr: checked }))} />
            {settings.ocr ? (
              <div className="pt-1 sm:pl-7">
                <OcrLanguageSelect
                  id={`${id}-ocr-language`}
                  value={settings.ocrLanguage}
                  onChange={(ocrLanguage) => {
                    writeOcrLanguage(ocrLanguage);
                    setSettings((current) => ({ ...current, ocrLanguage }));
                  }}
                />
              </div>
            ) : null}
          </div>

          <p className="mt-4 text-xs leading-5 text-muted-foreground">
            The ZIP keeps your folder structure. Each document&apos;s images go in an <code>assets</code> folder beside it, and <code>conversion-report.md</code> lists warnings and anything that was not converted.
          </p>

          <div className="mt-6 flex justify-end gap-2">
            <button type="button" onClick={onClose} className={dialogCancelButton}>Cancel</button>
            <button type="submit" disabled={!files.length} className={cn(dialogConfirmButton, "disabled:cursor-not-allowed disabled:opacity-50")}>
              Convert {files.length ? `${files.length} file${files.length === 1 ? "" : "s"}` : "files"}
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-5 flex min-h-0 flex-col">
          <div role="status" className="text-sm">
            {phase === "running"
              ? `Converting ${Math.min(finished + 1, items.length)} of ${items.length}: ${current}`
              : `Converted ${counts.done} of ${items.length} file${items.length === 1 ? "" : "s"}${counts.failed ? `, ${counts.failed} failed` : ""}${counts.skipped ? `, ${counts.skipped} skipped` : ""}.`}
          </div>
          <progress className="mt-2 h-1.5 w-full overflow-hidden rounded-full accent-[hsl(var(--accent))]" max={items.length || 1} value={finished} aria-label="Batch progress" />
          <ul className="mt-4 min-h-0 flex-1 divide-y divide-border overflow-y-auto rounded-xl border border-border" aria-label="Files">
            {items.map((item) => (
              <li key={item.path} className="flex items-start gap-2.5 px-3 py-2 text-sm">
                <StateIcon state={item.state} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-xs" title={item.path}>{item.path}</p>
                  {item.message ? <p className={cn("mt-0.5 text-xs", item.state === "failed" ? "text-danger" : "text-muted-foreground")}>{item.message}</p> : null}
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-5 flex flex-wrap justify-end gap-2">
            {phase === "running" ? (
              <button type="button" onClick={() => controller.current?.abort()} className={dialogCancelButton}>Stop</button>
            ) : (
              <>
                {results.length ? (
                  <button
                    type="button"
                    disabled={added !== "no"}
                    onClick={async () => {
                      setAdded("adding");
                      try {
                        await onAddToWorkspace(results);
                        setAdded("yes");
                      } catch {
                        setAdded("no");
                      }
                    }}
                    className={cn(dialogCancelButton, "disabled:cursor-default")}
                  >
                    {added === "yes" ? `Added ${results.length} to Documents` : added === "adding" ? "Adding…" : `Also add ${results.length} to Documents`}
                  </button>
                ) : null}
                {zip ? (
                  <button ref={downloadButton} type="button" onClick={() => { downloadBlob(zip.blob, zip.name); setDownloaded(true); }} className={cn(dialogConfirmButton, "gap-2")}>
                    <Download aria-hidden="true" className="h-4 w-4" />
                    Download ZIP ({formatBytes(zip.blob.size)})
                  </button>
                ) : (
                  <button type="button" onClick={onClose} className={dialogConfirmButton}>Close</button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </DialogShell>
    {confirmingClose ? (
      <DialogShell onClose={keepOpen} role="alertdialog" labelledBy={`${id}-discard-title`} describedBy={`${id}-discard-message`} dismissOnBackdrop={false} className="max-w-md p-6">
        <h2 id={`${id}-discard-title`} className="text-lg font-semibold tracking-[-0.02em]">Close without downloading?</h2>
        <p id={`${id}-discard-message`} className="mt-1.5 text-sm leading-6 text-muted-foreground">
          The converted files have not been downloaded or added to Documents. Closing discards them.
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={keepOpen} className={dialogCancelButton}>Keep open</button>
          <button type="button" onClick={onClose} className={dialogDangerButton}>Discard</button>
        </div>
      </DialogShell>
    ) : null}
    </>
  );
}

function StateIcon({ state }: { state: ItemState }) {
  const className = "mt-0.5 h-4 w-4 shrink-0";
  if (state === "running") return <Loader2 aria-label="Converting" className={cn(className, "animate-spin text-accent")} />;
  if (state === "done") return <CheckCircle2 aria-label="Converted" className={cn(className, "text-accent")} />;
  if (state === "failed") return <TriangleAlert aria-label="Failed" className={cn(className, "text-danger")} />;
  if (state === "skipped") return <CircleSlash aria-label="Skipped" className={cn(className, "text-muted-foreground")} />;
  return <span aria-label="Waiting" className={cn(className, "rounded-full border border-border")} />;
}

function Toggle({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex items-center gap-3">
      <input id={id} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className={cn("h-4 w-4 shrink-0 rounded-sm border-border accent-[hsl(var(--accent))]", focusRing)} />
      <label htmlFor={id} className="min-h-6 cursor-pointer text-sm leading-6">{label}</label>
    </div>
  );
}

/** Named after the picked folder when there is one. */
function zipName(files: readonly File[]) {
  const folders = new Set(files.map((file) => batchSourcePath(file).split("/")).filter((parts) => parts.length > 1).map((parts) => parts[0]));
  const base = folders.size === 1 ? [...folders][0] : "markdown-lens-export";
  return `${base.replace(/[\\/:*?"<>|]/g, "-")}-markdown.zip`;
}
