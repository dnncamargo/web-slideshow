"use client";

import { useState } from "react";
import { Button } from "@web-slideshow/ui";

import { useStudioI18n } from "../i18n/studio-i18n-context";
import styles from "../library/presentation-library.module.css";
import type { StudioMessageKey } from "../i18n/studio-i18n";
import type { CustomLibraryFontFace, CustomLibraryFontFaceProvenance, CustomLibraryFontRecord } from "./custom-library-font";
import { fontFaceRemovalSafety, managedFontPathFromUrl } from "./custom-library-font-provenance";
import { ManagedAssetAvailabilityControl } from "./managed-asset-availability-control";
import { managedFontFaceAvailabilityIdentity } from "./managed-asset-availability-path";

interface CustomLibraryFontDetailsProps {
  record: CustomLibraryFontRecord | null;
  pending?: boolean;
  onDelete: () => void;
  ownerId?: string | null;
  onViewInStorage?: (pathname: string) => void;
  resolvedAssetKeys?: ReadonlySet<string>;
  onManagedAssetAvailabilityChange?: (asset: { pathname: string; storeId: string }, result: { state: "available" | "missing" | "unknown"; storeId: string | null; reconciled: boolean }) => void;
  onManagedAssetReconciled?: (asset: { pathname: string; storeId: string }) => void | Promise<void>;
}

const styleOrder = { normal: 0, italic: 1 } as const;

function styleLabel(style: "normal" | "italic" | undefined, t: ReturnType<typeof useStudioI18n>["t"]): string {
  if (style === "normal") return t("inspector.fontStyle.normal");
  if (style === "italic") return t("inspector.fontStyle.italic");
  return t("inspector.default");
}

function weightLabel(weight: number | undefined, t: ReturnType<typeof useStudioI18n>["t"]): string {
  return weight === undefined ? t("inspector.default") : String(weight);
}

export function resolveManagedFontStoragePath(face: CustomLibraryFontFace, ownerId: string | null | undefined): string | null {
  if (!ownerId) return null;
  const identity = managedFontPathFromUrl(face.source.url, ownerId);
  if (!identity) return null;
  const extension = identity.pathname.slice(identity.pathname.lastIndexOf(".")).toLowerCase();
  const expectedFormat = extension === ".ttf" ? "truetype" : extension === ".otf" ? "opentype" : extension.slice(1);
  if (face.source.format !== expectedFormat) return null;
  const provenance = face.provenance as CustomLibraryFontFaceProvenance | undefined;
  if (provenance && (provenance.kind !== "managed-upload" || provenance.assetId.toLowerCase() !== identity.assetId.toLowerCase())) return null;
  return identity.pathname;
}

