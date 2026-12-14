import { BlobNotFoundError, head } from "@vercel/blob";

import { validateManagedAssetPath } from "./managed-asset-controls";
import { configuredManagedAssetStoreId, managedAssetStoreIdsMatch, normalizeManagedAssetStoreId } from "./managed-asset-blob-identity";
import { readManagedAssetControl } from "./managed-asset-controls";

export type ManagedAssetAvailabilityState = "available" | "missing" | "unknown";

export interface ManagedAssetAvailabilityResult {
  state: ManagedAssetAvailabilityState;
  storeId?: string;
  reconciled?: boolean;
}

export async function checkManagedAssetAvailability(
  uid: string,
  storagePath: string,
  expectedStoreId: string | null,
): Promise<ManagedAssetAvailabilityResult> {
  validateManagedAssetPath(uid, storagePath);

  const configuredStoreId = process.env.BLOB_STORE_ID?.trim();
  const readWriteToken = process.env.BLOB_READ_WRITE_TOKEN?.trim();
  const oidcToken = process.env.VERCEL_OIDC_TOKEN?.trim();
  const storeId = configuredManagedAssetStoreId(configuredStoreId, readWriteToken);
  const expected = expectedStoreId ? normalizeManagedAssetStoreId(expectedStoreId) : null;
  const hasProviderCredential = Boolean(readWriteToken || oidcToken);
  if (!storeId || !expected || storeId.toLowerCase() !== expected.toLowerCase() || !hasProviderCredential) {
    return { state: "unknown" };
  }
  const options = readWriteToken
    ? { token: readWriteToken }
    : oidcToken
      ? { storeId, oidcToken }
      : null;
  if (!options) return { state: "unknown" };

  try {
    const blob = await head(storagePath, options);
    if (blob.pathname !== storagePath) return { state: "unknown", storeId: expected };
    let control: Awaited<ReturnType<typeof readManagedAssetControl>>;
    try { control = await readManagedAssetControl(uid, storagePath); }
    catch { return { state: "unknown", storeId: expected }; }
    if (control?.state === "deleted") return { state: "unknown", storeId: expected };
    if (control && control.state !== "active" && control.state !== "delete_failed") {
      return { state: "unknown", storeId: expected };
    }
    return { state: "available", storeId: expected };
  } catch (error) {
    if (error instanceof BlobNotFoundError) {
      let control: Awaited<ReturnType<typeof readManagedAssetControl>>;
      try { control = await readManagedAssetControl(uid, storagePath); }
      catch { return { state: "unknown", storeId: expected }; }
      const reconciled = control?.state === "deleted"
        && typeof control.deletedStoreId === "string"
        && managedAssetStoreIdsMatch(control.deletedStoreId, expected);
      return { state: "missing", storeId: expected, ...(reconciled ? { reconciled: true } : {}) };
    }
    return { state: "unknown", storeId: expected };
  }
}
