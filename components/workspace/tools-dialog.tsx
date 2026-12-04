"use client";

import { X } from "lucide-react";
import { ToolIcon } from "@/components/tool-icon";
import { DialogShell } from "@/components/workspace/dialog-shell";
import { toolStages, tools, type Tool } from "@/lib/tools";
import { cn } from "@/lib/utils";

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-panel";

/** Every tool, grouped by stage, so nothing in the editor is more than two clicks away. */
export function ToolsDialog({ onClose, onRun }: { onClose: () => void; onRun: (tool: Tool) => void }) {
  return (
    <DialogShell onClose={onClose} labelledBy="tools-title" placement="top" className="flex max-h-[85vh] max-w-5xl flex-col p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="tools-title" className="text-lg font-semibold tracking-[-0.02em]">All tools</h2>
          <p className="mt-1 text-sm text-muted-foreground">Everything Markdown Lens can do, from bringing a file in to sending it out.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close all tools" className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground", focusRing)}>
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="mt-5 grid min-h-0 flex-1 gap-x-6 gap-y-6 overflow-y-auto sm:grid-cols-2 lg:grid-cols-5">
        {toolStages.map((stage) => (
          <section key={stage.id} aria-labelledby={`tools-stage-${stage.id}`}>
            <h3 id={`tools-stage-${stage.id}`} className="flex items-center gap-2 px-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
              <span aria-hidden className="grid h-5 w-5 place-items-center rounded-md bg-accent-soft text-accent">{stage.step}</span>
              {stage.name}
            </h3>
            <ul className="mt-2 grid gap-0.5">
              {tools
                .filter((tool) => tool.stage === stage.id)
                .map((tool) => (
                  <li key={tool.id}>
                    <button
                      type="button"
                      title={tool.description}
                      onClick={() => onRun(tool)}
                      className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-muted", focusRing)}
                    >
                      <ToolIcon name={tool.icon} className="h-4 w-4 shrink-0 text-accent" />
                      <span className="min-w-0 truncate">{tool.name}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
    </DialogShell>
  );
}
