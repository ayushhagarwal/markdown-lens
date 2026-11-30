import { renderOgImage } from "@/lib/og-image";

export const alt = "Markdown to PDF converter – Markdown Lens";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return renderOgImage({
    headline: "Markdown to PDF",
    subhead: "Turn a .md file into a paged PDF with your choice of paper size, margins, and page numbers, in your browser.",
    chips: ["MD → PDF", "A4, Letter, Legal", "No upload"],
  });
}
