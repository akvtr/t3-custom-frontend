import * as ThreadRowLayout from "@t3tools/client-runtime/thread-row-layout";
import type { SidebarRowLayout, SidebarRowToken } from "@t3tools/client-runtime/thread-row-layout";
import {
  SIDEBAR_ROW_LINES,
  type DefaultStoredSidebarRowLayout,
  type StoredSidebarRowLayout,
} from "@t3tools/shared/sidebarRowLayout";

export * from "@t3tools/client-runtime/thread-row-layout";

/** One line per thread. Mobile and the layout agents read keep their own defaults. */
const WEB_DEFAULT_STORED_LAYOUT: DefaultStoredSidebarRowLayout = {
  top: ["projectIcon", "title:truncate", "time"],
  middle: [],
  bottom: [],
  hidden: [
    "projectName",
    "environment:wide",
    "branch:wide",
    "terminals",
    "pullRequest",
    "issues",
    "agents",
    "subagents",
  ],
  keep: [],
};

export function resolveSidebarRowLayout(stored: StoredSidebarRowLayout): SidebarRowLayout {
  // A saved layout was arranged against the shared default, so items it omits still take their
  // place from there.
  return SIDEBAR_ROW_LINES.some((line) => (stored[line]?.length ?? 0) > 0)
    ? ThreadRowLayout.resolveSidebarRowLayout(stored)
    : ThreadRowLayout.resolveSidebarRowLayout({}, WEB_DEFAULT_STORED_LAYOUT);
}

export const DEFAULT_SIDEBAR_ROW_LAYOUT = resolveSidebarRowLayout({});

export function isDefaultSidebarRowLayout(layout: SidebarRowLayout): boolean {
  return ThreadRowLayout.isDefaultSidebarRowLayout(layout, WEB_DEFAULT_STORED_LAYOUT);
}

export function storedSidebarRowLayout(layout: SidebarRowLayout): StoredSidebarRowLayout {
  return ThreadRowLayout.storedSidebarRowLayout(layout, WEB_DEFAULT_STORED_LAYOUT);
}

const SHARED_TEXT_CLASS_NAME = "min-w-0 max-w-max basis-0 grow-[100]";

/**
 * Text items split a crowded line evenly and give back what they don't need, so a short branch
 * keeps its full width beside a long project name. Spacers get only what the text leaves over.
 */
export function sidebarRowItemFlexClassName(token: SidebarRowToken, titleStretches: boolean) {
  switch (token.id) {
    case "spacer":
      return "min-w-0 flex-1";
    case "title":
      // A crowded line still leaves the title a few characters.
      return titleStretches
        ? "min-w-12 basis-0 grow-[100]"
        : "min-w-12 max-w-max basis-0 grow-[100]";
    case "projectName":
      return SHARED_TEXT_CLASS_NAME;
    case "branch":
    case "environment":
      return token.form === "compact" ? "shrink-0" : SHARED_TEXT_CLASS_NAME;
    default:
      return "shrink-0";
  }
}
