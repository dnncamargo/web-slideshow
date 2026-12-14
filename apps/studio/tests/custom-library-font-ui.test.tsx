// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StudioI18nProvider } from "../src/features/i18n/studio-i18n-context";

vi.mock("../src/features/auth/firebase-auth", () => ({
  getCurrentNonAnonymousUser: () => ({ uid: "owner-1", isAnonymous: false, getIdToken: async () => "id-token" }),
}));
import { CustomLibraryFontBrowser } from "../src/features/custom-library/custom-library-font-browser";
import { CustomLibraryFontDetails } from "../src/features/custom-library/custom-library-font-details";
import type { CustomLibraryFontRecord } from "../src/features/custom-library/custom-library-font";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const record: CustomLibraryFontRecord = {
  id: "internal-font-id",
  font: {
    family: "Inter",
    faces: [
      { weight: 700, style: "italic", subset: "latin", source: { type: "url", url: "https://cdn.example.test/700-i.woff2", format: "woff2" } },
      { weight: 400, style: "normal", subset: "latin", source: { type: "url", url: "https://cdn.example.test/400.woff2", format: "woff2" } },
      { source: { type: "url", url: "https://cdn.example.test/default.woff2" } },
    ],
  },
};

describe("Custom Library Font browser and details", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("renders one selectable compact row per master without the repository id", () => {
    const onSelect = vi.fn();
    act(() => root.render(<StudioI18nProvider><CustomLibraryFontBrowser records={[record]} selectedId={null} onSelect={onSelect} /></StudioI18nProvider>));
    const row = container.querySelector<HTMLButtonElement>("[data-custom-library-font-row]");
    expect(row).toBeTruthy();
    expect(row?.textContent).toContain("Inter");
    expect(row?.textContent).toContain("3 faces");
    expect(row?.getAttribute("aria-pressed")).toBe("false");
    expect(row?.getAttribute("data-selected")).toBe("false");
    expect(row?.textContent).not.toContain("internal-font-id");
    act(() => row?.click());
    expect(onSelect).toHaveBeenCalledWith("internal-font-id");
  });

  it("shows semantic fields and deterministic face metadata without source URLs", () => {
    act(() => root.render(<StudioI18nProvider><CustomLibraryFontDetails record={record} onDelete={vi.fn()} /></StudioI18nProvider>));
    expect(container.textContent).toContain("FamilyInter");
    expect(container.textContent).toContain("Faces3");
    expect(container.textContent).toContain("400 · 700 · Default");
    expect(container.textContent).toContain("Normal · Italic · Default");
    expect(container.textContent).toContain("700 · Italic · latin · WOFF2");
    expect(container.textContent).not.toContain("https://cdn.example.test");
    expect(container.textContent).not.toContain("internal-font-id");
  });

  it("renders a font-specific no-selection state and only delete action", () => {
    const onDelete = vi.fn();
    act(() => root.render(<StudioI18nProvider><CustomLibraryFontDetails record={null} onDelete={onDelete} /></StudioI18nProvider>));
    expect(container.textContent).toContain("Select a font to view details.");
    expect(container.querySelector("button")).toBeNull();
  });

  it("offers an exact Storage link for a canonical managed font face", async () => {
    const onViewInStorage = vi.fn();
    const managedRecord: CustomLibraryFontRecord = {
      id: "managed-font",
      font: {
        family: "Managed Sans",
        faces: [{
          source: {
            type: "url",
            url: "https://abc.public.blob.vercel-storage.com/users/owner-1/assets/123e4567-e89b-42d3-a456-426614174000.woff2",
            format: "woff2",
          },
        }],
      },
    };
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ state: "unknown" }));
    vi.stubGlobal("fetch", fetchMock);
    act(() => root.render(<StudioI18nProvider><CustomLibraryFontDetails record={managedRecord} ownerId="owner-1" onDelete={vi.fn()} onViewInStorage={onViewInStorage} /></StudioI18nProvider>));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    const link = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "View in Storage");
    expect(link).toBeTruthy();
    expect(Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Delete font")?.disabled).toBe(true);
    act(() => link?.click());
    expect(onViewInStorage).toHaveBeenCalledWith("users/owner-1/assets/123e4567-e89b-42d3-a456-426614174000.woff2");
  });

  it("unlocks Delete font when each managed face is available or reconciled as missing", async () => {
    const managedRecord: CustomLibraryFontRecord = {
      id: "managed-font",
      font: { family: "Managed Sans", faces: [
        {
          source: { type: "url", url: "https://abc.public.blob.vercel-storage.com/users/owner-1/assets/123e4567-e89b-42d3-a456-426614174000.woff2", format: "woff2" },
          provenance: { kind: "managed-upload", assetId: "123e4567-e89b-42d3-a456-426614174000" },
        },
        {
          source: { type: "url", url: "https://abc.public.blob.vercel-storage.com/users/owner-1/assets/223e4567-e89b-42d3-a456-426614174001.woff2", format: "woff2" },
          provenance: { kind: "managed-upload", assetId: "223e4567-e89b-42d3-a456-426614174001" },
        },
      ] },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ state: "missing", storeId: "abc" }))
      .mockResolvedValueOnce(Response.json({ state: "available", storeId: "abc" }))
      .mockResolvedValueOnce(Response.json({ alreadyReconciled: false }));
    vi.stubGlobal("fetch", fetchMock);
    const onManagedAssetReconciled = vi.fn();
    act(() => root.render(<StudioI18nProvider><CustomLibraryFontDetails record={managedRecord} ownerId="owner-1" onDelete={vi.fn()} onManagedAssetReconciled={onManagedAssetReconciled} /></StudioI18nProvider>));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const managedDelete = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Delete font");
    expect(managedDelete?.disabled).toBe(true);
    expect(container.textContent).toContain("Reconcile each missing uploaded face");
    const faceRows = container.querySelectorAll("ul li");
    expect(container.textContent).toContain("Source missing");
    expect(Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Delete font")?.disabled).toBe(true);
    await act(async () => {
      Array.from(faceRows[0]?.querySelectorAll<HTMLButtonElement>("button") ?? []).find((button) => button.textContent === "Reconcile missing asset")?.click();
    });
    const dialog = container.querySelector("[role=\"dialog\"]");
    await act(async () => {
      Array.from(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? []).find((button) => button.textContent === "Reconcile missing asset")?.click();
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(onManagedAssetReconciled).toHaveBeenCalledWith({ pathname: "users/owner-1/assets/123e4567-e89b-42d3-a456-426614174000.woff2", storeId: "abc" });
    expect(Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Delete font")?.disabled).toBe(false);

    act(() => root.render(<StudioI18nProvider><CustomLibraryFontDetails record={record} ownerId="owner-1" onDelete={vi.fn()} /></StudioI18nProvider>));
    const externalDelete = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "Delete font");
    expect(externalDelete?.disabled).toBe(false);
  });

  it("shows an unavailable state for external and legacy URLs", () => {
    act(() => root.render(<StudioI18nProvider><CustomLibraryFontDetails record={record} ownerId="owner-1" onDelete={vi.fn()} onViewInStorage={vi.fn()} /></StudioI18nProvider>));
    expect(container.textContent).toContain("Physical Storage identity unavailable");
    expect(Array.from(container.querySelectorAll("button")).some((button) => button.textContent === "View in Storage")).toBe(false);
  });
});
