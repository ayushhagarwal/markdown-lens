import type { Metadata } from "next";
import { FormatLandingPage } from "@/components/format-landing-page";
import { formatPages } from "@/lib/format-pages";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "PPT to MD: PowerPoint to Markdown, Free",
  description:
    "Convert PowerPoint to MD free in your browser: slide titles, bullets, speaker notes and images become Markdown. Reads .pptx; save an old .ppt as .pptx first.",
  path: formatPages.pptx.path,
});

export default function Page() {
  return <FormatLandingPage config={formatPages.pptx} />;
}
