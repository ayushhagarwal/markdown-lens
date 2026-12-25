# Changelog

All notable Markdown Lens changes are documented here.

## v2.5.2 - 2026-12-25

### Fixed

- Word: code keeps its characters, indentation and line breaks. Table cells keep links, bold, italics, pictures and line breaks. Images keep the author's description, and superscript numbers such as m² no longer turn into footnotes that point nowhere.
- ZIP: files that were not opened are named, in the editor and in the batch report. Archives made on a Mac with accented or non-Latin file names open, and many large files no longer make the whole ZIP fail.
- EPUB: chapters with spaces or accents in their file names are no longer skipped, a chapter missing from the file is reported, and books with more than 100 files open. So do Word documents with more than 100 parts.
- PowerPoint: pictures a browser cannot show, such as EMF and WMF, are reported instead of saved as broken images. Slide order and pictures are right in decks from tools that write full paths.
- Excel: workbooks from tools that leave out cell references or prefix their elements keep all their values.
- JSON and XML keep every value as written: long IDs, trailing zeros, repeated keys, comments, and the order of elements and text.
- JPEGs with large colour profiles or other metadata open.
- Exporting to ZIP moves images whose description has square brackets along with the rest.

## v2.5.1 - 2026-12-25

### Fixed

- Text typed right after permanently deleting a document goes into the editor. Focus could jump to the document list a moment after the dialog closed.

## v2.5.0 - 2026-12-25

Fixes for lost and overwritten text, safer backups, formatting shortcuts and a better fit on small screens.

### Added

- Shortcuts for bold (`Cmd/Ctrl+B`), italic (`Cmd/Ctrl+I`), code (`Cmd/Ctrl+E`), strikethrough (`Cmd/Ctrl+Shift+X`) and links (`Cmd/Ctrl+Shift+K`). Typing a Markdown marker over selected text wraps it.
- Undo after moving a document to Trash.

### Changed

- Restoring a backup adds its documents to the ones already here instead of being refused. A document whose text is different is added as a copy.
- Versions reach back for months, with fewer kept the older they get, and one is kept before a large deletion. Each shows its date and time.
- Phones and computers use the same editor and preview, so switching panes keeps your place and undo history, and the outline works on phones.
- Menus, dialogs, the top bar and the table editor fit small screens. The File types button shows only on wide ones.
- The preview of a long document updates after a pause in typing, so typing stays quick.
- Compare wraps long lines.

### Fixed

- Typing right after switching documents, creating one or importing a file no longer puts one document's text into another. A file that finishes importing while you type waits in Documents, with a button to open it.
- Undo stays inside the open document. It used to bring back the text of the one shown before.
- Text typed just before a reload or a closed tab is kept, and typing without a pause is saved every two seconds.
- Typing with no document open starts a new one, and permanently deleting the open document closes it. Text typed there used to be lost.
- "Reload from disk" always keeps the replaced draft in Versions, as it says.
- Compare, the table editor, PDF export and Prepare for AI open offline. If one cannot be downloaded, a message says so and the editor stays open.
- Documents with more than eight Mermaid diagrams are previewed and exported in full. When a preview is paused for another reason, HTML, PDF and rich text exports say so instead of leaving text out.
- Cancelling OCR of a scanned PDF stops it right away and the next file opens. It used to stay on "Reading scanned page" and block every file after it. Stop in Batch convert works the same way.
- Cancelling OCR of an image stops it. It used to carry on and open the document anyway.
- A document you renamed keeps its name when you start typing in it, and typing in one empty document no longer renames another.
- Saving to a file and switching documents right away writes the document you saved. It used to write the other one's text into the file.
- Text typed while a pasted image is being saved is kept, and pasting an image no longer overwrites what another tab saved.
- One old SVG image or a very long image description no longer stops a whole backup from being restored. The backup leaves out what it cannot hold and says so.
- Converting a file dated before 1970 no longer makes its document disappear after a reload. Documents lost that way come back.
- Format document keeps table rows without a pipe in their table, leaves code that quotes a fence alone, numbers `1.` and `1)` lists separately, and no longer turns a line at the top into front matter.
- The table editor no longer opens on tables inside comments, HTML and indented code, where it could remove the closing tag.
- Renaming, trashing and restoring a document no longer overwrite text saved in another tab.
- A document's title follows its first heading as you type. It used to stop after the first letter.
- When browser storage fails, the app keeps trying and saves what it kept in memory once storage works again.
- Text files that are not UTF-8 open with the right characters, and a message says that saving converts them.
- Format document leaves math, nested lists and HTML tags as they are, and keeps the cursor and scroll position.
- The Mac's own Ctrl shortcuts, such as Ctrl+K and Ctrl+N, work in the editor.
- Focus returns to where it was after closing a dialog, the command palette or a menu, and screen readers announce the editor by name.

