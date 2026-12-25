import type { DocumentVersion } from "@/lib/workspace/types";

export const DOCUMENT_VERSION_INTERVAL_MS = 2 * 60 * 1000;
export const MAX_DOCUMENT_VERSIONS = 100;
/** Long documents keep fewer versions, but never fewer than this many. */
const MIN_DOCUMENT_VERSIONS = 10;
const MAX_VERSION_CHARACTERS = 20_000_000;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The older a version, the wider the gap to the next one that is kept. */
const THINNING = [
  { until: HOUR, gap: 0 },
  { until: 6 * HOUR, gap: 20 * MINUTE },
  { until: 3 * DAY, gap: 3 * HOUR },
  { until: 30 * DAY, gap: DAY },
  { until: Number.POSITIVE_INFINITY, gap: 7 * DAY },
];

export function nextDocumentVersions(
  existing: readonly DocumentVersion[],
  next: DocumentVersion,
  now: number,
  options?: { force?: boolean },
) {
  if (!next.markdown.trim()) return existing;
  const newest = existing[0];
  if (newest?.markdown === next.markdown) return existing;
  if (!options?.force && newest && next.savedAt - newest.savedAt < DOCUMENT_VERSION_INTERVAL_MS) return existing;
  return thinVersions([next, ...existing.filter((version) => version.id !== next.id)], now);
}

/** Keeps every recent version and fewer the older they get, so the list reaches back for months. */
function thinVersions(versions: readonly DocumentVersion[], now: number) {
  const slots = new Set<string>();
  let characters = 0;
  const kept: DocumentVersion[] = [];
  for (const version of versions) {
    const age = now - version.savedAt;
    const step = THINNING.find(({ until }) => age < until) ?? THINNING[THINNING.length - 1];
    if (step.gap) {
      const slot = `${step.gap}:${Math.floor(version.savedAt / step.gap)}`;
      if (slots.has(slot)) continue;
      slots.add(slot);
    }
    characters += version.markdown.length;
    if (kept.length >= MAX_DOCUMENT_VERSIONS || (kept.length >= MIN_DOCUMENT_VERSIONS && characters > MAX_VERSION_CHARACTERS)) break;
    kept.push(version);
  }
  return kept;
}

/** True when an edit removed so much that the text before it deserves its own version. */
export function removesMuchText(before: string, after: string) {
  return before.length - after.length > Math.max(200, before.length * 0.2);
}

export function versionTimeLabel(savedAt: number, now = Date.now()) {
  const difference = Math.max(0, now - savedAt);
  if (difference < 60_000) return "Just now";
  if (difference < HOUR) {
    const minutes = Math.floor(difference / 60_000);
    return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  }
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(savedAt);
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  if (savedAt >= startOfToday) return `Today, ${time}`;
  if (savedAt >= new Date(startOfToday - 1).setHours(0, 0, 0, 0)) return `Yesterday, ${time}`;
  const sameYear = new Date(savedAt).getFullYear() === new Date(now).getFullYear();
  const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(savedAt);
  return `${date}, ${time}`;
}
