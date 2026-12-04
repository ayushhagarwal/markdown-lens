import type { ReactNode } from "react";
import { Coffee } from "lucide-react";
import { siteConfig } from "@/lib/site";
import { cn } from "@/lib/utils";

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const variantClassName = {
  text: cn("support-target inline-flex items-center gap-1.5 rounded-xs", focusRing),
  button: cn("support-target btn-secondary h-11", focusRing),
} as const;

/**
 * Plain link to the Buy Me a Coffee page. Deliberately not the Buy Me a Coffee
 * widget: a link loads nothing third-party, so the site's no-tracking promise holds.
 */
export function SupportLink({
  variant,
  className,
  onClick,
  animated = false,
  children,
}: {
  variant: keyof typeof variantClassName;
  className?: string;
  onClick?: () => void;
  /** Steam rising from the cup, for places where the ask should catch the eye. */
  animated?: boolean;
  children?: ReactNode;
}) {
  const icon = <Coffee className={cn("support-icon h-4 w-4", variant === "text" && "h-3.5 w-3.5")} aria-hidden />;
  return (
    <a
      href={siteConfig.supportUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Buy me a coffee: support Markdown Lens (opens in a new tab)"
      onClick={onClick}
      className={cn(variantClassName[variant], className)}
    >
      {animated ? (
        <span className="coffee-steam" aria-hidden>
          {icon}
          <span />
          <span />
        </span>
      ) : (
        icon
      )}
      <span>{children ?? "Buy me a coffee"}</span>
    </a>
  );
}
