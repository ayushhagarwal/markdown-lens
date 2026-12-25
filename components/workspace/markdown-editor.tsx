"use client";

import { memo, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { ExternalChange, useCodeMirror } from "@uiw/react-codemirror";
import { markdown as markdownLanguage } from "@codemirror/lang-markdown";
import { history, isolateHistory } from "@codemirror/commands";
import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { getSearchQuery, openSearchPanel } from "@codemirror/search";
import { Compartment, Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap, ViewPlugin, type Command, type ViewUpdate } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { clipboardImageFiles } from "@/lib/clipboard-images";
import { insertLink, toggleInlineFormat, wrapSelection, type InlineFormat } from "@/lib/editor-formatting";
import { clipboardHtmlToMarkdown, fitPastedMarkdown, formattedClipboardHtml } from "@/lib/smart-paste";

const MAX_COUNTED_MATCHES = 10_000;
const BASIC_SETUP = {
  lineNumbers: true,
  foldGutter: false,
  highlightActiveLine: true,
  highlightActiveLineGutter: true,
  bracketMatching: true,
  autocompletion: false,
  searchKeymap: true,
  // Added below in a compartment, so each document starts with its own undo history.
  history: false,
};
const undoHistory = new Compartment();

/** Shows another document: its text, the cursor at the start and nothing to undo. */
function loadDocument(view: EditorView, text: string) {
  view.dispatch({ effects: undoHistory.reconfigure([]) });
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: 0 },
    annotations: ExternalChange.of(true),
  });
  view.dispatch({ effects: undoHistory.reconfigure(history()) });
  view.scrollDOM.scrollTo(0, 0);
}

/**
 * Brand-aligned Markdown token colors. Uses theme CSS variables so one style
 * serves light and dark mode, and runs at highest precedence so it wins over
 * the base themes' heading underline (light) and coral headings (dark).
 */
const markdownHighlightStyle = HighlightStyle.define([
  { tag: tags.heading, color: "hsl(var(--accent))", fontWeight: "700", textDecoration: "none" },
  { tag: tags.strong, color: "hsl(var(--foreground))", fontWeight: "700" },
  { tag: tags.emphasis, color: "hsl(var(--foreground))", fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "hsl(var(--accent))", textDecoration: "none" },
  { tag: [tags.monospace, tags.labelName], color: "hsl(var(--muted-foreground))" },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.meta], color: "hsl(var(--muted-foreground))" },
  { tag: tags.quote, color: "hsl(var(--muted-foreground))", fontStyle: "italic" },
]);
const markdownHighlighting = Prec.highest(syntaxHighlighting(markdownHighlightStyle));

export type FormatCommand = InlineFormat | "link";

function runFormat(view: EditorView, format: FormatCommand) {
  if (view.state.readOnly) return false;
  view.dispatch(format === "link" ? insertLink(view.state) : toggleInlineFormat(view.state, format));
  return true;
}

const formatCommand = (format: FormatCommand): Command => (view) => runFormat(view, format);

/** Goes before the default keys, where Mod-i selects the paragraph around the cursor. */
const formatting = Prec.high([
  keymap.of([
    { key: "Mod-b", run: formatCommand("bold"), preventDefault: true },
    { key: "Mod-i", run: formatCommand("italic"), preventDefault: true },
    { key: "Mod-e", run: formatCommand("code"), preventDefault: true },
    { key: "Mod-Shift-x", run: formatCommand("strikethrough"), preventDefault: true },
    { key: "Mod-Shift-k", run: formatCommand("link"), preventDefault: true },
  ]),
  EditorView.inputHandler.of((view, from, to, text) => {
    const { main } = view.state.selection;
    if (from !== main.from || to !== main.to) return false;
    const wrap = wrapSelection(view.state, text);
    if (wrap) view.dispatch(wrap);
    return wrap !== null;
  }),
]);

/** Id of the text that explains how the keyboard leaves the editor. */
const EDITOR_KEYBOARD_HINT_ID = "markdown-editor-keyboard-hint";
const accessibleName = EditorView.contentAttributes.of({
  "aria-label": "Markdown editor",
  "aria-describedby": EDITOR_KEYBOARD_HINT_ID,
});

class SearchMatchStatus {
  private timer: number | null = null;

  constructor(private view: EditorView) {
    this.schedule();
  }

  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.transactions.length) this.schedule();
  }

  destroy() {
    if (this.timer !== null) window.clearTimeout(this.timer);
  }

  private schedule() {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.render();
    }, 0);
  }

  private render() {
    const panel = this.view.dom.querySelector<HTMLElement>(".cm-search");
    if (!panel) return;

    let output = panel.querySelector<HTMLOutputElement>("[data-search-match-status]");
    if (!output) {
      output = document.createElement("output");
      output.dataset.searchMatchStatus = "";
      output.setAttribute("aria-live", "polite");
      output.setAttribute("aria-atomic", "true");
      panel.append(output);
    }

    output.textContent = describeSearchMatches(this.view);
  }
}