export function CustomLibraryFontDetails({ record, pending = false, onDelete, ownerId = null, onViewInStorage, resolvedAssetKeys = new Set<string>(), onManagedAssetAvailabilityChange, onManagedAssetReconciled }: CustomLibraryFontDetailsProps) {
  const { t } = useStudioI18n();
  const [locallyResolvedAssetKeys, setLocallyResolvedAssetKeys] = useState<ReadonlySet<string>>(() => new Set());

  if (!record) {
    return (
      <aside className={`${styles.detailsPane} ${styles.fontDetailsPane}`} aria-label={t("library.details")}>
        <h2 className={styles.detailsHeading}>{t("library.details")}</h2>
        <p className={styles.detailsEmpty}>{t("customLibrary.fontDetails.noSelection")}</p>
      </aside>
    );
  }

  const weights = [...new Set(record.font.faces.map((face) => face.weight))]
    .sort((first, second) => (first === undefined ? -1 : second === undefined ? 1 : first - second))
    .map((weight) => weightLabel(weight, t));
  const stylesInUse = [...new Set(record.font.faces.map((face) => face.style))]
    .sort((first, second) => (first === undefined ? -1 : second === undefined ? 1 : styleOrder[first] - styleOrder[second]))
    .map((style) => styleLabel(style, t));
  const safeAssetKeys = new Set([...resolvedAssetKeys, ...locallyResolvedAssetKeys]);
  const faceRows = record.font.faces.map((face, index) => {
    const identity = managedFontFaceAvailabilityIdentity(face);
    const key = identity ? identity.storeId.toLowerCase() + ":" + identity.storagePath : null;
    const label = [weightLabel(face.weight, t), styleLabel(face.style, t), face.source.format?.toUpperCase()]
      .filter((value): value is string => value !== undefined)
      .join(" · ") || record.font.family;
    return { face, index, identity, key, label };
  });
  const removalBlocked = faceRows.some(({ face, key }) =>
    fontFaceRemovalSafety(face, ownerId ?? "") !== "removable" && (!key || !safeAssetKeys.has(key)));

  function updateResolvedAsset(identity: { storagePath: string; storeId: string }, resolved: boolean) {
    const key = identity.storeId.toLowerCase() + ":" + identity.storagePath;
    setLocallyResolvedAssetKeys((current) => {
      const next = new Set(current);
      if (resolved) next.add(key); else next.delete(key);
      return next;
    });
  }

  return (
    <aside className={`${styles.detailsPane} ${styles.fontDetailsPane}`} aria-label={t("library.details")}>
      <h2 className={styles.detailsHeading}>{t("library.details")}</h2>
      <dl className={styles.detailsList}>
        <div className={styles.detailsRow}><dt>{t("customLibrary.fontDetails.family")}</dt><dd>{record.font.family}</dd></div>
        <div className={styles.detailsRow}><dt>{t("customLibrary.fontDetails.faces")}</dt><dd>{record.font.faces.length}</dd></div>
        <div className={styles.detailsRow}><dt>{t("customLibrary.fontDetails.weights")}</dt><dd>{weights.join(" · ")}</dd></div>
        <div className={styles.detailsRow}><dt>{t("customLibrary.fontDetails.styles")}</dt><dd>{stylesInUse.join(" · ")}</dd></div>
        <div className={styles.detailsRow}>
          <dt>{t("customLibrary.fontDetails.faceList")}</dt>
          <dd>
            <ul className={styles.customLibraryFontFaceList}>
              {faceRows.map(({ face, index, identity, label }) => (
                <li className={styles.customLibraryFontFaceRow} key={face.source.url + "-" + index}>
                  {[weightLabel(face.weight, t), styleLabel(face.style, t), face.subset, face.source.format?.toUpperCase()]
                    .filter((value): value is string => value !== undefined)
                    .join(" · ")}
                <ManagedAssetAvailabilityControl
                  pathname={identity?.storagePath ?? null}
                  expectedStoreId={identity?.storeId ?? null}
                  autoCheckAvailability={Boolean(identity)}
                  compact
                  reconciliation={identity ? {
                    assetName: label,
                    associations: [label + " (Font face)"],
                    onComplete: async (asset) => {
                      updateResolvedAsset(identity, true);
                      await onManagedAssetReconciled?.(asset);
                    },
                  } : undefined}
                  onAvailabilityChange={(asset, result) => {
                    const resolved = result.state === "available" || (result.state === "missing" && result.reconciled);
                    if (identity) updateResolvedAsset(identity, resolved);
                    onManagedAssetAvailabilityChange?.(asset, result);
                  }}
                />
                {resolveManagedFontStoragePath(face, ownerId) && onViewInStorage ? (
                  <Button size="compact" onClick={() => {
                    const pathname = resolveManagedFontStoragePath(face, ownerId);
                    if (pathname) onViewInStorage(pathname);
                  }}>
                    {t("customLibrary.fontDetails.viewInStorage" as StudioMessageKey)}
                  </Button>
                ) : (
                  <span className={styles.storagePreviewFallback}>
                    {t("customLibrary.fontDetails.storageUnavailable" as StudioMessageKey)}
                  </span>
                )}
                </li>
              ))}
            </ul>
          </dd>
        </div>
      </dl>
      <div className={styles.paletteDetailsActions}>
        <Button variant="danger" size="compact" disabled={pending || removalBlocked} onClick={onDelete}>
          {t("customLibrary.fontDetails.delete")}
        </Button>
      </div>
      {removalBlocked ? <p className={styles.stateBlock} role="status">{t("customLibrary.fontDetails.managedRemovalBlocked")}</p> : null}
    </aside>
  );
}
