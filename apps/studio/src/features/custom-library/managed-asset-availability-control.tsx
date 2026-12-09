"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@web-slideshow/ui";

import { DangerConfirmDialog } from "../app/danger-confirm-dialog";
import { getCurrentNonAnonymousUser } from "../auth/firebase-auth";
import type { PresentationFileResource } from "@web-slideshow/document-schema";
import type { CustomLibraryFileRecord } from "./custom-library-file";
import { replaceManagedPresentationFileResource } from "./custom-library-file-apply";
import { customLibraryFileAvailabilityIdentity } from "./managed-asset-availability-path";
import { useStudioI18n } from "../i18n/studio-i18n-context";
import type { ManagedAssetAvailabilityState } from "../persistence/managed-asset-availability";
import styles from "./managed-asset-availability-control.module.css";

type AvailabilityViewState = "idle" | "checking" | ManagedAssetAvailabilityState;

export function ManagedAssetAvailabilityControl({
  pathname,
  expectedStoreId,
  compact = false,
  reconciliation,
  replacement,
  onAvailabilityChange,
  autoCheckAvailability = false,
}: {
  pathname: string | null;
  expectedStoreId?: string | null;
  compact?: boolean;
  reconciliation?: {
    assetName: string;
    associations: readonly string[];
    onComplete: (asset: { pathname: string; storeId: string }) => void | Promise<void>;
  };
  replacement?: {
    file: PresentationFileResource;
    records: readonly CustomLibraryFileRecord[];
    onReplace: (fileId: string, expectedUrl: string, record: CustomLibraryFileRecord) => Promise<boolean>;
  };
  onAvailabilityChange?: (asset: { pathname: string; storeId: string }, result: { state: ManagedAssetAvailabilityState; storeId: string | null; reconciled: boolean }) => void;
  autoCheckAvailability?: boolean;
}) {
  const { t } = useStudioI18n();
  const [result, setResult] = useState<{
    pathname: string | null;
    sourceStoreId: string | null;
    state: AvailabilityViewState;
    storeId: string | null;
    reconciled: boolean;
  }>({ pathname, sourceStoreId: expectedStoreId ?? null, state: pathname && expectedStoreId ? "idle" : "unknown", storeId: null, reconciled: false });
  const requestRevisionRef = useRef(0);
  const autoCheckKeyRef = useRef<string | null>(null);
  const [reconcileOpen, setReconcileOpen] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileError, setReconcileError] = useState(false);
  const [replacementId, setReplacementId] = useState("");
  const [replacementBusy, setReplacementBusy] = useState(false);
  const [replacementError, setReplacementError] = useState(false);

  useEffect(() => {
    requestRevisionRef.current += 1;
  }, [expectedStoreId, pathname]);

  const currentResult = result.pathname === pathname && result.sourceStoreId === (expectedStoreId ?? null)
    ? result
    : { pathname, sourceStoreId: expectedStoreId ?? null, state: (pathname && expectedStoreId ? "idle" : "unknown") as AvailabilityViewState, storeId: null, reconciled: false };

  const fetchAvailability = useCallback(async (targetPath: string, targetStoreId: string): Promise<{ state: ManagedAssetAvailabilityState; storeId: string | null; reconciled: boolean }> => {
    const user = getCurrentNonAnonymousUser();
    if (!user || user.isAnonymous) return { state: "unknown", storeId: null, reconciled: false };
    const response = await fetch("/api/managed-assets/availability", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await user.getIdToken()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pathname: targetPath, expectedStoreId: targetStoreId }),
      cache: "no-store",
    });
    if (!response.ok) return { state: "unknown", storeId: null, reconciled: false };
    const result: unknown = await response.json();
    if (typeof result !== "object" || result === null) return { state: "unknown", storeId: null, reconciled: false };
    const value = result as Record<string, unknown>;
    const state = value.state === "available" || value.state === "missing" || value.state === "unknown" ? value.state : "unknown";
    const checkedStoreId = typeof value.storeId === "string" ? value.storeId : null;
    const reconciled = state === "missing" && value.reconciled === true;
    return checkedStoreId?.toLowerCase() === targetStoreId.toLowerCase()
      ? { state, storeId: checkedStoreId, reconciled }
      : { state: "unknown", storeId: null, reconciled: false };
  }, []);

  const checkAvailability = useCallback(async (): Promise<void> => {
    if (!pathname || !expectedStoreId || currentResult.state === "checking") return;
    const requestRevision = requestRevisionRef.current + 1;
    requestRevisionRef.current = requestRevision;
    setResult({ pathname, sourceStoreId: expectedStoreId, state: "checking", storeId: null, reconciled: false });
    onAvailabilityChange?.({ pathname, storeId: expectedStoreId }, { state: "unknown", storeId: null, reconciled: false });
    try {
      const checked = await fetchAvailability(pathname, expectedStoreId);
      if (requestRevisionRef.current !== requestRevision) return;
      setResult({
        pathname,
        sourceStoreId: expectedStoreId,
        state: checked.state,
        storeId: checked.storeId,
        reconciled: checked.reconciled,
      });
      onAvailabilityChange?.({ pathname, storeId: expectedStoreId }, { state: checked.state, storeId: checked.storeId, reconciled: checked.reconciled });
    } catch {
      if (requestRevisionRef.current === requestRevision) {
        setResult({ pathname, sourceStoreId: expectedStoreId, state: "unknown", storeId: null, reconciled: false });
        onAvailabilityChange?.({ pathname, storeId: expectedStoreId }, { state: "unknown", storeId: null, reconciled: false });
      }
    }
  }, [pathname, expectedStoreId, currentResult.state, fetchAvailability, onAvailabilityChange]);

  useEffect(() => {
    if (!autoCheckAvailability || !pathname || !expectedStoreId) {
      autoCheckKeyRef.current = null;
      return;
    }
    const key = expectedStoreId.toLowerCase() + ":" + pathname;
    if (autoCheckKeyRef.current === key) return;
    autoCheckKeyRef.current = key;
    void checkAvailability();
  }, [autoCheckAvailability, pathname, expectedStoreId, checkAvailability]);

  async function replaceMissingFile(): Promise<void> {
    if (!pathname || !expectedStoreId || state !== "missing" || !storeId || !replacement || replacementBusy) return;
    const candidate = replacement.records.find((record) => record.id === replacementId);
    const descriptor = candidate && replaceManagedPresentationFileResource(replacement.file, candidate);
    const candidateIdentity = candidate ? customLibraryFileAvailabilityIdentity(candidate) : null;
    if (!candidate || !descriptor || !candidateIdentity) return;

    setReplacementBusy(true);
    setReplacementError(false);
    const requestRevision = requestRevisionRef.current + 1;
    requestRevisionRef.current = requestRevision;
    setResult({ pathname, sourceStoreId: expectedStoreId, state: "checking", storeId: null, reconciled: false });
    try {
      const sourceCheck = await fetchAvailability(pathname, expectedStoreId);
      if (requestRevisionRef.current !== requestRevision) return;
      if (sourceCheck.state !== "missing") {
        setResult({ pathname, sourceStoreId: expectedStoreId, state: sourceCheck.state, storeId: sourceCheck.storeId, reconciled: false });
        setReplacementError(true);
        return;
      }
      const candidateCheck = await fetchAvailability(candidateIdentity.storagePath, candidateIdentity.storeId);
      if (requestRevisionRef.current !== requestRevision) return;
      if (candidateCheck.state !== "available") {
        setResult({ pathname, sourceStoreId: expectedStoreId, state: "missing", storeId: expectedStoreId, reconciled: false });
        setReplacementError(true);
        return;
      }
      const replaced = await replacement.onReplace(replacement.file.id, replacement.file.source.type === "url" ? replacement.file.source.url : "", candidate);
      if (!replaced) {
        setResult({ pathname, sourceStoreId: expectedStoreId, state: "missing", storeId: expectedStoreId, reconciled: false });
        setReplacementError(true);
        return;
      }
      setReplacementId("");
    } catch {
      if (requestRevisionRef.current === requestRevision) {
        setResult({ pathname, sourceStoreId: expectedStoreId, state: "unknown", storeId: null, reconciled: false });
        setReplacementError(true);
      }
    } finally {
      setReplacementBusy(false);
    }
  }

  async function confirmReconciliation(): Promise<void> {
    if (!pathname || state !== "missing" || !storeId || storeId !== expectedStoreId || !reconciliation || reconciling) return;
    setReconciling(true);
    setReconcileError(false);
    try {
      const user = getCurrentNonAnonymousUser();
      if (!user || user.isAnonymous) throw new Error("Authentication is unavailable.");
      const response = await fetch("/api/managed-assets/reconcile", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${await user.getIdToken()}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ pathname, expectedStoreId }),
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Managed asset reconciliation failed.");
      const result: unknown = await response.json();
      if (typeof result !== "object" || result === null || typeof (result as Record<string, unknown>).alreadyReconciled !== "boolean") {
        throw new Error("Invalid reconciliation response.");
      }
      setReconcileOpen(false);
      setResult({ pathname, sourceStoreId: expectedStoreId ?? null, state: "missing", storeId: expectedStoreId, reconciled: true });
      onAvailabilityChange?.({ pathname, storeId: expectedStoreId }, { state: "missing", storeId: expectedStoreId, reconciled: true });
      await reconciliation.onComplete({ pathname, storeId: expectedStoreId });
    } catch {
      setReconcileError(true);
    } finally {
      setReconciling(false);
    }
  }

  const state = currentResult.state;
  const storeId = currentResult.storeId;
  const stateLabel = state === "idle"
    ? t("managedAssetAvailability.notChecked")
    : state === "checking"
      ? t("managedAssetAvailability.checking")
      : t(`managedAssetAvailability.${state}`);

  return (
    <>
      <span className={`${styles.availability} ${compact ? styles.compact : ""}`}>
      {pathname && expectedStoreId ? (
        <Button size="compact" disabled={state === "checking"} onClick={() => void checkAvailability()}>
          {state === "checking" ? t("managedAssetAvailability.checking") : t("managedAssetAvailability.check")}
        </Button>
      ) : null}
      <span
        role="status"
        data-managed-asset-availability={state === "idle" ? "unverified" : state}
        title={storeId ? t("managedAssetAvailability.checkedStore", { storeId }) : undefined}
      >
        {stateLabel}
        {storeId ? <small className={styles.storeId}>{t("managedAssetAvailability.storeId", { storeId })}</small> : null}
      </span>
      {state === "missing" && !currentResult.reconciled && storeId && storeId === expectedStoreId && reconciliation ? (
        <Button size="compact" variant="danger" disabled={reconciling} onClick={() => { setReconcileError(false); setReconcileOpen(true); }}>
          {t("managedAssetAvailability.reconcile")}
        </Button>
      ) : null}
      {state === "missing" && storeId && storeId === expectedStoreId && replacement ? (() => {
        const candidates = replacement.records.filter((record) => replaceManagedPresentationFileResource(replacement.file, record) !== null);
        return candidates.length > 0 ? <span className={styles.replacement}>
          <label>
            <span>{t("managedAssetAvailability.replacement")}</span>
            <select aria-label={t("managedAssetAvailability.replacement")} value={replacementId} disabled={replacementBusy} onChange={(event) => { setReplacementId(event.target.value); setReplacementError(false); }}>
              <option value="">{t("managedAssetAvailability.chooseReplacement")}</option>
              {candidates.map((record) => <option key={record.id} value={record.id}>{record.file.name}</option>)}
            </select>
          </label>
          <Button size="compact" disabled={!replacementId || replacementBusy} onClick={() => void replaceMissingFile()}>
            {replacementBusy ? t("managedAssetAvailability.replacing") : t("managedAssetAvailability.replace")}
          </Button>
        </span> : null;
      })() : null}
      {replacementError ? <span role="alert">{t("managedAssetAvailability.replacementFailed")}</span> : null}
      {reconcileError ? <span role="alert">{t("managedAssetAvailability.reconcileFailed")}</span> : null}
      </span>
      {reconcileOpen && reconciliation ? (
        <DangerConfirmDialog
          title={t("managedAssetAvailability.reconcileConfirmTitle")}
          message={t("managedAssetAvailability.reconcileConfirmMessage", {
            name: reconciliation.assetName,
            storeId: storeId ?? "",
            associations: reconciliation.associations.join(", ") || t("managedAssetAvailability.noAssociations"),
          })}
          confirmLabel={t("managedAssetAvailability.reconcile")}
          busyConfirmLabel={t("managedAssetAvailability.reconciling")}
          cancelLabel={t("customLibrary.cancel")}
          busy={reconciling}
          error={reconcileError ? t("managedAssetAvailability.reconcileFailed") : undefined}
          onCancel={() => { setReconcileOpen(false); setReconcileError(false); }}
          onConfirm={() => void confirmReconciliation()}
        />
      ) : null}
    </>
  );
}
