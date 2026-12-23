"use client";

import { DialogHeader } from "@/components/workspace/dialog-header";
import { DialogShell } from "@/components/workspace/dialog-shell";
import { conversionReportFacts, conversionWarnings } from "@/lib/conversion-report";
import { cn } from "@/lib/utils";
import type { DocumentRecord } from "@/lib/workspace/types";

export function ConversionReportDialog({ document, onClose }: { document: DocumentRecord; onClose: () => void }) {
  const report = document.conversion!;
  const facts = conversionReportFacts(report);
  return (
    <DialogShell onClose={onClose} labelledBy="report-title" className="max-h-[80vh] max-w-xl overflow-y-auto p-6">
      <DialogHeader titleId="report-title" title="Conversion report" description={<>{document.source?.name} · processed locally</>} closeLabel="Close conversion report" onClose={onClose} />
      <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border text-sm">
        {facts.map((fact, index) => (
          <ReportFact key={fact.label} label={fact.label} value={fact.value} wide={facts.length % 2 === 1 && index === facts.length - 1} />
        ))}
      </dl>
      <ReportList title="Warnings" items={conversionWarnings(report)} empty="No conversion warnings." />
      <ReportList title="Omitted content" items={report.omitted} empty="No omitted content was reported." />
      <p className="mt-5 text-xs leading-5 text-muted-foreground">Document conversion is structural rather than visually lossless. Review complex tables, columns, diagrams, and embedded media before publishing.</p>
    </DialogShell>
  );
}

export function ReportFact({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return <div className={cn("bg-panel p-3", wide && "col-span-2")}><dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{label}</dt><dd className="mt-1 wrap-break-word font-mono text-xs">{value}</dd></div>;
}

function ReportList({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return <section className="mt-5"><h3 className="text-sm font-semibold">{title}</h3>{items.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">{items.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">{empty}</p>}</section>;
}
