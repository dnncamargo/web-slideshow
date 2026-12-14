import { beforeEach, describe, expect, it, vi } from "vitest";

const { documents, getIntent, db, head, deleteManagedAsset } = vi.hoisted(() => {
  const documents = new Map<string, unknown>();
  const getIntent = vi.fn();
  const head = vi.fn();
  const deleteManagedAsset = vi.fn(async () => ({ alreadyMissing: false }));
  const generatedId = { value: "generated-font-id" };
  const ref = (id: string) => ({
    id,
    get: async () => ({ exists: documents.has(id), data: () => documents.get(id) }),
    create: vi.fn(async (value: unknown) => { documents.set(id, value); }),
  });
  const collectionFor = (path: string): Record<string, unknown> => ({
    doc: (id?: string) => id === undefined ? ref(generatedId.value) : ({
      ...ref(id), collection: (name: string) => collectionFor(`${path}/${id}/${name}`),
    }),
  });
  const db = {
    doc: (path: string) => ref(path.split("/").at(-1) ?? path),
    collection: (name: string) => collectionFor(name),
    runTransaction: async (callback: (transaction: {
      get: (reference: { id: string }) => Promise<{ exists: boolean; data: () => unknown }>;
      create: (reference: { id: string }, value: unknown) => void;
      set: (reference: { id: string }, value: unknown) => void;
      delete: (reference: { id: string }) => void;
    }) => unknown) => callback({
      get: async (reference: { id: string }) => ({
        exists: documents.has(reference.id),
        data: () => documents.get(reference.id),
        get: (field: string) => (documents.get(reference.id) as Record<string, unknown> | undefined)?.[field],
      }),
      create: (reference: { id: string }, value: unknown) => { documents.set(reference.id, value); },
      set: (reference: { id: string }, value: unknown) => { documents.set(reference.id, value); },
      delete: (reference: { id: string }) => { documents.delete(reference.id); },
    }),
  };
  return { documents, getIntent, db, head, deleteManagedAsset };
});

vi.mock("@vercel/blob", async (importOriginal) => {
  const original = await importOriginal<typeof import("@vercel/blob")>();
  return { ...original, head };
});
vi.mock("firebase-admin/firestore", () => ({ getFirestore: () => db }));
vi.mock("../src/features/auth/firebase-admin-auth", () => ({ getFirebaseAdminApp: () => ({}) }));
vi.mock("../src/features/persistence/managed-asset-intents", () => ({ getManagedAssetIntent: getIntent }));
vi.mock("../src/features/persistence/managed-asset-controls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/features/persistence/managed-asset-controls")>()),
  deleteManagedAsset,
}));

import { BlobNotFoundError } from "@vercel/blob";
import {
  deleteCustomLibraryFont,
  saveCustomLibraryFont,
  updateCustomLibraryFont,
} from "../src/features/persistence/custom-library-font-admin";

const uuid = "123e4567-e89b-42d3-a456-426614174000";
const managedUrl = `https://store.public.blob.vercel-storage.com/users/font-owner/assets/${uuid}.woff2`;
const cdnFace = { source: { type: "url" as const, url: "https://cdn.jsdelivr.net/fontsource/fonts/inter.woff2", format: "woff2" as const }, provenance: { kind: "cdn" as const, provider: "fontsource" as const } };
const googleCdnFace = { source: { type: "url" as const, url: "https://fonts.gstatic.com/s/inter/v1/inter.woff2", format: "woff2" as const }, provenance: { kind: "cdn" as const, provider: "google-fonts" as const } };
const externalFace = { source: { type: "url" as const, url: "https://fonts.example.test/inter.woff2", format: "woff2" as const }, provenance: { kind: "external-url" as const } };
const externalHttpFace = { source: { type: "url" as const, url: "http://legacy-fonts.example.test/inter.woff2", format: "woff2" as const }, provenance: { kind: "external-url" as const } };
const managedFace = { source: { type: "url" as const, url: managedUrl, format: "woff2" as const }, provenance: { kind: "managed-upload" as const, assetId: uuid } };