## v2.4.0 - 2026-12-23

Jupyter notebook conversion and OCR in 10 languages.

### Added

- Jupyter notebooks: open an `.ipynb` file to get its text, code and saved outputs as Markdown. Tables become Markdown tables, plots and pasted images are kept as document images, and math output becomes `$$` blocks. The code is never run. Also in batch convert and ZIP import, with a page at `/jupyter-to-markdown`.
- OCR in 10 languages: English, Chinese (Simplified), French, German, Hindi, Italian, Japanese, Korean, Portuguese and Spanish, for scanned PDFs, images and batch conversion. Choose the language when you run OCR; it is remembered for next time. Each language downloads from this site the first time it is used, and nothing is uploaded.

### Changed

- Upgraded to Mermaid 13. Diagrams have a new default look in the light and dark themes, and arrowheads and other line-end marks are now drawn by Mermaid itself. The hand-drawn look (`look: handDrawn`) is no longer part of Mermaid, so those diagrams use the standard look.
- Updated Next.js to 16.5.3 and the icon set to 1.94.0.

### Fixed

- Chinese and Japanese PDFs no longer get spaces inside sentences where a line wraps.
- Dropdowns in dialogs can be reached with Tab in both directions.
- An OCR download that fails now says so and offers Retry, instead of leaving the import running forever.
- Sankey diagrams show the flows between their bars, in the light and dark themes.

## v2.3.0 - 2026-12-23

Batch conversion, smart paste and Prepare for AI, with more complete PowerPoint, Word, Excel and EPUB conversion.

### Added

- Batch convert to ZIP: convert many files or a whole folder at once and download the Markdown as one ZIP that keeps the folder structure. Each document's images go in its own `assets/` folder, image links can be standard Markdown or Obsidian embeds, front matter (title, source file, date) is optional, and `conversion-report.md` lists warnings and files that were not converted. OCR for scans is a single opt-in for the whole batch. The results can also be added to Documents.
- Export all as Markdown: every document in the workspace as a `.md` file, with its images, in one ZIP. In the Export menu, the command palette and the tools list.
- PowerPoint tables, charts and image descriptions are converted where they sit on each slide, in presentation order. Decks of about 25 slides or more, which could be refused, now open.
- Word equations are converted to LaTeX, as `$` inline math or `$$` blocks. They used to disappear from the result.
- Smart paste: formatted text pasted from web pages, Google Docs, Word, Excel or Sheets arrives as Markdown, with headings, lists, tables, links and code kept. "Use plain text" or Undo goes back, `⌘/Ctrl ⇧ V` pastes plain text, and pasting inside a code block never converts.
- Prepare for AI: turn one or more documents into text for an AI assistant. Images, page markers and link addresses can be left out, long documents split at headings into parts that say where they belong, and a token estimate updates as you choose. Nothing is sent anywhere.
- A "Bug or feature request" button in the editor opens an email to support.

### Changed

- Saved web pages are converted without their menus, banners and footers when the page marks its main content. The conversion report says so.

### Fixed

