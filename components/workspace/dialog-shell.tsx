"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const focusRing = "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-panel";
const dialogButtonBase = cn("inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg px-4 text-sm font-medium transition-colors", focusRing);

export const dialogCancelButton = cn(dialogButtonBase, "text-muted-foreground hover:bg-muted hover:text-foreground");
export const dialogConfirmButton = cn(dialogButtonBase, "bg-accent font-semibold text-accent-foreground shadow-soft hover:bg-accent/90");
export const dialogDangerButton = cn(dialogButtonBase, "bg-danger font-semibold text-background shadow-soft hover:bg-danger/90 focus-visible:ring-danger");

const DIALOG = "[data-dialog-shell]";
/** What had focus before each open dialog, nearest first. */
const openersOf = new WeakMap<Element, readonly HTMLElement[]>();

/**
 * The elements focus can return to when a dialog that opens now closes again. A dialog opened
 * from another dialog or a menu that closes with the click goes back to what opened that one.
 */
function currentOpeners(): readonly HTMLElement[] {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return [];
  const menu = active.closest('[role="menu"][id]');
  const menuButton = menu && document.querySelector<HTMLElement>(`[aria-controls="${menu.id}"]`);
  const dialog = active.closest(DIALOG);
  return [active, ...(menuButton ? [menuButton] : []), ...((dialog && openersOf.get(dialog)) ?? [])];
}

const canFocus = (element: HTMLElement) =>
  element.isConnected && element.checkVisibility({ visibilityProperty: true }) && !element.matches(":disabled");

function restoreFocus(openers: readonly HTMLElement[]) {
  const active = document.activeElement;
  // The action that closed the dialog moved focus on purpose.
  if (active && active !== document.body && active.isConnected) return;
  if (document.querySelector(DIALOG)) return;
  const editor = document.querySelector<HTMLElement>(".cm-content");
  [...openers, ...(editor ? [editor] : [])].find(canFocus)?.focus();
}

const focusableIn = (dialog: HTMLElement) =>
  Array.from(dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])"));

/** Moves focus into the dialog, traps Tab, closes on Escape, and restores focus on close. */
function useDialogFocus(onClose: () => void) {
  const dialogRef = useRef<HTMLDivElement>(null);
  // Read while rendering: an `autoFocus` field takes focus before effects run.
  const [openers] = useState(currentOpeners);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    openersOf.set(dialog, openers);
    const frame = requestAnimationFrame(() => {
      if (!dialog.contains(document.activeElement)) focusableIn(dialog)[0]?.focus();
    });
    function handleKeyDown(event: KeyboardEvent) {
      // Only the dialog on top reacts.
      const dialogs = document.querySelectorAll(DIALOG);
      if (event.defaultPrevented || dialogs[dialogs.length - 1] !== dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const items = focusableIn(dialog);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const inside = dialog.contains(document.activeElement);
      if (event.shiftKey && (!inside || document.activeElement === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      requestAnimationFrame(() => restoreFocus(openers));
    };
  }, [openers]);
  return dialogRef;
}

/**
 * Shared modal chrome: blurred backdrop that fades in and a panel that pops in.
 * Backdrop clicks close the dialog only when `dismissOnBackdrop` is set, which
 * keeps each dialog's existing behaviour.
 */
export function DialogShell({
  onClose,
  role = "dialog",
  labelledBy,
  describedBy,
  label,
  dismissOnBackdrop = true,
  placement = "center",
  layer = 80,
  className,
  children,
}: {
  onClose: () => void;
  role?: "dialog" | "alertdialog";
  labelledBy?: string;
  describedBy?: string;
  label?: string;
  dismissOnBackdrop?: boolean;
  placement?: "center" | "top";
  layer?: 70 | 80;
  className?: string;
  children: ReactNode;
}) {
  const dialogRef = useDialogFocus(onClose);
  return (
    <div
      className={cn(
        "overlay-in fixed inset-0 flex justify-center bg-black/55 backdrop-blur-xs",
        layer === 70 ? "z-70" : "z-80",
        placement === "top" ? "items-start px-4 pb-4 pt-[min(12vh,6rem)]" : "items-center p-4 short:p-2",
      )}
      role={dismissOnBackdrop ? "presentation" : undefined}
      onMouseDown={dismissOnBackdrop ? (event) => { if (event.target === event.currentTarget) onClose(); } : undefined}
    >
      <div
        ref={dialogRef}
        data-dialog-shell=""
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-label={label}
        className={cn("pop-in max-h-full w-full overflow-y-auto overscroll-contain rounded-2xl border border-border bg-panel text-foreground shadow-lift", className)}
      >
        {children}
      </div>
    </div>
  );
}
