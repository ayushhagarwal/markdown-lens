import { ArrowUpRight, Bug, Lightbulb } from "lucide-react";
import { feedbackMailto, siteConfig } from "@/lib/site";
import { cn } from "@/lib/utils";

/**
 * Opens an email to support with the subject filled in. Styled as the quiet
 * third option next to Star and Buy me a coffee: a dashed, inbox-like outline
 * whose icon flips between a bug and a lightbulb, so it reads "bug or idea".
 */
export function FeedbackLink({ className, onClick }: { className?: string; onClick?: () => void }) {
  return (
    <a
      href={feedbackMailto}
      onClick={onClick}
      className={cn(
        "feedback-target group relative flex items-center gap-2.5 rounded-xl border border-dashed border-border py-2.5 pl-2.5 pr-3 text-left transition-colors",
        "hover:border-accent/60 hover:bg-accent/5",
        "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-panel",
        className,
      )}
    >
      <span aria-hidden className="feedback-icon relative grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground transition-colors group-hover:bg-accent-soft group-hover:text-accent">
        <Bug className="feedback-bug absolute h-4 w-4" />
        <Lightbulb className="feedback-idea absolute h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block whitespace-nowrap text-[13px] font-semibold leading-5">Bug or feature request</span>
        <span className="block truncate font-mono text-[11px] leading-4 text-muted-foreground">{siteConfig.supportEmail}</span>
      </span>
      <ArrowUpRight aria-hidden className="feedback-arrow absolute right-1.5 top-1.5 h-3.5 w-3.5 text-accent" />
    </a>
  );
}
