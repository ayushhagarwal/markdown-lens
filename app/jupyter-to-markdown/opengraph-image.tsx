import { renderOgImage } from "@/lib/og-image";

export const alt = "Jupyter notebook to Markdown converter – Markdown Lens";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return renderOgImage({
    headline: "Jupyter to Markdown",
    subhead: "Convert an .ipynb notebook to Markdown with its code, tables, math, and plots.",
    chips: ["IPYNB", "Code + output", "Plots as images"],
  });
}
