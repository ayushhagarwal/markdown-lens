"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, BookOpen, FilePlus, Files, FileText, LayoutGrid, Search, ShieldCheck, X } from "lucide-react";
import { BrandIcon } from "@/components/brand-icon";
import { GithubStarLink } from "@/components/github-star-link";
import { SupportLink } from "@/components/support-link";
import { FeedbackLink } from "@/components/feedback-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { ToolIcon } from "@/components/tool-icon";
import { ConvertFileButton, TrySamplePdfButton, useLandingFilePicker } from "@/components/landing-import-surface";
import { converterLinks } from "@/lib/site";
import { filterTools, toolHref, toolStages, tools, type Tool, type ToolStageId } from "@/lib/tools";
import { cn } from "@/lib/utils";

type StageFilter = ToolStageId | "all";

/** "⌘K" on Apple devices, "Ctrl K" elsewhere. Starts as "Ctrl K" to match the server render. */
const noSubscription = () => () => {};

function useCommandShortcutLabel() {
  return useSyncExternalStore(
    noSubscription,
    () => (/Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K"),
    () => "Ctrl K",
  );
}

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/**
 * The home page as a workbench: a rail with every stage of the work, a drop
 * zone, recent documents and a filterable grid of every tool. `children` (the
 * longer explanations) render below the tools.
 */
export function Workbench({ children, footer }: { children: ReactNode; footer: ReactNode }) {
  const [stage, setStage] = useState<StageFilter>("all");
  const [query, setQuery] = useState("");
  const toolsRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const showTools = useCallback(({ focusSearch = false } = {}) => {
    toolsRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    if (focusSearch) searchRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      showTools({ focusSearch: true });
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [showTools]);

  function pickStage(next: StageFilter) {
    setStage(next);
    setQuery("");
    showTools();
  }

  return (
    <div className="lg:flex">
      <WorkbenchRail stage={stage} onPickStage={pickStage} onFindTool={() => showTools({ focusSearch: true })} />
      <div className="min-w-0 flex-1">
        <main id="main" className="px-5 pb-20 pt-6 sm:px-8 lg:px-12 lg:pt-8">
          <div className="mx-auto flex max-w-6xl flex-col gap-10">
            <div className="hidden items-center justify-between gap-4 lg:flex">
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <ShieldCheck className="h-4 w-4 shrink-0 text-accent" aria-hidden />
                Everything runs in this browser. Nothing is uploaded.
              </p>
              <div className="flex items-center gap-2">
                <Link href="/editor" className={cn("btn-secondary h-10 px-4", focusRing)}>Open editor</Link>
                <Link href="/editor?tool=new" className={cn("btn-primary h-10 px-4", focusRing)}>
                  <FilePlus className="h-4 w-4" aria-hidden />
                  New document
                </Link>
              </div>
            </div>

            <DropZone />
            <RecentDocuments />

            <section ref={toolsRef} id="tools" aria-labelledby="tools-title" className="scroll-mt-6">
              <ToolBrowser stage={stage} onStage={setStage} query={query} onQuery={setQuery} searchRef={searchRef} />
            </section>

            {children}
          </div>
        </main>
        {footer}
      </div>
    </div>
  );
}

function WorkbenchRail({ stage, onPickStage, onFindTool }: { stage: StageFilter; onPickStage: (stage: StageFilter) => void; onFindTool: () => void }) {
  const shortcut = useCommandShortcutLabel();
  const railItem = cn("flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm transition-colors hover:bg-muted hover:text-foreground", focusRing, "focus-visible:ring-offset-surface");
  return (
    <aside aria-label="Markdown Lens tools" className="sticky top-0 hidden h-dvh w-72 shrink-0 flex-col gap-1 overflow-y-auto border-r border-border bg-surface p-3 lg:flex">
      <div className="mb-2 flex items-center justify-between gap-2">
        <Link href="/" className={cn("inline-flex items-center gap-2.5 rounded-lg px-2 py-2 font-semibold tracking-tight", focusRing)}>
          <BrandIcon className="h-8 w-8 shadow-soft" priority />
          Markdown Lens
        </Link>
        <ThemeToggle />
      </div>

      {/* Jumps to the one search field above the tool grid, so it reads as navigation, not a second search box. */}
      <button type="button" onClick={onFindTool} className={cn(railItem, "text-muted-foreground")}>
        <Search className="h-4 w-4 shrink-0" aria-hidden />
        <span className="flex-1 text-left">Find a tool</span>
        <kbd className="text-[11px]">{shortcut}</kbd>
      </button>

      <h2 className="mt-5 mb-1 px-3 font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">Workflow</h2>
      <nav aria-label="Workflow stages" className="grid gap-0.5">
        <StageButton className={railItem} active={stage === "all"} onClick={() => onPickStage("all")} badge={<LayoutGrid className="h-3.5 w-3.5" aria-hidden />} label="All tools" count={tools.length} />
        {toolStages.map((item) => (
          <StageButton
            key={item.id}
            className={railItem}
            active={stage === item.id}
            onClick={() => onPickStage(item.id)}
            badge={<span className="font-mono text-[11px]">{item.step}</span>}
            label={item.name}
            count={tools.filter((tool) => tool.stage === item.id).length}
          />
        ))}
      </nav>

      <h2 className="mt-5 mb-1 px-3 font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">Workspace</h2>
      <nav aria-label="Workspace" className="grid gap-0.5 text-muted-foreground">
        <Link href="/editor" className={railItem}><FileText className="h-4 w-4 shrink-0" aria-hidden />Open editor</Link>
        <Link href="/editor?tool=documents" className={railItem}><Files className="h-4 w-4 shrink-0" aria-hidden />All documents</Link>
        <Link href="/markdown-cheatsheet" className={railItem}><BookOpen className="h-4 w-4 shrink-0" aria-hidden />Markdown guide</Link>
      </nav>

      <div className="min-h-6 flex-1" />

      {/* The two ways to help, given equal weight: gold for the star, the app's mint for the coffee. */}
      <div className="rounded-2xl border border-border bg-panel p-4">
        <p className="text-sm font-semibold">Keep Markdown Lens free</p>
        <p className="mt-1.5 text-xs leading-5 text-muted-foreground">No ads, no accounts, no tracking. One developer builds and runs it.</p>
        <div className="mt-3 grid gap-2">
          <GithubStarLink
            variant="button"
            animated
            className="h-10 w-full border-highlight/40 bg-highlight/10 hover:border-highlight/70 hover:bg-highlight/20 focus-visible:ring-offset-panel"
          >
            Star on GitHub
          </GithubStarLink>
          <SupportLink
            variant="button"
            animated
            className="h-10 w-full border-accent/40 bg-accent/10 text-foreground hover:border-accent/70 hover:bg-accent/20 [&_.support-icon]:text-accent focus-visible:ring-offset-panel"
          />
        </div>
        <div className="mt-3 border-t border-border pt-3">
          <FeedbackLink />
        </div>
      </div>
    </aside>
  );
}

function StageButton({ className, active, onClick, badge, label, count }: { className: string; active: boolean; onClick: () => void; badge: ReactNode; label: string; count: number }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={cn(className, active ? "bg-muted font-medium text-foreground" : "text-muted-foreground")}>
      <span aria-hidden className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-md", active ? "bg-accent text-accent-foreground" : "bg-accent-soft text-accent")}>{badge}</span>
      <span className="flex-1 text-left">{label}</span>
      <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
    </button>
  );
}

function DropZone() {
  return (
    <section aria-labelledby="start-title" className="relative isolate overflow-hidden rounded-3xl border-2 border-dashed border-border bg-panel/60 px-6 py-10 sm:px-10 sm:py-12">
      <div className="backdrop-glow -top-96! opacity-60" aria-hidden />
      <div className="relative z-10 grid items-center gap-10 xl:grid-cols-[minmax(0,1.4fr)_minmax(18rem,1fr)]">
        <div>
          <p className="eyebrow">Free, private Markdown editor and converter</p>
          <h1 id="start-title" className="display mt-4 text-[clamp(2.2rem,4.6vw,3.6rem)] leading-[1.05]">Drop a file. Get editable Markdown.</h1>
          <p className="mt-5 max-w-xl text-pretty text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
            PDF, Word, PowerPoint, Excel, HTML, EPUB, Jupyter, data, images and ZIPs convert right here, then open beside a live
            GitHub-style preview.<span className="hidden [@media(pointer:fine)]:inline"> Drop a file anywhere on this page.</span>
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <ConvertFileButton className={cn("btn-primary group h-12 px-6 text-base", focusRing)}>
              Choose a file
              <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" aria-hidden />
            </ConvertFileButton>
            <TrySamplePdfButton className={cn("btn-secondary h-12 px-6 text-base", focusRing)}>Try a sample PDF</TrySamplePdfButton>
            <Link href="/editor?tool=new" className={cn("btn-ghost h-12 px-5 text-base", focusRing)}>Start writing</Link>
          </div>
        </div>
        <nav aria-label="Popular converters" className="grid grid-cols-3 gap-2 sm:grid-cols-4 xl:grid-cols-3">
          {converterLinks.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={cn("flex h-11 min-w-0 items-center justify-center rounded-xl border border-border bg-surface px-2 text-center font-mono text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground", focusRing)}
            >
              {link.label}
            </Link>
          ))}
          <Link href="/supported-formats" className={cn("col-span-full flex h-11 items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-accent hover:underline", focusRing)}>
            Every supported format
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </nav>
      </div>
    </section>
  );
}

