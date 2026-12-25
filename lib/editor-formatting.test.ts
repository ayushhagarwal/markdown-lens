// @vitest-environment node
import { EditorState } from "@codemirror/state";
import { describe, expect, test } from "vitest";
import { insertLink, toggleInlineFormat, wrapSelection, type InlineFormat } from "@/lib/editor-formatting";

/** `[` and `]` mark the selection, `|` a cursor. */
function stateOf(marked: string) {
  const cursor = marked.indexOf("|");
  if (cursor >= 0) return EditorState.create({ doc: marked.replace("|", ""), selection: { anchor: cursor } });
  const from = marked.indexOf("[");
  const to = marked.indexOf("]") - 1;
  return EditorState.create({ doc: marked.replace("[", "").replace("]", ""), selection: { anchor: from, head: to } });
}

function show(state: EditorState) {
  const { from, to, empty } = state.selection.main;
  const text = state.doc.toString();
  return empty ? `${text.slice(0, from)}|${text.slice(from)}` : `${text.slice(0, from)}[${text.slice(from, to)}]${text.slice(to)}`;
}

const toggle = (marked: string, format: InlineFormat) => {
  const state = stateOf(marked);
  return show(state.update(toggleInlineFormat(state, format)).state);
};

describe("inline formatting", () => {
  test.each<[InlineFormat, string, string]>([
    ["bold", "a [word] b", "a **[word]** b"],
    ["bold", "a **[word]** b", "a [word] b"],
    ["bold", "a [**word**] b", "a [word] b"],
    ["bold", "a __[word]__ b", "a [word] b"],
    ["italic", "a [word] b", "a *[word]* b"],
    ["italic", "a **[word]** b", "a ***[word]*** b"],
    ["italic", "a ***[word]*** b", "a **[word]** b"],
    ["bold", "a ***[word]*** b", "a *[word]* b"],
    ["strikethrough", "[word]", "~~[word]~~"],
    ["code", "`[word]`", "[word]"],
    ["bold", "wo|rd", "**wo|rd**"],
    ["bold", "**wo|rd**", "wo|rd"],
    ["bold", "word|", "**word|**"],
    ["bold", "a | b", "a **|** b"],
    ["bold", "[ word ]", " **[word]** "],
    ["bold", "[- one\n\n- [ ] two]", "- **[one**\n\n- [ ] **two]**"],
  ])("%s: %s", (format, before, after) => {
    if (before.includes("[ ] two")) {
      // The task marker's own brackets would confuse the notation.
      const doc = "- one\n\n- [ ] two";
      const state = EditorState.create({ doc, selection: { anchor: 0, head: doc.length } });
      const next = state.update(toggleInlineFormat(state, format)).state;
      expect(next.doc.toString()).toBe("- **one**\n\n- [ ] **two**");
      expect(next.update(toggleInlineFormat(next, format)).state.doc.toString()).toBe(doc);
      return;
    }
    expect(toggle(before, format)).toBe(after);
  });

  test("makes links", () => {
    const text = stateOf("see [docs] here");
    const linked = text.update(insertLink(text)).state;
    expect(linked.doc.toString()).toBe("see [docs](https://) here");
    expect(linked.sliceDoc(linked.selection.main.from, linked.selection.main.to)).toBe("https://");
    const address = stateOf("[https://example.com]");
    expect(show(address.update(insertLink(address)).state)).toBe("[|](https://example.com)");
  });

  test("typing a marker wraps the selection", () => {
    const state = stateOf("a [word] b");
    const once = state.update(wrapSelection(state, "*")!).state;
    expect(show(once)).toBe("a *[word]* b");
    expect(show(once.update(wrapSelection(once, "*")!).state)).toBe("a **[word]** b");
    expect(wrapSelection(state, "x")).toBeNull();
    expect(wrapSelection(stateOf("wo|rd"), "*")).toBeNull();
  });
});
