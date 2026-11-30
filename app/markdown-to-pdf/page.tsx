import type { Metadata } from "next";
import { FormatLandingPage } from "@/components/format-landing-page";
import { formatPages } from "@/lib/format-pages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Markdown to PDF Converter: Free & Private",
  description:
    "Convert Markdown (.md) to PDF in your browser without uploading it. Set paper size, margins and page numbers, and see what a tested export kept and lost.",
  path: formatPages.mdToPdf.path,
});

export default function Page() {
  return <FormatLandingPage config={formatPages.mdToPdf} />;
}
