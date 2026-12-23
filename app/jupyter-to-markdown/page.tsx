import type { Metadata } from "next";
import { FormatLandingPage } from "@/components/format-landing-page";
import { formatPages } from "@/lib/format-pages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Jupyter Notebook to Markdown – Convert .ipynb Online",
  description:
    "Convert a Jupyter .ipynb notebook to Markdown in your browser: code blocks, printed output, tables, math, and plots as images. Free, no upload, no Python.",
  path: formatPages.jupyter.path,
});

export default function Page() {
  return <FormatLandingPage config={formatPages.jupyter} />;
}
