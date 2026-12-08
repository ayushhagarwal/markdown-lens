export type Theme = "light" | "dark";

/**
 * Switches the page theme in one paint. Every element with a colour transition
 * would otherwise fade separately, so the page took about a second to settle.
 */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  const pause = document.createElement("style");
  pause.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.append(pause);
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  // Apply the new colours while transitions are off, then turn them back on.
  void window.getComputedStyle(root).color;
  window.setTimeout(() => pause.remove(), 1);
}
