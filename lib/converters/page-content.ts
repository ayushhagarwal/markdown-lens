/** Menus, search boxes and site banners: parts of a page that are not its content. */
const FURNITURE =
  'nav, [role="navigation"], [role="search"], [role="banner"], [role="contentinfo"], dialog, [role="dialog"], template, [hidden]';
/** A main region shorter than this, and smaller than this share of the page, is not trusted. */
const MIN_MAIN_CHARACTERS = 200;
const MIN_MAIN_SHARE = 0.3;

/**
 * Leaves out navigation and other page furniture from a saved web page. Relies only on what
 * the page declares (`<main>`, `<nav>`, ARIA roles), never on class names or text density, so
 * ordinary HTML documents come through whole.
 */
export function mainPageContent(html: string): { html: string | HTMLElement; removed: boolean } {
  if (!/<(?:main|article|nav|header|footer)\b|\brole=/i.test(html)) return { html, removed: false };
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // Scripts would otherwise count as text when comparing sizes.
  body.querySelectorAll("script, style, noscript").forEach((element) => element.remove());
  const total = textLength(body);
  const root = mainRegion(body, total) ?? body;

  root.querySelectorAll(FURNITURE).forEach((element) => {
    // A page title placed inside a banner is content.
    if (!element.querySelector("h1")) element.remove();
  });
  if (root === body) {
    body.querySelectorAll("header, footer").forEach((element) => {
      if (!element.closest("article, main, section") && !element.querySelector("h1")) element.remove();
    });
  }
  const remaining = textLength(root);
  return remaining === 0 || remaining === total ? { html, removed: false } : { html: root, removed: true };
}

function mainRegion(body: HTMLElement, total: number) {
  for (const selector of ['main, [role="main"]', "article"]) {
    // Several candidates (a list of posts, say) means none of them is the page.
    const candidates = [...body.querySelectorAll<HTMLElement>(selector)].filter((element) => !element.parentElement?.closest(selector));
    if (candidates.length !== 1) continue;
    const length = textLength(candidates[0]);
    if (length >= MIN_MAIN_CHARACTERS || length >= total * MIN_MAIN_SHARE) return candidates[0];
  }
  return null;
}

function textLength(element: HTMLElement) {
  return (element.textContent ?? "").replace(/\s+/g, "").length;
}
