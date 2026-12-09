import type {
  ContentSlot,
  PresentationElement,
  Presentation,
  TopicItem,
} from "@web-slideshow/document-schema";

export {
  areFontFacesEquivalent,
  normalizeFontFamily,
} from "@/features/fonts/font-face-helpers";
import { normalizeFontFamily } from "@/features/fonts/font-face-helpers";
import { someElement, visitElements } from "./element-hierarchy";
import { forEachPresentationAuthoringTree } from "./presentation-authoring-trees";

export function presentationUsesFileResource(
  presentation: Presentation,
  fileResourceId: string,
): boolean {
  let used = false;
  forEachPresentationAuthoringTree(presentation, (elements) => {
    if (used) return;
    someElement(elements, (element) => {
      if (
        (element.type === "scripted" && element.resourceIds.includes(fileResourceId)) ||
        (element.type === "image" && "fileResourceId" in element && element.fileResourceId === fileResourceId) ||
        (element.type === "gallery" && element.items.some((item) => "fileResourceId" in item && item.fileResourceId === fileResourceId)) ||
        (element.type === "shape" && element.style?.fill?.type === "image" && "fileResourceId" in element.style.fill && element.style.fill.fileResourceId === fileResourceId)
      ) {
        used = true;
        return true;
      }
      return false;
    });
  });
  return used;
}

export function listPresentationFileResourceConsumers(
  presentation: Presentation,
  fileResourceId: string,
): Array<{ id: string; type: "image" | "gallery" | "shape" | "scripted" }> {
  const consumers: Array<{ id: string; type: "image" | "gallery" | "shape" | "scripted" }> = [];
  forEachPresentationAuthoringTree(presentation, (elements) => visitElements(elements, (element) => {
    const usesFile = (element.type === "image" && "fileResourceId" in element && element.fileResourceId === fileResourceId)
      || (element.type === "gallery" && element.items.some((item) => "fileResourceId" in item && item.fileResourceId === fileResourceId))
      || (element.type === "shape" && element.style?.fill?.type === "image" && "fileResourceId" in element.style.fill && element.style.fill.fileResourceId === fileResourceId)
      || (element.type === "scripted" && element.resourceIds.includes(fileResourceId));
    if (usesFile && (element.type === "image" || element.type === "gallery" || element.type === "shape" || element.type === "scripted")) {
      consumers.push({ id: element.id, type: element.type });
    }
  }));
  return consumers;
}

export function createFontResourceId(
  family: string,
  existingIds: readonly string[],
): string {
  const baseId =
    family
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "font";
  const usedIds = new Set(existingIds);

  if (!usedIds.has(baseId)) {
    return baseId;
  }

  let suffix = 2;

  while (usedIds.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }

  return `${baseId}-${suffix}`;
}

function matchesFontFamily(
  fontFamily: string | undefined,
  normalizedFamily: string,
): boolean {
  return fontFamily !== undefined && normalizeFontFamily(fontFamily) === normalizedFamily;
}

function contentSlotUsesFontFamily(
  slot: ContentSlot,
  normalizedFamily: string,
): boolean {
  return matchesFontFamily(slot.typography?.fontFamily, normalizedFamily) ||
    someElement(slot.children, (element) => elementUsesFontFamily(element, normalizedFamily));
}

function topicItemsUseFontFamily(
  items: readonly TopicItem[],
  normalizedFamily: string,
): boolean {
  return items.some((item) =>
    contentSlotUsesFontFamily(item.content, normalizedFamily) ||
    topicItemsUseFontFamily(item.children, normalizedFamily),
  );
}

function structuredTableSlotsUseFontFamily(
  element: Extract<PresentationElement, { type: "table"; mode: "structured" }>,
  normalizedFamily: string,
): boolean {
  return element.columns.some((column) => contentSlotUsesFontFamily(column.header, normalizedFamily)) ||
    element.rows.some((row) => row.cells.some((cell) => contentSlotUsesFontFamily(cell, normalizedFamily)));
}

function elementUsesFontFamily(
  element: PresentationElement,
  normalizedFamily: string,
): boolean {
  if (
    (element.type === "container" || element.type === "text" || element.type === "topics") &&
    matchesFontFamily(element.typography?.fontFamily, normalizedFamily)
  ) {
    return true;
  }

  if (element.type === "code" || element.type === "terminal") {
    if (matchesFontFamily(element.typography?.fontFamily, normalizedFamily)) {
      return true;
    }
  }

  if (element.type === "table" && element.mode !== "structured" && matchesFontFamily(element.typography?.fontFamily, normalizedFamily)) {
    return true;
  }

  if (element.type === "terminal" && matchesFontFamily(element.titleTypography?.fontFamily, normalizedFamily)) {
    return true;
  }

  if (element.type === "table" && element.mode === "structured" && structuredTableSlotsUseFontFamily(element, normalizedFamily)) {
    return true;
  }

  if (element.type === "topics" && topicItemsUseFontFamily(element.items, normalizedFamily)) {
    return true;
  }

  return false;
}

export function presentationUsesFontFamily(
  presentation: Presentation,
  family: string,
): boolean {
  const normalizedFamily = normalizeFontFamily(family);
  let directElementUsage = false;
  forEachPresentationAuthoringTree(presentation, (elements) => {
    if (directElementUsage) return;
    directElementUsage = someElement(elements, (element) => elementUsesFontFamily(element, normalizedFamily));
  });

  return directElementUsage || (presentation.textStyles ?? []).some((style) =>
    matchesFontFamily(style.typography?.fontFamily, normalizedFamily),
  ) || (presentation.linkedStyles ?? []).some((style) =>
    ("typography" in style && matchesFontFamily(style.typography?.fontFamily, normalizedFamily)) ||
    ("target" in style && style.target === "terminal" && matchesFontFamily(style.titleTypography?.fontFamily, normalizedFamily)),
  );
}