type RecentDocument = { id: string; title: string; updatedAt: number; source?: string };

function RecentDocuments() {
  const [documents, setDocuments] = useState<RecentDocument[]>([]);

  useEffect(() => {
    let cancelled = false;
    // Reads this browser's own workspace; nothing leaves the device.
    void import("@/lib/workspace/db")
      .then(({ listDocuments }) => listDocuments())
      .then((records) => {
        if (cancelled) return;
        setDocuments(records.slice(0, 4).map((record) => ({ id: record.id, title: record.title, updatedAt: record.updatedAt, source: record.source?.name })));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!documents.length) return null;
  return (
    <section aria-labelledby="recent-title">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="recent-title" className="text-base font-semibold">Continue where you left off</h2>
        <Link href="/editor?tool=documents" className="link-underline text-sm">All documents</Link>
      </div>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {documents.map((document) => (
          <li key={document.id}>
            <Link href={`/editor?doc=${encodeURIComponent(document.id)}`} className={cn("card card-interactive flex h-full flex-col gap-1 p-4", focusRing)}>
              <span className="truncate text-sm font-medium">{document.title}</span>
              <span className="truncate text-xs text-muted-foreground">
                {relativeTime(document.updatedAt)}
                {document.source ? ` · from ${document.source}` : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function relativeTime(timestamp: number) {
  const minutes = Math.round((Date.now() - timestamp) / 60_000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (minutes < 60) return `Edited ${format.format(-Math.max(minutes, 0), "minute")}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Edited ${format.format(-hours, "hour")}`;
  return `Edited ${format.format(-Math.round(hours / 24), "day")}`;
}

function ToolBrowser({
  stage,
  onStage,
  query,
  onQuery,
  searchRef,
}: {
  stage: StageFilter;
  onStage: (stage: StageFilter) => void;
  query: string;
  onQuery: (query: string) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  const shortcut = useCommandShortcutLabel();
  const visible = useMemo(() => filterTools(tools, { stage: query ? "all" : stage, query }), [stage, query]);
  const current = toolStages.find((item) => item.id === stage);
  const heading = query ? `Tools matching “${query.trim()}”` : current?.heading ?? "Everything Markdown Lens can do";
  const blurb = query ? `${visible.length} ${visible.length === 1 ? "tool" : "tools"} found.` : current?.blurb ?? "Pick a tool to get started.";
  const dropHint = !query && !current;
  const pill = (active: boolean) =>
    cn(
      "h-9 shrink-0 rounded-full border px-3.5 text-sm transition-colors",
      focusRing,
      active ? "border-accent bg-accent-soft font-medium text-foreground" : "border-border text-muted-foreground hover:border-foreground/25 hover:text-foreground",
    );

  return (
    <>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 id="tools-title" className="heading text-2xl sm:text-3xl">{heading}</h2>
          <p className="mt-2 text-sm text-muted-foreground" aria-live="polite">{blurb}{dropHint ? <span className="hidden [@media(pointer:fine)]:inline"> Or drop a file anywhere on this page.</span> : null}</p>
        </div>
        <label className="relative block w-full lg:w-72">
          <span className="sr-only">Find a tool</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                onQuery("");
              }
            }}
            placeholder="Find a tool, e.g. diff, OCR, Word"
            className="h-10 w-full rounded-xl border border-border bg-panel pl-9 pr-9 text-sm placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
          />
          {query ? (
            <button type="button" onClick={() => onQuery("")} aria-label="Clear search" className={cn("absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted", focusRing)}>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          ) : null}
        </label>
      </div>

      <div className="-mx-5 mt-5 flex gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filter tools by stage">
        <button type="button" aria-pressed={!query && stage === "all"} onClick={() => { onQuery(""); onStage("all"); }} className={pill(!query && stage === "all")}>All tools</button>
        {toolStages.map((item) => (
          <button key={item.id} type="button" aria-pressed={!query && stage === item.id} onClick={() => { onQuery(""); onStage(item.id); }} className={pill(!query && stage === item.id)}>
            <span className="mr-1.5 font-mono text-xs text-accent">{item.step}</span>
            {item.name}
          </button>
        ))}
      </div>

      {visible.length ? (
        <ul className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {visible.map((tool) => (
            <li key={tool.id}>
              <ToolTile tool={tool} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-6 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No tool matches that. Try another word, or <Link href="/editor" className="link-underline">open the editor</Link> and press {shortcut} for every command.
        </p>
      )}
    </>
  );
}

function ToolTile({ tool }: { tool: Tool }) {
  const openPicker = useLandingFilePicker();
  const stageName = toolStages.find((item) => item.id === tool.stage)?.name;
  // A compact row on phones, a card from the small breakpoint up.
  const className = cn("card card-interactive group flex h-full w-full items-start gap-4 p-4 text-left sm:flex-col sm:gap-3 sm:p-5", focusRing);
  const body = (
    <>
      <span className="flex shrink-0 items-center justify-between gap-3 sm:w-full">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent">
          <ToolIcon name={tool.icon} className="h-5 w-5" />
        </span>
        <span aria-hidden className="hidden font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground sm:inline">{stageName}</span>
      </span>
      <span className="flex min-w-0 flex-col gap-1 sm:gap-3">
        <span className="text-[15px] font-semibold tracking-tight">{tool.name}</span>
        <span className="text-sm leading-6 text-muted-foreground">{tool.description}</span>
      </span>
    </>
  );
  if (tool.kind === "import") {
    return (
      <button type="button" onClick={() => openPicker?.(tool.accept)} className={className}>
        {body}
      </button>
    );
  }
  return (
    <Link href={toolHref(tool)} className={className}>
      {body}
    </Link>
  );
}
