// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PresentationSchema } from "@web-slideshow/document-schema";

import type { CustomLibraryFileRepository } from "../src/features/custom-library/custom-library-file-repository";
import type { CustomLibraryFontRepository } from "../src/features/custom-library/custom-library-font-repository";
import type { CustomLibraryPaletteRepository } from "../src/features/custom-library/custom-library-palette-repository";
import { EditorWorkspace } from "../src/features/editor/editor-workspace";
import { StudioI18nProvider } from "../src/features/i18n/studio-i18n-context";

vi.mock("../src/features/auth/firebase-auth", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/features/auth/firebase-auth")>(),
  getCurrentNonAnonymousUser: vi.fn(() => ({ uid: "owner-1", isAnonymous: false, getIdToken: async () => "token" })),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const assetId = "223e4567-e89b-42d3-a456-426614174000";
const replacementUrl = `https://test-store.public.blob.vercel-storage.com/users/owner-1/assets/${assetId}.png`;
const replacementRecord = {
  id: assetId,
  managedAssetOriginalFilename: "Replacement.png",
  file: {
    name: "Replacement.png", kind: "image", representation: "binary",
    source: { assetId, storagePath: `users/owner-1/assets/${assetId}.png`, downloadUrl: replacementUrl, contentType: "image/png", sizeBytes: 20 },
  },
};

describe("EditorWorkspace managed File replacement", () => {
  let root: Root | undefined;

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    root = undefined;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("autosaves the replacement as a draft update without publishing", async () => {
    const initial = PresentationSchema.parse({
      schemaVersion: 1, id: "draft-1", title: "Draft",
      resources: { files: [{
        id: "local-file", name: "Original.png", kind: "image", representation: "binary", contentType: "image/png",
        source: { type: "url", url: "https://test-store.public.blob.vercel-storage.com/users/owner-1/assets/123e4567-e89b-42d3-a456-426614174000.png" },
      }] },
      slides: [{ id: "slide", title: "Slide", elements: [{ id: "image", type: "image", fileResourceId: "local-file" }] }],
    });
    const publishedVersion = structuredClone(initial);
    const saves: typeof initial[] = [];
    const onSave = vi.fn(async (draft: typeof initial) => { saves.push(draft); });
    const onPublish = vi.fn(async () => undefined);
    const fileRepository: CustomLibraryFileRepository = {
      saveFile: vi.fn(async () => "file"), updateFile: vi.fn(async () => undefined),
      listFiles: vi.fn(async () => []), getFile: vi.fn(async () => null), deleteFile: vi.fn(async () => undefined),
    };
    const paletteRepository: CustomLibraryPaletteRepository = {
      savePalette: vi.fn(async () => "palette"), updatePalette: vi.fn(async () => undefined),
      listPalettes: vi.fn(async () => []), getPalette: vi.fn(async () => null), deletePalette: vi.fn(async () => undefined),
    };
    const fontRepository: CustomLibraryFontRepository = {
      saveFont: vi.fn(async () => "font"), updateFont: vi.fn(async () => undefined),
      listFonts: vi.fn(async () => []), getFont: vi.fn(async () => null), deleteFont: vi.fn(async () => undefined),
    };
    let availabilityCall = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/managed-assets/library-files")) {
        return Response.json({ scope: "owner", records: [replacementRecord], hasMore: false });
      }
      if (url === "/api/managed-assets/availability") {
        availabilityCall += 1;
        return Response.json({ state: availabilityCall === 3 ? "available" : "missing", storeId: "test-store" });
      }
      return Response.json({}, { status: 404 });
    }));

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(<StudioI18nProvider><EditorWorkspace initialPresentation={initial} onSave={onSave} onPublish={onPublish} customLibraryFileRepository={fileRepository} customLibraryPaletteRepository={paletteRepository} customLibraryFontRepository={fontRepository} /></StudioI18nProvider>));

    const resourcesButton = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "Custom Resources");
    await act(async () => resourcesButton?.click());
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container.querySelector("[data-presentation-file-consumers]")?.textContent).toContain("image · image");
    const check = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "Check availability");
    await act(async () => check?.click());
    const select = container.querySelector<HTMLSelectElement>("select[aria-label='Replacement file']");
    if (!select) throw new Error("replacement selector missing");
    await act(async () => {
      select.value = assetId;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const replace = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "Replace in draft");
    await act(async () => replace?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 1700)));

    expect(availabilityCall).toBe(3);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(saves[0]?.resources?.files?.[0]).toMatchObject({
      id: "local-file", name: "Replacement.png", source: { url: replacementUrl },
    });
    expect(saves[0]?.slides[0]?.elements[0]).toMatchObject({ fileResourceId: "local-file" });
    expect(onPublish).not.toHaveBeenCalled();
    expect(publishedVersion).toEqual(initial);
  });
});
