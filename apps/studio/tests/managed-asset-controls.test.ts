import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  documents: new Map<string, Record<string, unknown>>(),
  head: vi.fn(),
  del: vi.fn(),
  hasPhysical: true,
  transactionQueue: null as Promise<unknown> | null,
  failNextFinalize: false,
  sentinels: {
    serverTimestamp: { kind: "serverTimestamp" },
    delete: { kind: "delete" },
  },
  firestore: null as unknown,
}));

function snapshot(path: string) {
  const value = state.documents.get(path);
  return {
    id: path.split("/").at(-1),
    ref: documentRef(path),
    exists: Boolean(value),
    data: () => value ? { ...value } : undefined,
    get: (field: string) => value?.[field],
  };
}

function documentRef(path: string) {
  return {
    path,
    id: path.split("/").at(-1) ?? "",
    async get() { return snapshot(path); },
    collection(name: string) { return collectionRef(`${path}/${name}`); },
  };
}

function collectionRef(path: string, filters: Array<[string, unknown]> = []) {
  return {
    path,
    doc(id?: string) { return documentRef(`${path}/${id ?? "generated-id"}`); },
    where(field: string, _operator: string, value: unknown) { return collectionRef(path, [...filters, [field, value]]); },
    async get() { return querySnapshot(path, filters); },
  };
}

function querySnapshot(path: string, filters: Array<[string, unknown]>) {
  const prefix = `${path}/`;
  const docs = [...state.documents.entries()]
    .filter(([key, value]) => {
      if (!key.startsWith(prefix) || key.slice(prefix.length).includes("/")) return false;
      return filters.every(([field, expected]) => {
        const actual = field.split(".").reduce<unknown>((current, keyPart) => current && typeof current === "object"
          ? (current as Record<string, unknown>)[keyPart] : undefined, value);
        return actual === expected;
      });
    })
    .map(([key]) => snapshot(key));
  return { docs, empty: docs.length === 0, size: docs.length };
}

function createFirestore() {
  return {
    doc: documentRef,
    collection: collectionRef,
      async getAll(...references: Array<ReturnType<typeof documentRef>>) { return references.map((reference) => snapshot(reference.path)); },
    async runTransaction<T>(callback: (transaction: {
      get: (reference: ReturnType<typeof documentRef> | ReturnType<typeof collectionRef>) => Promise<ReturnType<typeof snapshot> | ReturnType<typeof querySnapshot>>;
      set: (reference: ReturnType<typeof documentRef>, value: Record<string, unknown>) => void;
      create: (reference: ReturnType<typeof documentRef>, value: Record<string, unknown>) => void;
      update: (reference: ReturnType<typeof documentRef>, value: Record<string, unknown>) => void;
      delete: (reference: ReturnType<typeof documentRef>) => void;
    }) => Promise<T>) {
      const run = (state.transactionQueue ?? Promise.resolve()).then(async () => {
        const writes: Array<() => void> = [];
        const transaction = {
          get: async (reference: ReturnType<typeof documentRef> | ReturnType<typeof collectionRef>) => reference.get(),
          set: (reference: ReturnType<typeof documentRef>, value: Record<string, unknown>) => writes.push(() => {
            state.documents.set(reference.path, applyValues(state.documents.get(reference.path) ?? {}, value));
          }),
          create: (reference: ReturnType<typeof documentRef>, value: Record<string, unknown>) => writes.push(() => {
            if (state.documents.has(reference.path)) throw new Error("already exists");
            state.documents.set(reference.path, applyValues({}, value));
          }),
          update: (reference: ReturnType<typeof documentRef>, value: Record<string, unknown>) => {
            if (state.failNextFinalize && reference.path.includes("/managedAssetControls/") && value.state === "deleted") {
              state.failNextFinalize = false;
              throw new Error("simulated Firestore finalization failure");
            }
            writes.push(() => {
              const prior = state.documents.get(reference.path);
              if (!prior) throw new Error("missing document");
              state.documents.set(reference.path, applyValues(prior, value));
            });
          },
          delete: (reference: ReturnType<typeof documentRef>) => writes.push(() => { state.documents.delete(reference.path); }),
        };
        const result = await callback(transaction);
        writes.forEach((write) => write());
        return result;
      });
      state.transactionQueue = run.then(() => undefined, () => undefined);
      return run;
    },
  };
}

function applyValues(prior: Record<string, unknown>, values: Record<string, unknown>) {
  const result = { ...prior };
  for (const [key, value] of Object.entries(values)) {
    if (value === state.sentinels.delete) delete result[key];
    else result[key] = value;
  }
  return result;
}

state.firestore = createFirestore();

vi.mock("@vercel/blob", async (importOriginal) => {
  const original = await importOriginal<typeof import("@vercel/blob")>();
  return { ...original, head: state.head, del: state.del };
});
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => state.sentinels.serverTimestamp,
    delete: () => state.sentinels.delete,
  },
  Timestamp: class MockTimestamp {
    constructor(private readonly value: number) {}
    toMillis() { return this.value; }
    static fromMillis(value: number) { return new MockTimestamp(value); }
  },
  getFirestore: () => state.firestore,
}));
vi.mock("../src/features/auth/firebase-admin-auth", () => ({ getFirebaseAdminApp: () => ({}) }));
vi.mock("../src/features/custom-library/custom-library-font-schema", () => ({
  parseCustomLibraryFontDraft: (value: unknown) => {
    if (value && typeof value === "object" && "__invalid" in value) throw new Error("invalid font document");
    return value;
  },
}));

