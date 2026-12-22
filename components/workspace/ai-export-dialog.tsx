"use client";

import { useDeferredValue, useId, useMemo, useState } from "react";
import { Check, Copy, Download, X } from "lucide-react";
import { DialogShell, dialogCancelButton, dialogConfirmButton } from "@/components/workspace/dialog-shell";
import { AI_PART_SIZES, formatTokens, prepareForAi, type AiExportOptions, type AiPart } from "@/lib/ai-export";
import { cn } from "@/lib/utils";

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

export type AiExportSource = { id: string; title: string; markdown: string };

export function AiExportDialog({
  documents,
  activeId,
  onCopy,
  onDownload,
  onClose,
}: {
  /** Documents to choose from, in list order. */
  documents: readonly AiExportSource[];
  activeId: string | null;
  /** Resolves to false when the clipboard is unavailable. */
  onCopy: (text: string) => Promise<boolean>;
  onDownload: (parts: readonly AiPart[]) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(activeId ? [activeId] : documents.slice(0, 1).map((document) => document.id)));
  const [options, setOptions] = useState<AiExportOptions>({ images: true, comments: true, links: false, maxTokens: null });
  const [copied, setCopied] = useState<number | "failed" | null>(null);
  const id = useId();

  const request = useMemo(() => ({ selected, options }), [selected, options]);
  // Large documents take a moment to scan; checkboxes must not wait for it.
  const deferred = useDeferredValue(request);
  const { parts, tokens, original } = useMemo(() => {
    const chosen = documents.filter((document) => deferred.selected.has(document.id));
    const total = (items: readonly AiPart[]) => items.reduce((sum, part) => sum + part.tokens, 0);
    const prepared = prepareForAi(chosen, deferred.options);
    return {
      parts: prepared,
      tokens: total(prepared),
      original: total(prepareForAi(chosen, { images: false, comments: false, links: false, maxTokens: null })),
    };
  }, [documents, deferred]);
  const updating = deferred !== request;

  const change = (next: Partial<AiExportOptions>) => {
    setOptions((current) => ({ ...current, ...next }));
    setCopied(null);
  };
  const toggleDocument = (documentId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(documentId)) next.add(documentId);
      return next;
    });
    setCopied(null);
  };
  const copy = async (index: number) => setCopied((await onCopy(parts[index].text)) ? index : "failed");

  const split = parts.length > 1;
  const saved = original - tokens;

  return (
    <DialogShell onClose={onClose} labelledBy={`${id}-title`} describedBy={`${id}-description`} className="max-h-[90vh] max-w-xl overflow-y-auto p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-lg font-semibold tracking-[-0.02em]">Prepare for AI</h2>
          <p id={`${id}-description`} className="mt-1 text-sm leading-6 text-muted-foreground">
            Make text to paste into an AI assistant. Nothing is sent anywhere until you paste it.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Prepare for AI"
          className={cn("-mr-2 -mt-1.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", focusRing)}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>

      {documents.length > 1 ? (
        <fieldset className="mt-5">
          <legend className="text-sm font-medium">Documents</legend>
          <div className="mt-1.5 max-h-40 space-y-1 overflow-y-auto rounded-xl border border-border bg-surface p-3">
            {documents.map((document) => (
              <Checkbox
                key={document.id}
                label={document.title || "Untitled document"}
                detail={document.id === activeId ? "open now" : undefined}
                checked={selected.has(document.id)}
                onChange={() => toggleDocument(document.id)}
              />
            ))}
          </div>
        </fieldset>
      ) : null}

      <fieldset className="mt-5">
        <legend className="text-sm font-medium">Clean up</legend>
        <div className="mt-1.5 space-y-1 rounded-xl border border-border bg-surface p-3">
          <Checkbox label="Replace images with their descriptions" checked={options.images} onChange={(images) => change({ images })} />
          <Checkbox label="Remove page markers and comments" checked={options.comments} onChange={(comments) => change({ comments })} />
          <Checkbox label="Remove link addresses, keeping the link text" checked={options.links} onChange={(links) => change({ links })} />
        </div>
      </fieldset>

      <div className="mt-5">
        <label htmlFor={`${id}-size`} className="text-sm font-medium">Split into parts</label>
        <select
          id={`${id}-size`}
          value={options.maxTokens ?? ""}
          onChange={(event) => change({ maxTokens: event.target.value ? Number(event.target.value) : null })}
          className={cn("mt-1.5 block h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm", focusRing)}
        >
          <option value="">Keep as one text</option>
          {AI_PART_SIZES.map((size) => (
            <option key={size} value={size}>Up to about {size.toLocaleString("en-US")} tokens each</option>
          ))}
        </select>
        <p className="mt-1.5 text-xs leading-5 text-muted-foreground">Parts break at headings where possible, and each says which section it comes from.</p>
      </div>

      <p role="status" aria-busy={updating} className="mt-5 text-sm leading-6">
        {parts.length ? (
          <>
            <strong className="font-semibold">About {formatTokens(tokens)} tokens</strong>
            {split ? ` in ${parts.length} parts` : ""}
            {saved >= 10 && saved / original >= 0.01 ? `, ${Math.round((saved / original) * 100)}% less than the original` : ""}
            <span className="text-muted-foreground">. This is an estimate; each AI model counts differently.</span>
          </>
        ) : (
          <span className="text-muted-foreground">{selected.size ? "There is no text to export." : "Choose at least one document."}</span>
        )}
      </p>

      {split ? (
        <ol aria-label="Parts" className="mt-3 max-h-52 divide-y divide-border overflow-y-auto rounded-xl border border-border bg-surface">
          {parts.map((part, index) => (
            <li key={index} className="flex items-center gap-3 px-3 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {index + 1}. {[part.documentTitle, ...part.path.filter((heading) => heading !== part.documentTitle).slice(-1)].join(" › ")}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{formatTokens(part.tokens)}</span>
              <button
                type="button"
                disabled={updating}
                onClick={() => void copy(index)}
                aria-label={`${copied === index ? "Copied" : "Copy"} part ${index + 1}`}
                className={cn("inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", focusRing)}
              >
                {copied === index ? <Check aria-hidden="true" className="h-4 w-4 text-accent" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      <p role="alert" className="mt-2 text-sm text-danger empty:hidden">
        {copied === "failed" ? "The text could not be copied. Download it instead." : ""}
      </p>

      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} className={dialogCancelButton}>Close</button>
        <button
          type="button"
          disabled={!parts.length || updating}
          onClick={() => onDownload(parts)}
          className={cn(split ? dialogConfirmButton : dialogCancelButton, "gap-2 disabled:pointer-events-none disabled:opacity-50")}
        >
          <Download aria-hidden="true" className="h-4 w-4" />
          {split ? "Download parts (.zip)" : "Download .md"}
        </button>
        {split ? null : (
          <button
            type="button"
            disabled={!parts.length || updating}
            onClick={() => void copy(0)}
            className={cn(dialogConfirmButton, "gap-2 disabled:pointer-events-none disabled:opacity-50")}
          >
            {copied === 0 ? <Check aria-hidden="true" className="h-4 w-4" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
            {copied === 0 ? "Copied" : "Copy text"}
          </button>
        )}
      </div>
    </DialogShell>
  );
}

function Checkbox({ label, detail, checked, onChange }: { label: string; detail?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex min-h-8 cursor-pointer items-center gap-3 text-sm leading-6">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className={cn("h-4 w-4 shrink-0 rounded-sm border-border accent-[hsl(var(--accent))]", focusRing)}
      />
      <span className="min-w-0 truncate">{label}</span>
      {detail ? <span className="shrink-0 text-xs text-muted-foreground">{detail}</span> : null}
    </label>
  );
}
