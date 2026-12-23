"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { IconButton } from "@/components/workspace/icon-button";

export function DialogHeader({ titleId, title, description, closeLabel, onClose }: { titleId: string; title: string; description?: ReactNode; closeLabel?: string; onClose?: () => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 id={titleId} className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
        {description ? <p className="mt-1 text-sm leading-6 text-muted-foreground">{description}</p> : null}
      </div>
      {closeLabel && onClose ? <IconButton icon={X} label={closeLabel} onClick={onClose} className="-mr-2 -mt-1.5" /> : null}
    </div>
  );
}