- Excel dates, times, percentages and TRUE/FALSE values are written as readable values instead of the numbers Excel stores (`2025-12-09`, not `46000`).
- Excel cells with rich text or preserved spaces no longer pick up formatting attributes, and phonetic guides are left out.
- CSV, HTML, XML, JSON and text files that are not UTF-8 are read in their declared or detected encoding, with a warning when it was detected.
- EPUB images are kept as document assets. Images that cannot be stored are reported instead of leaving broken links.
- Returning visitors and installed apps are offered the new editor after every release. The offline cache version had not changed since v2.0.0, so they could stay on an old editor.
- Documents with a very long title or conversion warning no longer disappear from the workspace. Ones that were hidden earlier come back the next time the editor opens.
- A workspace backup that has to leave out a very large document, or that is too big to be restored, now says so.
- A malformed HTML file, a nearly empty but very wide Excel sheet, or an Excel or EPUB file that repeats one part many times no longer freezes the page. Conversion stops with a message.
- The "Saving…" status no longer sticks when an edit is undone before it is saved.

### Security

- Image names from a restored backup can no longer place files outside the image folder of an exported ZIP.
- The site's content security policy blocks inline event handlers such as `onerror`.
- `cross-spawn`, a development dependency, is pinned to a version without its Windows injection advisories.

### Tests

- An end-to-end test reads a generated scanned PDF with local OCR, and another runs a batch conversion and checks the downloaded ZIP.

## v2.2.1 - 2026-12-08

A stability release: fixes for problems found while using Markdown Lens as a new user.

### Changed

- Up to 20 versions of each document are kept on this device, up from 4.
- Opening a share link takes one plain-language dialog that shows the title and length and leaves your other documents as they are.
- Command search also matches keywords, so "pdf" or "docx" finds Open or convert. A command turns automatic diagram rendering on or off.
- The sample PDF is a short handbook with headings, a list and a table, so it shows what a conversion produces.
- The conversion report uses plain labels (converter name, time, unpacked size).
- The home page shows ⌘K on Mac and Ctrl K elsewhere. ⌘/Ctrl N is only advertised in the installed app, because browsers keep it for a new window.

### Fixed

- Two open tabs no longer overwrite each other. Changes saved in one tab appear in the other, and if both edited the same document, the second save is kept as a copy titled "(edited in another tab)".
- The preview renders GitHub-safe raw HTML (`<br>`, `<details>`, `<kbd>` and similar), GitHub alerts (`> [!NOTE]`, `[!WARNING]` and the rest) and links to footnotes and headings, and hides HTML comments. PDF and HTML exports style alerts too.
- The Ln/Col indicator follows the cursor again.
- PDFs only warn when tables were rebuilt from the page layout, not on every file.
- Failed imports name the file, show a toast, link to the supported formats, and only offer Retry when retrying can help. Empty Markdown files open as blank documents.
- A "Create share link" dialog no longer stays open behind a newly opened shared document.
- "Always render" keeps Mermaid diagrams rendering after a reload.
- An empty document no longer shows "1 min read".
- Switching between light and dark mode is instant instead of fading over about a second.
- Home page format chips keep a tidy grid between 1024 and 1280 px and "PowerPoint" fits its chip. The tool search appears once, and touch devices are no longer told to drop files.
- On phones the editor shows the document title, the commands button uses a search icon, and Ln/Col is hidden.

## v2.2.0 - 2026-12-08

### Added

- Scanned PDFs: pages with no text layer can be read with local English OCR. Markdown Lens asks before running it, reads only the scanned pages, marks each one with its confidence, and lists low-confidence pages in the conversion report.
- PDF tables: text laid out in aligned columns becomes a Markdown table, including right-aligned numbers and wrapped cells. The conversion report counts the tables found.

## v2.1.0 - 2026-12-04

### Added

- Open Markdown files and whole folders from disk and save back in place, with external-change detection and a download fallback in browsers without the File System Access API.
- Export to Word (.docx) with real heading styles and tables, save as PDF with paper size, margins and page numbers, and copy as rich text for Docs, Gmail or Notion.
- Markdown issues: inline lint diagnostics with quick fixes, plus Format document and Fix all.
- A visual table editor that accepts spreadsheet pastes, and a `/` slash menu for inserting blocks.
- Side-by-side and unified diffs between local versions, documents, or pasted text.
- Buy me a coffee links in the footer, the About section, the command palette, and a one-time note after your tenth export.
- New Markdown to PDF and Markdown to Word pages.

