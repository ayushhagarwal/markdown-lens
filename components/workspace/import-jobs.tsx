"use client";

import { Check, CircleAlert, FileText, FileUp, Loader2, RotateCcw, X } from "lucide-react";
import type { ImportJob } from "@/components/workspace/use-imports";
import { conversionProgressPercent } from "@/lib/import-progress";
import { cn } from "@/lib/utils";

export function ImportJobs({ jobs, onCancel, onRetry, onShowFormats, onClear }: { jobs: ImportJob[]; onCancel: (id: string) => void; onRetry: (file: File) => void; onShowFormats: () => void; onClear: () => void }) {
  if (!jobs.length) return (
    <div className="mx-2 mb-2 flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-4 py-4 text-center text-[11px] leading-4 text-muted-foreground" role="status">
      <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-full bg-accent-soft text-accent"><FileUp className="h-3.5 w-3.5" /></span>
      Drop supported files anywhere to import
    </div>
  );
  const finished = jobs.some((job) => job.state === "completed" || job.state === "failed" || job.state === "cancelled");
  return (
    <div className="border-t border-border p-2">
      <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring" aria-label="Conversion jobs" tabIndex={0}>
        {jobs.map((job) => {
          const percent = conversionProgressPercent(job.progress);
          // A finished job reports its outcome, not the last progress message it happened to emit.
          const status = job.error ?? (job.state === "running" ? job.progress?.message : undefined) ?? (job.note || jobStateLabel(job.state));
          return (
            <li key={job.id} className={cn("rounded-lg border bg-panel p-2.5", job.state === "failed" ? "border-danger/30" : "border-border")}>
              <div className="flex items-center gap-2 text-xs">
                {job.state === "completed" ? (
                  <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent-soft text-accent"><Check className="h-3 w-3" /></span>
                ) : job.state === "failed" ? (
                  <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-danger/10 text-danger"><CircleAlert className="h-3 w-3" /></span>
                ) : job.state === "running" ? (
                  <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-muted text-accent"><Loader2 className="h-3 w-3 animate-spin" /></span>
                ) : (
                  <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground"><FileText className="h-3 w-3" /></span>
                )}
                <span className="min-w-0 flex-1 truncate font-medium">{job.fileName}</span>
                {job.state === "running" || job.state === "queued" ? (
                  <button type="button" onClick={() => onCancel(job.id)} aria-label={`Cancel conversion of ${job.fileName}`} className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                    <X aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              {job.state === "running" ? <ImportProgress fileName={job.fileName} percent={percent} /> : null}
              <p className={cn("mt-2 line-clamp-2 text-[10px] leading-4 text-muted-foreground", job.state === "failed" && "text-danger", job.state === "completed" && "text-accent")} role="status">{status}</p>
              {job.state === "failed" && job.failure === "unsupported" ? (
                <button type="button" onClick={onShowFormats} className="mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                  <FileText aria-hidden="true" className="h-3 w-3" />
                  Supported formats
                </button>
              ) : null}
              {job.state === "cancelled" || (job.state === "failed" && job.failure === "retryable") ? (
                <button type="button" onClick={() => onRetry(job.file)} aria-label={`Retry conversion of ${job.fileName}`} className="mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                  <RotateCcw aria-hidden="true" className="h-3 w-3" />
                  Retry
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <div className="mt-1 flex items-center justify-between gap-2 px-1 text-[10px] text-muted-foreground">
        <span>{jobs.length} file{jobs.length === 1 ? "" : "s"}</span>
        <button type="button" onClick={onClear} disabled={!finished} className="min-h-11 rounded-md px-2 font-medium transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent">Clear finished</button>
      </div>
    </div>
  );
}

function jobStateLabel(state: ImportJob["state"]) {
  if (state === "queued") return "Queued";
  if (state === "running") return "Converting";
  if (state === "completed") return "Done";
  if (state === "cancelled") return "Cancelled";
  return "Failed";
}

function ImportProgress({ fileName, percent }: { fileName: string; percent: number | null }) {
  if (percent === null) {
    return (
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`Converting ${fileName}`} aria-busy="true">
        <div className="import-progress-indeterminate h-full rounded-full bg-accent" />
      </div>
    );
  }
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`Converting ${fileName}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <div className="h-full origin-left rounded-full bg-accent transition-transform duration-300" style={{ transform: `scaleX(${percent / 100})` }} />
    </div>
  );
}
