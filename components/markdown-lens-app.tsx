"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArchiveRestore,
  BookOpen,
  Check,
  CircleAlert,
  CircleCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clipboard,
  ClipboardType,
  Command,
  Download,
  Ellipsis,
  Eye,
  FileArchive,
  FolderArchive,
  Sparkles,
  FileDown,
  FilePlus2,
  FileText,
  FileType,
  FileUp,
  FolderOpen,
  GitCompareArrows,
  Printer,
  HardDrive,
  History,
  Inbox,
  ListTree,
  Loader2,
  Moon,
  LayoutGrid,
  PanelLeft,
  Pencil,
  RotateCcw,
  Search,
  SearchX,
  Share2,
  ShieldCheck,
  Star,
  Sun,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { DropToConvertOverlay, useFileDrag } from "@/components/file-drop-overlay";
import { clipboardImageFiles } from "@/lib/clipboard-images";
import { conversionWarningLabel, documentFormatLabel } from "@/lib/document-format";
import { documentListEmptyState } from "@/lib/document-list";
import { documentMatchSnippet } from "@/lib/document-search";
import { applyTheme, type Theme } from "@/lib/apply-theme";
import { filterCommands } from "@/lib/command-search";
import { DOCUMENT_VERSION_INTERVAL_MS, MAX_DOCUMENT_VERSIONS, versionTimeLabel } from "@/lib/document-versions";
import { conversionProgressPercent } from "@/lib/import-progress";
import { activeHeadingId, pairedScrollOffset } from "@/lib/scroll-sync";
import { addPendingImports, consumePendingExample, consumePendingImports } from "@/lib/pending-import";
import { createSamplePdfFile } from "@/lib/sample-pdf";
import { buildStandaloneHtmlDocument } from "@/lib/standalone-html";
import { cn } from "@/lib/utils";
import { BrandIcon } from "@/components/brand-icon";
import { GithubIcon } from "@/components/github-icon";
import { Notice, type ToastTone } from "@/components/workspace/toast";
import { createCursorStore, CursorStatus } from "@/components/workspace/cursor-status";
import { conversionReportFacts, conversionWarnings } from "@/lib/conversion-report";
import { setMermaidAutoRender, useMermaidAutoRender } from "@/lib/mermaid-preference";
import {
  DialogShell,
  dialogCancelButton,
  dialogConfirmButton,
  dialogDangerButton,
} from "@/components/workspace/dialog-shell";
import { parseEditorTool, type EditorToolId, type Tool } from "@/lib/tools";
import { WORKSPACE_IMPORT_ACCEPT } from "@/lib/import-accept";
import { ToolsDialog } from "@/components/workspace/tools-dialog";
import { BatchConvertDialog } from "@/components/workspace/batch-convert-dialog";
import { recordConversionAndShouldAsk, recordExportAndShouldAsk, resolveStarPrompt, resolveSupportPrompt, shouldAskForSupport } from "@/lib/star-prompt";
import { siteConfig } from "@/lib/site";
import {
  addDocument,
  addDocumentWithAssets,
  copyDocument,
  DocumentConflictError,
  duplicateDocument,
  exportWorkspace,
  getDocumentAssets,
  importWorkspace,
  initializeWorkspace,
  listDocumentVersions,
  listDocuments,
  moveDocumentToTrash,
  permanentlyDeleteDocument,
  putAssets,
  recordDocumentVersion,
  restoreDocument,
  saveDocument,
  subscribeToWorkspaceChanges,
  subscribeToWorkspaceStorage,
  type WorkspaceStorageStatus,
} from "@/lib/workspace/db";
import {
  createDocumentRecord,
  createId,
  type DocumentRecord,
  type DocumentVersion,
} from "@/lib/workspace/types";
import type { AiPart } from "@/lib/ai-export";
import type { MarkdownEditorActions, RevertPaste } from "@/components/workspace/markdown-editor";
import { parseWorkspaceBackupFile } from "@/lib/workspace/backup-validation";
import {
  downloadBlob,
  getDocumentHeadings,
  getDocumentStats,
  getUniqueAssetFileName,
  prepareStandaloneBodyHtml,
  getDocumentTitle,
  toFileName,
} from "@/lib/editor-utils";
import { convertLocalFile, converterCapabilities } from "@/lib/converters/registry";
import { ConverterError } from "@/lib/converters/error";
import type { ConversionResult, ConverterProgress } from "@/lib/converters/types";
import {
  assessShareLink,
  inspectShareFragment,
  readShareFragment,
  type ShareFragmentPreview,
} from "@/lib/share-state";
import { ServiceWorkerRegister } from "@/components/workspace/service-worker-register";
import { FolderPanel } from "@/components/workspace/folder-panel";
import { useLocalFiles } from "@/components/workspace/use-local-files";
import { slashMenuExtension } from "@/components/workspace/editor-slash-menu";
import { fixAllMarkdownIssues, formatMarkdownDocument, markdownLintExtension } from "@/components/workspace/editor-lint";
import { LintPanel } from "@/components/workspace/lint-panel";
import type { MarkdownIssue } from "@/lib/markdown-lint";
import type { DiffSource } from "@/components/workspace/diff-dialog";
import { findTableAt, type TableModel } from "@/lib/markdown-table";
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
import { pickVisiblePreview } from "@/lib/export/visible-preview";
import { isSafeImageAssetMimeType } from "@/lib/asset-mime";

const MarkdownEditor = dynamic(
  () => import("@/components/workspace/markdown-editor").then((module) => module.MarkdownEditor),
  { ssr: false, loading: () => <PanelLoading label="Loading editor" /> },
);
const TableEditorDialog = dynamic(
  () => import("@/components/workspace/table-editor-dialog").then((module) => module.TableEditorDialog),
  { ssr: false },
);
const DiffDialog = dynamic(
  () => import("@/components/workspace/diff-dialog").then((module) => module.DiffDialog),
  { ssr: false },
);
const PdfExportDialog = dynamic(
  () => import("@/components/workspace/pdf-export-dialog").then((module) => module.PdfExportDialog),
  { ssr: false },
);
const AiExportDialog = dynamic(
  () => import("@/components/workspace/ai-export-dialog").then((module) => module.AiExportDialog),
  { ssr: false },
);
const MarkdownPreview = dynamic(
  () => import("@/components/workspace/markdown-preview").then((module) => module.MarkdownPreview),
  { ssr: false, loading: () => <PanelLoading label="Loading preview" /> },
);

type SaveState = "saved" | "saving" | "error";
type MobilePane = "documents" | "editor" | "preview" | "outline";

const MOBILE_PANES: { id: MobilePane; label: string; icon: typeof FileText }[] = [
  { id: "documents", label: "Files", icon: FileText },
  { id: "editor", label: "Edit", icon: Pencil },
  { id: "preview", label: "Preview", icon: Eye },
  { id: "outline", label: "Outline", icon: BookOpen },
];
type ImportJob = {
  id: string;
  fileName: string;
  file: File;
  state: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress?: ConverterProgress;
  error?: string;
  /** Why it failed; decides whether Retry or the format guide is offered. */
  failure?: "unsupported" | "retryable" | "final";
};
type ShareLinkPreview = {
  url: string;
  length: number;
};
type ToastNotice = {
  message: string;
  tone?: ToastTone;
  actionLabel?: string;
  actionHref?: string;
  /** Runs when the action is pressed; the toast closes first. */
  onAction?: () => void;
  /** Auto-dismiss delay in milliseconds (default 6000). */
  duration?: number;
};

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const THEME_KEY = "markdown-lens:theme";
const SPLIT_KEY = "markdown-lens:split-ratio";
const FOCUS_KEY = "markdown-lens:focus";
const FONT_SIZE_KEY = "markdown-lens:font-size";
const WRAP_KEY = "markdown-lens:wrap";
const PDF_SETTINGS_KEY = "markdown-lens:pdf-settings";

type TableEditorState = { mode: "insert" | "edit"; from: number; to: number; table?: TableModel };
type DiffState = { leftId?: string; rightId?: string };
const EDITOR_FONT_SIZES = [13.5, 15, 17] as const;
const STAR_TOAST_DURATION = 12_000;
const STAR_AFTER_EXPORT_DELAY = 1_200;
const STAR_CONVERSION_MESSAGE = "Converted on your device, nothing uploaded. If Markdown Lens saved you time, a star helps others find it.";
const STAR_EXPORT_MESSAGE = "Nice, that's your third export. If Markdown Lens is useful, a star on GitHub helps others find it.";

const SUPPORT_EXPORT_MESSAGE = "Markdown Lens is free, private and ad-free, built by one developer. If it keeps saving you time, a coffee keeps it that way.";

function starNotice(message: string): ToastNotice {
  return { message, tone: "star", actionLabel: "Star on GitHub", actionHref: siteConfig.githubUrl, duration: STAR_TOAST_DURATION };
}

function supportNotice(): ToastNotice {
  return { message: SUPPORT_EXPORT_MESSAGE, tone: "support", actionLabel: "Buy me a coffee", actionHref: siteConfig.supportUrl, duration: STAR_TOAST_DURATION };
}

/** localStorage can throw on access (private mode, blocked site data). */
function starStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function markStarPromptResolved() {
  const storage = starStorage();
  if (storage) resolveStarPrompt(storage);
}

function markSupportPromptResolved() {
  const storage = starStorage();
  if (storage) resolveSupportPrompt(storage);
}

/** Stable per-notice key so a replaced toast remounts and restarts its countdown. */
const noticeKeys = new WeakMap<ToastNotice, number>();
let nextNoticeKey = 0;
function noticeKey(notice: ToastNotice) {
  let key = noticeKeys.get(notice);
  if (key === undefined) {
    nextNoticeKey += 1;
    key = nextNoticeKey;
    noticeKeys.set(notice, key);
  }
  return key;
}

function isApplePlatform() {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
  );
}

function commandModPrefix(apple = isApplePlatform()) {
  return apple ? "⌘" : "Ctrl+";
}

