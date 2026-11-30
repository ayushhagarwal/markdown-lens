/**
 * The workspace mounts one preview per layout and CSS hides the other. Exports and outline
 * jumps must use the one on screen, because diagrams and remote images are opened per preview.
 * Falls back to the first mounted preview when none is visible.
 */
export function pickVisiblePreview(...previews: readonly (HTMLElement | null)[]) {
  const mounted = previews.filter((preview): preview is HTMLElement => preview !== null);
  return mounted.find((preview) => preview.getClientRects().length > 0) ?? mounted[0] ?? null;
}