beforeEach(() => {
  documents.clear();
  head.mockReset();
  head.mockRejectedValue(new BlobNotFoundError());
  vi.stubEnv("BLOB_STORE_ID", "store");
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_store_test-token");
  getIntent.mockReset();
  getIntent.mockResolvedValue({ state: "complete", storagePath: `users/font-owner/assets/${uuid}.woff2`, downloadUrl: managedUrl });
  deleteManagedAsset.mockReset();
  deleteManagedAsset.mockResolvedValue({ alreadyMissing: false });
});

describe("authoritative Custom Library font writes", () => {
  it.each([
    ["CDN", cdnFace],
    ["Google Fonts CDN", googleCdnFace],
    ["external URL", externalFace],
    ["legacy HTTP external URL", externalHttpFace],
  ])("persists %s provenance", async (_name, face) => {
    const id = await saveCustomLibraryFont("font-owner", { family: "Inter", faces: [face] });
    expect(documents.get(id)).toEqual({ family: "Inter", faces: [face] });
  });

  it("persists managed-upload provenance only when the owner's completed intent matches", async () => {
    const font = { family: "Inter", faces: [managedFace] };
    const id = await saveCustomLibraryFont("font-owner", font);
    expect(documents.get(id)).toEqual(font);
    expect(getIntent).toHaveBeenCalledWith("font-owner", uuid);
    getIntent.mockResolvedValueOnce(null);
    await expect(saveCustomLibraryFont("font-owner", font)).rejects.toMatchObject({ code: "unverified_managed_face" });
  });

  it("allows CDN and external URL family deletion through the server", async () => {
    for (const [id, face] of [["cdn-family", cdnFace], ["external-family", externalFace]] as const) {
      documents.set(id, { family: "Inter", faces: [face] });
      await expect(deleteCustomLibraryFont("font-owner", id)).resolves.toBeUndefined();
      expect(documents.has(id)).toBe(false);
    }
  });

  it.each([
    ["legacy canonical owner path", { source: { type: "url", url: managedUrl, format: "woff2" } }],
    ["ambiguous owner Storage path", { source: { type: "url", url: `https://store.public.blob.vercel-storage.com/users/font-owner/assets/old-font.otf`, format: "opentype" } }],
  ])("denies Fonts deletion for unsafe %s faces", async (_name, face) => {
    documents.set("protected-family", { family: "Inter", faces: [face] });
    await expect(deleteCustomLibraryFont("font-owner", "protected-family")).rejects.toMatchObject({ code: "managed_face_removal_denied" });
    expect(documents.has("protected-family")).toBe(true);
  });

  it("allows deleting a managed family after its exact Store has been reconciled missing", async () => {
    documents.set("resolved-family", { family: "Inter", faces: [managedFace, cdnFace] });
    documents.set(uuid + ".woff2", {
      storagePath: "users/font-owner/assets/" + uuid + ".woff2",
      protected: false,
      state: "deleted",
      deletedStoreId: "store",
    });
    await expect(deleteCustomLibraryFont("font-owner", "resolved-family")).resolves.toBeUndefined();
    expect(documents.has("resolved-family")).toBe(false);
  });

  it("allows deleting an available managed face without a reconciliation tombstone", async () => {
    documents.set("available-family", { family: "Inter", faces: [managedFace] });
    head.mockResolvedValueOnce({ pathname: "users/font-owner/assets/" + uuid + ".woff2" });
    await expect(deleteCustomLibraryFont("font-owner", "available-family")).resolves.toBeUndefined();
    expect(documents.has("available-family")).toBe(false);
  });

  it("deduplicates managed faces and ignores CDN and external faces", async () => {
    documents.set("mixed-family", { family: "Inter", faces: [
      managedFace,
      { ...managedFace, weight: 700 },
      cdnFace,
      externalFace,
    ] });
    await expect(deleteCustomLibraryFont("font-owner", "mixed-family")).resolves.toBeUndefined();
    expect(deleteManagedAsset).toHaveBeenCalledTimes(1);
    expect(deleteManagedAsset).toHaveBeenCalledWith("font-owner", `users/font-owner/assets/${uuid}.woff2`, { allowFontDocumentId: "mixed-family" });
  });

  it("removes the selected family while preserving a shared Blob", async () => {
    deleteManagedAsset.mockRejectedValueOnce(new (await import("../src/features/persistence/managed-asset-controls")).ManagedAssetControlError("shared_reference"));
    documents.set("shared-family", { family: "Inter", faces: [managedFace, cdnFace] });
    await expect(deleteCustomLibraryFont("font-owner", "shared-family")).resolves.toBeUndefined();
    expect(documents.has("shared-family")).toBe(false);
    expect(deleteManagedAsset).toHaveBeenCalledTimes(1);
  });

  it("retains a partially deleted family so unresolved faces can be retried", async () => {
    const secondId = "223e4567-e89b-42d3-a456-426614174001";
    const secondUrl = "https://store.public.blob.vercel-storage.com/users/font-owner/assets/" + secondId + ".woff2";
    documents.set("partially-missing-family", { family: "Inter", faces: [managedFace, {
      source: { type: "url", url: secondUrl, format: "woff2" },
      provenance: { kind: "managed-upload", assetId: secondId },
    }] });
    deleteManagedAsset.mockResolvedValueOnce({ alreadyMissing: false }).mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(deleteCustomLibraryFont("font-owner", "partially-missing-family")).rejects.toThrow("provider unavailable");
    expect(documents.has("partially-missing-family")).toBe(true);
    expect(deleteManagedAsset).toHaveBeenCalledTimes(2);
  });

  it("denies a managed face whose URL identifies another Store", async () => {
    documents.set("wrong-store-family", { family: "Inter", faces: [{ ...managedFace, source: { ...managedFace.source, url: managedUrl.replace("store.public", "other-store.public") } }] });
    await expect(deleteCustomLibraryFont("font-owner", "wrong-store-family")).rejects.toMatchObject({ code: "unverified_managed_face" });
    expect(documents.has("wrong-store-family")).toBe(true);
  });

  it("allows an unambiguous legacy external URL face to be removed", async () => {
    documents.set("legacy-external", { family: "Inter", faces: [{ source: { type: "url", url: "https://legacy.example.test/font.woff2", format: "woff2" } }] });
    await expect(deleteCustomLibraryFont("font-owner", "legacy-external")).resolves.toBeUndefined();
    expect(documents.has("legacy-external")).toBe(false);
  });

  it("blocks removal of protected faces in an update while allowing removable faces to be removed", async () => {
    documents.set("managed", { family: "Inter", faces: [managedFace, cdnFace] });
    await expect(updateCustomLibraryFont("font-owner", "managed", { family: "Inter", faces: [cdnFace] })).rejects.toMatchObject({ code: "managed_face_removal_denied" });
    await expect(updateCustomLibraryFont("font-owner", "managed", { family: "Inter", faces: [managedFace] })).resolves.toBeUndefined();
    expect(documents.get("managed")).toEqual({ family: "Inter", faces: [managedFace] });
  });

  it("blocks new and updated font associations while the exact asset is deleting", async () => {
    documents.set(`${uuid}.woff2`, { state: "deleting" });
    documents.set("existing-managed", { family: "Inter", faces: [managedFace] });
    await expect(saveCustomLibraryFont("font-owner", { family: "New Inter", faces: [managedFace] }))
      .rejects.toMatchObject({ code: "unverified_managed_face" });
    await expect(updateCustomLibraryFont("font-owner", "existing-managed", { family: "Inter", faces: [managedFace] }))
      .rejects.toMatchObject({ code: "unverified_managed_face" });
    expect(documents.get("existing-managed")).toEqual({ family: "Inter", faces: [managedFace] });
  });

  it("does not allow an update to erase explicit managed provenance", async () => {
    documents.set("managed", { family: "Inter", faces: [managedFace] });
    await expect(updateCustomLibraryFont("font-owner", "managed", {
      family: "Inter",
      faces: [{ source: managedFace.source }],
    })).rejects.toMatchObject({ code: "managed_face_removal_denied" });
    expect((documents.get("managed") as { faces: unknown[] }).faces[0]).toEqual(managedFace);
  });
});