const searchMatchStatus = ViewPlugin.fromClass(SearchMatchStatus);

function describeSearchMatches(view: EditorView) {
  const query = getSearchQuery(view.state);
  if (!query.search) return "Enter a search term.";
  if (!query.valid) return "Invalid regular expression.";

  const selection = view.state.selection.main;
  let total = 0;
  let current = 0;
  const cursor = query.getCursor(view.state);
  for (let result = cursor.next(); !result.done; result = cursor.next()) {
    const match = result.value;
    total += 1;
    if (match.from === selection.from && match.to === selection.to) current = total;
    if (total >= MAX_COUNTED_MATCHES) break;
  }

  if (total === 0) return "No matches.";
  const totalLabel = total >= MAX_COUNTED_MATCHES ? `${MAX_COUNTED_MATCHES.toLocaleString()}+` : total.toLocaleString();
  return current ? `${current.toLocaleString()} of ${totalLabel} matches` : `${totalLabel} matches`;
}

/** Puts the plain text back in place of the converted Markdown; false when the text has changed. */
export type RevertPaste = () => boolean;

function isInCode(view: EditorView, position: number) {
  for (let node: ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]> | null = syntaxTree(view.state).resolveInner(position, -1); node; node = node.parent) {
    if (/^(?:FencedCode|CodeBlock|InlineCode)$/.test(node.name)) return true;
  }
  return false;
}

/**
 * Pastes formatted clipboard content as Markdown. The plain text goes in at once and is
 * replaced when the conversion is ready, so typing is never blocked, a failed conversion
 * loses nothing, and one undo returns to the plain text. Returns false to leave the paste
 * to the caller.
 */
function pasteFormatted(view: EditorView, data: DataTransfer | null, onConverted: (revert: RevertPaste) => void) {
  const { state } = view;
  const html = formattedClipboardHtml(data);
  if (!html || !data || state.readOnly || state.selection.ranges.length > 1 || isInCode(view, state.selection.main.from)) return false;
  const { from, to } = state.selection.main;
  const plain = data.getData("text/plain").replace(/\r\n?/g, "\n");
  const document = state.doc;
  const swap = (current: string, next: string) => {
    if (!view.dom.isConnected || view.state.sliceDoc(from, from + current.length) !== current) return false;
    const end = from + current.length;
    view.dispatch({
      changes: { from, to: end, insert: next },
      ...(view.state.selection.main.head === end ? { selection: { anchor: from + next.length }, scrollIntoView: true } : {}),
      annotations: isolateHistory.of("full"),
    });
    return true;
  };

  view.dispatch({
    changes: { from, to, insert: plain },
    selection: { anchor: from + plain.length },
    scrollIntoView: true,
    userEvent: "input.paste",
    annotations: isolateHistory.of("full"),
  });
  void clipboardHtmlToMarkdown(html)
    .then((markdown) => {
      if (!markdown || markdown === plain.trim()) return;
      const text = fitPastedMarkdown(markdown, document.sliceString(0, from), document.sliceString(to));
      if (swap(plain, text)) onConverted(() => swap(text, plain));
    })
    .catch(() => undefined); // The plain text is already in place.
  return true;
}

export type MarkdownEditorActions = {
  focus: () => void;
  openSearch: () => void;
  revealLine: (line: number) => void;
  moveCursorToLine: (line: number) => void;
  insertText: (text: string) => void;
  format: (format: FormatCommand) => void;
  /** Pastes formatted content as Markdown; false when the clipboard has none. */
  pasteFormatted: (data: DataTransfer) => boolean;
  scrollElement: () => HTMLElement;
  /** The live CodeMirror view, for extensions' own commands (lint panel, etc.). */
  view: () => EditorView;
  cursorOffset: () => number;
  /** Replaces a range as one undoable change and leaves the cursor after it. */
  replaceRange: (from: number, to: number, text: string) => void;
  /** Replaces the whole document as one undoable change, keeping the cursor near its line. */
  replaceDocument: (text: string) => void;
};

