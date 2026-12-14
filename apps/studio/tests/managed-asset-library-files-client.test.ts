import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("../src/features/auth/firebase-auth", () => ({ getCurrentNonAnonymousUser: mocks.getUser }));

import { listManagedAssetLibraryFiles } from "../src/features/persistence/managed-asset-library-files-client";

const id = "123e4567-e89b-42d3-a456-426614174010";
const storagePath = `users/owner-1/assets/${id}.png`;
const downloadUrl = `https://verified-store.public.blob.vercel-storage.com/${storagePath}`;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("managed asset library files client", () => {
  it("preserves a validated Storage display alias from the list response", async () => {
    mocks.getUser.mockReturnValue({ isAnonymous: false, uid: "owner-1", getIdToken: async () => "token" });
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        scope: "owner",
        hasMore: false,
        records: [{
          id,
          managedAssetOriginalFilename: "upload.png",
          managedAssetDisplayName: "Renamed image.png",
          file: {
            name: "Renamed image.png",
            kind: "image",
            representation: "binary",
            source: { assetId: id, storagePath, downloadUrl, contentType: "image/png", sizeBytes: 20 },
          },
        }],
      }),
    })));

    await expect(listManagedAssetLibraryFiles()).resolves.toMatchObject([
      { id, managedAssetDisplayName: "Renamed image.png", file: { name: "Renamed image.png" } },
    ]);
  });

  it("rejects a display alias that disagrees with the projected file name", async () => {
    mocks.getUser.mockReturnValue({ isAnonymous: false, uid: "owner-1", getIdToken: async () => "token" });
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        scope: "owner",
        hasMore: false,
        records: [{
          id,
          managedAssetOriginalFilename: "upload.png",
          managedAssetDisplayName: "Renamed image.png",
          file: {
            name: "notes.png",
            kind: "image",
            representation: "binary",
            source: { assetId: id, storagePath, downloadUrl, contentType: "image/png", sizeBytes: 20 },
          },
        }],
      }),
    })));

    await expect(listManagedAssetLibraryFiles()).rejects.toThrow("Invalid managed asset display name.");
  });

  it("validates physical extension from the original filename when the alias extension changes", async () => {
    mocks.getUser.mockReturnValue({ isAnonymous: false, uid: "owner-1", getIdToken: async () => "token" });
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        scope: "owner",
        hasMore: false,
        records: [{
          id,
          managedAssetOriginalFilename: "upload.png",
          managedAssetDisplayName: "Renamed image.jpg",
          file: {
            name: "Renamed image.jpg",
            kind: "image",
            representation: "binary",
            source: { assetId: id, storagePath, downloadUrl, contentType: "image/png", sizeBytes: 20 },
          },
        }],
      }),
    })));

    await expect(listManagedAssetLibraryFiles()).resolves.toMatchObject([
      { managedAssetOriginalFilename: "upload.png", managedAssetDisplayName: "Renamed image.jpg", file: { name: "Renamed image.jpg", source: { storagePath } } },
    ]);
  });
});