### Changed

- The home page is now a workbench: a drop zone, your recent documents, and every tool in one grid, grouped by stage (Bring in, Write, Check, Ship, Organise), filterable and searchable. On desktop a side rail lists the stages and keeps Star on GitHub and Buy me a coffee in view, as two equal, gently animated buttons. The longer explanations moved below the tools.
- Tools on the home page open the editor with that tool already running, through `/editor?tool=<id>` links (for example `?tool=compare` or `?tool=export-word`). `/editor?doc=<id>` opens a specific document.
- The editor has a Tools button that lists every tool by stage.
- Requires Node.js 26.13.1 (current LTS) and npm 11.20.
- Upgraded to Tailwind CSS 4, ESLint 10, Vitest 5, jsdom 31, and Mermaid 12, and refreshed all other dependencies to their latest releases. The site renders the same as before.
- Removed the unused `@tailwindcss/typography` plugin and `autoprefixer` (Tailwind 4 handles vendor prefixes).

### Fixed

- PDF and HTML exports keep Mermaid labels and colours, KaTeX fonts, and wide tables and long URLs that were clipped before, and export the visible preview.
- Mermaid arrowheads, class-diagram symbols, ER cardinality marks, and sequence number badges now appear in the preview and in PDF and HTML exports. They are drawn as plain shapes, so the SVG sanitizer still removes every `url()` reference.
- Outline entries, the lint status chip, and the font size buttons now include their visible text in their accessible names.

### Security

- Imported and restored image assets are limited to raster types (PNG, JPEG, GIF, WebP, AVIF, BMP). SVG and other scriptable types from Word, PowerPoint, the clipboard, or workspace backups are no longer stored or exposed as same-origin `blob:` URLs, and existing stored SVG assets are no longer displayed.
- The Content Security Policy now limits `connect-src` to the app's own origin.
- Mermaid SVG output strips SVG animation elements (`animate`, `set`, and related) that could rewrite links.
- Updated `fast-xml-parser` and pinned patched `katex`, `minimatch`, `postcss-selector-parser`, and `zod`; `npm audit` reports no known vulnerabilities.
- CI runs with a read-only `GITHUB_TOKEN`.

## v2.0.0 - 2026-11-12

### Changed

- Introduced a new visual design system with matching light and dark themes, shared tokens, and restyled cards, buttons, chips, and code blocks.
- Redesigned the homepage, format converter pages, supported-formats page, Markdown cheat sheet, and the 404 recovery page around the new design system; the site header is now sticky and the mobile menu is a floating card.
- Redesigned the editor: top bar, Documents and Outline rails, status bar, toasts, dialogs, and command palette.
- Editor Markdown syntax colors now follow the theme accent instead of underlined (light) or coral (dark) headings.

### Added

- An optional, one-time GitHub star prompt after the second successful conversion or the third export; it never appears again once shown or dismissed.
- GitHub star links in the site header, homepage open-source section, footer, and editor top bar.
- Markdown versions of every public page, served at `.md` URLs or with `Accept: text/markdown`, plus `/AGENTS.md`.
- `/about` and `/privacy` pages.

### Accessibility

- Fixed axe color-contrast and scrollable-region findings in the redesign; cheat sheet example previews render `# Heading` as a second-level heading so the page keeps a single `h1`.
- Wide tables on converter pages and the cheat sheet are keyboard-focusable labelled regions.
- Long toast and import-error messages wrap within the viewport on small screens.

### Performance

- Heavy editor, preview, and converter code stays lazily loaded; the service worker cache version is bumped for the new release.

## v0.9.4 - 2026-07-11

### Testing

- Added desktop and mobile homepage contracts for metadata, structured data, theme initialization, mobile navigation, and responsive product-preview tabs.
- Added homepage axe coverage requiring no serious or critical accessibility violations.

## v0.9.3 - 2026-07-11

### Changed

- Rebuilt the homepage around a restrained product-led hero, a continuous local conversion workflow, and a compact privacy/open-source close.
- Replaced crowded capability and FAQ sections with dedicated format and guide links.
- Added a responsive code-native workspace preview with mobile Markdown and Preview tabs.
- Removed homepage FAQ structured data while preserving WebSite, WebPage, and SoftwareApplication metadata.