import { BlobNotFoundError } from "@vercel/blob";
import { Timestamp } from "firebase-admin/firestore";
import { deleteCustomLibraryFont } from "../src/features/persistence/custom-library-font-admin";
import {
  deleteManagedAsset,
  ManagedAssetControlError,
  readManagedAssetControl,
  readManagedAssetDisplayNames,
  reconcileMissingManagedAsset,
  renameManagedAsset,
  setManagedAssetProtection,
  validateManagedAssetPath,
} from "../src/features/persistence/managed-asset-controls";

const owner = "owner-1";
const path = `users/${owner}/assets/123e4567-e89b-42d3-a456-426614174000.png`;
const physical = { pathname: path, url: `https://test-store.public.blob.vercel-storage.com/${path}`, contentType: "image/png", size: 8, etag: "provider-etag" };
const fontPath = `users/${owner}/customLibraryFonts/font-1`;
const filePath = `users/${owner}/customLibraryFiles/file-1`;
const intentPath = `users/${owner}/managedAssets/123e4567-e89b-42d3-a456-426614174000`;
const controlPath = `users/${owner}/managedAssetControls/123e4567-e89b-42d3-a456-426614174000.png`;
const cdnUrl = "https://fonts.gstatic.com/s/example.woff2";
const externalUrl = "https://fonts.example.test/external.woff2";

function seedLogicalAssociations() {
  state.documents.set(fontPath, {
    family: "Fixture Sans",
    faces: [
      { source: { type: "url", url: physical.url, format: "woff2" }, provenance: { kind: "managed-upload", assetId: "123e4567-e89b-42d3-a456-426614174000" } },
      { source: { type: "url", url: cdnUrl, format: "woff2" }, provenance: { kind: "cdn", provider: "google-fonts" } },
      { source: { type: "url", url: externalUrl, format: "woff2" }, provenance: { kind: "external-url" } },
    ],
  });
  state.documents.set(filePath, { file: { source: { storagePath: path, downloadUrl: physical.url } } });
  state.documents.set(intentPath, { state: "complete", storagePath: path, downloadUrl: physical.url });
}

function seedActiveControl(protectedValue = false) {
  state.documents.set(controlPath, { storagePath: path, protected: protectedValue, state: "active", displayName: "Fixture asset" });
}

function seedCompleteIntent() {
  state.documents.set(intentPath, { state: "complete", assetId: "123e4567-e89b-42d3-a456-426614174000", storagePath: path, downloadUrl: physical.url });
}

beforeEach(() => {
  state.documents.clear();
  vi.clearAllMocks();
  state.transactionQueue = Promise.resolve();
  state.failNextFinalize = false;
  state.hasPhysical = true;
  process.env.BLOB_STORE_ID = "test-store";
  process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_test-store_test-token";
  state.head.mockImplementation(async () => {
    if (!state.hasPhysical) throw new BlobNotFoundError();
    return physical;
  });
  state.del.mockImplementation(async () => { state.hasPhysical = false; });
});

