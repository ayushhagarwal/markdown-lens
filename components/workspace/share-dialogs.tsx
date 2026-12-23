"use client";

import { TriangleAlert } from "lucide-react";
import { ReportFact } from "@/components/workspace/conversion-report-dialog";
import { DialogHeader } from "@/components/workspace/dialog-header";
import { DialogShell, dialogCancelButton, dialogConfirmButton } from "@/components/workspace/dialog-shell";
import type { ShareLinkPreview } from "@/components/workspace/use-share-links";
import { getDocumentTitle } from "@/lib/editor-utils";

export function ShareLinkDialog({
  preview,
  onCopy,
  onClose,
}: {
  preview: ShareLinkPreview;
  onCopy: () => void;
  onClose: () => void;
}) {
  return (
    <DialogShell onClose={onClose} labelledBy="share-link-title" className="max-w-lg p-6">
      <DialogHeader titleId="share-link-title" title="Create share link" description="The Markdown is compressed into the URL fragment and restored entirely in the browser." closeLabel="Close share link dialog" onClose={onClose} />
      <div className="mt-5 flex gap-3 rounded-xl border border-amber-600/30 bg-amber-500/10 p-3.5 text-sm leading-6 text-amber-950 dark:border-amber-300/25 dark:text-amber-100">
        <TriangleAlert aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
        <span>This link contains the full text. Pasting it into a chat or email publishes the document. Anyone with this URL can read and copy the document. Encoding is not encryption—do not use this for secrets or confidential content.</span>
      </div>
      <dl className="mt-4 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
        <div className="flex items-center justify-between gap-4">
          <dt className="text-muted-foreground">URL length</dt>
          <dd className="font-mono">{preview.length.toLocaleString()} characters</dd>
        </div>
      </dl>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">The document stays after the <code>#</code> in the URL. Browsers do not include URL fragments in network requests.</p>
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={dialogCancelButton}>Cancel</button>
        <button type="button" onClick={onCopy} className={dialogConfirmButton}>Copy share link</button>
      </div>
    </DialogShell>
  );
}

export function SharedDocumentDialog({
  markdown,
  existingDocumentCount,
  onOpen,
  onClose,
}: {
  markdown: string;
  existingDocumentCount: number;
  onOpen: () => void;
  onClose: () => void;
}) {
  return (
    <DialogShell onClose={onClose} labelledBy="shared-document-title" className="max-w-lg p-6">
      <DialogHeader
        titleId="shared-document-title"
        title="Open shared document?"
        description={<>This link carries a whole document. Opening it adds a new document in this browser; your {existingDocumentCount === 1 ? "other document stays" : `${existingDocumentCount.toLocaleString()} other documents stay`} as {existingDocumentCount === 1 ? "it is" : "they are"}.</>}
        closeLabel="Close shared document dialog"
        onClose={onClose}
      />
      <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border text-sm">
        <ReportFact label="Title" value={getDocumentTitle(markdown)} />
        <ReportFact label="Length" value={`${countWords(markdown).toLocaleString()} words`} />
      </dl>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">Only open links from people you trust. Scripts and other unsafe content in it will not run.</p>
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={dialogCancelButton}>Cancel</button>
        <button type="button" onClick={onOpen} className={dialogConfirmButton}>Open document</button>
      </div>
    </DialogShell>
  );
}

function countWords(markdown: string) {
  return markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
}
