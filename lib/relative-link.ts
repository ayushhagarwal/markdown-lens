/**
 * True for a link to a path, such as `notes.md` or `/docs`, or to nothing. Links within the
 * document, to another site, or with a scheme such as `mailto:` are not relative.
 */
export function isRelativeLink(href: string | null | undefined): href is string {
  return typeof href === "string" && !/^(?:#|\/\/|[a-z][a-z\d+.-]*:)/i.test(href);
}