## v0.9.2 - 2026-07-11

### Changed

- Simplified the shared marketing header and footer around Formats, Guide, Security, GitHub, and one workspace action.
- Made graphite the first-visit homepage theme while preserving saved theme preferences and the adaptive light presentation.
- Updated the public product title to position Markdown Lens as a local document-to-Markdown workspace.

### Accessibility

- Added a pre-hydration theme bootstrap to prevent a visible light-to-dark flash.

## v0.9.1 - 2026-07-11

### Changed

- Updated the README, contributor guide, security model, and AI-readable references to match the v0.9 local workspace and converter architecture.
- Clarified archive, OCR, URL-fragment sharing, IndexedDB, and exported-asset security expectations.

## v0.9.0 - 2026-07-10

### Added

- A four-pane local document workspace with Documents, CodeMirror editor, rendered Preview, and navigable Outline.
- IndexedDB document and asset persistence with migration from the previous single local draft, search, duplication, trash, restore, and workspace backup/restore.
- A lazy local converter registry for Markdown/text, PDF, DOCX, PPTX, XLSX, HTML, CSV/TSV, JSON, XML, EPUB, bounded ZIP archives, and images with optional local English OCR.
- Conversion jobs with progress, cancellation, warnings, omitted-content reporting, statistics, and per-document conversion reports.
- Resizable editor/preview split, find/replace, command palette, code-block copy controls, mobile workspace panes, and a compact status bar.
- Privacy-preserving compressed URL-fragment share links, Markdown-plus-assets ZIP export, offline service worker, PWA install state, and same-origin OCR model caching.
- Format-specific landing pages, supported-format matrix, Vitest coverage, browser and accessibility tests, and Node 20/22 CI.

### Changed

- DOCX embedded images are extracted into local document assets instead of being represented only as omitted-image notices.
- The editor uses the accepted graphite-and-teal workbench design with heavy editor and converter dependencies loaded on demand.
- Package version and structured software metadata now report v0.9.0.

### Security

- ZIP imports are limited to 100 entries, one nesting level, 100 MB input, and 250 MB expanded content.
- Legacy XLS support was not implemented because the available spreadsheet dependency failed the production vulnerability audit; users receive guidance to export XLSX instead.
- Share payloads remain in URL fragments and imported content remains local to the browser.

## v0.2.1 - 2026-06-27

### Added

- Dedicated, indexable PDF-to-Markdown and Word-to-Markdown landing pages with concise summaries, accurate conversion details, limitations, examples, FAQs, and direct editor actions.
- A shared site footer with contextual links to conversion tools, the editor, the Markdown cheatsheet, AI-readable references, and the open-source repository.

### Changed

- Homepage opening copy now gives search engines and visitors a direct two-sentence product summary.
- Homepage feature content, the sitemap, and AI-readable reference files now link to and describe the dedicated conversion workflows consistently.

### Notes

- Both conversion pages are statically rendered and keep document processing local to the browser.
- No analytics, tracking, account system, or server-side document upload was added.

## v0.2.0 - 2026-06-25

### Added

- Local PDF-to-Markdown import for text-based PDF exports, including page-by-page progress, page separators, repeated header/footer cleanup, basic heading/list/code inference, and clear handling for scanned or encrypted PDFs.
- Local Word-to-Markdown import for `.docx` files, preserving common document structure such as headings, paragraphs, lists, tables, links, inline formatting, footnote references, and code-like blocks.
- Homepage copy that highlights PDF and Word upload as a first-class document-to-Markdown workflow.
- CI release guard requiring pull requests to update release notes and the package release version together before merge.

### Changed

- File picker and drag-and-drop copy now make PDF and Word import support clearer.
- Legacy `.doc` files are rejected with explicit guidance to save or export as `.docx` first.

### Notes

- PDF and Word conversion remains local to the browser.
- OCR, image extraction, visual table reconstruction, and legacy `.doc` conversion are not included in this release.