describe("managed asset controls", () => {
  it("deletes a managed font through the real deleteManagedAsset control flow", async () => {
    const fontId = "integrated-font";
    const fontAssetId = "323e4567-e89b-42d3-a456-426614174002";
    const fontStoragePath = `users/${owner}/assets/${fontAssetId}.woff2`;
    const fontUrl = `https://test-store.public.blob.vercel-storage.com/${fontStoragePath}`;
    state.head.mockReset();
    state.head.mockResolvedValueOnce({ ...physical, pathname: fontStoragePath, url: fontUrl });
    state.head.mockRejectedValueOnce(new BlobNotFoundError());
    const fontDocumentPath = `users/${owner}/customLibraryFonts/${fontId}`;
    state.documents.set(fontDocumentPath, {
      family: "Integrated Sans",
      faces: [{
        source: { type: "url", url: fontUrl, format: "woff2" },
        provenance: { kind: "managed-upload", assetId: fontAssetId },
      }],
    });

    await expect(deleteCustomLibraryFont(owner, fontId)).resolves.toBeUndefined();

    expect(state.del).toHaveBeenCalledWith(fontStoragePath, { storeId: "test-store" });
    expect(state.hasPhysical).toBe(false);
    expect(state.documents.has(fontDocumentPath)).toBe(false);
    expect((await readManagedAssetControl(owner, fontStoragePath))?.state).toBe("deleted");
  });

  it("accepts exact owner paths for modern UUID and legacy extensionless objects", () => {
    expect(validateManagedAssetPath(owner, path)).toBe("123e4567-e89b-42d3-a456-426614174000.png");
    expect(validateManagedAssetPath(owner, `users/${owner}/assets/legacy-object`)).toBe("legacy-object");
    expect(() => validateManagedAssetPath("another-owner", path)).toThrowError(ManagedAssetControlError);
    expect(() => validateManagedAssetPath(owner, `users/${owner}/assets/not-a-uuid.png`)).toThrowError(ManagedAssetControlError);
    expect(() => validateManagedAssetPath(owner, `users/${owner}/assets/../secret`)).toThrowError(ManagedAssetControlError);
  });

  it("persists owner-scoped protection, blocks deletion, and allows explicit unprotect", async () => {
    await setManagedAssetProtection(owner, path, true);
    expect((await readManagedAssetControl(owner, path))?.protected).toBe(true);
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "protected" });
    expect(state.del).not.toHaveBeenCalled();
    expect(state.head).toHaveBeenCalledWith(path, { storeId: "test-store" });
    await setManagedAssetProtection(owner, path, false);
    expect((await readManagedAssetControl(owner, path))?.protected).toBe(false);
    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: false });
  });

  it("validates and persists Unicode display names without changing physical identity", async () => {
    const renamed = await renameManagedAsset(owner, path, "  春の資料 📘  ");
    expect(renamed.displayName).toBe("春の資料 📘");
    expect(await readManagedAssetDisplayNames(owner, [path])).toEqual(new Map([[path, "春の資料 📘"]]));
    await expect(renameManagedAsset(owner, path, "   ")).rejects.toMatchObject({ code: "invalid_display_name" });
    await expect(renameManagedAsset(owner, path, "folder/name")).rejects.toMatchObject({ code: "invalid_display_name" });
    await expect(renameManagedAsset(owner, path, `x${"😀".repeat(512)}`)).rejects.toMatchObject({ code: "invalid_display_name" });
    await expect(renameManagedAsset(owner, `users/other/assets/${path.split("/").at(-1)}`, "Other")).rejects.toMatchObject({ code: "invalid_identity" });
  });

  it("allows duplicate names, rename while protected, and retains the name through protection", async () => {
    const otherPath = `users/${owner}/assets/223e4567-e89b-42d3-a456-426614174000.png`;
    await renameManagedAsset(owner, path, "Shared name");
    state.head.mockResolvedValueOnce({ ...physical, pathname: otherPath });
    await renameManagedAsset(owner, otherPath, "Shared name");
    state.head.mockResolvedValue({ ...physical, pathname: path });
    await setManagedAssetProtection(owner, path, true);
    expect((await renameManagedAsset(owner, path, "Protected renamed file")).protected).toBe(true);
    expect((await readManagedAssetControl(owner, path))?.displayName).toBe("Protected renamed file");
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "protected" });
  });

  it("preserves display names through deletion failure, retry, and terminal tombstone", async () => {
    await renameManagedAsset(owner, path, "Keep this label");
    state.del.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect((await readManagedAssetControl(owner, path))?.displayName).toBe("Keep this label");
    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: false });
    expect((await readManagedAssetControl(owner, path))?.displayName).toBe("Keep this label");
    await expect(renameManagedAsset(owner, path, "Too late")).rejects.toMatchObject({ code: "not_found" });
  });

  it("serializes concurrent protection and rename updates without losing either field", async () => {
    await Promise.all([
      setManagedAssetProtection(owner, path, true),
      renameManagedAsset(owner, path, "Concurrent name"),
    ]);
    expect(await readManagedAssetControl(owner, path)).toMatchObject({ protected: true, displayName: "Concurrent name", state: "active" });
  });

  it("deletes only the selected Blob and removes matching uploaded Font and File associations", async () => {
    seedLogicalAssociations();
    const unrelatedPath = `users/${owner}/assets/223e4567-e89b-42d3-a456-426614174000.png`;
    state.documents.set(`users/${owner}/customLibraryFonts/font-2`, {
      family: "Unrelated Sans",
      faces: [{ source: { type: "url", url: `https://fixture.public.blob.vercel-storage.com/${unrelatedPath}`, format: "woff2" } }],
    });
    state.documents.set(`users/${owner}/customLibraryFiles/file-2`, { file: { source: { storagePath: unrelatedPath, downloadUrl: `https://test-store.public.blob.vercel-storage.com/${unrelatedPath}` } } });
    state.documents.set(`users/${owner}/managedAssets/223e4567-e89b-42d3-a456-426614174000`, {
      state: "complete", storagePath: unrelatedPath,
    });

    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: false });
    expect(state.del).toHaveBeenCalledTimes(1);
    expect(state.del).toHaveBeenCalledWith(path, { storeId: "test-store" });
    expect(state.documents.has(filePath)).toBe(false);
    const font = state.documents.get(fontPath);
    expect(font?.faces).toHaveLength(2);
    expect((font?.faces as Array<{ source: { url: string } }>).map((face) => face.source.url)).toEqual([cdnUrl, externalUrl]);
    expect(state.documents.get(intentPath)?.state).toBe("deleted");
    expect((await readManagedAssetControl(owner, path))?.state).toBe("deleted");
    expect(state.documents.has(`users/${owner}/customLibraryFonts/font-2`)).toBe(true);
    expect(state.documents.has(`users/${owner}/customLibraryFiles/file-2`)).toBe(true);
    expect(state.documents.get(`users/${owner}/managedAssets/223e4567-e89b-42d3-a456-426614174000`)?.state).toBe("complete");
    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: true });
    expect(state.del).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another Store", "other-store", "store_mismatch"],
    ["missing Store identity", undefined, "identity_conflict"],
    ["invalid Store identity", "invalid_store!", "identity_conflict"],
  ] as const)("rejects an absent Blob with a deleted tombstone from %s", async (_label, deletedStoreId, code) => {
    state.hasPhysical = false;
    state.documents.set(controlPath, {
      storagePath: path, protected: false, state: "deleted", deletedStoreId,
    });
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code });
    expect(state.del).not.toHaveBeenCalled();
    expect(state.documents.get(controlPath)?.deletedStoreId).toBe(deletedStoreId);
  });

  it("refuses a physically reappeared Blob when its control is terminally deleted", async () => {
    state.documents.set(controlPath, {
      storagePath: path, protected: false, state: "deleted", deletedStoreId: "test-store",
    });
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "already_deleted" });
    expect(state.del).not.toHaveBeenCalled();
    expect(state.hasPhysical).toBe(true);
  });

  it("fails safely when a second valid Font family shares the requested Blob", async () => {
    seedLogicalAssociations();
    state.documents.set(`users/${owner}/customLibraryFonts/font-shared`, {
      family: "Shared Sans",
      faces: [{
        source: { type: "url", url: physical.url, format: "woff2" },
        provenance: { kind: "managed-upload", assetId: "123e4567-e89b-42d3-a456-426614174000" },
      }],
    });

    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "shared_reference" });
    expect(state.del).not.toHaveBeenCalled();
    expect(state.hasPhysical).toBe(true);
    expect(state.documents.has(fontPath)).toBe(true);
    expect(state.documents.has(`users/${owner}/customLibraryFonts/font-shared`)).toBe(true);
  });

  it("deletes an Uploaded Files Blob with one legacy Font family association", async () => {
    state.documents.set(filePath, { file: { source: { storagePath: path, downloadUrl: physical.url } } });
    const legacyFontPath = `users/${owner}/customLibraryFonts/legacy-font`;
    state.documents.set(legacyFontPath, {
      family: "Legacy Sans",
      faces: [
        { source: { type: "url", url: physical.url, format: "woff2" } },
        { source: { type: "url", url: cdnUrl, format: "woff2" }, provenance: { kind: "cdn", provider: "google-fonts" } },
      ],
    });

    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: false });
    expect(state.del).toHaveBeenCalledWith(path, { storeId: "test-store" });
    expect(state.documents.has(filePath)).toBe(false);
    expect(state.documents.get(legacyFontPath)?.faces).toEqual([
      { source: { type: "url", url: cdnUrl, format: "woff2" }, provenance: { kind: "cdn", provider: "google-fonts" } },
    ]);
    expect((await readManagedAssetControl(owner, path))?.state).toBe("deleted");
  });

  it("blocks Uploaded Files deletion when two legacy Font families share a Blob", async () => {
    state.documents.set(filePath, { file: { source: { storagePath: path, downloadUrl: physical.url } } });
    for (const id of ["legacy-font-a", "legacy-font-b"]) {
      state.documents.set(`users/${owner}/customLibraryFonts/${id}`, {
        family: id,
        faces: [{ source: { type: "url", url: physical.url, format: "woff2" } }],
      });
    }

    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "shared_reference" });
    expect(state.del).not.toHaveBeenCalled();
    expect(state.hasPhysical).toBe(true);
    expect(state.documents.has(filePath)).toBe(true);
    expect(state.documents.has(`users/${owner}/customLibraryFonts/legacy-font-a`)).toBe(true);
    expect(state.documents.has(`users/${owner}/customLibraryFonts/legacy-font-b`)).toBe(true);
    expect(await readManagedAssetControl(owner, path)).toBeNull();
  });

  it("preserves a Blob when another family references it through a legacy face", async () => {
    const targetFontPath = `users/${owner}/customLibraryFonts/target-font`;
    const sharedFontPath = `users/${owner}/customLibraryFonts/legacy-shared-font`;
    state.documents.set(targetFontPath, {
      family: "Target Sans",
      faces: [{
        source: { type: "url", url: physical.url, format: "woff2" },
        provenance: { kind: "managed-upload", assetId: "123e4567-e89b-42d3-a456-426614174000" },
      }],
    });
    state.documents.set(sharedFontPath, {
      family: "Legacy Sans",
      faces: [{ source: { type: "url", url: physical.url, format: "woff2" } }],
    });

    await expect(deleteManagedAsset(owner, path, { allowFontDocumentId: "target-font" }))
      .rejects.toMatchObject({ code: "shared_reference" });
    expect(state.del).not.toHaveBeenCalled();
    expect(state.hasPhysical).toBe(true);
    expect(state.documents.has(targetFontPath)).toBe(true);
    expect(state.documents.has(sharedFontPath)).toBe(true);
  });

  it("fails closed when a Font document cannot be parsed", async () => {
    seedLogicalAssociations();
    const invalidFontPath = `users/${owner}/customLibraryFonts/invalid-font`;
    state.documents.set(invalidFontPath, { __invalid: true });

    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "identity_conflict" });
    expect(state.del).not.toHaveBeenCalled();
    expect(state.hasPhysical).toBe(true);
    expect(state.documents.has(fontPath)).toBe(true);
    expect(state.documents.has(filePath)).toBe(true);
    expect(state.documents.has(invalidFontPath)).toBe(true);
    expect(await readManagedAssetControl(owner, path)).toBeNull();
  });

  it("preserves a mixed-case OIDC Store ID during normal physical deletion", async () => {
    process.env.BLOB_STORE_ID = "store_Mixed-Store";
    process.env.BLOB_READ_WRITE_TOKEN = "";
    process.env.VERCEL_OIDC_TOKEN = "test-oidc-token";

    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: false });

    expect(state.head).toHaveBeenCalledWith(path, { storeId: "Mixed-Store" });
    expect(state.del).toHaveBeenCalledWith(path, { storeId: "Mixed-Store" });
  });

  it("keeps provider failures recoverable and allows retry after an uncertain delete", async () => {
    seedLogicalAssociations();
    state.del.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect((await readManagedAssetControl(owner, path))?.state).toBe("delete_failed");
    expect(state.hasPhysical).toBe(true);
    expect(state.documents.has(filePath)).toBe(true);
    expect(state.documents.get(fontPath)?.faces).toHaveLength(3);
    expect(state.documents.get(intentPath)?.state).toBe("complete");
    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: false });
    expect((await readManagedAssetControl(owner, path))?.state).toBe("deleted");
    expect(state.del).toHaveBeenCalledTimes(2);
  });

  it("reconciles a deleted Blob after the provider response is lost using the same operation ID", async () => {
    seedLogicalAssociations();
    state.del.mockImplementationOnce(async () => {
      state.hasPhysical = false;
      throw new Error("response lost after provider deletion");
    });
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "provider_unavailable" });
    const failed = await readManagedAssetControl(owner, path);
    expect(failed?.state).toBe("delete_failed");
    expect(failed?.deleteOperationId).toBeTruthy();
    expect(state.documents.has(filePath)).toBe(true);
    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: true });
    const complete = await readManagedAssetControl(owner, path);
    expect(complete?.state).toBe("deleted");
    expect(complete?.deleteOperationId).toBe(failed?.deleteOperationId);
    expect(state.documents.has(filePath)).toBe(false);
    expect(state.documents.get(intentPath)?.state).toBe("deleted");
    expect(state.del).toHaveBeenCalledTimes(1);
  });

  it("retains associations when Firestore finalization fails and completes them on retry", async () => {
    seedLogicalAssociations();
    state.failNextFinalize = true;
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(state.hasPhysical).toBe(false);
    expect((await readManagedAssetControl(owner, path))?.state).toBe("delete_failed");
    expect(state.documents.has(filePath)).toBe(true);
    expect(state.documents.get(fontPath)?.faces).toHaveLength(3);
    expect(state.documents.get(intentPath)?.state).toBe("complete");

    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: true });
    expect(state.documents.has(filePath)).toBe(false);
    expect((state.documents.get(fontPath)?.faces as unknown[])).toHaveLength(2);
    expect(state.documents.get(intentPath)?.state).toBe("deleted");
    expect(state.del).toHaveBeenCalledTimes(1);
  });

  it("prevents overlapping protection and deletion while another delete lease is active", async () => {
    state.documents.set(`users/${owner}/managedAssetControls/123e4567-e89b-42d3-a456-426614174000.png`, {
      storagePath: path,
      protected: false,
      state: "deleting",
      displayName: "Deletion in progress",
      deleteLeaseExpiresAt: Timestamp.fromMillis(Date.now() + 60_000),
      deleteOperationId: "existing-operation",
      deleteAttemptId: "existing-attempt",
    });
    await expect(setManagedAssetProtection(owner, path, true)).rejects.toMatchObject({ code: "deletion_in_progress" });
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "deletion_in_progress" });
    await expect(renameManagedAsset(owner, path, "Must not reactivate")).rejects.toMatchObject({ code: "deletion_in_progress" });
    expect((await readManagedAssetControl(owner, path))?.displayName).toBe("Deletion in progress");
    expect(state.del).not.toHaveBeenCalled();
  });

  it("reuses one operation across lease expiry while an earlier provider call is delayed", async () => {
    seedLogicalAssociations();
    let finishFirstAttempt: (() => void) | undefined;
    let signalStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => { signalStarted = resolve; });
    const originalNow = Date.now;
    let now = originalNow();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    state.del.mockImplementationOnce(() => new Promise<void>((resolve) => {
      finishFirstAttempt = () => { state.hasPhysical = false; resolve(); };
      signalStarted?.();
    })).mockImplementationOnce(async () => { state.hasPhysical = false; });

    const firstRequest = deleteManagedAsset(owner, path);
    await started;
    const firstControl = await readManagedAssetControl(owner, path);
    expect(firstControl?.state).toBe("deleting");
    await expect(setManagedAssetProtection(owner, path, true)).rejects.toMatchObject({ code: "deletion_in_progress" });
    await expect(setManagedAssetProtection(owner, path, false)).rejects.toMatchObject({ code: "deletion_in_progress" });
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "deletion_in_progress" });
    expect(state.del).toHaveBeenCalledTimes(1);

    now += 2 * 60 * 1000 + 1;
    const retryRequest = deleteManagedAsset(owner, path);
    await expect(retryRequest).resolves.toEqual({ alreadyMissing: false });
    const retryControl = await readManagedAssetControl(owner, path);
    expect(retryControl?.deleteOperationId).toBe(firstControl?.deleteOperationId);
    expect(retryControl?.state).toBe("deleted");
    finishFirstAttempt?.();
    await expect(firstRequest).resolves.toEqual({ alreadyMissing: false });
    expect(state.documents.has(filePath)).toBe(false);
    expect(state.documents.get(intentPath)?.state).toBe("deleted");
    expect(state.del).toHaveBeenCalledTimes(2);
  });

  it("only finalizes an already-missing object when a prior deletion transition exists", async () => {
    state.hasPhysical = false;
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "not_found" });
    state.documents.set(`users/${owner}/managedAssetControls/123e4567-e89b-42d3-a456-426614174000.png`, {
      storagePath: path, protected: false, state: "delete_failed", deleteOperationId: "previous-operation",
    });
    await expect(deleteManagedAsset(owner, path)).resolves.toEqual({ alreadyMissing: true });
    expect(state.del).not.toHaveBeenCalled();
    expect((await readManagedAssetControl(owner, path))?.state).toBe("deleted");
  });

  it("reconciles missing File associations but retains Font families for explicit deletion", async () => {
    seedCompleteIntent();
    expect(state.documents.has(controlPath)).toBe(false);
    state.hasPhysical = false;
    state.documents.set(filePath, { file: { name: "Fixture image", source: { storagePath: path, downloadUrl: physical.url } } });
    state.documents.set(fontPath, { family: "Fixture Sans", faces: [
      { source: { type: "url", url: physical.url, format: "woff2" }, provenance: { kind: "managed-upload", assetId: "123e4567-e89b-42d3-a456-426614174000" } },
      { source: { type: "url", url: cdnUrl, format: "woff2" }, provenance: { kind: "cdn", provider: "google-fonts" } },
    ] });
    const emptyFontPath = `users/${owner}/customLibraryFonts/font-2`;
    const unrelatedPath = `users/${owner}/assets/223e4567-e89b-42d3-a456-426614174000.woff2`;
    state.documents.set(emptyFontPath, { family: "Single Face", faces: [
      { source: { type: "url", url: physical.url, format: "woff2" }, provenance: { kind: "managed-upload", assetId: "123e4567-e89b-42d3-a456-426614174000" } },
    ] });
    state.documents.set(`users/${owner}/customLibraryFiles/file-2`, {
      file: { name: "Fixture image", source: { storagePath: unrelatedPath, downloadUrl: `https://test-store.public.blob.vercel-storage.com/${unrelatedPath}` } },
    });
    state.documents.set(`users/${owner}/customLibraryFonts/font-unrelated`, {
      family: "Unrelated Sans",
      faces: [{ source: { type: "url", url: `https://fixture.public.blob.vercel-storage.com/${unrelatedPath}`, format: "woff2" } }],
    });
    const draftPath = `users/${owner}/presentations/presentation-1`;
    const publicationPath = `users/${owner}/publishedPresentations/presentation-1/versions/version-1`;
    const draft = { resources: { files: [{ id: "file-1", source: { url: physical.url } }], fonts: [{ id: "font-1" }] }, slides: [{ id: "slide-1" }] };
    const publication = { ...draft, publishedAt: "immutable" };
    state.documents.set(draftPath, draft);
    state.documents.set(publicationPath, publication);

    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).resolves.toEqual({ alreadyReconciled: false });

    expect(state.documents.has(filePath)).toBe(false);
    expect(state.documents.get(fontPath)?.faces).toHaveLength(2);
    expect((state.documents.get(fontPath)?.faces as Array<{ source: { url: string } }>).map((face) => face.source.url)).toEqual([physical.url, cdnUrl]);
    expect(state.documents.has(emptyFontPath)).toBe(true);
    expect(state.documents.get(emptyFontPath)?.faces).toHaveLength(1);
    expect(state.documents.has(`users/${owner}/customLibraryFiles/file-2`)).toBe(true);
    expect(state.documents.has(`users/${owner}/customLibraryFonts/font-unrelated`)).toBe(true);
    expect(state.documents.get(intentPath)?.state).toBe("deleted");
    expect((await readManagedAssetControl(owner, path))?.state).toBe("deleted");
    expect(state.documents.get(draftPath)).toEqual(draft);
    expect(state.documents.get(publicationPath)).toEqual(publication);
    expect(state.head).toHaveBeenCalledTimes(2);
    expect(state.head).toHaveBeenCalledWith(path, { storeId: "test-store" });
    expect(state.del).not.toHaveBeenCalled();
  });

  it("does not reconcile a Store A association after a missing check against Store B", async () => {
    seedActiveControl();
    state.hasPhysical = false;
    process.env.BLOB_STORE_ID = "store-b";
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_store-b_test-token";
    state.documents.set(intentPath, { state: "complete", storagePath: path, downloadUrl: `https://store-a.public.blob.vercel-storage.com/${path}` });
    state.documents.set(filePath, { file: { source: { storagePath: path, downloadUrl: `https://store-a.public.blob.vercel-storage.com/${path}` } } });

    await expect(reconcileMissingManagedAsset(owner, path, "store-b")).rejects.toMatchObject({ code: "store_mismatch" });

    expect((await readManagedAssetControl(owner, path))?.state).toBe("active");
    expect(state.documents.has(filePath)).toBe(true);
    expect(state.documents.get(intentPath)?.state).toBe("complete");
    expect(state.head).toHaveBeenCalledWith(path, { storeId: "store-b" });
    expect(state.del).not.toHaveBeenCalled();
  });

  it("preserves all Font faces while removing the matching Store File association", async () => {
    seedActiveControl();
    seedCompleteIntent();
    state.hasPhysical = false;
    state.documents.set(filePath, { file: { source: { storagePath: path, downloadUrl: physical.url } } });
    const foreignFilePath = `users/${owner}/customLibraryFiles/file-foreign`;
    state.documents.set(foreignFilePath, { file: { source: { storagePath: path, downloadUrl: `https://store-a.public.blob.vercel-storage.com/${path}` } } });
    state.documents.set(fontPath, { family: "Fixture Sans", faces: [
      { source: { type: "url", url: physical.url, format: "woff2" }, provenance: { kind: "managed-upload", assetId: "123e4567-e89b-42d3-a456-426614174000" } },
      { source: { type: "url", url: `https://store-a.public.blob.vercel-storage.com/${path}`, format: "woff2" }, provenance: { kind: "external-url" } },
      { source: { type: "url", url: cdnUrl, format: "woff2" }, provenance: { kind: "cdn", provider: "google-fonts" } },
    ] });

    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).resolves.toEqual({ alreadyReconciled: false });

    expect(state.documents.has(filePath)).toBe(false);
    expect(state.documents.has(foreignFilePath)).toBe(true);
    expect((state.documents.get(fontPath)?.faces as Array<{ source: { url: string }; provenance?: { kind: string } }>).map((face) => face.provenance?.kind === "external-url" ? face.provenance.kind : face.source.url)).toEqual([
      physical.url,
      "external-url",
      cdnUrl,
    ]);
    expect(state.documents.get(intentPath)?.state).toBe("deleted");
  });

  it("reconciles mixed-case URL identity only against the exact configured Store ID", async () => {
    seedActiveControl();
    state.hasPhysical = false;
    process.env.BLOB_STORE_ID = "store_Mixed-Store";
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_Mixed-Store_test-token";
    const mixedCaseUrl = `https://Mixed-Store.public.blob.vercel-storage.com/${path}`;
    state.documents.set(intentPath, { state: "complete", storagePath: path, downloadUrl: mixedCaseUrl });
    state.documents.set(filePath, { file: { source: { storagePath: path, downloadUrl: mixedCaseUrl } } });

    await expect(reconcileMissingManagedAsset(owner, path, "Mixed-Store")).resolves.toEqual({ alreadyReconciled: false });

    expect(state.head).toHaveBeenCalledWith(path, { storeId: "Mixed-Store" });
    expect(state.documents.has(filePath)).toBe(false);
    expect(state.documents.get(intentPath)?.state).toBe("deleted");
    expect((await readManagedAssetControl(owner, path))?.state).toBe("deleted");
  });

  it("resumes an expired reconciliation reservation only after fresh absence checks", async () => {
    seedCompleteIntent();
    state.hasPhysical = false;
    const priorOperationId = "interrupted-reconciliation";
    state.documents.set(controlPath, {
      storagePath: path,
      protected: false,
      state: "deleting",
      deleteOperationId: priorOperationId,
      deleteAttemptId: "abandoned-attempt",
      deleteLeaseExpiresAt: Timestamp.fromMillis(Date.now() - 1_000),
    });
    state.documents.set(filePath, { file: { source: { storagePath: path, downloadUrl: physical.url } } });

    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).resolves.toEqual({ alreadyReconciled: false });

    expect(state.head).toHaveBeenCalledTimes(2);
    expect(state.head).toHaveBeenCalledWith(path, { storeId: "test-store" });
    expect((await readManagedAssetControl(owner, path))?.state).toBe("deleted");
    expect((await readManagedAssetControl(owner, path))?.deleteOperationId).toBe(priorOperationId);
    expect(state.documents.has(filePath)).toBe(false);
    expect(state.del).not.toHaveBeenCalled();
  });

  it("refuses a present Blob, protected asset, pending upload, and conflicting deletion", async () => {
    seedActiveControl();
    state.documents.set(filePath, { file: { source: { storagePath: path, downloadUrl: physical.url } } });
    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).rejects.toMatchObject({ code: "asset_available" });
    expect(state.documents.has(filePath)).toBe(true);

    state.hasPhysical = false;
    seedActiveControl(true);
    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).rejects.toMatchObject({ code: "protected" });
    expect((await readManagedAssetControl(owner, path))?.protected).toBe(true);

    seedActiveControl();
    state.documents.set(intentPath, { state: "uploading", storagePath: path });
    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).rejects.toMatchObject({ code: "upload_in_progress" });
    expect((await readManagedAssetControl(owner, path))?.state).toBe("active");

    state.documents.set(controlPath, {
      storagePath: path, protected: false, state: "deleting", deleteOperationId: "other-operation",
      deleteAttemptId: "other-attempt", deleteLeaseExpiresAt: Timestamp.fromMillis(Date.now() + 60_000),
    });
    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).rejects.toMatchObject({ code: "deletion_in_progress" });
    expect(state.documents.get(controlPath)?.deleteOperationId).toBe("other-operation");
  });

  it("requires the configured store and treats invalid identity or provider errors as blocked", async () => {
    seedActiveControl();
    state.hasPhysical = false;
    await expect(reconcileMissingManagedAsset("another-owner", path, "test-store")).rejects.toMatchObject({ code: "invalid_identity" });
    await expect(reconcileMissingManagedAsset(owner, `users/${owner}/assets/../private`, "test-store")).rejects.toMatchObject({ code: "invalid_identity" });
    await expect(reconcileMissingManagedAsset(owner, path, "other-store")).rejects.toMatchObject({ code: "store_mismatch" });
    expect(state.head).not.toHaveBeenCalled();

    state.head.mockRejectedValueOnce(new Error("provider timeout"));
    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).rejects.toMatchObject({ code: "provider_unavailable" });
    expect((await readManagedAssetControl(owner, path))?.state).toBe("active");
    expect(state.documents.has(filePath)).toBe(false);
  });

  it("fails closed before reads or writes when the read/write token selects another Store", async () => {
    seedActiveControl();
    seedCompleteIntent();
    state.hasPhysical = false;
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_store-b_test-token";

    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(deleteManagedAsset(owner, path)).rejects.toMatchObject({ code: "provider_unavailable" });

    expect(state.head).not.toHaveBeenCalled();
    expect(state.del).not.toHaveBeenCalled();
    expect((await readManagedAssetControl(owner, path))?.state).toBe("active");
    expect(state.documents.get(intentPath)?.state).toBe("complete");
  });

  it("restores the control if the Blob reappears after reservation", async () => {
    seedActiveControl();
    state.hasPhysical = false;
    state.head.mockRejectedValueOnce(new BlobNotFoundError()).mockResolvedValueOnce(physical);
    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).rejects.toMatchObject({ code: "asset_available" });
    expect((await readManagedAssetControl(owner, path))?.state).toBe("active");
    expect(state.del).not.toHaveBeenCalled();
  });

  it("is idempotent for an already reconciled asset and reconciles assets with no associations", async () => {
    seedActiveControl();
    seedCompleteIntent();
    state.hasPhysical = false;
    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).resolves.toEqual({ alreadyReconciled: false });
    const completedControl = await readManagedAssetControl(owner, path);
    await expect(reconcileMissingManagedAsset(owner, path, "test-store")).resolves.toEqual({ alreadyReconciled: true });
    expect(await readManagedAssetControl(owner, path)).toEqual(completedControl);
    expect(state.documents.get(intentPath)?.state).toBe("deleted");
    expect(state.del).not.toHaveBeenCalled();

    const noAssociationPath = `users/${owner}/assets/223e4567-e89b-42d3-a456-426614174000.png`;
    state.documents.set(`users/${owner}/managedAssetControls/223e4567-e89b-42d3-a456-426614174000.png`, {
      storagePath: noAssociationPath, protected: false, state: "active",
    });
    await expect(reconcileMissingManagedAsset(owner, noAssociationPath, "test-store")).resolves.toEqual({ alreadyReconciled: false });
    expect(state.documents.get(`users/${owner}/managedAssetControls/223e4567-e89b-42d3-a456-426614174000.png`)?.state).toBe("deleted");
  });

  it("does not treat a prior reconciliation tombstone from another Store as idempotent", async () => {
    state.hasPhysical = false;
    state.documents.set(controlPath, {
      storagePath: path,
      protected: false,
      state: "deleted",
      deletedStoreId: "store-a",
    });

    await expect(reconcileMissingManagedAsset(owner, path, "test-store"))
      .rejects.toMatchObject({ code: "store_mismatch" });

    expect(state.documents.get(controlPath)?.deletedStoreId).toBe("store-a");
    expect(state.del).not.toHaveBeenCalled();
  });

  it("blocks duplicate and concurrent control changes while keeping normal Blob deletion separate", async () => {
    seedActiveControl();
    state.hasPhysical = false;
    let releaseSecondCheck: (() => void) | undefined;
    let signalSecondCheck: (() => void) | undefined;
    const secondCheckStarted = new Promise<void>((resolve) => { signalSecondCheck = resolve; });
    state.head.mockImplementationOnce(async () => { throw new BlobNotFoundError(); })
      .mockImplementationOnce(async () => { throw new BlobNotFoundError(); })
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
        signalSecondCheck?.();
        releaseSecondCheck = () => reject(new BlobNotFoundError());
      }))
      .mockImplementation(async () => { throw new BlobNotFoundError(); });
    const first = reconcileMissingManagedAsset(owner, path, "test-store");
    const duplicate = reconcileMissingManagedAsset(owner, path, "test-store");
    await secondCheckStarted;
    await expect(duplicate).rejects.toMatchObject({ code: "deletion_in_progress" });
    releaseSecondCheck?.();
    await expect(first).resolves.toEqual({ alreadyReconciled: false });
    expect((await readManagedAssetControl(owner, path))?.state).toBe("deleted");
    expect(state.del).not.toHaveBeenCalled();

    const anotherPath = `users/${owner}/assets/323e4567-e89b-42d3-a456-426614174000.png`;
    state.hasPhysical = true;
    state.head.mockImplementation(async (pathname: string) => {
      if (!state.hasPhysical) throw new BlobNotFoundError();
      return { ...physical, pathname };
    });
    state.del.mockImplementation(async () => { state.hasPhysical = false; });
    await expect(deleteManagedAsset(owner, anotherPath)).resolves.toEqual({ alreadyMissing: false });
    expect(state.del).toHaveBeenCalledWith(anotherPath, { storeId: "test-store" });
  });
});