export function MarkdownLensApp() {
  const [theme, setTheme] = useState<Theme>("dark");
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [ready, setReady] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [documentSearch, setDocumentSearch] = useState("");
  const [renameTarget, setRenameTarget] = useState<DocumentRecord | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<DocumentRecord | null>(null);
  const [ocrTarget, setOcrTarget] = useState<{ file: File; message: string } | null>(null);
  const [showTrash, setShowTrash] = useState(false);
  const [documentsOpen, setDocumentsOpen] = useState(true);
  const [outlineOpen, setOutlineOpen] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [editorFontSize, setEditorFontSize] = useState<(typeof EDITOR_FONT_SIZES)[number]>(13.5);
  const [lineWrap, setLineWrap] = useState(true);
  const [versions, setVersions] = useState<readonly DocumentVersion[]>([]);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [tableEditor, setTableEditor] = useState<TableEditorState | null>(null);
  const [diffState, setDiffState] = useState<DiffState | null>(null);
  const [pdfDialogOpen, setPdfDialogOpen] = useState(false);
  const closeTableEditor = useCallback(() => setTableEditor(null), []);
  const closeDiff = useCallback(() => setDiffState(null), []);
  const closePdfDialog = useCallback(() => setPdfDialogOpen(false), []);
  const [lintIssues, setLintIssues] = useState<MarkdownIssue[]>([]);
  const [lintOpen, setLintOpen] = useState(false);
  const closeLint = useCallback(() => setLintOpen(false), []);
  const [activeHeadingIdState, setActiveHeadingId] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<MobilePane>("editor");
  const [splitRatio, setSplitRatio] = useState(50);
  const [cursorStore] = useState(createCursorStore);
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandSearch, setCommandSearch] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [formatGuideOpen, setFormatGuideOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [aiExportOpen, setAiExportOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [shareLink, setShareLink] = useState<ShareLinkPreview | null>(null);
  const [pendingShareFragment, setPendingShareFragment] = useState<ShareFragmentPreview | null>(null);
  const [pendingSharedMarkdown, setPendingSharedMarkdown] = useState<string | null>(null);
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const [applyServiceWorkerUpdate, setApplyServiceWorkerUpdate] = useState<(() => void) | null>(null);
  const [workspaceStorage, setWorkspaceStorage] = useState<WorkspaceStorageStatus>({
    mode: "persistent",
    message: null,
  });
  const [storageWarningDismissed, setStorageWarningDismissed] = useState(false);
  const [dismissedWarningIds, setDismissedWarningIds] = useState<ReadonlySet<string>>(() => new Set());
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [online, setOnline] = useState(true);
  const previewRef = useRef<HTMLDivElement>(null);
  const mobilePreviewRef = useRef<HTMLDivElement>(null);
  const centralRef = useRef<HTMLDivElement>(null);
  const exportToggleRef = useRef<HTMLButtonElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const abortControllers = useRef(new Map<string, AbortController>());
  const ocrResolution = useRef<((useOcr: boolean) => void) | null>(null);
  const editorActions = useRef<MarkdownEditorActions | null>(null);
  const openTableEditorRef = useRef<() => void>(() => undefined);
  /** A `?tool=` deep link waiting for the workspace to finish loading. */
  const pendingToolRef = useRef<EditorToolId | null>(null);
  const runEditorToolRef = useRef<(tool: EditorToolId) => void>(() => undefined);
  /** Export menu item to focus when the menu opens from a deep link. */
  const exportFocusRef = useRef<string | null>(null);
  const editorExtensions = useMemo(
    () => [
      slashMenuExtension({ onInsertTable: () => openTableEditorRef.current() }),
      markdownLintExtension({ onIssues: setLintIssues }),
    ],
    [],
  );
  const editorScrollRef = useRef<HTMLElement | null>(null);
  const previewScrollRef = useRef<HTMLElement | null>(null);
  const scrollHold = useRef(false);
  const [scrollSurfaceVersion, setScrollSurfaceVersion] = useState(0);
  const pasteImagesRef = useRef<(files: File[]) => Promise<string[]>>(async () => []);
  const handlePasteImages = useCallback((files: File[]) => pasteImagesRef.current(files), []);
  const handlePasteConverted = useCallback((revert: RevertPaste) => {
    setNotice({
      message: "Pasted as Markdown.",
      tone: "success",
      actionLabel: "Use plain text",
      onAction: () => {
        if (!revert()) setNotice({ message: "The pasted text has changed. Use Undo to go back.", tone: "info" });
      },
    });
  }, []);
  const persistActiveDraftRef = useRef<(() => Promise<DocumentRecord | null | undefined>) | null>(null);
  /** A copy just made to keep this tab's edits after a cross-tab conflict; the editor already shows its text. */
  const conflictCopyIdRef = useRef<string | null>(null);
  /** Latest editor text and active record, for handlers that outlive a render. */
  const latestDraftRef = useRef<{ markdown: string; activeDocument: DocumentRecord | undefined }>({
    markdown: "",
    activeDocument: undefined,
  });
  const importFilesRef = useRef<(files: File[]) => Promise<void>>(async () => undefined);
  const readyRef = useRef(false);
  const themeExplicit = useRef(false);
  const { active: fileDragActive, reset: resetFileDrag, dragProps } = useFileDrag();
  const deferredMarkdown = useDeferredValue(markdown);
  const [modPrefix, setModPrefix] = useState("Ctrl+");
  const [installedApp, setInstalledApp] = useState(false);
  const mermaidAutoRender = useMermaidAutoRender();
  const noticeToneRef = useRef<ToastTone | undefined>(undefined);
  const starTimers = useRef(new Set<number>());
  const closeNotice = useCallback(() => setNotice(null), []);

  useEffect(() => {
    noticeToneRef.current = notice ? notice.tone ?? "info" : undefined;
  }, [notice]);

  useEffect(() => {
    const timers = starTimers.current;
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, []);

  /**
   * Counts a successful export and, on the third one, follows the action's own
   * success toast with a one-time GitHub star invitation. Much later (tenth
   * export, star prompt already spent) it may show the one-time coffee toast.
   */
  const noteSuccessfulExport = useCallback(() => {
    const timer = window.setTimeout(() => {
      starTimers.current.delete(timer);
      const storage = starStorage();
      if (!storage) return;
      const eligible = noticeToneRef.current !== "error";
      if (recordExportAndShouldAsk(storage, { eligible })) setNotice(starNotice(STAR_EXPORT_MESSAGE));
      else if (shouldAskForSupport(storage, { eligible })) setNotice(supportNotice());
    }, STAR_AFTER_EXPORT_DELAY);
    starTimers.current.add(timer);
  }, []);
  useEffect(() => {
    setModPrefix(commandModPrefix());
    setInstalledApp(window.matchMedia("(display-mode: standalone)").matches);
  }, []);

  useEffect(() => {
    if (!exportOpen) return;
    const frame = window.requestAnimationFrame(() => {
      const items = Array.from(exportMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
      const wanted = exportFocusRef.current;
      exportFocusRef.current = null;
      (items.find((item) => wanted && item.textContent?.startsWith(wanted)) ?? items[0])?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [exportOpen]);

  useEffect(() => {
    if (!ready) return;
    const tool = pendingToolRef.current;
    if (!tool) return;
    pendingToolRef.current = null;
    // Wait a frame so the editor and panels have mounted.
    const frame = window.requestAnimationFrame(() => runEditorToolRef.current(tool));
    return () => window.cancelAnimationFrame(frame);
  }, [ready]);

  useEffect(() => {
    if (!exportOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (exportMenuRef.current?.contains(target) || exportToggleRef.current?.contains(target)) return;
      setExportOpen(false);
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [exportOpen]);

  const activeDocument = useMemo(
    () => documents.find((document) => document.id === activeId),
    [activeId, documents],
  );
  const activeDocumentId = activeDocument?.id;
  const activeAssetIds = activeDocument?.assetIds;
  const headings = useMemo(() => getDocumentHeadings(deferredMarkdown), [deferredMarkdown]);
  const stats = useMemo(() => getDocumentStats(markdown), [markdown]);
  const filteredDocuments = useMemo(() => {
    const query = documentSearch.trim().toLowerCase();
    return documents.filter((document) => {
      if (showTrash ? document.deletedAt === undefined : document.deletedAt !== undefined) return false;
      return !query || document.title.toLowerCase().includes(query) || document.markdown.toLowerCase().includes(query);
    });
  }, [documentSearch, documents, showTrash]);

  const persistActiveDraft = useCallback(async () => {
    if (!ready || !activeDocument || activeDocument.markdown === markdown) return activeDocument;
    setSaveState("saving");
    try {
      const inferredTitle = activeDocument.title === "Untitled document" ? getDocumentTitle(markdown) : activeDocument.title;
      const previousMarkdown = activeDocument.markdown;
      const saved = await saveDocument(
        { ...activeDocument, title: inferredTitle, markdown },
        { expectedUpdatedAt: activeDocument.updatedAt },
      );
      setDocuments((current) => current.map((document) => (document.id === saved.id ? saved : document)));
      if (previousMarkdown !== markdown) {
        setVersions(await recordDocumentVersion(saved.id, previousMarkdown, saved.updatedAt));
      }
      setSaveState("saved");
      return saved;
    } catch (error) {
      if (error instanceof DocumentConflictError) {
        // Another tab saved this document first. Keep both: theirs stays, ours becomes a copy.
        try {
          const copy = await copyDocument(activeDocument, {
            title: `${activeDocument.title} (edited in another tab)`,
            markdown,
          });
          conflictCopyIdRef.current = copy.id;
          setDocuments((current) => [
            copy,
            ...current.map((document) => (document.id === error.current.id ? error.current : document)),
          ]);
          setActiveId(copy.id);
          setSaveState("saved");
          setNotice({
            message: `“${activeDocument.title}” was also changed in another tab. Your edits here are kept in “${copy.title}”.`,
            tone: "info",
          });
          return copy;
        } catch {
          // Fall through to the generic save error.
        }
      }
      setSaveState("error");
      setNotice({ message: "This draft could not be saved. Export a workspace backup before leaving the page.", tone: "error" });
      return null;
    }
  }, [activeDocument, markdown, ready]);

  const updateMarkdown = useCallback((nextMarkdown: string) => {
    latestDraftRef.current = { ...latestDraftRef.current, markdown: nextMarkdown };
    setMarkdown(nextMarkdown);
    if (!activeDocument || activeDocument.title !== "Untitled document") return;
    const inferredTitle = getDocumentTitle(nextMarkdown);
    if (inferredTitle === activeDocument.title) return;
    setDocuments((current) => current.map((document) => (
      document.id === activeDocument.id ? { ...document, title: inferredTitle } : document
    )));
  }, [activeDocument]);

  useEffect(() => {
    persistActiveDraftRef.current = persistActiveDraft;
  }, [persistActiveDraft]);

  useEffect(() => {
    latestDraftRef.current = { markdown, activeDocument };
  }, [activeDocument, markdown]);

  // Another tab saved, trashed, added or deleted documents: reload them. The open
  // document follows the other tab only while it has no unsaved edits here; with
  // unsaved edits the old record stays as the save base, so the next autosave
  // reports a conflict instead of overwriting the other tab's text.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let queue: Promise<void> = Promise.resolve();
    const reload = async () => {
      const records = await listDocuments({ includeDeleted: true });
      if (cancelled) return;
      const { markdown: draft, activeDocument: local } = latestDraftRef.current;
      const dirty = local !== undefined && local.markdown !== draft;
      const stored = local ? records.find((record) => record.id === local.id) : undefined;
      if (local && dirty) {
        setDocuments(stored ? records.map((record) => (record.id === local.id ? local : record)) : [local, ...records]);
        return;
      }
      setDocuments(records);
      if (!local) return;
      if (stored && stored.deletedAt === undefined) {
        if (stored.markdown !== draft) setMarkdown(stored.markdown);
        return;
      }
      if (!stored) {
        const next = records.find((record) => record.deletedAt === undefined);
        setActiveId(next?.id ?? null);
        setMarkdown(next?.markdown ?? "");
      }
    };
    const unsubscribe = subscribeToWorkspaceChanges(() => {
      queue = queue.then(reload, reload);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [ready]);

  useEffect(() => {
    const unsubscribe = subscribeToWorkspaceStorage((status) => {
      setWorkspaceStorage(status);
      if (status.mode === "memory") setStorageWarningDismissed(false);
    });
    const storedRatio = Number(readLocalPreference(SPLIT_KEY));
    if (storedRatio >= 30 && storedRatio <= 70) setSplitRatio(storedRatio);
    setFocusMode(readLocalPreference(FOCUS_KEY) === "1");
    const storedFontSize = Number(readLocalPreference(FONT_SIZE_KEY));
    if (EDITOR_FONT_SIZES.includes(storedFontSize as (typeof EDITOR_FONT_SIZES)[number])) {
      setEditorFontSize(storedFontSize as (typeof EDITOR_FONT_SIZES)[number]);
    }
    setLineWrap(readLocalPreference(WRAP_KEY) !== "off");

    let cancelled = false;
    async function load() {
      await initializeWorkspace();
      if (cancelled) return;
      const records = await listDocuments({ includeDeleted: true });
      if (cancelled) return;
      try {
        const sharedFragment = inspectShareFragment(window.location.hash);
        setPendingShareFragment(sharedFragment);
      } catch (error) {
        setNotice({ message: error instanceof Error ? error.message : "The shared document could not be opened.", tone: "error" });
        clearShareFragment();
      }
      if (cancelled) return;
      const example = consumePendingExample();
      let openedRecords = records;
      if (example) {
        const document = createDocumentRecord({ title: example.title, markdown: example.markdown });
        await addDocument(document);
        if (cancelled) return;
        openedRecords = [document, ...records];
      }
      setDocuments(openedRecords);
      // Deep links from the home page: `?doc=<id>` opens a document, `?tool=<id>` runs an action.
      const params = new URLSearchParams(window.location.search);
      const requestedId = example ? null : params.get("doc");
      pendingToolRef.current = parseEditorTool(params.get("tool"));
      if (params.has("doc") || params.has("tool")) {
        window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
      }
      const first =
        openedRecords.find((record) => record.id === requestedId && record.deletedAt === undefined) ??
        openedRecords.find((record) => record.deletedAt === undefined);
      setActiveId(first?.id ?? null);
      setMarkdown(first?.markdown ?? "");
      readyRef.current = true;
      const files = consumePendingImports();
      setReady(true);
      if (files.length) void importFilesRef.current(files);
    }
    void load();
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    setOnline(navigator.onLine);
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    const handleInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("beforeinstallprompt", handleInstall);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("beforeinstallprompt", handleInstall);
    };
  }, []);

  useEffect(() => {
    const handleSharedFragment = () => {
      try {
        const sharedFragment = inspectShareFragment(window.location.hash);
        setPendingShareFragment(sharedFragment);
      } catch (error) {
        setNotice({ message: error instanceof Error ? error.message : "The shared document could not be opened.", tone: "error" });
        clearShareFragment();
      }
    };
    window.addEventListener("hashchange", handleSharedFragment);
    return () => window.removeEventListener("hashchange", handleSharedFragment);
  }, []);

  useEffect(() => {
    if (!activeDocument) return;
    if (conflictCopyIdRef.current === activeDocument.id) {
      // The copy holds a snapshot; keystrokes typed while it was saved are newer and autosave next.
      conflictCopyIdRef.current = null;
      return;
    }
    cursorStore.set({ line: 1, column: 1 });
    setMarkdown(activeDocument.markdown);
    // Selection owns the editor source; autosave updates must not reset it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDocumentId]);

  useEffect(() => {
    if (!activeDocumentId || !activeAssetIds) {
      setAssetUrls({});
      return;
    }
    let revoked: string[] = [];
    void getDocumentAssets(activeDocumentId, activeAssetIds).then((assets) => {
      const next: Record<string, string> = {};
      for (const asset of assets) {
        // Assets saved by older versions may carry scriptable types (SVG); never expose them.
        if (!isSafeImageAssetMimeType(asset.blob.type)) continue;
        const url = URL.createObjectURL(asset.blob);
        next[asset.name] = url;
        revoked.push(url);
      }
      setAssetUrls(next);
    });
    return () => {
      revoked.forEach((url) => URL.revokeObjectURL(url));
      revoked = [];
    };
  }, [activeAssetIds, activeDocumentId]);

  useEffect(() => {
    if (!activeDocumentId) {
      setVersions([]);
      return;
    }
    let cancelled = false;
    void listDocumentVersions(activeDocumentId).then((records) => {
      if (!cancelled) setVersions(records);
    });
    return () => {
      cancelled = true;
    };
  }, [activeDocumentId]);

  useEffect(() => {
    if (!ready || !activeDocument) return;
    if (activeDocument.markdown === markdown) {
      // The edit was undone, or the document changed, before the pending save
      // ran: its timer was cleared, so clear the status it set too.
      setSaveState((state) => (state === "saving" ? "saved" : state));
      return;
    }
    setSaveState("saving");
    const timeout = window.setTimeout(() => void persistActiveDraft(), 400);
    return () => window.clearTimeout(timeout);
  }, [activeDocument, markdown, persistActiveDraft, ready]);

  useEffect(() => {
    if (!ready) return;
    const flushDraft = () => void persistActiveDraftRef.current?.();
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") flushDraft();
    };
    window.addEventListener("pagehide", flushDraft);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flushDraft);
      document.removeEventListener("visibilitychange", flushWhenHidden);
      flushDraft();
    };
  }, [ready]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const stored = readLocalPreference(THEME_KEY);
    const apply = (next: Theme) => {
      setTheme(next);
      applyTheme(next);
    };
    if (stored === "light" || stored === "dark") {
      themeExplicit.current = true;
      apply(stored);
      return;
    }
    themeExplicit.current = false;
    const followSystem = () => {
      if (themeExplicit.current) return;
      apply(media.matches ? "dark" : "light");
    };
    followSystem();
    media.addEventListener("change", followSystem);
    return () => media.removeEventListener("change", followSystem);
  }, []);

  useEffect(() => {
    const handleKeyboard = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        setCommandOpen(true);
      } else if (key === "o") {
        event.preventDefault();
        openFilePicker();
      } else if (key === "n") {
        event.preventDefault();
        void createNewDocument();
      } else if (key === "s") {
        event.preventDefault();
        if (event.shiftKey && localFiles.supported) void localFiles.save({ forceSaveAs: true });
        else void saveDocumentToDisk();
      }
    };
    window.addEventListener("keydown", handleKeyboard);
    return () => window.removeEventListener("keydown", handleKeyboard);
  });

  useEffect(() => {
    const editor = editorScrollRef.current;
    const preview = previewScrollRef.current;
    if (!editor || !preview) return;
    let lock: "editor" | "preview" | null = null;
    let timer = 0;
    const arm = (source: "editor" | "preview") => {
      lock = source;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        lock = null;
      }, 90);
    };
    const onEditorScroll = () => {
      if (scrollHold.current || lock === "preview") return;
      arm("editor");
      preview.scrollTop = pairedScrollOffset(editor, preview);
    };
    const updateHeading = () => {
      const viewportTop = preview.getBoundingClientRect().top + 80;
      const entries = [...preview.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]")].map((heading) => ({
        id: heading.id,
        top: heading.getBoundingClientRect().top,
      }));
      const nextHeading = activeHeadingId(entries, viewportTop);
      setActiveHeadingId((current) => (current === nextHeading ? current : nextHeading));
    };
    const onPreviewScroll = () => {
      updateHeading();
      if (scrollHold.current || lock === "editor") return;
      arm("preview");
      editor.scrollTop = pairedScrollOffset(preview, editor);
    };
    editor.addEventListener("scroll", onEditorScroll, { passive: true });
    preview.addEventListener("scroll", onPreviewScroll, { passive: true });
    updateHeading();
    return () => {
      window.clearTimeout(timer);
      editor.removeEventListener("scroll", onEditorScroll);
      preview.removeEventListener("scroll", onPreviewScroll);
    };
  }, [deferredMarkdown, scrollSurfaceVersion]);

  const refreshDocuments = useCallback(async () => {
    setDocuments(await listDocuments({ includeDeleted: true }));
  }, []);

  const showLocalDocument = useCallback(async (document: DocumentRecord, isNew: boolean) => {
    if (isNew) {
      await addDocument(document);
      setDocuments((current) => [document, ...current]);
    } else if (document.deletedAt !== undefined) {
      await restoreDocument(document.id);
      await refreshDocuments();
    } else {
      setDocuments((current) => current.map((item) => (item.id === document.id ? document : item)));
    }
    setShowTrash(false);
    setActiveId(document.id);
    setMarkdown(document.markdown);
    setMobilePane("editor");
  }, [refreshDocuments]);

  const localFiles = useLocalFiles({
    ready,
    documents,
    activeDocumentId,
    markdown,
    persistActiveDraft,
    showDocument: showLocalDocument,
    replaceActiveMarkdown: setMarkdown,
    notify: setNotice,
  });

  const createNewDocument = useCallback(async () => {
    if (!readyRef.current) return;
    if (!(await persistActiveDraft()) && activeDocument) return;
    const document = createDocumentRecord();
    await addDocument(document);
    setDocuments((current) => [document, ...current]);
    setActiveId(document.id);
    setMarkdown("");
    setMobilePane("editor");
    window.setTimeout(() => editorActions.current?.focus(), 0);
  }, [activeDocument, persistActiveDraft]);

  const selectDocument = useCallback(async (document: DocumentRecord) => {
    if (document.id === activeId) return;
    if (!(await persistActiveDraft()) && activeDocument) return;
    setActiveId(document.id);
    setMarkdown(document.markdown);
    setMobilePane("editor");
  }, [activeDocument, activeId, persistActiveDraft]);

  const renameDocument = useCallback((document: DocumentRecord) => {
    setRenameTarget(document);
    setRenameValue(document.title);
  }, []);

  const submitRename = useCallback(async () => {
    const document = renameTarget;
    const title = renameValue.trim();
    if (!document || !title || title === document.title) {
      setRenameTarget(null);
      return;
    }
    const current = document.id === activeId ? await persistActiveDraft() : document;
    if (!current) return;
    const saved = await saveDocument({ ...current, title });
    setDocuments((current) => current.map((item) => (item.id === document.id ? saved : item)));
    setRenameTarget(null);
  }, [activeId, persistActiveDraft, renameTarget, renameValue]);

  const removeDocument = useCallback(
    async (document: DocumentRecord) => {
      if (document.id === activeId && !(await persistActiveDraft())) return;
      await moveDocumentToTrash(document.id);
      if (activeId === document.id) {
        const next = documents.find((item) => item.id !== document.id && item.deletedAt === undefined);
        setActiveId(next?.id ?? null);
        setMarkdown(next?.markdown ?? "");
      }
      await refreshDocuments();
      setNotice({ message: `“${document.title}” moved to Trash.`, tone: "info" });
    },
    [activeId, documents, persistActiveDraft, refreshDocuments],
  );

  const restoreFromTrash = useCallback(async (document: DocumentRecord) => {
    await restoreDocument(document.id);
    await refreshDocuments();
    setNotice({ message: `“${document.title}” restored.`, tone: "success" });
  }, [refreshDocuments]);

  const deleteForever = useCallback((document: DocumentRecord) => {
    setDeleteTarget(document);
  }, []);

  const confirmDeleteForever = useCallback(async () => {
    if (!deleteTarget) return;
    await permanentlyDeleteDocument(deleteTarget.id);
    await localFiles.forgetDocument(deleteTarget.id);
    await refreshDocuments();
    setDeleteTarget(null);
  }, [deleteTarget, localFiles, refreshDocuments]);

  const duplicate = useCallback(async (document: DocumentRecord) => {
    const current = document.id === activeId ? await persistActiveDraft() : document;
    if (!current) return;
    const copy = await duplicateDocument(current);
    setDocuments((current) => [copy, ...current]);
    setActiveId(copy.id);
  }, [activeId, persistActiveDraft]);

  const importFiles = useCallback(async (files: File[]) => {
    if (!readyRef.current) {
      addPendingImports(files);
      return;
    }
    for (const file of files) {
      const id = createId();
      const controller = new AbortController();
      abortControllers.current.set(id, controller);
      setJobs((current) => [...current, { id, fileName: file.name, file, state: "queued" }]);
      try {
        if (controller.signal.aborted) throw new ConverterError("cancelled", "Conversion was cancelled.");
        const askForOcr = (message: string) => new Promise<boolean>((resolve) => {
          if (controller.signal.aborted) {
            resolve(false);
            return;
          }
          const onAbort = () => {
            ocrResolution.current = null;
            setOcrTarget(null);
            resolve(false);
          };
          controller.signal.addEventListener("abort", onAbort, { once: true });
          ocrResolution.current = (value) => {
            controller.signal.removeEventListener("abort", onAbort);
            resolve(value);
          };
          setOcrTarget({ file, message });
        });
        const isImage = file.type.startsWith("image/");
        const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
        // PDFs are read first; the converter asks for OCR only if it finds scanned pages.
        let useOcr: boolean | undefined = isImage
          ? await askForOcr(`Run English OCR on “${file.name}”? The image stays in this browser and is not uploaded.`)
          : isPdf ? undefined : false;
        if (controller.signal.aborted) throw new ConverterError("cancelled", "Conversion was cancelled.");
        setJobs((current) => current.map((job) => (job.id === id ? { ...job, state: "running" } : job)));
        const convert = () => convertLocalFile(
          file,
          { ocr: useOcr, tableMode: "html-fallback" },
          {
            signal: controller.signal,
            onProgress(progress) {
              setJobs((current) => current.map((job) => (job.id === id ? { ...job, progress } : job)));
            },
          },
        );
        let result: ConversionResult;
        try {
          result = await convert();
        } catch (error) {
          if (!(error instanceof ConverterError && error.code === "ocr-required")) throw error;
          setJobs((current) => current.map((job) => (job.id === id ? { ...job, state: "queued", progress: undefined } : job)));
          useOcr = await askForOcr(
            `${error.message} Run English OCR on “${file.name}”? The PDF stays in this browser and is not uploaded. OCR takes a few seconds per page.`,
          );
          if (controller.signal.aborted) throw new ConverterError("cancelled", "Conversion was cancelled.");
          setJobs((current) => current.map((job) => (job.id === id ? { ...job, state: "running" } : job)));
          result = await convert();
        }
        const results = result.children?.length ? result.children : [result];
        let lastDocument: DocumentRecord | null = null;
        for (const converted of results) lastDocument = await persistConversion(converted);
        await refreshDocuments();
        if (lastDocument) {
          setActiveId(lastDocument.id);
          setMarkdown(lastDocument.markdown);
          setMobilePane("preview");
        }
        setJobs((current) => current.map((job) => (job.id === id ? { ...job, state: "completed" } : job)));
        const storage = starStorage();
        if (storage) {
          const warned = results.some((converted) => converted.warnings.length > 0);
          if (recordConversionAndShouldAsk(storage, { eligible: !warned && noticeToneRef.current !== "error" })) {
            setNotice(starNotice(STAR_CONVERSION_MESSAGE));
          }
        }
      } catch (error) {
        const cancelled = error instanceof ConverterError && error.code === "cancelled";
        setJobs((current) =>
          current.map((job) =>
            job.id === id
              ? {
                  ...job,
                  state: cancelled ? "cancelled" : "failed",
                  error: error instanceof Error ? error.message : "Conversion failed.",
                  failure: importFailureKind(error),
                }
              : job,
          ),
        );
        if (!cancelled) {
          // The job list sits in the Documents panel, which may be closed or off screen on mobile.
          const reason = error instanceof Error ? error.message : "Conversion failed.";
          setNotice({ message: reason.includes(file.name) ? reason : `Couldn’t open “${file.name}”. ${reason}`, tone: "error" });
        }
      } finally {
        abortControllers.current.delete(id);
      }
    }
  }, [refreshDocuments]);

  importFilesRef.current = importFiles;

  async function persistConversion(result: ConversionResult) {
    const duration = Number(result.statistics.durationMs ?? 0);
    const completedAt = Date.now();
    const document = createDocumentRecord({
      title: result.title,
      markdown: result.markdown,
      source: result.source,
      conversion: {
        converterId: result.converterId,
        startedAt: completedAt - duration,
        completedAt,
        warnings: result.warnings,
        omitted: result.omitted,
        statistics: result.statistics,
        usedOcr: result.usedOcr,
      },
    });
    const assets = result.assets.map((asset) => ({ ...asset, id: createId(), documentId: document.id }));
    document.assetIds = assets.map((asset) => asset.id);
    await addDocumentWithAssets(document, assets);
    return document;
  }

  function downloadMarkdown() {
    if (!markdown.trim()) return false;
    downloadBlob(new Blob([markdown], { type: "text/markdown;charset=utf-8" }), `${toFileName(activeDocument?.title ?? getDocumentTitle(markdown))}.md`);
    return true;
  }

  function downloadMarkdownExport() {
    if (downloadMarkdown()) noteSuccessfulExport();
  }

  async function saveAndDownload() {
    const saved = await persistActiveDraft();
    if (!saved) return;
    if (markdown.trim()) downloadMarkdown();
    setNotice({ message: markdown.trim() ? "Saved on this device. Downloaded a copy." : "Saved on this device.", tone: "success" });
    if (markdown.trim()) noteSuccessfulExport();
  }

  /** Cmd/Ctrl+S: write to the linked file where the browser allows it, otherwise download a copy. */
  async function saveDocumentToDisk() {
    if (!localFiles.supported) {
      await saveAndDownload();
      return;
    }
    if (await localFiles.save()) noteSuccessfulExport();
  }

  async function pasteImages(files: File[]) {
    if (!activeDocument || !files.length) return [];
    const usedNames = new Set(Object.keys(assetUrls).map((name) => name.toLowerCase()));
    const assets = files.map((file) => ({
      id: createId(),
      documentId: activeDocument.id,
      name: getUniqueAssetFileName(file.name || "pasted-image.png", usedNames),
      mimeType: file.type || "image/png",
      blob: file,
    }));
    const inferredTitle = activeDocument.title === "Untitled document" ? getDocumentTitle(markdown) : activeDocument.title;
    const saved = await saveDocument({
      ...activeDocument,
      title: inferredTitle,
      markdown,
      assetIds: [...activeDocument.assetIds, ...assets.map((asset) => asset.id)],
    });
    await putAssets(assets);
    setDocuments((current) => current.map((document) => (document.id === saved.id ? saved : document)));
    setSaveState("saved");
    return assets.map((asset) => `![Pasted image](assets/${asset.name})`);
  }
  pasteImagesRef.current = pasteImages;

  function bindScrollSurface(kind: "editor" | "preview", element: HTMLElement) {
    const ref = kind === "editor" ? editorScrollRef : previewScrollRef;
    if (ref.current === element) return;
    ref.current = element;
    setScrollSurfaceVersion((version) => version + 1);
  }

  function registerEditor(actions: MarkdownEditorActions) {
    editorActions.current = actions;
    const element = actions.scrollElement();
    if (element.clientHeight > 0) bindScrollSurface("editor", element);
  }

  function leaveFocus() {
    setFocusMode(false);
    removeLocalPreference(FOCUS_KEY);
  }

  function toggleFocus() {
    setFocusMode((current) => {
      const next = !current;
      if (next) writeLocalPreference(FOCUS_KEY, "1");
      else removeLocalPreference(FOCUS_KEY);
      return next;
    });
  }

  function updateEditorFontSize(direction: -1 | 1) {
    setEditorFontSize((current) => {
      const index = EDITOR_FONT_SIZES.indexOf(current);
      const next = EDITOR_FONT_SIZES[Math.min(EDITOR_FONT_SIZES.length - 1, Math.max(0, index + direction))] ?? current;
      writeLocalPreference(FONT_SIZE_KEY, String(next));
      return next;
    });
  }

  function toggleLineWrap() {
    setLineWrap((current) => {
      const next = !current;
      if (next) removeLocalPreference(WRAP_KEY);
      else writeLocalPreference(WRAP_KEY, "off");
      return next;
    });
  }

  async function restoreVersion(version: DocumentVersion) {
    if (!activeDocument) return;
    setVersions(await recordDocumentVersion(activeDocument.id, markdown, Date.now(), { force: true }));
    setMarkdown(version.markdown);
    setVersionsOpen(false);
    setNotice({ message: "Restored a local version. The current draft was kept in the version list.", tone: "success" });
  }

  function visiblePreview() {
    return pickVisiblePreview(previewRef.current, mobilePreviewRef.current);
  }

  async function exportHtml() {
    const preview = visiblePreview();
    if (!preview) return;
    const html = buildStandaloneHtmlDocument({
      title: activeDocument?.title ?? getDocumentTitle(markdown),
      bodyHtml: await prepareStandaloneBodyHtml(preview),
    });
    downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), `${toFileName(activeDocument?.title ?? "document")}.html`);
    noteSuccessfulExport();
  }

  async function copyMarkdown() {
    await navigator.clipboard.writeText(markdown);
    setNotice({ message: "Markdown copied.", tone: "success" });
    noteSuccessfulExport();
  }

  const closeAiExport = useCallback(() => setAiExportOpen(false), []);
  /** The open document's unsaved text stands in for its stored copy. */
  const aiExportSources = useMemo(
    () =>
      aiExportOpen
        ? documents
            .filter((document) => document.deletedAt === undefined)
            .map(({ id, title, markdown: stored }) => ({ id, title, markdown: id === activeId ? markdown : stored }))
        : [],
    [activeId, aiExportOpen, documents, markdown],
  );

  async function copyForAi(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return false;
    }
    noteSuccessfulExport();
    return true;
  }

  async function downloadForAi(parts: readonly AiPart[]) {
    if (parts.length === 1) {
      downloadBlob(new Blob([parts[0].text], { type: "text/markdown;charset=utf-8" }), `${toFileName(parts[0].documentTitle)}-for-ai.md`);
    } else {
      const { zipSync, strToU8 } = await import("fflate");
      const width = String(parts.length).length;
      const files = Object.fromEntries(
        parts.map((part, index) => [`${String(index + 1).padStart(width, "0")}-${toFileName(part.documentTitle)}.md`, strToU8(part.text)]),
      );
      downloadBlob(new Blob([zipSync(files) as BlobPart], { type: "application/zip" }), `markdown-for-ai-${new Date().toISOString().slice(0, 10)}.zip`);
    }
    setAiExportOpen(false);
    setNotice({ message: parts.length === 1 ? "Downloaded the text for AI." : `Downloaded ${parts.length} parts.`, tone: "success" });
    noteSuccessfulExport();
  }

  /** Opens the table editor on the table under the cursor, or to insert a new one there. */
  function openTableEditor() {
    const actions = editorActions.current;
    if (!actions) return;
    const view = actions.view();
    const selection = view.state.selection.main;
    const range = findTableAt(view.state.doc.toString(), selection.head);
    setTableEditor(range
      ? { mode: "edit", from: range.from, to: range.to, table: range.table }
      : { mode: "insert", from: selection.from, to: selection.to });
  }
  openTableEditorRef.current = openTableEditor;

  function formatDocument() {
    const view = editorActions.current?.view();
    if (!view) return;
    const changed = formatMarkdownDocument(view);
    setNotice({ message: changed ? "Document formatted. Undo restores the previous text." : "Already formatted.", tone: changed ? "success" : "info" });
  }

  function fixAllIssues() {
    const view = editorActions.current?.view();
    if (!view) return;
    const fixed = fixAllMarkdownIssues(view);
    setNotice({ message: fixed ? `Fixed ${fixed} issue${fixed === 1 ? "" : "s"}. Undo restores the previous text.` : "Nothing to fix automatically.", tone: fixed ? "success" : "info" });
  }

  function revealIssue(issue: MarkdownIssue) {
    const view = editorActions.current?.view();
    setLintOpen(false);
    setMobilePane("editor");
    if (!view) return;
    const end = Math.min(issue.to, view.state.doc.length);
    view.dispatch({ selection: { anchor: Math.min(issue.from, end), head: end }, scrollIntoView: true });
    view.focus();
  }

  function applyTable(tableMarkdown: string) {
    const state = tableEditor;
    const actions = editorActions.current;
    setTableEditor(null);
    if (!state || !actions) return;
    const doc = actions.view().state.doc.toString();
    if (state.mode === "edit") {
      const current = findTableAt(doc, state.from);
      if (!current || current.from !== state.from) {
        setNotice({ message: "The table moved while you were editing. Nothing was replaced.", tone: "error" });
        return;
      }
      actions.replaceRange(current.from, current.to, tableMarkdown);
      return;
    }
    const before = doc.slice(0, state.from);
    const after = doc.slice(state.to);
    const prefix = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
    const suffix = !after ? "\n" : after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
    actions.replaceRange(state.from, state.to, `${prefix}${tableMarkdown}${suffix}`);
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
      noteSuccessfulExport();
    } catch {
      setNotice({ message: "The Word document could not be created.", tone: "error" });
    }
  }

  async function printPdf(settings: PdfSettings) {
    setPdfDialogOpen(false);
    writeLocalPreference(PDF_SETTINGS_KEY, JSON.stringify(settings));
    const preview = visiblePreview();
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
      noteSuccessfulExport();
    } catch {
      setNotice({ message: "The print dialog could not be opened.", tone: "error" });
    }
  }

  function copyAsRichText() {
    const preview = visiblePreview();
    if (!preview) return;
    copyRichText(preview, markdown).then(() => {
      setNotice({ message: "Copied as rich text. Paste into Docs, Gmail, Notion or Word.", tone: "success" });
      noteSuccessfulExport();
    }, () => {
      setNotice({ message: "Rich text could not be copied. Check browser clipboard permissions.", tone: "error" });
    });
  }

  function prepareShareLink() {
    const assessment = assessShareLink(markdown);
    setExportOpen(false);
    if (!assessment.ok) {
      downloadMarkdown();
      setNotice({ message: "This document is too large for a share link. Downloaded a Markdown file instead.", tone: "info" });
      return;
    }
    const url = `${location.origin}${location.pathname}${assessment.fragment}`;
    setShareLink({ url, length: url.length });
  }

  async function copyShareLink() {
    if (!shareLink) return;
    try {
      await navigator.clipboard.writeText(shareLink.url);
      setShareLink(null);
      setNotice({ message: "Share link copied. Anyone with the URL can read this document.", tone: "success" });
      noteSuccessfulExport();
    } catch {
      setNotice({ message: "The share link could not be copied. Check browser clipboard permissions.", tone: "error" });
    }
  }

  // A share link arrived: decode it (bounded, text only, nothing rendered) so one
  // dialog can show what it is. It becomes a document only if the user opens it.
  useEffect(() => {
    if (pendingShareFragment === null) return;
    setShareLink(null);
    try {
      const sharedMarkdown = readShareFragment(pendingShareFragment.fragment);
      if (sharedMarkdown === null) throw new Error("This Markdown Lens share link is malformed.");
      setPendingSharedMarkdown(sharedMarkdown);
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : "The shared document could not be opened.", tone: "error" });
      clearShareFragment();
    }
    setPendingShareFragment(null);
  }, [pendingShareFragment]);

  async function openSharedDocument() {
    if (pendingSharedMarkdown === null) return;
    try {
      if (!(await persistActiveDraft()) && activeDocument) return;
      const shared = createDocumentRecord({
        title: getDocumentTitle(pendingSharedMarkdown),
        markdown: pendingSharedMarkdown,
      });
      await addDocument(shared);
      setDocuments((current) => [shared, ...current]);
      setActiveId(shared.id);
      setMarkdown(shared.markdown);
      setMobilePane("editor");
      setPendingSharedMarkdown(null);
      clearShareFragment();
      setNotice({ message: "Shared document opened as a new local document.", tone: "success" });
    } catch {
      setNotice({ message: "The shared document could not be saved locally.", tone: "error" });
    }
  }

  function dismissSharedDocument() {
    setPendingSharedMarkdown(null);
    clearShareFragment();
  }

  async function downloadWorkspaceBackup() {
    if (!(await persistActiveDraft()) && activeDocument) return;
    const backup = await exportWorkspace();
    downloadBlob(
      new Blob([JSON.stringify(backup)], { type: "application/json" }),
      `markdown-lens-workspace-${new Date().toISOString().slice(0, 10)}.markdownlens.json`,
    );
  }

  /** Every document as a .md file in one ZIP, each with its images in assets/<document>/. */
  async function exportAllDocuments() {
    if (!(await persistActiveDraft()) && activeDocument) return;
    const records = await listDocuments();
    if (!records.length) {
      setNotice({ message: "There are no documents to export yet.", tone: "info" });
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
    setNotice({ message: `Exported ${records.length} document${records.length === 1 ? "" : "s"} as Markdown.`, tone: "success" });
    noteSuccessfulExport();
  }

  /** Saves batch conversions as workspace documents, keeping the open document open. */
  async function addBatchToWorkspace(results: ConversionResult[]) {
    for (const result of results) await persistConversion(result);
    await refreshDocuments();
    setNotice({ message: `Added ${results.length} converted document${results.length === 1 ? "" : "s"} to Documents.`, tone: "success" });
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
      const fileName = getUniqueAssetFileName(asset.name, usedAssetNames);
      entries[`assets/${fileName}`] = new Uint8Array(await asset.blob.arrayBuffer());
    }
    downloadBlob(
      new Blob([zipSync(entries)], { type: "application/zip" }),
      `${toFileName(activeDocument.title)}-bundle.zip`,
    );
    noteSuccessfulExport();
  }

  async function restoreWorkspace(file: File) {
    try {
      const backup = await parseWorkspaceBackupFile(file);
      await importWorkspace(backup);
      await refreshDocuments();
      setNotice({ message: "Workspace backup restored locally.", tone: "success" });
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : "The workspace backup could not be restored.", tone: "error" });
    }
  }

  function beginResize(event: React.PointerEvent<HTMLButtonElement>) {
    event.currentTarget.setPointerCapture(event.pointerId);
    const update = (clientX: number) => {
      const bounds = centralRef.current?.getBoundingClientRect();
      if (!bounds) return;
      const ratio = Math.min(70, Math.max(30, ((clientX - bounds.left) / bounds.width) * 100));
      updateSplitRatio(ratio);
    };
    const handleMove = (moveEvent: PointerEvent) => update(moveEvent.clientX);
    const handleUp = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  }

  function updateSplitRatio(ratio: number) {
    setSplitRatio(ratio);
    writeLocalPreference(SPLIT_KEY, String(ratio));
  }

  function resetSplitRatio() {
    setSplitRatio(50);
    removeLocalPreference(SPLIT_KEY);
  }

  function toggleTheme() {
    themeExplicit.current = true;
    const next = theme === "dark" ? "light" : "dark";
    writeLocalPreference(THEME_KEY, next);
    setTheme(next);
    applyTheme(next);
  }

  function navigateToHeading(id: string) {
    const target = visiblePreview()?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (!target) return;
    const line = headings.find((heading) => heading.id === id)?.line;
    scrollHold.current = true;
    window.setTimeout(() => {
      scrollHold.current = false;
    }, 450);
    if (line) editorActions.current?.revealLine(line);
    setActiveHeadingId(id);
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function handlePreviewClick(event: React.MouseEvent<HTMLElement>) {
    const target = event.target;
    if (!(target instanceof Element) || target.closest("a, button")) return;
    const heading = target.closest<HTMLElement>("h1, h2, h3, h4, h5, h6");
    if (!heading?.id) return;
    const line = headings.find((item) => item.id === heading.id)?.line;
    if (!line) return;
    editorActions.current?.moveCursorToLine(line);
    setActiveHeadingId(heading.id);
  }

  function handleWorkspacePaste(event: React.ClipboardEvent<HTMLElement>) {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (editorActions.current?.pasteFormatted(event.clipboardData)) {
      event.preventDefault();
      return;
    }
    const files = clipboardImageFiles(event.clipboardData);
    const text = event.clipboardData.getData("text/plain");
    if (!files.length && !text) return;
    event.preventDefault();
    if (files.length) {
      void pasteImages(files).then((snippets) => {
        if (snippets.length) editorActions.current?.insertText(`${snippets.join("\n")}\n`);
      });
      return;
    }
    editorActions.current?.insertText(text);
  }

  const shareAssessment = useMemo(
    () => (exportOpen || commandOpen ? assessShareLink(markdown) : null),
    [commandOpen, exportOpen, markdown],
  );
  const shareLinkTooLarge = shareAssessment?.ok === false;

  function compareDocuments() {
    const other = documents.find((document) => document.id !== activeId && document.deletedAt === undefined);
    setDiffState({ leftId: "current", rightId: other ? `doc:${other.id}` : undefined });
  }

  function openExportMenuAt(label: string) {
    exportFocusRef.current = label;
    setExportOpen(true);
  }

  /**
   * Runs a home-page tool deep link. Actions that need a fresh user gesture
   * (file pickers, downloads, clipboard) open the menu or palette entry that
   * runs them instead, one keypress away.
   */
  function runEditorTool(tool: EditorToolId) {
    switch (tool) {
      case "new": void createNewDocument(); break;
      case "table": openTableEditor(); break;
      case "find": editorActions.current?.openSearch(); break;
      case "outline": leaveFocus(); setOutlineOpen(true); break;
      case "documents": leaveFocus(); setDocumentsOpen(true); break;
      case "lint": setLintOpen(true); break;
      case "compare": compareDocuments(); break;
      case "versions": setVersionsOpen(true); break;
      case "export-pdf": setPdfDialogOpen(true); break;
      case "prepare-ai": setAiExportOpen(true); break;
      case "export-word": openExportMenuAt("Export Word"); break;
      case "export-html": openExportMenuAt("Export HTML"); break;
      case "copy-rich-text": openExportMenuAt("Copy as rich text"); break;
      case "share-link": openExportMenuAt("Create share link"); break;
      case "backup": openExportMenuAt("Export workspace backup"); break;
      case "export-all": openExportMenuAt("Export all as Markdown (.zip)"); break;
      case "batch": setBatchOpen(true); break;
      case "open-folder":
        if (localFiles.supported) {
          setCommandSearch("Open folder");
          setCommandOpen(true);
        } else {
          setNotice({ message: "Opening a folder needs Chrome or Edge on a computer. You can still open single files.", tone: "info" });
        }
        break;
    }
  }
  runEditorToolRef.current = runEditorTool;

  /** Opens the file picker, optionally limited to some formats; the next plain open shows every format again. */
  function openFilePicker(accept = WORKSPACE_IMPORT_ACCEPT) {
    const input = fileInputRef.current;
    if (!input) return;
    input.accept = accept;
    input.click();
  }

  /** Runs a tool picked in the Tools dialog. This is a real click, so pickers, downloads and the clipboard work directly. */
  function runToolFromMenu(tool: Tool) {
    setToolsOpen(false);
    if (tool.kind === "import") {
      openFilePicker(tool.accept);
      return;
    }
    if (tool.kind === "page") {
      window.open(tool.href, "_blank", "noopener,noreferrer");
      return;
    }
    switch (tool.tool) {
      case "export-word": void exportDocx(); return;
      case "export-html": void exportHtml(); return;
      case "copy-rich-text": copyAsRichText(); return;
      case "share-link": prepareShareLink(); return;
      case "backup": void downloadWorkspaceBackup(); return;
      case "export-all": void exportAllDocuments(); return;
      case "open-folder":
        if (localFiles.supported) void localFiles.openFolder();
        else runEditorTool("open-folder");
        return;
      default: runEditorTool(tool.tool);
    }
  }

  const commands: Array<{ label: string; hint?: string; keywords?: string; action: () => void }> = [
      { label: "Show all tools", keywords: "help features", action: () => setToolsOpen(true) },
      // Browsers keep Ctrl/⌘ N for a new window; only the installed app receives it.
      { label: "New document", hint: installedApp ? `${modPrefix}N` : undefined, keywords: "create blank write", action: () => void createNewDocument() },
      { label: "Open or convert", hint: `${modPrefix}O`, keywords: "import upload file pdf word docx powerpoint pptx excel xlsx html epub csv json xml image ocr zip", action: () => openFilePicker() },
      { label: "Try a sample PDF", keywords: "demo example", action: () => void importFiles([createSamplePdfFile()]) },
      { label: "Find and replace", hint: `${modPrefix}F`, keywords: "search regex", action: () => editorActions.current?.openSearch() },
      { label: focusMode ? "Leave focus layout" : "Focus layout", action: toggleFocus },
      { label: "Show Documents", action: () => { leaveFocus(); setDocumentsOpen(true); } },
      { label: "Show Outline", action: () => { leaveFocus(); setOutlineOpen(true); } },
      { label: "Reset editor and preview split", action: resetSplitRatio },
      { label: "Show local versions", keywords: "history undo restore snapshot", action: () => setVersionsOpen(true) },
      { label: "Compare with a version", action: () => setDiffState({ leftId: versions[0] ? `version:${versions[0].id}` : undefined, rightId: "current" }) },
      { label: "Compare documents", keywords: "diff", action: compareDocuments },
      { label: mermaidAutoRender ? "Stop rendering diagrams automatically" : "Render diagrams automatically", keywords: "mermaid diagram chart", action: () => setMermaidAutoRender(!mermaidAutoRender) },
      { label: "Insert or edit table", action: openTableEditor },
      { label: "Format document", keywords: "prettier tidy clean", action: formatDocument },
      { label: "Fix all Markdown issues", keywords: "lint", action: fixAllIssues },
      { label: "Show Markdown issues", keywords: "lint problems errors", action: () => setLintOpen(true) },
      { label: "Export Word (.docx)", keywords: "download docx", action: () => void exportDocx() },
      { label: "Print / save as PDF", keywords: "export download", action: () => setPdfDialogOpen(true) },
      { label: "Prepare for AI", keywords: "llm tokens chatgpt claude gemini prompt context chunk split combine", action: () => setAiExportOpen(true) },
      { label: "Copy as rich text", keywords: "clipboard google docs gmail notion paste", action: copyAsRichText },
      ...(localFiles.supported ? [
        { label: "Open file from disk", action: () => void localFiles.openFiles() },
        { label: "Open folder", action: () => void localFiles.openFolder() },
        { label: localFiles.activeLink ? `Save to ${localFiles.activeLink.name}` : "Save to disk", hint: `${modPrefix}S`, action: () => void saveDocumentToDisk() },
        { label: "Save as…", hint: `${modPrefix}⇧S`, action: () => void localFiles.save({ forceSaveAs: true }) },
        ...(localFiles.activeLink && activeDocument ? [{ label: `Disconnect from ${localFiles.activeLink.name}`, action: () => void localFiles.detachDocument(activeDocument.id) }] : []),
        { label: "Download a copy", action: () => void saveAndDownload() },
      ] : [
        { label: "Save and download", hint: `${modPrefix}S`, action: () => void saveAndDownload() },
      ]),
      { label: "Copy Markdown", keywords: "clipboard", action: () => void copyMarkdown() },
      { label: shareLinkTooLarge ? "Download .md instead of a share link" : "Create share link", action: prepareShareLink },
      { label: "Export workspace backup", keywords: "download all documents", action: () => void downloadWorkspaceBackup() },
      { label: "Export all as Markdown (.zip)", keywords: "download every document zip md bulk", action: () => void exportAllDocuments() },
      { label: "Batch convert to ZIP", keywords: "bulk folder many multiple files migrate obsidian docusaurus", action: () => setBatchOpen(true) },
      {
        label: "Star Markdown Lens on GitHub",
        action: () => {
          window.open(siteConfig.githubUrl, "_blank", "noopener,noreferrer");
          markStarPromptResolved();
        },
      },
      {
        label: "Buy me a coffee",
        action: () => {
          window.open(siteConfig.supportUrl, "_blank", "noopener,noreferrer");
          markSupportPromptResolved();
        },
      },
    ];
  const visibleCommands = filterCommands(commands, commandSearch);

  const diffSources: DiffSource[] = diffState ? [
    { id: "current", label: "Current draft", detail: activeDocument?.title, text: markdown },
    ...versions.map((version) => ({
      id: `version:${version.id}`,
      label: `Version · ${versionTimeLabel(version.savedAt)}`,
      text: version.markdown,
      restorable: true,
    })),
    ...documents
      .filter((document) => document.id !== activeId && document.deletedAt === undefined)
      .map((document) => ({ id: `doc:${document.id}`, label: document.title, detail: "Document", text: document.markdown })),
  ] : [];

  const warningState = saveState === "error" || workspaceStorage.mode === "memory";

  return (
    <div
      className="workspace-shell flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground"
      {...dragProps}
      onPaste={handleWorkspacePaste}
      onDrop={(event) => {
        const files = Array.from(event.dataTransfer.files);
        if (!files.length) return;
        event.preventDefault();
        resetFileDrag();
        if (!readyRef.current) {
          addPendingImports(files);
          return;
        }
        void importFiles(files);
      }}
    >
      <DropToConvertOverlay active={fileDragActive} />
      <ServiceWorkerRegister onUpdate={(applyUpdate) => setApplyServiceWorkerUpdate(() => applyUpdate)} />
      <section aria-label="File import controls" className="sr-only">
      <input
        ref={fileInputRef}
        type="file"
        aria-label="Open or convert local documents"
        multiple
        className="sr-only"
        accept={WORKSPACE_IMPORT_ACCEPT}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          event.target.accept = WORKSPACE_IMPORT_ACCEPT;
          if (files.length) void importFiles(files);
        }}
      />
      <input
        ref={backupInputRef}
        type="file"
        aria-label="Restore Markdown Lens workspace backup"
        className="sr-only"
        accept=".json,.markdownlens.json"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void restoreWorkspace(file);
        }}
      />
      </section>

      <header className="relative z-40 flex h-14 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-border bg-background/85 px-3 backdrop-blur-xl">
        <a href="#main" className="sr-only left-4 top-4 z-100 rounded-lg bg-panel px-4 py-2 text-sm font-semibold text-foreground shadow-lift focus-visible:not-sr-only focus-visible:fixed focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
          Skip to main content
        </a>
        <div className="flex min-w-0 items-center gap-1">
          <Link href="/" prefetch={false} aria-label="Markdown Lens home" className="mr-1.5 flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-[15px] font-semibold tracking-[-0.02em] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            <BrandIcon className="h-6 w-6" priority />
            <span className="hidden sm:inline">Markdown Lens</span>
          </Link>
          <span aria-hidden="true" className="mr-1 hidden h-5 w-px bg-border sm:block" />
          <TopButton icon={PanelLeft} label="Documents" onClick={() => { if (focusMode) { leaveFocus(); setDocumentsOpen(true); return; } setDocumentsOpen((open) => !open); }} active={documentsOpen && !focusMode} expanded={documentsOpen && !focusMode} controls={ready ? "workspace-pane-documents" : undefined} className="hidden md:flex" />
          <IconButton icon={FilePlus2} label="New document" onClick={() => void createNewDocument()} disabled={!ready} className="sm:hidden" />
          <TopButton icon={FilePlus2} label="New document" onClick={() => void createNewDocument()} disabled={!ready} className="hidden sm:flex" />
          <TopButton icon={FileUp} label="Open or convert" onClick={() => openFilePicker()} disabled={!ready} emphasis className="ml-1 max-[380px]:gap-0 max-[380px]:px-2" compactAtNarrow />
          <TopButton icon={LayoutGrid} label="Tools" onClick={() => setToolsOpen(true)} disabled={!ready} className="ml-0.5 hidden sm:flex" />
          <button
            type="button"
            onClick={() => setFormatGuideOpen(true)}
            aria-haspopup="dialog"
            className="ml-0.5 hidden h-9 items-center rounded-lg px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring lg:inline-flex"
          >
            File types
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span
            className={cn(
              "mr-1 hidden h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium md:inline-flex",
              warningState
                ? "border-amber-600/30 bg-amber-500/10 text-amber-800 dark:border-amber-300/25 dark:text-amber-200"
                : "border-border bg-panel text-muted-foreground",
            )}
          >
            {saveState === "saving" ? (
              <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
            ) : (
              <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", warningState ? "bg-amber-500" : "bg-accent")} />
            )}
            {saveState === "saving" ? "Saving…" : saveState === "error" ? "Save failed" : workspaceStorage.mode === "memory" ? "Session only" : "Saved locally"}
          </span>
          {!online ? <span role="status" aria-live="polite" aria-label="Offline. Changes remain on this device." className="inline-flex h-7 items-center rounded-full border border-amber-600/30 bg-amber-500/10 px-2 text-[11px] font-medium text-amber-800 dark:border-amber-300/25 dark:text-amber-200 sm:px-2.5">Offline</span> : null}
          {installPrompt ? (
            <button
              type="button"
              aria-label="Install Markdown Lens"
              title="Install Markdown Lens"
              onClick={async () => {
                await installPrompt.prompt();
                const choice = await installPrompt.userChoice;
                setInstallPrompt(null);
                if (choice.outcome === "accepted") setNotice({ message: "Markdown Lens was installed.", tone: "success" });
              }}
              className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:px-2.5"
            >
              <Download className="h-3.5 w-3.5" aria-hidden />
              <span className="hidden sm:inline">Install</span>
            </button>
          ) : null}
          <button type="button" onClick={() => setCommandOpen(true)} aria-haspopup="dialog" className="mx-1 hidden h-9 w-44 items-center gap-2 rounded-lg border border-border bg-surface pl-2.5 pr-1.5 text-xs text-muted-foreground shadow-[inset_0_1px_1px_hsl(var(--shadow-color)/0.04)] transition-colors hover:border-foreground/20 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring lg:flex xl:w-56">
            <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> <span>Commands</span><kbd className="ml-auto">{modPrefix}K</kbd>
          </button>
          <a
            href={siteConfig.githubUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Star Markdown Lens on GitHub (opens in a new tab)"
            title="Star Markdown Lens on GitHub"
            onClick={markStarPromptResolved}
            className="star-target hidden h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:inline-flex"
          >
            <GithubIcon className="h-4 w-4" aria-hidden />
            <span className="hidden xl:inline">Star</span>
            <Star aria-hidden="true" className="star-icon h-3.5 w-3.5" />
          </a>
          <IconButton icon={theme === "dark" ? Sun : Moon} label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} onClick={toggleTheme} />
          <IconButton icon={Search} label="Open commands" hasPopup="dialog" onClick={() => setCommandOpen(true)} className="lg:hidden" />
        </div>
      </header>

      {ready ? (
      <>
      <div role="region" aria-label="Workspace pane navigation" className="shrink-0 border-b border-border bg-background px-2 py-1.5 lg:hidden">
      {mobilePane !== "documents" && activeDocument ? (
        <p className="truncate px-1 pb-1.5 text-xs font-medium text-foreground" title={activeDocument.title}>
          <span className="sr-only">Current document: </span>{activeDocument.title}
        </p>
      ) : null}
      <nav className="flex items-center gap-1 rounded-xl bg-muted p-1" role="tablist" aria-label="Workspace panes">
        {MOBILE_PANES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setMobilePane(id)}
            role="tab"
            id={`workspace-pane-tab-${id}`}
            aria-selected={mobilePane === id}
            aria-controls={mobilePane === id ? `workspace-pane-${id}` : undefined}
            tabIndex={mobilePane === id ? 0 : -1}
            onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const currentIndex = MOBILE_PANES.findIndex((pane) => pane.id === id);
              const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? MOBILE_PANES.length - 1 : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + MOBILE_PANES.length) % MOBILE_PANES.length;
              const nextPane = MOBILE_PANES[nextIndex].id;
              setMobilePane(nextPane);
              event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[role="tab"][data-pane="${nextPane}"]`)?.focus();
            }}
            data-pane={id}
            className={cn(
              "flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              mobilePane === id && "bg-panel text-foreground shadow-soft",
            )}
          >
            <Icon className={cn("h-3.5 w-3.5 shrink-0", mobilePane === id && "text-accent")} aria-hidden />
            {label}
          </button>
        ))}
      </nav>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <aside
          id="workspace-pane-documents"
          role={mobilePane === "documents" ? "tabpanel" : "complementary"}
          aria-labelledby={mobilePane === "documents" ? "workspace-pane-tab-documents" : undefined}
          className={cn(
            "workspace-rail z-30 w-[260px] shrink-0 flex-col border-r border-border bg-surface 2xl:w-[300px]",
            railDisplay(documentsOpen && !focusMode, mobilePane === "documents"),
            mobilePane === "documents" && "absolute inset-y-0 left-0 w-full max-w-[340px] shadow-lift lg:static lg:w-[260px] lg:max-w-none lg:shadow-none 2xl:w-[300px]",
          )}
          aria-label="Documents"
        >
          <RailHeader
            label={showTrash ? "Trash" : "Documents"}
            onClose={() => {
              setDocumentsOpen(false);
              setMobilePane((pane) => (pane === "documents" ? "editor" : pane));
            }}
          />
          <div className="px-2.5 pb-2">
            <label className="flex h-9 items-center gap-2 rounded-lg border border-border bg-panel px-2.5 text-xs text-muted-foreground transition-colors focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25">
              <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <input aria-label="Search documents" value={documentSearch} onChange={(event) => setDocumentSearch(event.target.value)} placeholder="Search documents" className="min-w-0 flex-1 bg-transparent text-foreground outline-hidden placeholder:text-muted-foreground" />
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {filteredDocuments.length ? (
              filteredDocuments.map((document) => (
                <DocumentRow
                  key={document.id}
                  document={document}
                  query={documentSearch}
                  active={activeId === document.id}
                  trashed={showTrash}
                  onSelect={() => void selectDocument(document)}
                  onRename={() => void renameDocument(document)}
                  onDuplicate={() => void duplicate(document)}
                  onDelete={() => void removeDocument(document)}
                  onRestore={() => void restoreFromTrash(document)}
                  onDeleteForever={() => void deleteForever(document)}
                />
              ))
            ) : (
              <DocumentListEmpty
                showTrash={showTrash}
                query={documentSearch}
                onCreate={() => void createNewDocument()}
                onOpen={() => openFilePicker()}
              />
            )}
          </div>
          {localFiles.folder ? (
            <FolderPanel
              className="max-h-[40%] shrink-0 border-t border-border"
              name={localFiles.folder.name}
              nodes={localFiles.folder.nodes}
              status={localFiles.folder.status}
              truncated={localFiles.folder.truncated}
              activePath={localFiles.activeLink?.folderPath ?? null}
              onOpenFile={(path) => void localFiles.openFolderFile(path)}
              onRefresh={() => void localFiles.refreshFolder()}
              onClose={() => void localFiles.closeFolder()}
              onGrantAccess={() => void localFiles.grantFolderAccess()}
            />
          ) : null}
          <div className="grid gap-1.5 border-t border-border p-2">
            {localFiles.supported ? (
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" onClick={() => void localFiles.openFiles()} className="flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-panel px-2 text-xs font-medium text-foreground transition-colors hover:border-foreground/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                  <HardDrive aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
                  Open file
                </button>
                <button type="button" onClick={() => void localFiles.openFolder()} className="flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-border bg-panel px-2 text-xs font-medium text-foreground transition-colors hover:border-foreground/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                  <FolderOpen aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
                  Open folder
                </button>
              </div>
            ) : null}
            <button type="button" onClick={() => setShowTrash((current) => !current)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              {showTrash ? <BookOpen aria-hidden="true" className="h-3.5 w-3.5" /> : <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />}
              {showTrash ? "Back to documents" : "Trash"}
            </button>
            <button type="button" onClick={() => void importFiles([createSamplePdfFile()])} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-border bg-panel px-2.5 text-xs font-medium text-foreground shadow-soft transition-colors hover:border-foreground/20 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
              <FileText aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              Try a sample PDF
            </button>
          </div>
          <ImportJobs jobs={jobs} onCancel={(id) => abortControllers.current.get(id)?.abort()} onRetry={(file) => void importFiles([file])} onShowFormats={() => setFormatGuideOpen(true)} onClear={() => setJobs((current) => current.filter((job) => job.state === "running" || job.state === "queued"))} />
        </aside>

        <main id="main" ref={centralRef} className={cn("flex min-w-0 flex-1 flex-col", mobilePane === "documents" || mobilePane === "outline" ? "hidden lg:flex" : "flex")}>
          <h1 className="sr-only">Markdown editor workspace</h1>
          {activeDocument && conversionWarnings(activeDocument.conversion).length > 0 && !dismissedWarningIds.has(activeDocument.id) ? (
            <ConversionWarningBanner
              count={conversionWarnings(activeDocument.conversion).length}
              onReview={() => setReportOpen(true)}
              onDismiss={() => setDismissedWarningIds((current) => new Set(current).add(activeDocument.id))}
            />
          ) : null}
          <div
            className="hidden min-h-0 flex-1 lg:grid"
            style={{ gridTemplateColumns: `${splitRatio}fr 7px ${100 - splitRatio}fr` }}
          >
            <WorkspacePanel label="Markdown" icon={FileText} detail="Local source">
              <MarkdownEditor value={markdown} theme={theme} fontSize={editorFontSize} lineWrap={lineWrap} extraExtensions={editorExtensions} onChange={updateMarkdown} onCursorChange={cursorStore.set} onPasteImages={handlePasteImages} onPasteConverted={handlePasteConverted} onReady={registerEditor} />
            </WorkspacePanel>
            <button
              type="button"
              className="group relative flex cursor-col-resize items-center justify-center border-x border-border bg-surface transition-colors hover:bg-accent/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-accent/10"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize editor and preview"
              aria-valuemin={30}
              aria-valuemax={70}
              aria-valuenow={Math.round(splitRatio)}
              aria-valuetext={`${Math.round(splitRatio)}% editor, ${Math.round(100 - splitRatio)}% preview`}
              onPointerDown={beginResize}
              onDoubleClick={resetSplitRatio}
              title="Drag or use arrow keys to resize. Double-click to reset."
              onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === "Home" ? 30 : event.key === "End" ? 70 : Math.min(70, Math.max(30, splitRatio + (event.key === "ArrowLeft" ? -2 : 2)));
                updateSplitRatio(next);
              }}
            >
              <span className="flex flex-col items-center gap-[3px] text-muted-foreground/55 transition-colors group-hover:text-accent group-focus-visible:text-accent group-active:text-accent" aria-hidden>
                <i className="h-[3px] w-[3px] rounded-full bg-current" />
                <i className="h-[3px] w-[3px] rounded-full bg-current" />
                <i className="h-[3px] w-[3px] rounded-full bg-current" />
              </span>
            </button>
            <WorkspacePanel label="Preview" icon={Eye} detail="GitHub-style output">
              <div
                className="h-full overflow-y-auto"
                onClick={handlePreviewClick}
                ref={(node) => {
                  if (!node) return;
                  const publish = () => {
                    if (node.clientHeight > 0) bindScrollSurface("preview", node);
                  };
                  const observer = new ResizeObserver(publish);
                  observer.observe(node);
                  publish();
                  return () => observer.disconnect();
                }}
              >
                <MarkdownPreview markdown={deferredMarkdown} theme={theme} previewRef={previewRef} assetUrls={assetUrls} />
              </div>
            </WorkspacePanel>
          </div>
          <div
            id={`workspace-pane-${mobilePane === "preview" ? "preview" : "editor"}`}
            role="tabpanel"
            aria-labelledby={`workspace-pane-tab-${mobilePane === "preview" ? "preview" : "editor"}`}
            className="min-h-0 flex-1 lg:hidden"
          >
            {mobilePane === "editor" ? (
              <WorkspacePanel label="Markdown" icon={FileText} detail="Local source">
                <MarkdownEditor value={markdown} theme={theme} fontSize={editorFontSize} lineWrap={lineWrap} extraExtensions={editorExtensions} onChange={updateMarkdown} onCursorChange={cursorStore.set} onPasteImages={handlePasteImages} onPasteConverted={handlePasteConverted} onReady={registerEditor} />
              </WorkspacePanel>
            ) : (
              <WorkspacePanel label="Preview" icon={Eye} detail="GitHub-style output">
                <div
                  className="h-full overflow-y-auto"
                  onClick={handlePreviewClick}
                  ref={(node) => {
                    if (!node) return;
                    const publish = () => {
                      if (node.clientHeight > 0) bindScrollSurface("preview", node);
                    };
                    const observer = new ResizeObserver(publish);
                    observer.observe(node);
                    publish();
                    return () => observer.disconnect();
                  }}
                >
                  <MarkdownPreview markdown={deferredMarkdown} theme={theme} previewRef={mobilePreviewRef} assetUrls={assetUrls} />
                </div>
              </WorkspacePanel>
            )}
          </div>
        </main>

        <aside
          id="workspace-pane-outline"
          role={mobilePane === "outline" ? "tabpanel" : "complementary"}
          aria-labelledby={mobilePane === "outline" ? "workspace-pane-tab-outline" : undefined}
          className={cn(
            "workspace-rail z-30 w-[220px] shrink-0 flex-col border-l border-border bg-surface 2xl:w-[260px]",
            railDisplay(outlineOpen && !focusMode, mobilePane === "outline"),
            mobilePane === "outline" && "absolute inset-y-0 right-0 w-full max-w-[320px] shadow-lift lg:static lg:w-[220px] lg:max-w-none lg:shadow-none 2xl:w-[260px]",
          )}
          aria-label="Outline"
        >
          <RailHeader
            label="Outline"
            onClose={() => {
              setOutlineOpen(false);
              setMobilePane((pane) => (pane === "outline" ? "editor" : pane));
            }}
          />
          <nav className="min-h-0 flex-1 overflow-y-auto pb-2 pr-2" aria-label="Document outline">
            {headings.length ? headings.map((heading) => (
              <button key={`${heading.id}-${heading.line}`} type="button" aria-current={activeHeadingIdState === heading.id ? "location" : undefined} onClick={() => navigateToHeading(heading.id)} className={cn("flex w-full items-start gap-2 rounded-r-md border-l-2 border-transparent py-1.5 pr-2 text-left text-xs text-muted-foreground transition-colors hover:border-border hover:bg-muted/70 hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", activeHeadingIdState === heading.id && "border-accent bg-panel font-medium text-foreground shadow-soft hover:border-accent hover:bg-panel")} style={{ paddingLeft: `${Math.min(32, 12 + heading.level * 4)}px` }}>
                <span aria-hidden className="mt-px font-mono text-[10px] text-foreground/65">H{heading.level}</span>
                <span aria-hidden className="line-clamp-2 leading-4">{heading.text}</span>
                <span className="sr-only">{`${heading.text}, heading level ${heading.level}`}</span>
              </button>
            )) : (
              <EmptyState icon={ListTree} title="Add Markdown headings to build an outline." helper="Lines that start with # appear here." />
            )}
          </nav>
          <div className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
            <div className="flex min-h-7 items-center justify-between">
              <span>{headings.length} heading{headings.length === 1 ? "" : "s"}</span>
              {activeDocument?.conversion ? <button type="button" aria-haspopup="dialog" onClick={() => setReportOpen(true)} className="rounded-md px-1.5 py-1 font-medium text-accent transition-colors hover:bg-accent-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">Conversion report</button> : null}
            </div>
          </div>
        </aside>
      </div>

      <footer className="flex h-11 shrink-0 items-center justify-between gap-2 border-t border-border bg-surface px-2 text-[11px] text-muted-foreground sm:px-3">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
          {!documentsOpen ? <IconButton icon={ChevronRight} label="Show Documents" onClick={() => setDocumentsOpen(true)} compact /> : null}
          <span className="hidden items-center gap-1.5 2xl:flex"><ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 text-accent" />All documents stay on this device.</span>
          <StatusDivider className="hidden 2xl:block" />
          <CursorStatus store={cursorStore} className="hidden whitespace-nowrap font-mono tabular-nums [@media(pointer:fine)]:inline" />
          <StatusDivider className="hidden sm:block" />
          <span className="hidden sm:inline">UTF-8</span>
          <span className="hidden md:inline">Markdown</span>
          <span className="hidden tabular-nums md:inline" aria-label={`${stats.words.toLocaleString()} words`}>
            {stats.words.toLocaleString()} words
          </span>
          <span className="hidden tabular-nums lg:inline" aria-label={`${stats.characters.toLocaleString()} characters`}>
            {stats.characters.toLocaleString()} chars
          </span>
          {stats.minutes > 0 ? (
            <span className="hidden lg:inline" aria-label={`${stats.minutes} minute estimated reading time`}>
              {stats.minutes} min read
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => setLintOpen(true)}
            aria-haspopup="dialog"
            aria-label={lintIssues.length ? `${lintIssues.length} Markdown issue${lintIssues.length === 1 ? "" : "s"}` : "Lint: no Markdown issues"}
            className={cn(statusChip, "gap-1")}
          >
            {lintIssues.some((issue) => issue.severity === "error")
              ? <CircleAlert aria-hidden="true" className="h-3.5 w-3.5 text-danger" />
              : <CircleCheck aria-hidden="true" className="h-3.5 w-3.5 text-accent" />}
            <span className="tabular-nums">{lintIssues.length ? lintIssues.length : "Lint"}</span>
          </button>
          <StatusDivider />
          {splitRatio !== 50 ? (
            <button
              type="button"
              onClick={resetSplitRatio}
              className={cn(statusChip, "hidden gap-1.5 lg:flex")}
            >
              <RotateCcw className="h-3 w-3" aria-hidden />
              Reset split
            </button>
          ) : null}
          <button type="button" onClick={toggleFocus} aria-pressed={focusMode} className={cn(statusChip, focusMode && statusChipPressed)}>Focus</button>
          <span className="hidden items-center gap-0.5 sm:flex">
            <button type="button" onClick={() => updateEditorFontSize(-1)} disabled={editorFontSize === EDITOR_FONT_SIZES[0]} className={statusChip}><span aria-hidden="true">A−</span><span className="sr-only">Decrease font size</span></button>
            <button type="button" onClick={() => updateEditorFontSize(1)} disabled={editorFontSize === EDITOR_FONT_SIZES[EDITOR_FONT_SIZES.length - 1]} className={statusChip}><span aria-hidden="true">A+</span><span className="sr-only">Increase font size</span></button>
            <button type="button" onClick={toggleLineWrap} aria-pressed={lineWrap} className={cn(statusChip, lineWrap && statusChipPressed)}>Wrap</button>
          </span>
          <button type="button" onClick={() => setVersionsOpen(true)} aria-haspopup="dialog" className={cn(statusChip, "gap-1")}><History aria-hidden="true" className="h-3.5 w-3.5" />Versions</button>
          {localFiles.activeLink ? (
            <button
              type="button"
              onClick={() => void saveDocumentToDisk()}
              title={localFiles.diskDirty ? `Unsaved changes. Save to ${localFiles.activeLink.name} (${modPrefix}S)` : `Saved to ${localFiles.activeLink.name}`}
              aria-label={localFiles.diskDirty ? `Save changes to ${localFiles.activeLink.name}` : `${localFiles.activeLink.name} is saved to disk`}
              className={cn(statusChip, "hidden max-w-44 gap-1 md:inline-flex", localFiles.diskDirty && "text-foreground")}
            >
              <HardDrive aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{localFiles.activeLink.name}</span>
              {localFiles.diskDirty ? <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" /> : null}
            </button>
          ) : null}
          <span role="status" className={cn("ml-1 h-1.5 w-1.5 shrink-0 rounded-full", saveState === "saved" ? "bg-accent" : saveState === "saving" ? "bg-amber-400" : "bg-danger")}>
            <span className="sr-only">{saveState}</span>
          </span>
        </div>
        <div className="relative flex shrink-0 items-center gap-1.5">
          <button ref={exportToggleRef} type="button" onClick={() => setExportOpen((open) => !open)} aria-haspopup="menu" aria-expanded={exportOpen} aria-controls="export-options-menu" className="flex h-7 items-center gap-1 rounded-lg bg-accent pl-3 pr-2 text-xs font-semibold text-accent-foreground shadow-soft transition-colors hover:bg-accent/90 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-surface">
            Export <ChevronDown aria-hidden="true" className={cn("h-3.5 w-3.5 transition-transform", exportOpen && "rotate-180")} />
          </button>
          <div className="hidden h-7 overflow-hidden rounded-lg border border-border bg-panel xl:flex">
            <QuickExport label=".md" onClick={downloadMarkdownExport} />
            <QuickExport label=".html" onClick={exportHtml} />
            <QuickExport label=".docx" onClick={() => void exportDocx()} />
            <QuickExport label="PDF" onClick={() => setPdfDialogOpen(true)} ariaLabel="Print or save as PDF" />
            <QuickExport label="…" onClick={() => setExportOpen(true)} ariaLabel="More export options" />
          </div>
          {exportOpen ? (
            <div
              ref={exportMenuRef}
              id="export-options-menu"
              role="menu"
              aria-label="Export options"
              onClick={(event) => {
                if ((event.target as HTMLElement).closest('[role="menuitem"]')) {
                  setExportOpen(false);
                  window.requestAnimationFrame(() => exportToggleRef.current?.focus());
                }
              }}
              onKeyDown={(event) => {
                const items = Array.from(exportMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
                const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
                if (event.key === "Escape") {
                  event.preventDefault();
                  setExportOpen(false);
                  exportToggleRef.current?.focus();
                  return;
                }
                if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || !items.length) return;
                event.preventDefault();
                const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (currentIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
                items[nextIndex]?.focus();
              }}
              className="pop-in absolute bottom-[calc(100%+0.625rem)] right-0 z-50 grid w-72 origin-bottom-right gap-1 rounded-xl border border-border bg-panel p-1.5 text-foreground shadow-lift"
            >
              <div role="group" aria-label="This document" className="grid gap-0.5">
                <p aria-hidden="true" className={menuEyebrow}>This document</p>
                <MenuAction icon={Clipboard} label="Copy Markdown" onClick={() => void copyMarkdown()} />
                <MenuAction icon={Download} label="Download .md" onClick={downloadMarkdownExport} />
                <MenuAction icon={ClipboardType} label="Copy as rich text" detail="Paste formatted text into Docs, Gmail, Notion or Word." onClick={copyAsRichText} />
                <MenuAction icon={Sparkles} label="Prepare for AI" detail="Clean up, combine or split, with a token estimate." hasPopup="dialog" onClick={() => setAiExportOpen(true)} />
                <MenuAction icon={FileType} label="Export Word (.docx)" onClick={() => void exportDocx()} />
                <MenuAction icon={FileDown} label="Export HTML" onClick={exportHtml} />
                {activeDocument?.assetIds.length ? <MenuAction icon={FileArchive} label="Export Markdown + assets" onClick={() => void exportDocumentBundle()} /> : null}
                {shareLinkTooLarge ? (
                  <>
                    <p className="mx-1 rounded-md bg-amber-500/10 px-2 py-1.5 text-[11px] leading-4 text-amber-900 dark:text-amber-100">This document is too large for a share link.</p>
                    <MenuAction icon={Download} label="Download .md instead" onClick={downloadMarkdownExport} />
                  </>
                ) : (
                  <MenuAction icon={Share2} label="Create share link" detail="Contains the full text. Pasting it publishes the document." hasPopup="dialog" onClick={prepareShareLink} />
                )}
                <MenuAction icon={Printer} label="Print / save PDF" detail="Paper size, margins and page numbers." hasPopup="dialog" onClick={() => setPdfDialogOpen(true)} />
              </div>
              <div role="group" aria-label="Workspace" className="mt-1 grid gap-0.5 border-t border-border pt-1">
                <p aria-hidden="true" className={menuEyebrow}>Workspace</p>
                <MenuAction icon={FolderArchive} label="Export all as Markdown (.zip)" onClick={() => void exportAllDocuments()} />
                <MenuAction icon={FileArchive} label="Export workspace backup" onClick={() => void downloadWorkspaceBackup()} />
                <MenuAction icon={ArchiveRestore} label="Restore workspace backup" onClick={() => backupInputRef.current?.click()} />
              </div>
            </div>
          ) : null}
          {!outlineOpen ? <IconButton icon={ChevronLeft} label="Show Outline" onClick={() => setOutlineOpen(true)} compact /> : null}
        </div>
      </footer>
      </>
      ) : (
        <WorkspaceSkeleton />
      )}

      {notice ? (
        <Notice
          key={noticeKey(notice)}
          message={notice.message}
          tone={notice.tone}
          duration={notice.duration}
          actionLabel={notice.actionLabel}
          actionHref={notice.actionHref}
          onAction={notice.onAction ? () => { closeNotice(); notice.onAction?.(); } : undefined}
          onResolve={notice.tone === "star" ? markStarPromptResolved : undefined}
          onClose={closeNotice}
        />
      ) : null}
      {workspaceStorage.mode === "memory" && !storageWarningDismissed ? (
        <Notice
          message={workspaceStorage.message}
          tone="error"
          actionLabel="Export backup"
          onAction={() => {
            void downloadWorkspaceBackup();
            setStorageWarningDismissed(true);
          }}
          onClose={() => setStorageWarningDismissed(true)}
          persistent
        />
      ) : null}
      {applyServiceWorkerUpdate ? (
        <Notice
          message="A new Markdown Lens version is ready."
          tone="info"
          actionLabel="Reload"
          onAction={() => {
            applyServiceWorkerUpdate();
            setApplyServiceWorkerUpdate(null);
          }}
          onClose={() => setApplyServiceWorkerUpdate(null)}
          persistent
        />
      ) : null}
      {commandOpen ? <CommandPalette search={commandSearch} onSearch={setCommandSearch} commands={visibleCommands} onClose={() => { setCommandOpen(false); setCommandSearch(""); }} /> : null}
      {formatGuideOpen ? <FormatGuide onClose={() => setFormatGuideOpen(false)} /> : null}
      {toolsOpen ? <ToolsDialog onClose={() => setToolsOpen(false)} onRun={runToolFromMenu} /> : null}
      {batchOpen ? <BatchConvertDialog onClose={() => setBatchOpen(false)} onAddToWorkspace={addBatchToWorkspace} /> : null}
      {reportOpen && activeDocument?.conversion ? <ConversionReportDialog document={activeDocument} onClose={() => setReportOpen(false)} /> : null}
      {versionsOpen ? (
        <VersionsDialog
          versions={versions}
          onRestore={(version) => void restoreVersion(version)}
          onCompare={(version) => {
            setVersionsOpen(false);
            setDiffState({ leftId: `version:${version.id}`, rightId: "current" });
          }}
          onClose={() => setVersionsOpen(false)}
        />
      ) : null}
      {diffState ? (
        <DiffDialog
          sources={diffSources}
          initialLeftId={diffState.leftId}
          initialRightId={diffState.rightId}
          onRestore={(source) => {
            const version = versions.find((item) => `version:${item.id}` === source.id);
            if (version) void restoreVersion(version);
            setDiffState(null);
          }}
          onClose={closeDiff}
        />
      ) : null}
      {tableEditor ? <TableEditorDialog mode={tableEditor.mode} initialTable={tableEditor.table} onApply={applyTable} onClose={closeTableEditor} /> : null}
      {lintOpen ? (
        <DialogShell onClose={closeLint} labelledBy="lint-title" className="flex max-h-[85vh] max-w-lg flex-col p-6">
          <DialogHeader titleId="lint-title" title="Markdown issues" description="Checked in this browser as you type." closeLabel="Close Markdown issues" onClose={closeLint} />
          <LintPanel
            className="mt-4 min-h-0 flex-1 overflow-y-auto"
            issues={lintIssues}
            onSelect={revealIssue}
            onFixAll={() => { setLintOpen(false); fixAllIssues(); }}
            onFormat={() => { setLintOpen(false); formatDocument(); }}
          />
        </DialogShell>
      ) : null}
      {aiExportOpen ? <AiExportDialog documents={aiExportSources} activeId={activeId} onCopy={copyForAi} onDownload={(parts) => void downloadForAi(parts)} onClose={closeAiExport} /> : null}
      {pdfDialogOpen ? <PdfExportDialog defaultSettings={readPdfSettings()} onPrint={(settings) => void printPdf(settings)} onClose={closePdfDialog} /> : null}
      {shareLink ? <ShareLinkDialog preview={shareLink} onCopy={() => void copyShareLink()} onClose={() => setShareLink(null)} /> : null}
      {pendingSharedMarkdown !== null ? (
        <SharedDocumentDialog
          markdown={pendingSharedMarkdown}
          existingDocumentCount={documents.filter((document) => document.deletedAt === undefined).length}
          onOpen={() => void openSharedDocument()}
          onClose={dismissSharedDocument}
        />
      ) : null}
      {localFiles.conflict ? (
        <DiskConflictDialog
          fileName={localFiles.conflict.link.name}
          onOverwrite={() => void localFiles.resolveConflict("overwrite")}
          onReload={() => void localFiles.resolveConflict("reload")}
          onClose={() => void localFiles.resolveConflict("cancel")}
        />
      ) : null}
      {renameTarget ? <RenameDialog value={renameValue} onChange={setRenameValue} onSubmit={() => void submitRename()} onClose={() => setRenameTarget(null)} /> : null}
      {deleteTarget ? <ConfirmDialog title="Delete document permanently?" message={`“${deleteTarget.title}” cannot be recovered after deletion.`} confirmLabel="Delete permanently" onConfirm={() => void confirmDeleteForever()} onClose={() => setDeleteTarget(null)} /> : null}
      {ocrTarget ? <ConfirmDialog title="Run local OCR?" message={ocrTarget.message} confirmLabel="Run OCR" onConfirm={() => { ocrResolution.current?.(true); ocrResolution.current = null; setOcrTarget(null); }} onClose={() => { ocrResolution.current?.(false); ocrResolution.current = null; setOcrTarget(null); }} /> : null}
    </div>
  );
}

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";
const statusChip = cn("inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-md px-2 transition-colors hover:bg-muted hover:text-foreground disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent", focusRing);
const statusChipPressed = "bg-panel text-foreground shadow-soft hover:bg-panel";
const menuEyebrow = "px-2.5 pb-0.5 pt-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground";

function StatusDivider({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("mx-0.5 h-3.5 w-px shrink-0 bg-border", className)} />;
}

function EmptyState({ icon: Icon, title, helper, children }: { icon: typeof FileText; title: string; helper?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-10 text-center">
      <span aria-hidden="true" className="grid h-10 w-10 place-items-center rounded-full border border-border bg-panel text-muted-foreground shadow-soft">
        <Icon className="h-4 w-4" />
      </span>
      <p className="mt-3 text-xs font-medium leading-5 text-foreground">{title}</p>
      {helper ? <p className="mt-1 max-w-[16rem] text-[11px] leading-4 text-muted-foreground">{helper}</p> : null}
      {children}
    </div>
  );
}

function WorkspaceSkeleton() {
  return (
    <main id="main" className="flex min-h-0 flex-1 flex-col" aria-busy="true">
      <p role="status" className="sr-only">Loading workspace</p>
      <div aria-hidden="true" className="flex min-h-0 flex-1">
        <div className="hidden w-[260px] shrink-0 border-r border-border bg-surface p-3 lg:block">
          <div className="skeleton h-9 rounded-lg" />
          <div className="mt-3 space-y-2">
            <div className="skeleton h-10 rounded-lg" />
            <div className="skeleton h-10 rounded-lg" />
            <div className="skeleton h-10 rounded-lg" />
          </div>
        </div>
        <div className="grid min-w-0 flex-1 bg-panel lg:grid-cols-2">
          <div className="border-border p-6 lg:border-r">
            <div className="skeleton h-4 w-28" />
            <div className="mt-6 space-y-3">
              <div className="skeleton h-3 w-2/3" />
              <div className="skeleton h-3 w-full" />
              <div className="skeleton h-3 w-5/6" />
              <div className="skeleton h-3 w-3/4" />
            </div>
          </div>
          <div className="hidden p-6 lg:block">
            <div className="skeleton h-4 w-24" />
            <div className="skeleton mt-6 h-8 w-1/2" />
            <div className="skeleton mt-4 h-3 w-full" />
            <div className="skeleton mt-3 h-3 w-4/5" />
          </div>
        </div>
      </div>
    </main>
  );
}

function DocumentListEmpty({ showTrash, query, onCreate, onOpen }: { showTrash: boolean; query: string; onCreate: () => void; onOpen: () => void }) {
  const state = documentListEmptyState(showTrash, query);
  if (state === "trash") return <EmptyState icon={Trash2} title="Trash is empty." helper="Documents you move to Trash wait here until you restore or delete them." />;
  if (state === "search") return <EmptyState icon={SearchX} title="No documents match this search." helper="Try another word, or clear the search to see everything." />;
  return (
    <EmptyState icon={Inbox} title="No documents yet." helper="Start writing, or convert a file. Everything stays on this device.">
      <div className="mt-4 flex w-full flex-col gap-2">
        <button type="button" onClick={onCreate} className={cn("flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-foreground shadow-soft transition-colors hover:bg-accent/90", focusRing)}><FilePlus2 aria-hidden="true" className="h-3.5 w-3.5" />New document</button>
        <button type="button" onClick={onOpen} className={cn("flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-panel px-3 text-xs font-medium transition-colors hover:border-foreground/20", focusRing)}><FileUp aria-hidden="true" className="h-3.5 w-3.5" />Open or convert</button>
      </div>
    </EmptyState>
  );
}

function DialogHeader({ titleId, title, description, closeLabel, onClose }: { titleId: string; title: string; description?: React.ReactNode; closeLabel?: string; onClose?: () => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 id={titleId} className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
        {description ? <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p> : null}
      </div>
      {closeLabel && onClose ? <IconButton icon={X} label={closeLabel} onClick={onClose} className="-mr-2 -mt-1.5" /> : null}
    </div>
  );
}

function RenameDialog({ value, onChange, onSubmit, onClose }: { value: string; onChange: (value: string) => void; onSubmit: () => void; onClose: () => void }) {
  return (
    <DialogShell onClose={onClose} labelledBy="rename-document-title" dismissOnBackdrop={false} layer={70} className="max-w-md p-6">
      <h2 id="rename-document-title" className="text-lg font-semibold tracking-[-0.02em]">Rename document</h2>
      <form onSubmit={(event) => { event.preventDefault(); onSubmit(); }}>
        <label htmlFor="rename-document-input" className="mt-4 block text-sm font-medium text-foreground">Document name</label>
        <input id="rename-document-input" value={value} onChange={(event) => onChange(event.target.value)} className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-hidden transition-colors focus:border-ring focus:ring-2 focus:ring-ring/30" />
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={dialogCancelButton}>Cancel</button>
          <button type="submit" className={dialogConfirmButton}>Save name</button>
        </div>
      </form>
    </DialogShell>
  );
}

function ConfirmDialog({ title, message, confirmLabel, onConfirm, onClose }: { title: string; message: string; confirmLabel: string; onConfirm: () => void; onClose: () => void }) {
  const destructive = /delete/i.test(confirmLabel);
  return (
    <DialogShell onClose={onClose} role="alertdialog" labelledBy="confirm-dialog-title" describedBy="confirm-dialog-message" dismissOnBackdrop={false} layer={70} className="max-w-md p-6">
      <div className="flex items-start gap-3.5">
        <span aria-hidden="true" className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-full", destructive ? "bg-danger/10 text-danger" : "bg-accent-soft text-accent")}>
          {destructive ? <TriangleAlert className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
        </span>
        <div className="min-w-0">
          <h2 id="confirm-dialog-title" className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
          <p id="confirm-dialog-message" className="mt-1.5 text-sm leading-6 text-muted-foreground">{message}</p>
        </div>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={dialogCancelButton}>Cancel</button>
        <button type="button" onClick={onConfirm} className={destructive ? dialogDangerButton : dialogConfirmButton}>{confirmLabel}</button>
      </div>
    </DialogShell>
  );
}

function DiskConflictDialog({ fileName, onOverwrite, onReload, onClose }: { fileName: string; onOverwrite: () => void; onReload: () => void; onClose: () => void }) {
  return (
    <DialogShell onClose={onClose} role="alertdialog" labelledBy="disk-conflict-title" describedBy="disk-conflict-message" dismissOnBackdrop={false} className="max-w-md p-6">
      <DialogHeader
        titleId="disk-conflict-title"
        title="File changed on disk"
        description={<span id="disk-conflict-message">“{fileName}” was edited outside Markdown Lens after you opened it. Overwriting replaces those changes with this draft. Reloading replaces this draft with the file; the draft stays in Versions.</span>}
      />
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} className={dialogCancelButton}>Cancel</button>
        <button type="button" onClick={onReload} className={dialogCancelButton}>Reload from disk</button>
        <button type="button" onClick={onOverwrite} className={dialogDangerButton}>Overwrite file</button>
      </div>
    </DialogShell>
  );
}

function WorkspacePanel({ label, icon: Icon, detail, children }: { label: string; icon: typeof FileText; detail: string; children: React.ReactNode }) {
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col bg-panel" aria-label={label}>
      <header className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-border bg-panel px-3.5">
        <span className="flex items-center gap-2 text-xs font-semibold text-foreground"><Icon aria-hidden="true" className="h-3.5 w-3.5 text-accent" />{label}</span>
        <span className="truncate font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{detail}</span>
      </header>
      <div className="min-h-0 flex-1">{children}</div>
    </section>
  );
}

function DocumentRow({ document, query, active, trashed, onSelect, onRename, onDuplicate, onDelete, onRestore, onDeleteForever }: { document: DocumentRecord; query: string; active: boolean; trashed: boolean; onSelect: () => void; onRename: () => void; onDuplicate: () => void; onDelete: () => void; onRestore: () => void; onDeleteForever: () => void }) {
  const format = documentFormatLabel(document.source);
  const warnings = conversionWarnings(document.conversion).length;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const snippet = documentMatchSnippet(document.markdown, query);
  const current = active && !trashed;
  const actions = trashed
    ? [{ label: "Restore document", onClick: onRestore }, { label: "Delete permanently", onClick: onDeleteForever }]
    : [{ label: "Rename document", onClick: onRename }, { label: "Duplicate document", onClick: onDuplicate }, { label: "Move to Trash", onClick: onDelete }];
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      const items = [...menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []];
      const currentIndex = items.indexOf(window.document.activeElement as HTMLButtonElement);
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (!items.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (currentIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[nextIndex]?.focus();
    };
    window.document.addEventListener("pointerdown", close);
    window.document.addEventListener("keydown", onKey);
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    return () => {
      window.document.removeEventListener("pointerdown", close);
      window.document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);
  return (
    <div className={cn("relative mb-0.5 rounded-lg transition-colors", current ? "bg-panel shadow-soft" : "hover:bg-muted/70", menuOpen && !current && "bg-muted/70")}>
      {current ? <span aria-hidden="true" className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-accent" /> : null}
      <div className="flex items-start">
        <button type="button" onClick={onSelect} onDoubleClick={onRename} className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg py-2 pl-3 pr-1 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <span className="flex min-h-7 min-w-0 items-center gap-2">
            <span className={cn("shrink-0 rounded-[5px] border px-1 py-px font-mono text-[9px] font-semibold tracking-wide", current ? "border-accent/25 bg-accent-soft text-accent" : "border-border bg-panel text-muted-foreground")}>{format}</span>
            <span className={cn("min-w-0 flex-1 truncate text-xs", current ? "font-medium text-foreground" : "text-foreground/90")}>{document.title}</span>
            {warnings > 0 ? <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 text-[10px] font-medium text-amber-800 dark:text-amber-200" aria-label={`${warnings} conversion warning${warnings === 1 ? "" : "s"}`}>{warnings}</span> : null}
            <span className={cn("shrink-0 text-[10px] tabular-nums", current ? "text-foreground/75" : "text-muted-foreground")}>{relativeTime(document.updatedAt)}</span>
          </span>
          {snippet ? <span className="line-clamp-1 pl-7 text-[10px] text-muted-foreground">{snippet.prefix}<mark className="rounded-xs bg-amber-400/35 px-0.5 text-foreground">{snippet.match}</mark>{snippet.suffix}</span> : null}
        </button>
        <button ref={triggerRef} type="button" aria-label={`Actions for ${document.title}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)} className={cn("inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", menuOpen && "bg-muted text-foreground")}>
          <Ellipsis aria-hidden="true" className="h-4 w-4" />
        </button>
      </div>
      {menuOpen ? (
        <div ref={menuRef} role="menu" aria-label={`Actions for ${document.title}`} className="pop-in relative z-10 mx-1.5 mb-1.5 grid origin-top gap-0.5 rounded-lg border border-border bg-panel p-1 text-foreground shadow-lift">
          {actions.map((action) => {
            const destructive = action.label === "Delete permanently" || action.label === "Move to Trash";
            return (
              <button key={action.label} type="button" role="menuitem" onClick={() => { setMenuOpen(false); action.onClick(); }} className={cn("flex h-9 items-center rounded-md px-2.5 text-left text-xs transition-colors hover:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", destructive && "text-danger")}>{action.label}</button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function VersionsDialog({ versions, onRestore, onCompare, onClose }: { versions: readonly DocumentVersion[]; onRestore: (version: DocumentVersion) => void; onCompare: (version: DocumentVersion) => void; onClose: () => void }) {
  return (
    <DialogShell onClose={onClose} labelledBy="versions-title" className="max-w-md p-6">
      <DialogHeader titleId="versions-title" title="Local versions" description={`A snapshot is kept at most every ${DOCUMENT_VERSION_INTERVAL_MS / 60_000} minutes while you edit. The last ${MAX_DOCUMENT_VERSIONS} stay on this device.`} closeLabel="Close local versions" onClose={onClose} />
      {versions.length ? (
        <ul className="mt-5 max-h-64 space-y-1.5 overflow-y-auto rounded-xl focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring" aria-label="Saved versions" tabIndex={0}>
          {versions.map((version) => {
            const label = versionTimeLabel(version.savedAt);
            return (
              <li key={version.id} className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface py-1 pl-3.5 pr-1">
                <span className="flex items-center gap-2 text-sm"><History aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />{label}</span>
                <span className="flex items-center">
                  <button type="button" onClick={() => onCompare(version)} aria-label={`Compare ${label} with the current draft`} className={cn("inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", focusRing)}><GitCompareArrows aria-hidden="true" className="h-3.5 w-3.5" />Compare</button>
                  <button type="button" onClick={() => onRestore(version)} className={cn("min-h-11 rounded-lg px-3 text-xs font-semibold text-accent transition-colors hover:bg-accent-soft", focusRing)}>Restore {label}</button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className="mt-5 rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">No earlier versions yet. Snapshots appear as you edit.</p>}
    </DialogShell>
  );
}

function ConversionWarningBanner({ count, onReview, onDismiss }: { count: number; onReview: () => void; onDismiss: () => void }) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-700/25 bg-amber-500/10 px-3 py-0.5 text-amber-950 dark:border-amber-300/20 dark:text-amber-100">
      <TriangleAlert aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" />
      <button type="button" onClick={onReview} className="min-h-11 min-w-0 flex-1 truncate rounded-md text-left text-xs font-medium underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
        {conversionWarningLabel(count)}
      </button>
      <button type="button" onClick={onDismiss} className="min-h-11 shrink-0 rounded-lg px-3 text-xs font-medium transition-colors hover:bg-amber-500/15 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
        Dismiss
      </button>
    </div>
  );
}

function ImportJobs({ jobs, onCancel, onRetry, onShowFormats, onClear }: { jobs: ImportJob[]; onCancel: (id: string) => void; onRetry: (file: File) => void; onShowFormats: () => void; onClear: () => void }) {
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
          const status = job.error ?? (job.state === "running" ? job.progress?.message : undefined) ?? jobStateLabel(job.state);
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

/**
 * Retry is offered only when trying again could work: unexpected errors and
 * storage failures. A file that is unsupported, corrupt, empty, encrypted or
 * over a limit fails the same way every time.
 */
function importFailureKind(error: unknown): ImportJob["failure"] {
  if (!(error instanceof ConverterError)) return "retryable";
  if (error.code === "unsupported") return "unsupported";
  if (error.code === "storage") return "retryable";
  return "final";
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

function CommandPalette({ search, onSearch, commands, onClose }: { search: string; onSearch: (value: string) => void; commands: Array<{ label: string; hint?: string; action: () => void }>; onClose: () => void }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const selectedIndex = Math.min(activeIndex, Math.max(commands.length - 1, 0));
  const runCommand = (index: number) => {
    const command = commands[index];
    if (!command) return;
    command.action();
    onClose();
  };
  return (
    <DialogShell onClose={onClose} label="Command palette" placement="top" className="max-w-xl overflow-hidden">
      <label className="flex h-14 items-center gap-3 border-b border-border px-4"><Command className="h-4 w-4 shrink-0 text-accent" aria-hidden /><span className="sr-only">Search commands</span><input autoFocus value={search} onChange={(event) => { onSearch(event.target.value); setActiveIndex(0); }} aria-controls="command-palette-results" aria-activedescendant={commands[selectedIndex] ? `command-${selectedIndex}` : undefined} onKeyDown={(event) => { if (event.key === "Escape") onClose(); if (!commands.length) return; if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setActiveIndex((index) => (index + (event.key === "ArrowDown" ? 1 : -1) + commands.length) % commands.length); } if (event.key === "Home") { event.preventDefault(); setActiveIndex(0); } if (event.key === "End") { event.preventDefault(); setActiveIndex(commands.length - 1); } if (event.key === "Enter") { event.preventDefault(); runCommand(selectedIndex); } }} placeholder="Type a command…" className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-hidden placeholder:text-muted-foreground" /></label>
      <div id="command-palette-results" className="max-h-[50vh] overflow-y-auto p-2" role="listbox" aria-label="Commands">{commands.length ? commands.map((command, index) => <button key={command.label} id={`command-${index}`} type="button" role="option" aria-selected={index === selectedIndex} onMouseEnter={() => setActiveIndex(index)} onClick={() => runCommand(index)} className={cn("flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", index === selectedIndex ? "bg-accent-soft text-accent" : "text-foreground")}><span className="flex min-w-0 items-center gap-2.5">{command.label === "Star Markdown Lens on GitHub" ? <Star aria-hidden="true" className="h-3.5 w-3.5 shrink-0 fill-current text-highlight" /> : null}<span className="truncate">{command.label}</span></span>{command.hint ? <kbd className="shrink-0 text-xs text-muted-foreground">{command.hint}</kbd> : null}</button>) : <p className="px-3 py-10 text-center text-sm text-muted-foreground" role="status">No matching commands.</p>}</div>
      <div aria-hidden="true" className="flex items-center gap-4 border-t border-border bg-surface px-4 py-2.5 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5"><kbd>↑</kbd><kbd>↓</kbd>to navigate</span>
        <span className="flex items-center gap-1.5"><kbd>↵</kbd>to run</span>
        <span className="ml-auto flex items-center gap-1.5"><kbd>esc</kbd>to close</span>
      </div>
    </DialogShell>
  );
}

function FormatGuide({ onClose }: { onClose: () => void }) {
  return (
    <DialogShell onClose={onClose} labelledBy="formats-title" className="max-w-lg p-6">
      <DialogHeader titleId="formats-title" title="Local format support" description="Files are processed in this browser. Nothing is uploaded." closeLabel="Close format guide" onClose={onClose} />
      <div className="mt-5 divide-y divide-border overflow-hidden rounded-xl border border-border">{converterCapabilities.map((capability) => <div key={capability.label} className="grid grid-cols-[120px_1fr] gap-4 px-4 py-3 text-sm"><strong className="font-semibold">{capability.label}</strong><span className="text-muted-foreground">{capability.extensions}</span></div>)}</div>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">Legacy DOC, PPT, and XLS files must be exported to their modern formats. PDF and Office layout is inferred and should be reviewed after conversion.</p>
    </DialogShell>
  );
}

function ConversionReportDialog({ document, onClose }: { document: DocumentRecord; onClose: () => void }) {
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

function ShareLinkDialog({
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

function SharedDocumentDialog({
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

function ReportFact({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return <div className={cn("bg-panel p-3", wide && "col-span-2")}><dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">{label}</dt><dd className="mt-1 wrap-break-word font-mono text-xs">{value}</dd></div>;
}

function ReportList({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return <section className="mt-5"><h3 className="text-sm font-semibold">{title}</h3>{items.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-muted-foreground">{items.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="mt-2 text-sm text-muted-foreground">{empty}</p>}</section>;
}

function countWords(markdown: string) {
  return markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
}

function clearShareFragment() {
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}

function readPdfSettings(): PdfSettings {
  const raw = readLocalPreference(PDF_SETTINGS_KEY);
  if (!raw) return DEFAULT_PDF_SETTINGS;
  try {
    return normalizePdfSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_PDF_SETTINGS;
  }
}

function readLocalPreference(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalPreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // IndexedDB workspace persistence is handled separately.
  }
}

function removeLocalPreference(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Preference storage is optional.
  }
}

function railDisplay(desktopOpen: boolean, mobileOpen: boolean) {
  if (mobileOpen && desktopOpen) return "flex";
  if (mobileOpen) return "flex lg:hidden";
  if (desktopOpen) return "hidden lg:flex";
  return "hidden";
}

function RailHeader({ label, onClose }: { label: string; onClose: () => void }) {
  return <header className="flex h-11 shrink-0 items-center justify-between pl-3.5 pr-0.5"><span className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">{label}</span><IconButton icon={X} label={`Hide ${label}`} onClick={onClose} compact /></header>;
}

function TopButton({ icon: Icon, label, onClick, emphasis, active, expanded, controls, className, compactAtNarrow, disabled }: { icon: typeof FileText; label: string; onClick: () => void; emphasis?: boolean; active?: boolean; expanded?: boolean; controls?: string; className?: string; compactAtNarrow?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={compactAtNarrow ? label : undefined} aria-expanded={expanded} aria-controls={controls} className={cn("inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:cursor-default disabled:opacity-50", emphasis ? "bg-accent font-semibold text-accent-foreground shadow-soft hover:bg-accent/90" : "text-muted-foreground hover:bg-muted hover:text-foreground", active && !emphasis && "bg-muted text-foreground", className)}><Icon aria-hidden="true" className="h-3.5 w-3.5" /><span className={compactAtNarrow ? "max-[380px]:hidden" : undefined}>{label}</span></button>;
}

function IconButton({ icon: Icon, label, hasPopup, onClick, compact, className, disabled }: { icon: typeof FileText; label: string; hasPopup?: "dialog"; onClick: () => void; compact?: boolean; className?: string; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} aria-haspopup={hasPopup} title={label} className={cn("inline-flex shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50", compact ? "h-11 w-11" : "h-9 w-9", className)}><Icon aria-hidden="true" className="h-4 w-4" /></button>;
}

function MenuAction({ icon: Icon, label, detail, hasPopup, onClick }: { icon: typeof FileText; label: string; detail?: string; hasPopup?: "dialog"; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" tabIndex={-1} aria-haspopup={hasPopup} onClick={onClick} className={cn("group flex w-full gap-2.5 rounded-lg px-2.5 text-left text-xs text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring", detail ? "items-start py-2" : "h-9 items-center")}>
      <Icon aria-hidden="true" className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-accent group-focus-visible:text-accent", detail && "mt-0.5")} />
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {detail ? <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">{detail}</span> : null}
      </span>
    </button>
  );
}

function QuickExport({ label, onClick, ariaLabel }: { label: string; onClick: () => void; ariaLabel?: string }) {
  return <button type="button" onClick={onClick} aria-label={ariaLabel} className="min-w-11 border-r border-border px-2.5 font-mono text-[10px] text-muted-foreground transition-colors last:border-r-0 hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">{label}</button>;
}

function PanelLoading({ label }: { label: string }) {
  return <div className="flex h-full items-center justify-center gap-2 text-xs text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-accent" />{label}</div>;
}

function relativeTime(timestamp: number) {
  const difference = Date.now() - timestamp;
  if (difference < 60_000) return "now";
  if (difference < 3_600_000) return `${Math.floor(difference / 60_000)}m`;
  if (difference < 86_400_000) return `${Math.floor(difference / 3_600_000)}h`;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(timestamp);
}