export const MarkdownEditor = memo(function MarkdownEditor({
  value,
  session,
  theme,
  fontSize,
  lineWrap,
  extraExtensions,
  onChange,
  onCursorChange,
  onPasteImages,
  onPasteConverted,
  onReady,
}: {
  value: string;
  /** Changes when `value` is a different document rather than an edit to the one shown. */
  session: number;
  theme: "light" | "dark";
  fontSize: number;
  lineWrap: boolean;
  /** Additional CodeMirror extensions. Pass a stable array; a new identity reconfigures the editor. */
  extraExtensions?: readonly Extension[];
  /** `session` is the one the editor showed when the text was typed. */
  onChange: (value: string, session: number) => void;
  onCursorChange: (position: { line: number; column: number }) => void;
  onPasteImages: (files: File[]) => Promise<string[]>;
  /** Called after formatted content was pasted as Markdown. */
  onPasteConverted: (revert: RevertPaste) => void;
  onReady: (actions: MarkdownEditorActions) => void;
}) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const viewRef = useRef<EditorView | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const shownSession = useRef(session);
  /** Typed text the parent has not passed back as `value` yet. */
  const unseenEdits = useRef<string[]>([]);
  // One identity, so a new `onChange` does not reconfigure the editor.
  const handleChange = useCallback((next: string) => {
    unseenEdits.current.push(next);
    onChangeRef.current(next, shownSession.current);
  }, []);
  // The library's own `value` sync waits for a pause in typing, during which the editor would
  // still show, and report edits to, the document the parent has already left.
  useLayoutEffect(() => {
    const view = viewRef.current;
    const switched = shownSession.current !== session;
    shownSession.current = session;
    if (switched) {
      unseenEdits.current = [];
      if (view) loadDocument(view, value);
      return;
    }
    if (!view || value === view.state.doc.toString()) {
      unseenEdits.current = [];
      return;
    }
    const seen = unseenEdits.current.indexOf(value);
    if (seen >= 0) {
      // An earlier edit of ours coming back; newer ones are on their way.
      unseenEdits.current.splice(0, seen + 1);
      return;
    }
    unseenEdits.current = [];
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: ExternalChange.of(true),
    });
  }, [session, value]);
  const onPasteImagesRef = useRef(onPasteImages);
  onPasteImagesRef.current = onPasteImages;
  const onPasteConvertedRef = useRef(onPasteConverted);
  onPasteConvertedRef.current = onPasteConverted;
  /** Where images that are still being saved will go. */
  const pasteTargets = useRef(new Set<{ from: number; to: number }>());
  const handleUpdate = useCallback(
    (update: ViewUpdate) => {
      if (update.docChanged) {
        for (const target of pasteTargets.current) {
          const from = update.changes.mapPos(target.from, -1);
          // Text typed over the pasted-on selection stays, so the image goes in front of it.
          target.to = update.changes.touchesRange(target.from, target.to) ? from : update.changes.mapPos(target.to, -1);
          target.from = from;
        }
      }
      // onCursorChange must not re-render the workspace (see CursorStatus); it runs on every move.
      if (!update.selectionSet && !update.docChanged) return;
      const head = update.state.selection.main.head;
      const line = update.state.doc.lineAt(head);
      onCursorChange({ line: line.number, column: head - line.from + 1 });
    },
    [onCursorChange],
  );
  const extensions = useMemo(
    () => [
      undoHistory.of(history()),
      markdownLanguage(),
      markdownHighlighting,
      ...(lineWrap ? [EditorView.lineWrapping] : []),
      searchMatchStatus,
      formatting,
      accessibleName,
      ...(extraExtensions ?? []),
      EditorView.domEventHandlers({
        paste(event, view) {
          // Office apps add a picture of the selection, so formatted text comes before files.
          if (pasteFormatted(view, event.clipboardData, (revert) => onPasteConvertedRef.current(revert))) {
            event.preventDefault();
            return true;
          }
          const files = clipboardImageFiles(event.clipboardData);
          if (!files.length) return false;
          event.preventDefault();
          const { from, to } = view.state.selection.main;
          const insertAt = { from, to };
          pasteTargets.current.add(insertAt);
          const pastedInto = shownSession.current;
          void onPasteImagesRef.current(files).finally(() => pasteTargets.current.delete(insertAt)).then((snippets) => {
            // Another document is open by now: its text must not get this one's image.
            if (!snippets.length || shownSession.current !== pastedInto) return;
            const needsBreak = insertAt.from > 0 && view.state.sliceDoc(insertAt.from - 1, insertAt.from) !== "\n";
            const text = `${needsBreak ? "\n" : ""}${snippets.join("\n")}\n`;
            const selected = view.state.selection.main;
            const caretStayed = selected.from === insertAt.from && selected.to === insertAt.to;
            view.dispatch({
              changes: { from: insertAt.from, to: insertAt.to, insert: text },
              selection: caretStayed ? { anchor: insertAt.from + text.length } : undefined,
            });
          });
          return true;
        },
      }),
      EditorView.theme({
        "&": { height: "100%", backgroundColor: "transparent", fontSize: `${fontSize}px` },
        ".cm-scroller": {
          fontFamily: "var(--font-geist-mono), SFMono-Regular, Consolas, monospace",
          lineHeight: "1.72",
        },
        ".cm-content": { padding: "14px 0 80px" },
        ".cm-gutters": {
          backgroundColor: "transparent",
          borderRight: "1px solid hsl(var(--border) / 0.65)",
          color: "hsl(var(--muted-foreground) / 0.66)",
        },
        ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "hsl(var(--accent) / 0.055)" },
        ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": {
          backgroundColor: "hsl(var(--accent) / 0.22) !important",
        },
        ".cm-cursor": { borderLeftColor: "hsl(var(--accent))" },
        ".cm-panels": {
          backgroundColor: "hsl(var(--surface))",
          color: "hsl(var(--foreground))",
          borderColor: "hsl(var(--border))",
        },
        ".cm-search": { padding: "8px", gap: "6px" },
        ".cm-search [data-search-match-status]": {
          minWidth: "92px",
          color: "hsl(var(--muted-foreground))",
          fontSize: "11px",
          textAlign: "center",
        },
        ".cm-search input": {
          backgroundColor: "hsl(var(--background))",
          border: "1px solid hsl(var(--border))",
          borderRadius: "6px",
          padding: "5px 8px",
          color: "hsl(var(--foreground))",
        },
        ".cm-search button": {
          backgroundImage: "none",
          backgroundColor: "hsl(var(--muted))",
          border: "1px solid hsl(var(--border))",
          borderRadius: "6px",
          color: "hsl(var(--foreground))",
          padding: "4px 8px",
        },
      }),
    ],
    [extraExtensions, fontSize, lineWrap],
  );

  const { setContainer } = useCodeMirror({
    height: "100%",
    theme: theme === "dark" ? "dark" : "light",
    extensions,
    basicSetup: BASIC_SETUP,
    onChange: handleChange,
    onCreateEditor: (view) => {
      viewRef.current = view;
      loadDocument(view, valueRef.current);
      const lineAt = (lineNumber: number) => view.state.doc.line(Math.min(Math.max(1, lineNumber), view.state.doc.lines));
      const actions: MarkdownEditorActions = {
        focus: () => view.focus(),
        openSearch: () => void openSearchPanel(view),
        revealLine(lineNumber) {
          const line = lineAt(lineNumber);
          view.dispatch({ effects: EditorView.scrollIntoView(line.from, { y: "start" }) });
        },
        moveCursorToLine(lineNumber) {
          const line = lineAt(lineNumber);
          view.dispatch({
            selection: { anchor: line.from },
            effects: EditorView.scrollIntoView(line.from, { y: "center" }),
          });
          onCursorChange({ line: line.number, column: 1 });
          view.focus();
        },
        insertText(text) {
          const range = view.state.selection.main;
          view.dispatch({
            changes: { from: range.from, to: range.to, insert: text },
            selection: { anchor: range.from + text.length },
          });
          view.focus();
        },
        format(format) {
          runFormat(view, format);
          view.focus();
        },
        pasteFormatted(data) {
          const handled = pasteFormatted(view, data, (revert) => onPasteConvertedRef.current(revert));
          if (handled) view.focus();
          return handled;
        },
        scrollElement: () => view.scrollDOM,
        view: () => view,
        cursorOffset: () => view.state.selection.main.head,
        replaceRange(from, to, text) {
          view.dispatch({
            changes: { from, to, insert: text },
            selection: { anchor: from + text.length },
            scrollIntoView: true,
          });
          view.focus();
        },
        replaceDocument(text) {
          const current = view.state.doc.toString();
          if (current === text) return;
          const lineNumber = view.state.doc.lineAt(view.state.selection.main.head).number;
          view.dispatch({ changes: { from: 0, to: current.length, insert: text } });
          const line = view.state.doc.line(Math.min(lineNumber, view.state.doc.lines));
          view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true });
          view.focus();
        },
      };
      const publish = () => {
        if (!view.scrollDOM.isConnected) return;
        if (view.scrollDOM.clientHeight === 0) return;
        onReady(actions);
      };
      publish();
      const observer = new ResizeObserver(publish);
      observer.observe(view.scrollDOM);
    },
    onUpdate: handleUpdate,
  });

  return (
    <>
      <p id={EDITOR_KEYBOARD_HINT_ID} hidden>Tab indents. To leave the editor, press Escape, then Tab.</p>
      <div ref={setContainer} className={`cm-theme-${theme} h-full overflow-hidden`} />
    </>
  );
}, (previous, next) =>
  previous.value === next.value &&
  previous.session === next.session &&
  previous.theme === next.theme &&
  previous.fontSize === next.fontSize &&
  previous.lineWrap === next.lineWrap &&
  previous.extraExtensions === next.extraExtensions &&
  // Skipping a new callback would leave the editor calling one for the document shown before.
  previous.onChange === next.onChange &&
  previous.onCursorChange === next.onCursorChange &&
  previous.onPasteImages === next.onPasteImages &&
  previous.onPasteConverted === next.onPasteConverted);
// `onReady` is left out: it is only used when the editor is created.
