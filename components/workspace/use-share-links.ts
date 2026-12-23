"use client";

import { useCallback, useEffect, useState } from "react";
import type { ToastTone } from "@/components/workspace/toast";
import { getDocumentTitle } from "@/lib/editor-utils";
import {
  assessShareLink,
  inspectShareFragment,
  readShareFragment,
} from "@/lib/share-state";
import { addDocument } from "@/lib/workspace/db";
import { createDocumentRecord, type DocumentRecord } from "@/lib/workspace/types";

export type ShareLinkPreview = {
  url: string;
  length: number;
};

type UseShareLinksOptions = {
  markdown: string;
  activeDocument: DocumentRecord | undefined;
  /** Flushes the editor into the workspace. Resolves null when the save failed. */
  persistActiveDraft: () => Promise<DocumentRecord | null | undefined>;
  /** Used instead of a link when the document is too large for one. */
  downloadMarkdown: () => void;
  /** Adds a newly saved document to the list and shows it. */
  openDocument: (document: DocumentRecord) => void;
  closeExportMenu: () => void;
  onExported: () => void;
  /** Must be stable. */
  notify: (notice: { message: string; tone?: ToastTone }) => void;
};

/** Creates share links, and opens the document in one after the user agrees. */
export function useShareLinks({
  markdown,
  activeDocument,
  persistActiveDraft,
  downloadMarkdown,
  openDocument,
  closeExportMenu,
  onExported,
  notify,
}: UseShareLinksOptions) {
  const [shareLink, setShareLink] = useState<ShareLinkPreview | null>(null);
  const [pendingSharedMarkdown, setPendingSharedMarkdown] = useState<string | null>(null);

  /**
   * Reads a share link from the address bar, if there is one. It is decoded (bounded, text only,
   * nothing rendered) so one dialog can show what it is, and becomes a document only if the user
   * opens it.
   */
  const receiveShareFragment = useCallback(() => {
    try {
      const shared = inspectShareFragment(window.location.hash);
      if (!shared) return;
      setShareLink(null);
      const sharedMarkdown = readShareFragment(shared.fragment);
      if (sharedMarkdown === null) throw new Error("This Markdown Lens share link is malformed.");
      setPendingSharedMarkdown(sharedMarkdown);
    } catch (error) {
      notify({ message: error instanceof Error ? error.message : "The shared document could not be opened.", tone: "error" });
      clearShareFragment();
    }
  }, [notify]);

  useEffect(() => {
    window.addEventListener("hashchange", receiveShareFragment);
    return () => window.removeEventListener("hashchange", receiveShareFragment);
  }, [receiveShareFragment]);

  function prepareShareLink() {
    const assessment = assessShareLink(markdown);
    closeExportMenu();
    if (!assessment.ok) {
      downloadMarkdown();
      notify({ message: "This document is too large for a share link. Downloaded a Markdown file instead.", tone: "info" });
      return;
    }
    const url = `${location.origin}${location.pathname}${assessment.fragment}`;
    setShareLink({ url, length: url.length });
  }

  async function copyShareLink() {
    if (!shareLink) return;
    try {
      await navigator.clipboard.writeText(shareLink.url);
      setShareLink(null);
      notify({ message: "Share link copied. Anyone with the URL can read this document.", tone: "success" });
      onExported();
    } catch {
      notify({ message: "The share link could not be copied. Check browser clipboard permissions.", tone: "error" });
    }
  }

  async function openSharedDocument() {
    if (pendingSharedMarkdown === null) return;
    try {
      if (!(await persistActiveDraft()) && activeDocument) return;
      const shared = createDocumentRecord({
        title: getDocumentTitle(pendingSharedMarkdown),
        markdown: pendingSharedMarkdown,
      });
      await addDocument(shared);
      openDocument(shared);
      setPendingSharedMarkdown(null);
      clearShareFragment();
      notify({ message: "Shared document opened as a new local document.", tone: "success" });
    } catch {
      notify({ message: "The shared document could not be saved locally.", tone: "error" });
    }
  }

  function dismissSharedDocument() {
    setPendingSharedMarkdown(null);
    clearShareFragment();
  }

  return {
    shareLink,
    setShareLink,
    pendingSharedMarkdown,
    receiveShareFragment,
    prepareShareLink,
    copyShareLink,
    openSharedDocument,
    dismissSharedDocument,
  };
}

function clearShareFragment() {
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
}
