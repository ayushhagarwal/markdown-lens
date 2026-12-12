// Applies lint fixes to a plain string, so tests can check fix results without CodeMirror.
import { selectLintFixes } from "@/lib/markdown-format";
import type { MarkdownIssue } from "@/lib/markdown-lint";

/** Applies every non-overlapping fix in `issues` (offsets refer to `markdown`). */
export function applyLintFixes(markdown: string, issues: readonly MarkdownIssue[]): string {
  const fixes = selectLintFixes(issues).filter((fix) => fix.to <= markdown.length);
  if (!fixes.length) return markdown;
  let result = "";
  let last = 0;
  for (const fix of fixes) {
    result += markdown.slice(last, fix.from) + fix.insert;
    last = fix.to;
  }
  return result + markdown.slice(last);
}
