"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  ChangeEvent as ReactChangeEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
} from "react";

import { useRouter } from "next/navigation";

import {
  Button,
  Topbar,
  TopbarActions,
  TopbarLocale,
} from "@web-slideshow/ui";

import { useStudioI18n } from "../i18n/studio-i18n-context";
import type { StudioTranslate } from "../i18n/studio-i18n";
import { displayName } from "@web-slideshow/instance-branding";
import { LocaleSelector } from "../i18n/locale-selector";
import { STUDIO_ROUTES, buildStudioEditorHref } from "../app/studio-routes";
import { ProductSurfaceBrand } from "../app/product-surface-brand";
import { useStudioAuth } from "../auth/studio-auth-provider";
import {
  createBlankPresentation,
  createDefaultPresentationId,
  getDefaultPresentationRepository,
} from "../persistence/presentation-repository-instance";
import { getDefaultPresentationFolderRepository } from "../persistence/presentation-folder-repository-instance";
import { getDefaultCustomLibraryRepository } from "../persistence/custom-library-repository-instance";
import { getDefaultCustomLibraryPaletteRepository } from "../persistence/custom-library-palette-repository-instance";
import { getDefaultCustomLibraryFontRepository } from "../persistence/custom-library-font-repository-instance";
import { getDefaultCustomLibraryFileRepository } from "../persistence/custom-library-file-repository-instance";
import { uploadManagedAsset } from "../persistence/managed-asset-storage";
import {
  FirebaseAuthenticationError,
  ManagedAssetUploadError,
} from "../persistence/persistence-errors";
import type { PresentationRepository } from "../persistence/presentation-repository";
import type { PresentationFolderRepository } from "../persistence/presentation-folder-repository";
import {
  normalizeFolderName,
  type PresentationFolder,
} from "../persistence/presentation-folder";
import type { PresentationSummary } from "../persistence/presentation-persistence";
import type {
  CustomLibraryItemRecord,
  CustomLibraryRepository,
} from "../custom-library/custom-library-repository";
import type {
  CustomLibraryPaletteRecord,
  CustomLibraryPaletteRepository,
} from "../custom-library/custom-library-palette-repository";
import type { CustomLibraryPaletteDraft } from "../custom-library/custom-library-palette";
import { CustomLibraryPaletteEditor } from "../custom-library/custom-library-palette-editor";
import type { CustomLibraryFontRepository } from "../custom-library/custom-library-font-repository";
import type { CustomLibraryFontRecord } from "../custom-library/custom-library-font";
import type { CustomLibraryFontFaceProvenance } from "../custom-library/custom-library-font";
import type { CustomLibraryFileRepository } from "../custom-library/custom-library-file-repository";
import type { CustomLibraryFileRecord } from "../custom-library/custom-library-file";
import {
  classifyCustomLibraryFileUpload,
  CUSTOM_LIBRARY_FILE_ACCEPT,
  UnsupportedCustomLibraryFileError,
} from "../custom-library/custom-library-file-classification";
import { CustomLibraryFontAcquisition } from "../custom-library/custom-library-font-acquisition";
import { areFontFacesEquivalent, normalizeFontFamily } from "../fonts/font-face-helpers";
import type {
  FontFamilyFaces,
  FontFaceAddResult,
} from "../fonts/font-acquisition-types";
import type { FontFaceResource } from "@web-slideshow/document-schema";
import {
  subscribeLiveCurrent,
  activateLivePresentation,
  endLivePresentation,
  type LiveState,
} from "../control/live-current";

import {
  filterPresentationsByDestination,
  isFolderDestination,
  isPresentationDestination,
  isCustomLibraryDestination,
  isSummaryVisibleInDestination,
  resolveFolderName,
  type LibraryDestination,
} from "./presentation-library-logic";
import { PresentationList } from "./presentation-list";
import { PresentationDetails } from "./presentation-details";
import { PresentationToolbar } from "./presentation-toolbar";
import { StudioSidebar } from "./studio-sidebar";
import { DeletePresentationDialog } from "./delete-presentation-dialog";
import { DeleteFolderDialog } from "./delete-folder-dialog";
import { CustomLibraryBrowser } from "../custom-library/custom-library-browser";
import { CustomLibraryDetails } from "../custom-library/custom-library-details";
import { CustomLibraryDeleteDialog } from "../custom-library/custom-library-delete-dialog";
import { CustomLibraryPaletteBrowser } from "../custom-library/custom-library-palette-browser";
import { CustomLibraryPaletteDetails } from "../custom-library/custom-library-palette-details";
import { CustomLibraryPaletteDeleteDialog } from "../custom-library/custom-library-palette-delete-dialog";
import { CustomLibraryFontBrowser } from "../custom-library/custom-library-font-browser";
import { CustomLibraryFontDetails } from "../custom-library/custom-library-font-details";
import { CustomLibraryFontDeleteDialog } from "../custom-library/custom-library-font-delete-dialog";
import { CustomLibraryFileBrowser } from "../custom-library/custom-library-file-browser";
import { CustomLibraryFileDetails } from "../custom-library/custom-library-file-details";
import { StorageManager } from "./storage-manager";
import { DangerConfirmDialog } from "../app/danger-confirm-dialog";
import styles from "./presentation-library.module.css";
import {
  buildPresentationExportFilename,
  parsePresentationImport,
  prepareImportedPresentation,
  serializePresentationForExport,
} from "./presentation-transfer";
import { PresentationImportError } from "./presentation-transfer";

interface PresentationLibraryProps {
  repository?: PresentationRepository;
  folderRepository?: PresentationFolderRepository;
  customLibraryRepository?: CustomLibraryRepository;
  customLibraryPaletteRepository?: CustomLibraryPaletteRepository;
  customLibraryFontRepository?: CustomLibraryFontRepository;
  customLibraryFileRepository?: CustomLibraryFileRepository;
}

type LibraryStatus = "loading" | "ready" | "error";
type FolderStatus = "loading" | "ready" | "error";

type LibraryPaletteAuthoringState =
  | { kind: "create" }
  | { kind: "edit"; recordId: string; initialPalette: CustomLibraryPaletteDraft }
  | { kind: "copy"; initialPalette: CustomLibraryPaletteDraft }
  | null;

const SELECTION_INTERACTIVE_SELECTOR =
  "button, a, input, select, textarea, [role='button'], [data-presentation-row], [data-custom-library-row], [data-custom-library-palette-row], [data-custom-library-font-row], [data-custom-library-file-row]";

function destinationTitle(
  destination: LibraryDestination,
  t: StudioTranslate,
  folders: readonly PresentationFolder[],
): string {
  if (isFolderDestination(destination)) {
    return resolveFolderName(folders, destination.folderId) ?? t("library.folderFallback");
  }

  switch (destination) {
    case "all":
      return t("library.all");
    case "archived":
      return t("library.archived");
    case "styles":
      return t("library.styles");
    case "palettes":
      return t("library.palettes");
    case "fonts":
      return t("library.fonts");
    case "storage":
      return t("library.storage.uploadedFiles");
    case "files":
      return t("library.files");
  }
}

function destinationSectionTitle(
  destination: LibraryDestination,
  t: StudioTranslate,
): string {
  if (isFolderDestination(destination)) {
    return t("library.folders");
  }

  if (destination === "storage") return t("library.storage.title");

  if (isCustomLibraryDestination(destination)) {
    return t("library.customLibrary");
  }

  return t("library.presentations");
}

function customLibraryUploadErrorKey(error: unknown):
  | "customLibrary.uploadError.unsupportedType"
  | "customLibrary.uploadError.fileTooLarge"
  | "customLibrary.uploadError.storeSuspended"
  | "customLibrary.uploadError.authentication"
  | "customLibrary.uploadError.authorization"
  | "customLibrary.uploadError.rateLimited"
  | "customLibrary.uploadError.network"
  | "customLibrary.uploadError.serviceUnavailable"
  | "customLibrary.uploadError.uncertainCompletion"
  | "customLibrary.uploadError.quotaExceeded"
  | "customLibrary.uploadError.unknown" {
  if (error instanceof FirebaseAuthenticationError) return "customLibrary.uploadError.authentication";
  if (error instanceof ManagedAssetUploadError) {
    switch (error.category) {
      case "unsupported_type": return "customLibrary.uploadError.unsupportedType";
      case "file_too_large": return "customLibrary.uploadError.fileTooLarge";
      case "store_suspended": return "customLibrary.uploadError.storeSuspended";
      case "authentication": return "customLibrary.uploadError.authentication";
      case "authorization": return "customLibrary.uploadError.authorization";
      case "rate_limited": return "customLibrary.uploadError.rateLimited";
      case "network": return "customLibrary.uploadError.network";
      case "service_unavailable": return "customLibrary.uploadError.serviceUnavailable";
      case "uncertain_completion": return "customLibrary.uploadError.uncertainCompletion";
      case "quota_exceeded": return "customLibrary.uploadError.quotaExceeded";
      case "unknown": return "customLibrary.uploadError.unknown";
    }
  }
  return "customLibrary.uploadError.unknown";
}

export function PresentationLibrary({
  repository = getDefaultPresentationRepository(),
  folderRepository = getDefaultPresentationFolderRepository(),
  customLibraryRepository = getDefaultCustomLibraryRepository(),
  customLibraryPaletteRepository = getDefaultCustomLibraryPaletteRepository(),
  customLibraryFontRepository = getDefaultCustomLibraryFontRepository(),
  customLibraryFileRepository = getDefaultCustomLibraryFileRepository(),
}: PresentationLibraryProps) {
  const { t } = useStudioI18n();
  const router = useRouter();
  const { user, signOut } = useStudioAuth();

  const [destination, setDestination] = useState<LibraryDestination>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [status, setStatus] = useState<LibraryStatus>("loading");
  const [summaries, setSummaries] = useState<PresentationSummary[]>([]);
  const [customLibraryStatus, setCustomLibraryStatus] = useState<"idle" | LibraryStatus>("idle");
  const [customLibraryItems, setCustomLibraryItems] = useState<CustomLibraryItemRecord[]>([]);
  const [customLibraryPaletteStatus, setCustomLibraryPaletteStatus] = useState<"idle" | LibraryStatus>("idle");
  const [customLibraryPalettes, setCustomLibraryPalettes] = useState<CustomLibraryPaletteRecord[]>([]);
  const [customLibraryFontStatus, setCustomLibraryFontStatus] = useState<"idle" | LibraryStatus>("idle");
  const [customLibraryFonts, setCustomLibraryFonts] = useState<CustomLibraryFontRecord[]>([]);
  const [customLibraryFontAuthoring, setCustomLibraryFontAuthoring] = useState(false);
  const [customLibraryFontError, setCustomLibraryFontError] = useState<string | null>(null);
  const [customLibraryFontWriteState, setCustomLibraryFontWriteState] = useState<"saving" | null>(null);
  const [customLibraryFileStatus, setCustomLibraryFileStatus] = useState<"idle" | LibraryStatus>("idle");
  const [customLibraryFiles, setCustomLibraryFiles] = useState<CustomLibraryFileRecord[]>([]);
  const [selectedCustomLibraryFileId, setSelectedCustomLibraryFileId] = useState<string | null>(null);
  const [customLibraryFileUploadState, setCustomLibraryFileUploadState] = useState<"uploading" | "saving" | null>(null);
  const [customLibraryFileError, setCustomLibraryFileError] = useState<string | null>(null);
  const [pendingCustomLibraryFilePersistence, setPendingCustomLibraryFilePersistence] = useState<CustomLibraryFileRecord["file"] | null>(null);
  const [customLibraryFileRenamePending, setCustomLibraryFileRenamePending] = useState(false);
  const [customLibraryFileRenameError, setCustomLibraryFileRenameError] = useState<string | null>(null);
  const [customLibraryFileDeleteTargetId, setCustomLibraryFileDeleteTargetId] = useState<string | null>(null);
  const [deletingCustomLibraryFileId, setDeletingCustomLibraryFileId] = useState<string | null>(null);
  const [customLibraryFileDeleteError, setCustomLibraryFileDeleteError] = useState<string | null>(null);
  const [storageUsageRefreshKey, setStorageUsageRefreshKey] = useState(0);
  const [storageLibraryRefreshFailed, setStorageLibraryRefreshFailed] = useState(false);
  const [resolvedManagedAssetKeys, setResolvedManagedAssetKeys] = useState<Set<string>>(() => new Set());
  const [storageUploadError, setStorageUploadError] = useState<string | null>(null);
  const [storageUploading, setStorageUploading] = useState(false);
  const [storageFocusPathname, setStorageFocusPathname] = useState<string | null>(null);

  const [folders, setFolders] = useState<PresentationFolder[]>([]);
  const [folderStatus, setFolderStatus] = useState<FolderStatus>("loading");

  const [creating, setCreating] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);
  const [movingId, setMovingId] = useState<string | null>(null);

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [selectedCustomLibraryItemId, setSelectedCustomLibraryItemId] = useState<string | null>(null);
  const [customLibraryDeleteTargetId, setCustomLibraryDeleteTargetId] = useState<string | null>(null);
  const [deletingCustomLibraryItemId, setDeletingCustomLibraryItemId] = useState<string | null>(null);
  const [customLibraryError, setCustomLibraryError] = useState<string | null>(null);
  const [selectedCustomLibraryPaletteId, setSelectedCustomLibraryPaletteId] = useState<string | null>(null);
  const [customLibraryPaletteDeleteTargetId, setCustomLibraryPaletteDeleteTargetId] = useState<string | null>(null);
  const [deletingCustomLibraryPaletteId, setDeletingCustomLibraryPaletteId] = useState<string | null>(null);
  const [customLibraryPaletteError, setCustomLibraryPaletteError] = useState<string | null>(null);
  const [selectedCustomLibraryFontId, setSelectedCustomLibraryFontId] = useState<string | null>(null);
  const [customLibraryFontDeleteTargetId, setCustomLibraryFontDeleteTargetId] = useState<string | null>(null);
  const [deletingCustomLibraryFontId, setDeletingCustomLibraryFontId] = useState<string | null>(null);
  const [customLibraryFontDeleteError, setCustomLibraryFontDeleteError] = useState<string | null>(null);
  const [paletteAuthoring, setPaletteAuthoring] = useState<LibraryPaletteAuthoringState>(null);
  const [paletteWriteState, setPaletteWriteState] = useState<"saving" | null>(null);

  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [deleteFolderTargetId, setDeleteFolderTargetId] = useState<string | null>(null);
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);
  const [deleteFolderError, setDeleteFolderError] = useState<string | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renamingFolderValue, setRenamingFolderValue] = useState("");
  const [renamingFolderSaving, setRenamingFolderSaving] = useState(false);
  const [folderRenameError, setFolderRenameError] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [liveState, setLiveState] = useState<LiveState>({ kind: "loading" });

  const mountedRef = useRef(true);
  const customLibraryLoadRef = useRef(0);
  const customLibraryPaletteLoadRef = useRef(0);
  const customLibraryFontLoadRef = useRef(0);
  const customLibraryFileLoadRef = useRef(0);
  const customLibraryFontsRef = useRef<CustomLibraryFontRecord[]>([]);
  const customLibraryFontWriteQueueRef = useRef(Promise.resolve());
  const customLibraryFontPendingWritesRef = useRef(0);
  const customLibraryDeleteRef = useRef(false);
  const customLibraryPaletteDeleteRef = useRef(false);
  const customLibraryFontDeleteRef = useRef(false);
  const customLibraryFileDeleteRef = useRef(false);
  const customLibraryFileRenameRef = useRef(false);
  const customLibraryFilePersistenceRetryRef = useRef(false);
  const paletteWriteRef = useRef(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const customLibraryFileInputRef = useRef<HTMLInputElement>(null);
  const storageFileInputRef = useRef<HTMLInputElement>(null);
  const folderRenameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPresentations = useCallback(async () => {
    setStatus("loading");

    try {
      const items = await repository.listPresentations({ includeArchived: true });

      if (!mountedRef.current) return;

      setSummaries(items);
      setStatus("ready");
    } catch (error) {
      console.error("Library: could not load presentations", error);

      if (mountedRef.current) {
        setStatus("error");
      }
    }
  }, [repository]);

  const loadFolders = useCallback(async () => {
    setFolderStatus("loading");

    try {
      const items = await folderRepository.listFolders();

      if (!mountedRef.current) return;

      setFolders(items);
      setFolderStatus("ready");
    } catch (error) {
      console.error("Library: could not load folders", error);

      if (mountedRef.current) {
        setFolderStatus("error");
      }
    }
  }, [folderRepository]);

  useEffect(() => {
    queueMicrotask(() => void loadPresentations());
  }, [loadPresentations]);

  useEffect(() => {
    queueMicrotask(() => void loadFolders());
  }, [loadFolders]);

  const loadCustomLibraryItems = useCallback(async () => {
    const request = customLibraryLoadRef.current + 1;
    customLibraryLoadRef.current = request;
    setCustomLibraryStatus("loading");
    setCustomLibraryError(null);

    try {
      const items = await customLibraryRepository.listItems();
      if (!mountedRef.current || customLibraryLoadRef.current !== request) return;
      setCustomLibraryItems(items);
      setCustomLibraryStatus("ready");
    } catch (error) {
      console.error("Library: could not load Custom Library", error);
      if (!mountedRef.current || customLibraryLoadRef.current !== request) return;
      setCustomLibraryStatus("error");
      setCustomLibraryError(t("customLibrary.browser.loadFailed"));
    }
  }, [customLibraryRepository, t]);

  useEffect(() => {
    if (destination !== "styles") return;
    queueMicrotask(() => void loadCustomLibraryItems());
  }, [destination, loadCustomLibraryItems]);

  const loadCustomLibraryPalettes = useCallback(async () => {
    const request = customLibraryPaletteLoadRef.current + 1;
    customLibraryPaletteLoadRef.current = request;
    setCustomLibraryPaletteStatus("loading");
    setCustomLibraryPaletteError(null);

    try {
      const palettes = await customLibraryPaletteRepository.listPalettes();
      if (!mountedRef.current || customLibraryPaletteLoadRef.current !== request) return;
      setCustomLibraryPalettes(palettes);
      setCustomLibraryPaletteStatus("ready");
    } catch (error) {
      console.error("Library: could not load Custom Library palettes", error);
      if (!mountedRef.current || customLibraryPaletteLoadRef.current !== request) return;
      setCustomLibraryPaletteStatus("error");
      setCustomLibraryPaletteError(t("customLibrary.paletteBrowser.loadFailed"));
    }
  }, [customLibraryPaletteRepository, t]);

  useEffect(() => {
    if (destination !== "palettes") return;
    queueMicrotask(() => void loadCustomLibraryPalettes());
  }, [destination, loadCustomLibraryPalettes]);

  const loadCustomLibraryFonts = useCallback(async (): Promise<boolean> => {
    const request = customLibraryFontLoadRef.current + 1;
    customLibraryFontLoadRef.current = request;
    setCustomLibraryFontStatus("loading");
    setCustomLibraryFontError(null);

    try {
      const fonts = await customLibraryFontRepository.listFonts();
      if (!mountedRef.current || customLibraryFontLoadRef.current !== request) return false;
      customLibraryFontsRef.current = fonts;
      setCustomLibraryFonts(fonts);
      setCustomLibraryFontStatus("ready");
      return true;
    } catch (error) {
      console.error("Library: could not load Custom Library fonts", error);
      if (!mountedRef.current || customLibraryFontLoadRef.current !== request) return false;
      setCustomLibraryFontStatus("error");
      setCustomLibraryFontError(t("customLibrary.fontBrowser.loadFailed"));
      return false;
    }
  }, [customLibraryFontRepository, t]);

  useEffect(() => {
    if (destination !== "fonts" && destination !== "storage") return;
    queueMicrotask(() => void loadCustomLibraryFonts());
  }, [destination, loadCustomLibraryFonts]);

  const loadCustomLibraryFiles = useCallback(async (): Promise<boolean> => {
    const request = customLibraryFileLoadRef.current + 1;
    customLibraryFileLoadRef.current = request;
    setCustomLibraryFileStatus("loading");
    setCustomLibraryFileError(null);

    try {
      const files = await customLibraryFileRepository.listFiles();
      if (!mountedRef.current || customLibraryFileLoadRef.current !== request) return false;
      setCustomLibraryFiles(files);
      setCustomLibraryFileStatus("ready");
      return true;
    } catch (error) {
      console.error("Library: could not load Custom Library files", error);
      if (!mountedRef.current || customLibraryFileLoadRef.current !== request) return false;
      setCustomLibraryFileStatus("error");
      setCustomLibraryFileError(t("customLibrary.fileBrowser.loadFailed"));
      return false;
    }
  }, [customLibraryFileRepository, t]);

  const handleManagedAssetAvailabilityChange = useCallback((asset: { pathname: string; storeId: string }, result: { state: "available" | "missing" | "unknown"; storeId: string | null; reconciled: boolean }) => {
    const key = asset.storeId.toLowerCase() + ":" + asset.pathname;
    const resolved = result.state === "available" || (result.state === "missing" && result.reconciled);
    setResolvedManagedAssetKeys((current) => {
      const next = new Set(current);
      if (resolved) next.add(key); else next.delete(key);
      return next;
    });
  }, []);

  const handleManagedAssetReconciled = useCallback(async (asset: { pathname: string; storeId: string }) => {
    handleManagedAssetAvailabilityChange(asset, { state: "missing", storeId: asset.storeId, reconciled: true });
    setStorageLibraryRefreshFailed(false);
    const [filesRefreshed, fontsRefreshed] = await Promise.all([
      loadCustomLibraryFiles(),
      loadCustomLibraryFonts(),
    ]);
    setStorageLibraryRefreshFailed(!filesRefreshed || !fontsRefreshed);
    setStorageUsageRefreshKey((value) => value + 1);
  }, [handleManagedAssetAvailabilityChange, loadCustomLibraryFiles, loadCustomLibraryFonts]);

  useEffect(() => {
    if (destination !== "files" && destination !== "storage") return;
    queueMicrotask(() => void loadCustomLibraryFiles());
  }, [destination, loadCustomLibraryFiles]);

  useEffect(() => {
    const unsubscribe = subscribeLiveCurrent(setLiveState);
    return () => unsubscribe?.();
  }, []);

  const handleSignOut = useCallback(() => {
    if (signingOut) return;

    setSigningOut(true);
    signOut()
      .catch((cause) => console.error("Library: sign out failed", cause))
      .finally(() => {
        if (mountedRef.current) setSigningOut(false);
      });
  }, [signingOut, signOut]);

  const handleDestinationChange = useCallback((next: LibraryDestination) => {
    setDestination(next);
    if (next !== "storage") setStorageFocusPathname(null);
    setSelectedId(null);
    setRenamingFolderId(null);
    setRenamingFolderValue("");
    setRenamingFolderSaving(false);
    setFolderRenameError(null);
    setSelectedCustomLibraryItemId(null);
    setCustomLibraryDeleteTargetId(null);
    setSelectedCustomLibraryPaletteId(null);
    setCustomLibraryPaletteDeleteTargetId(null);
    setSelectedCustomLibraryFontId(null);
    setCustomLibraryFontDeleteTargetId(null);
    setSelectedCustomLibraryFileId(null);
    setCustomLibraryFileDeleteTargetId(null);
    setCustomLibraryFileRenameError(null);
    if (next !== "palettes" && !paletteWriteRef.current) {
      setPaletteAuthoring(null);
      setCustomLibraryPaletteError(null);
    }
    if (next !== "fonts" && customLibraryFontWriteState === null) {
      setCustomLibraryFontAuthoring(false);
      setCustomLibraryFontError(null);
    }
  }, [customLibraryFontWriteState]);

  const handleStorageUpload = useCallback(async (event: ReactChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || storageUploading) return;
    setStorageUploading(true);
    setStorageUploadError(null);
    try {
      const classification = classifyCustomLibraryFileUpload(file);
      await uploadManagedAsset(file, { contentType: classification.contentType });
      setStorageUsageRefreshKey((value) => value + 1);
    } catch (error) {
      setStorageUploadError(error instanceof UnsupportedCustomLibraryFileError
        ? t("customLibrary.uploadError.unsupportedType")
        : t(customLibraryUploadErrorKey(error)));
    } finally {
      event.target.value = "";
      setStorageUploading(false);
    }
  }, [storageUploading, t]);

  const handleViewFontInStorage = useCallback((pathname: string) => {
    setStorageFocusPathname(pathname);
    handleDestinationChange("storage");
  }, [handleDestinationChange]);

  const handleStorageFocusResolved = useCallback((pathname: string) => {
    setStorageFocusPathname((current) => current === pathname ? null : current);
  }, []);

  const handleToggleSelection = useCallback((id: string) => {
    setSelectedId((current) => (current === id ? null : id));
  }, []);

  const handleToggleCustomLibrarySelection = useCallback((id: string) => {
    setSelectedCustomLibraryItemId((current) => (current === id ? null : id));
  }, []);

  const handleToggleCustomLibraryPaletteSelection = useCallback((id: string) => {
    setSelectedCustomLibraryPaletteId((current) => (current === id ? null : id));
  }, []);

  const handleToggleCustomLibraryFileSelection = useCallback((id: string) => {
    setSelectedCustomLibraryFileId((current) => (current === id ? null : id));
  }, []);

  const handleWorkspaceKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.key === "Escape") {
        setSelectedId(null);
        setSelectedCustomLibraryItemId(null);
        setSelectedCustomLibraryPaletteId(null);
        setSelectedCustomLibraryFontId(null);
        setSelectedCustomLibraryFileId(null);
      }
    },
    [],
  );

  const handleBrowserBackgroundClick = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      const target = event.target;

      if (!(target instanceof Element)) {
        return;
      }

      // Clicks that originate inside a presentation row deselect/select via
      // the row toggle handler; interactive controls never clear selection.
      // Everything else inside the browser pane is empty visual space and
      // behaves Explorer-like: it clears the current selection.
      if (target.closest(SELECTION_INTERACTIVE_SELECTOR)) {
        return;
      }

      setSelectedId(null);
      setSelectedCustomLibraryItemId(null);
      setSelectedCustomLibraryPaletteId(null);
      setSelectedCustomLibraryFontId(null);
      setSelectedCustomLibraryFileId(null);
    },
    [],
  );

  const handleNew = useCallback(async () => {
    if (creating) return;

    setCreating(true);
    setActionError(null);

    try {
      const presentation = createBlankPresentation();

      if (isFolderDestination(destination)) {
        await repository.createPresentation(presentation, {
          folderId: destination.folderId,
        });
      } else {
        await repository.createPresentation(presentation);
      }

      if (mountedRef.current) router.push(buildStudioEditorHref(presentation.id));
    } catch (error) {
      console.error("Library: could not create presentation", error);
      if (mountedRef.current) setActionError(t("library.couldNotCreate"));
    } finally {
      if (mountedRef.current) setCreating(false);
    }
  }, [creating, repository, router, t, destination]);

  const handleOpen = useCallback(
    (id: string) => {
      if (openingId !== null) return;
      setOpeningId(id);
      router.push(buildStudioEditorHref(id));
    },
    [openingId, router],
  );

  const selected = summaries.find((summary) => summary.id === selectedId) ?? null;
  const selectedCustomLibraryItem =
    customLibraryItems.find((record) => record.id === selectedCustomLibraryItemId) ?? null;
  const selectedCustomLibraryPalette =
    customLibraryPalettes.find((record) => record.id === selectedCustomLibraryPaletteId) ?? null;
  const selectedCustomLibraryFont =
    customLibraryFonts.find((record) => record.id === selectedCustomLibraryFontId) ?? null;
  const selectedCustomLibraryFile =
    customLibraryFiles.find((record) => record.id === selectedCustomLibraryFileId) ?? null;

  const saveCustomLibraryFileDraft = useCallback(
    async (draft: CustomLibraryFileRecord["file"]) => {
      const id = await customLibraryFileRepository.saveFile(draft, {
        documentId: draft.source.assetId,
      });
      if (!mountedRef.current) return;
      setCustomLibraryFiles((files) => [...files, { id, file: draft }]);
      setSelectedCustomLibraryFileId(id);
      setPendingCustomLibraryFilePersistence(null);
      setCustomLibraryFileError(null);
    },
    [customLibraryFileRepository],
  );

  const handleUploadCustomLibraryFile = useCallback(
    async (event: ReactChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (!file || customLibraryFileUploadState !== null || pendingCustomLibraryFilePersistence !== null) return;

      setCustomLibraryFileUploadState("uploading");
      setCustomLibraryFileError(null);

      try {
        let classification: ReturnType<typeof classifyCustomLibraryFileUpload>;
        try {
          classification = classifyCustomLibraryFileUpload(file);
        } catch (error) {
          if (mountedRef.current) {
            setCustomLibraryFileError(
              error instanceof UnsupportedCustomLibraryFileError
                ? t("customLibrary.uploadError.unsupportedType")
                : t(customLibraryUploadErrorKey(error)),
            );
          }
          return;
        }

        let upload: Awaited<ReturnType<typeof uploadManagedAsset>>;
        try {
          upload = await uploadManagedAsset(file, { contentType: classification.contentType });
        } catch (error) {
          if (mountedRef.current) setCustomLibraryFileError(t(customLibraryUploadErrorKey(error)));
          return;
        }
        const draft = {
          name: file.name.trim(),
          kind: classification.kind,
          representation: classification.representation,
          source: {
            assetId: upload.assetId,
            storagePath: upload.storagePath,
            downloadUrl: upload.downloadUrl,
            contentType: classification.contentType,
            sizeBytes: upload.sizeBytes,
          },
        } satisfies CustomLibraryFileRecord["file"];
        if (mountedRef.current) setStorageUsageRefreshKey((value) => value + 1);
        setCustomLibraryFileUploadState("saving");
        try {
          await saveCustomLibraryFileDraft(draft);
        } catch {
          console.error("Library: could not save Custom Library file");
          if (mountedRef.current) {
            setPendingCustomLibraryFilePersistence(draft);
            setCustomLibraryFileError(t("customLibrary.uploadError.persistenceFailed"));
          }
        }
      } catch (error) {
        console.error("Library: could not prepare Custom Library file upload");
        if (mountedRef.current) {
          setCustomLibraryFileError(t(customLibraryUploadErrorKey(error)));
        }
      } finally {
        event.target.value = "";
        if (mountedRef.current) setCustomLibraryFileUploadState(null);
      }
    },
    [customLibraryFileUploadState, pendingCustomLibraryFilePersistence, saveCustomLibraryFileDraft, t],
  );

  const handleRetryCustomLibraryFilePersistence = useCallback(async () => {
    const draft = pendingCustomLibraryFilePersistence;
    if (!draft || customLibraryFilePersistenceRetryRef.current) return;
    customLibraryFilePersistenceRetryRef.current = true;
    setCustomLibraryFileUploadState("saving");
    setCustomLibraryFileError(null);
    try {
      await saveCustomLibraryFileDraft(draft);
    } catch {
      console.error("Library: could not retry saving Custom Library file");
      if (mountedRef.current) setCustomLibraryFileError(t("customLibrary.uploadError.persistenceFailed"));
    } finally {
      customLibraryFilePersistenceRetryRef.current = false;
      if (mountedRef.current) setCustomLibraryFileUploadState(null);
    }
  }, [pendingCustomLibraryFilePersistence, saveCustomLibraryFileDraft, t]);

  const handleRenameCustomLibraryFile = useCallback(
    (name: string) => {
      if (!selectedCustomLibraryFile || customLibraryFileRenameRef.current) return;

      const trimmedName = name.trim();
      if (!trimmedName) {
        setCustomLibraryFileRenameError(t("customLibrary.fileDetails.nameRequired"));
        return;
      }

      customLibraryFileRenameRef.current = true;
      setCustomLibraryFileRenamePending(true);
      setCustomLibraryFileRenameError(null);

      void (async () => {
        try {
          const nextFile = { ...selectedCustomLibraryFile.file, name: trimmedName };
          await customLibraryFileRepository.updateFile(selectedCustomLibraryFile.id, nextFile);
          if (!mountedRef.current) return;
          setCustomLibraryFiles((files) =>
            files.map((record) =>
              record.id === selectedCustomLibraryFile.id
                ? { ...record, file: nextFile }
                : record,
            ),
          );
        } catch (error) {
          console.error("Library: could not rename Custom Library file", error);
          if (mountedRef.current) {
            setCustomLibraryFileRenameError(t("customLibrary.fileDetails.renameFailed"));
          }
        } finally {
          customLibraryFileRenameRef.current = false;
          if (mountedRef.current) setCustomLibraryFileRenamePending(false);
        }
      })();
    },
    [customLibraryFileRepository, selectedCustomLibraryFile, t],
  );

  const handleRequestCustomLibraryFileDelete = useCallback(() => {
    if (!selectedCustomLibraryFile || customLibraryFileDeleteRef.current) return;
    setCustomLibraryFileDeleteError(null);
    setCustomLibraryFileDeleteTargetId(selectedCustomLibraryFile.id);
  }, [selectedCustomLibraryFile]);

  const handleConfirmCustomLibraryFileDelete = useCallback(async () => {
    if (customLibraryFileDeleteRef.current || customLibraryFileDeleteTargetId === null) return;
    const target = customLibraryFiles.find((record) => record.id === customLibraryFileDeleteTargetId);
    if (!target) return;

    customLibraryFileDeleteRef.current = true;
    setDeletingCustomLibraryFileId(target.id);
    setCustomLibraryFileDeleteError(null);

    try {
      await customLibraryFileRepository.deleteFile(target.id);
      if (!mountedRef.current) return;
      setCustomLibraryFiles((files) => files.filter((record) => record.id !== target.id));
      setSelectedCustomLibraryFileId((current) => (current === target.id ? null : current));
      setCustomLibraryFileDeleteTargetId(null);
    } catch (error) {
      console.error("Library: could not delete Custom Library file", error);
      if (mountedRef.current) setCustomLibraryFileDeleteError(t("customLibrary.fileDelete.failed"));
    } finally {
      customLibraryFileDeleteRef.current = false;
      if (mountedRef.current) setDeletingCustomLibraryFileId(null);
    }
  }, [customLibraryFileDeleteTargetId, customLibraryFileRepository, customLibraryFiles, t]);

  const handleCancelCustomLibraryFileDelete = useCallback(() => {
    if (customLibraryFileDeleteRef.current) return;
    setCustomLibraryFileDeleteTargetId(null);
    setCustomLibraryFileDeleteError(null);
  }, []);

  const customLibraryFontFamilies = useMemo<FontFamilyFaces[]>(
    () => customLibraryFonts.map((record) => ({ family: record.font.family, faces: record.font.faces })),
    [customLibraryFonts],
  );

  const handleAddCustomLibraryFontFace = useCallback(
    (
      family: string,
      face: FontFaceResource,
      persistenceId?: string,
      provenance?: CustomLibraryFontFaceProvenance,
    ): Promise<FontFaceAddResult> => {
      customLibraryFontPendingWritesRef.current += 1;
      setCustomLibraryFontWriteState("saving");

      const operation = customLibraryFontWriteQueueRef.current.then(async () => {
        const currentFonts = customLibraryFontsRef.current;
        const normalizedFamily = normalizeFontFamily(family);
        const existing = currentFonts.find(
          (record) => normalizeFontFamily(record.font.family) === normalizedFamily,
        );
        const persistedFace = provenance ? { ...face, provenance } : face;

        if (existing && existing.font.faces.some((storedFace) => areFontFacesEquivalent(storedFace, face))) {
          return { status: "duplicate" as const };
        }

        setCustomLibraryFontError(null);

        try {
          if (existing) {
            const nextFont = {
              family: existing.font.family,
              faces: [...existing.font.faces, persistedFace],
            };
            await customLibraryFontRepository.updateFont(existing.id, nextFont);
            const nextRecord = { id: existing.id, font: nextFont };
            const nextFonts = currentFonts.map((record) =>
              record.id === existing.id ? nextRecord : record,
            );
            customLibraryFontsRef.current = nextFonts;
            if (mountedRef.current) setCustomLibraryFonts(nextFonts);
          } else {
            const nextFont = { family, faces: [persistedFace] };
            const id = persistenceId
              ? await customLibraryFontRepository.saveFont(nextFont, {
                  documentId: persistenceId,
                })
              : await customLibraryFontRepository.saveFont(nextFont);
            const nextFonts = [...currentFonts, { id, font: nextFont }];
            customLibraryFontsRef.current = nextFonts;
            if (mountedRef.current) setCustomLibraryFonts(nextFonts);
          }

          return { status: "saved" as const };
        } catch {
          console.error("Library: could not save Custom Library font");
          if (mountedRef.current) {
            setCustomLibraryFontError(t("customLibrary.fontManagement.saveFailed"));
          }
          return { status: "persistence-failed" as const };
        }
      });

      const settledOperation = operation.finally(() => {
        customLibraryFontPendingWritesRef.current = Math.max(
          0,
          customLibraryFontPendingWritesRef.current - 1,
        );
        if (
          mountedRef.current &&
          customLibraryFontPendingWritesRef.current === 0
        ) {
          setCustomLibraryFontWriteState(null);
        }
      });

      customLibraryFontWriteQueueRef.current = settledOperation.then(
        () => undefined,
        () => undefined,
      );
      return settledOperation;
    },
    [customLibraryFontRepository, t],
  );

  const handleRequestCustomLibraryDelete = useCallback(() => {
    if (!selectedCustomLibraryItem) return;
    setCustomLibraryError(null);
    setCustomLibraryDeleteTargetId(selectedCustomLibraryItem.id);
  }, [selectedCustomLibraryItem]);

  const handleConfirmCustomLibraryDelete = useCallback(async () => {
    if (customLibraryDeleteRef.current || customLibraryDeleteTargetId === null) return;
    const target = customLibraryItems.find((record) => record.id === customLibraryDeleteTargetId);
    if (!target) return;

    customLibraryDeleteRef.current = true;
    setDeletingCustomLibraryItemId(target.id);
    setCustomLibraryError(null);

    try {
      await customLibraryRepository.deleteItem(target.id);
      if (!mountedRef.current) return;
      setCustomLibraryItems((items) => items.filter((record) => record.id !== target.id));
      setSelectedCustomLibraryItemId((current) => current === target.id ? null : current);
      setCustomLibraryDeleteTargetId(null);
    } catch (error) {
      console.error("Library: could not delete Custom Library item", error);
      if (mountedRef.current) setCustomLibraryError(t("customLibrary.deleteFailed"));
    } finally {
      customLibraryDeleteRef.current = false;
      if (mountedRef.current) setDeletingCustomLibraryItemId(null);
    }
  }, [customLibraryDeleteTargetId, customLibraryItems, customLibraryRepository, t]);

  const handleCancelCustomLibraryDelete = useCallback(() => {
    if (customLibraryDeleteRef.current) return;
    setCustomLibraryDeleteTargetId(null);
    setCustomLibraryError(null);
  }, []);

  const handleRequestCustomLibraryPaletteDelete = useCallback(() => {
    if (!selectedCustomLibraryPalette) return;
    setCustomLibraryPaletteError(null);
    setCustomLibraryPaletteDeleteTargetId(selectedCustomLibraryPalette.id);
  }, [selectedCustomLibraryPalette]);

  const handleConfirmCustomLibraryPaletteDelete = useCallback(async () => {
    if (customLibraryPaletteDeleteRef.current || customLibraryPaletteDeleteTargetId === null) return;
    const target = customLibraryPalettes.find((record) => record.id === customLibraryPaletteDeleteTargetId);
    if (!target) return;

    customLibraryPaletteDeleteRef.current = true;
    setDeletingCustomLibraryPaletteId(target.id);
    setCustomLibraryPaletteError(null);

    try {
      await customLibraryPaletteRepository.deletePalette(target.id);
      if (!mountedRef.current) return;
      setCustomLibraryPalettes((palettes) => palettes.filter((record) => record.id !== target.id));
      setSelectedCustomLibraryPaletteId((current) => current === target.id ? null : current);
      setCustomLibraryPaletteDeleteTargetId(null);
    } catch (error) {
      console.error("Library: could not delete Custom Library palette", error);
      if (mountedRef.current) setCustomLibraryPaletteError(t("customLibrary.paletteDelete.failed"));
    } finally {
      customLibraryPaletteDeleteRef.current = false;
      if (mountedRef.current) setDeletingCustomLibraryPaletteId(null);
    }
  }, [customLibraryPaletteDeleteTargetId, customLibraryPalettes, customLibraryPaletteRepository, t]);

  const handleCancelCustomLibraryPaletteDelete = useCallback(() => {
    if (customLibraryPaletteDeleteRef.current) return;
    setCustomLibraryPaletteDeleteTargetId(null);
    setCustomLibraryPaletteError(null);
  }, []);

  const handleToggleCustomLibraryFontSelection = useCallback((id: string) => {
    setSelectedCustomLibraryFontId((current) => (current === id ? null : id));
  }, []);

  const handleRequestCustomLibraryFontDelete = useCallback(() => {
    if (!selectedCustomLibraryFont || customLibraryFontDeleteRef.current) return;
    setCustomLibraryFontDeleteError(null);
    setCustomLibraryFontDeleteTargetId(selectedCustomLibraryFont.id);
  }, [selectedCustomLibraryFont]);

  const handleConfirmCustomLibraryFontDelete = useCallback(async () => {
    if (customLibraryFontDeleteRef.current || customLibraryFontDeleteTargetId === null) return;
    const target = customLibraryFontsRef.current.find((record) => record.id === customLibraryFontDeleteTargetId);
    if (!target) return;

    customLibraryFontDeleteRef.current = true;
    setDeletingCustomLibraryFontId(target.id);
    setCustomLibraryFontDeleteError(null);
    try {
      await customLibraryFontRepository.deleteFont(target.id);
      if (!mountedRef.current) return;
      const nextFonts = customLibraryFontsRef.current.filter((record) => record.id !== target.id);
      customLibraryFontsRef.current = nextFonts;
      setCustomLibraryFonts(nextFonts);
      setStorageUsageRefreshKey((value) => value + 1);
      void loadCustomLibraryFiles();
      setSelectedCustomLibraryFontId((current) => current === target.id ? null : current);
      setCustomLibraryFontDeleteTargetId(null);
    } catch (error) {
      console.error("Library: could not delete Custom Library font", error);
      if (mountedRef.current) setCustomLibraryFontDeleteError(t("customLibrary.fontDelete.failed"));
    } finally {
      customLibraryFontDeleteRef.current = false;
      if (mountedRef.current) setDeletingCustomLibraryFontId(null);
    }
  }, [customLibraryFontDeleteTargetId, customLibraryFontRepository, loadCustomLibraryFiles, t]);

  const handleCancelCustomLibraryFontDelete = useCallback(() => {
    if (customLibraryFontDeleteRef.current) return;
    setCustomLibraryFontDeleteTargetId(null);
    setCustomLibraryFontDeleteError(null);
  }, []);

  const beginPaletteAuthoring = useCallback((next: LibraryPaletteAuthoringState) => {
    if (paletteWriteRef.current || customLibraryPaletteDeleteRef.current) return;
    setCustomLibraryPaletteError(null);
    setPaletteAuthoring(next);
  }, []);

  const handlePaletteSubmit = useCallback((draft: CustomLibraryPaletteDraft) => {
    if (!paletteAuthoring || paletteWriteRef.current) return;

    const currentAuthoring = paletteAuthoring;
    paletteWriteRef.current = true;
    setPaletteWriteState("saving");
    setCustomLibraryPaletteError(null);

    void (async () => {
      try {
        if (currentAuthoring.kind === "edit") {
          await customLibraryPaletteRepository.updatePalette(currentAuthoring.recordId, draft);
          if (!mountedRef.current) return;
          setCustomLibraryPalettes((palettes) => palettes.map((record) => record.id === currentAuthoring.recordId ? { ...record, palette: draft } : record));
          setSelectedCustomLibraryPaletteId(currentAuthoring.recordId);
        } else {
          const id = await customLibraryPaletteRepository.savePalette(draft);
          if (!mountedRef.current) return;
          setCustomLibraryPalettes((palettes) => [...palettes, { id, palette: draft }]);
          setSelectedCustomLibraryPaletteId(id);
        }
        setPaletteAuthoring(null);
      } catch (error) {
        console.error("Library: could not save Custom Library palette", error);
        if (mountedRef.current) {
          setCustomLibraryPaletteError(currentAuthoring.kind === "edit"
            ? t("customLibrary.paletteManagement.updateFailed")
            : t("customLibrary.paletteManagement.saveFailed"));
        }
      } finally {
        paletteWriteRef.current = false;
        if (mountedRef.current) setPaletteWriteState(null);
      }
    })();
  }, [customLibraryPaletteRepository, paletteAuthoring, t]);

  const handleCancelPaletteAuthoring = useCallback(() => {
    if (paletteWriteRef.current) return;
    setPaletteAuthoring(null);
    setCustomLibraryPaletteError(null);
  }, []);

  const handleExport = useCallback(async () => {
    if (!selected || transferBusy) return;

    setTransferBusy(true);
    setActionError(null);
    try {
      const presentation = await repository.getPresentation(selected.id);
      if (!presentation) {
        throw new Error("Presentation not found.");
      }

      const blob = new Blob([serializePresentationForExport(presentation)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = buildPresentationExportFilename(presentation.title, displayName);
        anchor.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      console.error("Library: could not export presentation", error);
      if (mountedRef.current) setActionError(t("library.couldNotExport"));
    } finally {
      if (mountedRef.current) setTransferBusy(false);
    }
  }, [repository, selected, t, transferBusy]);

  const handleImport = useCallback(() => {
    if (transferBusy) return;
    importInputRef.current?.click();
  }, [transferBusy]);

  const handleImportFile = useCallback(
    async (event: ReactChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || transferBusy) return;

      setTransferBusy(true);
      setActionError(null);
      try {
        const source = parsePresentationImport(await file.text());
        let newId: string | undefined;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const candidate = createDefaultPresentationId();
          if ((await repository.getPresentation(candidate)) === null) {
            newId = candidate;
            break;
          }
        }
        if (!newId) throw new Error("Could not allocate a presentation id.");

        const imported = prepareImportedPresentation(source, newId);
        if (isFolderDestination(destination)) {
          await repository.createPresentation(imported, {
            folderId: destination.folderId,
          });
        } else {
          await repository.createPresentation(imported);
        }

        if (mountedRef.current) router.push(buildStudioEditorHref(imported.id));
      } catch (error) {
        console.error("Library: could not import presentation", error);
        if (mountedRef.current) {
          const message =
            error instanceof PresentationImportError
              ? error.kind === "malformed-json"
                ? t("library.importMalformed")
                : t("library.importInvalidPresentation")
              : t("library.couldNotImport");
          setActionError(message);
        }
      } finally {
        if (mountedRef.current) setTransferBusy(false);
      }
    },
    [destination, repository, router, t, transferBusy],
  );

  const handleArchive = useCallback(
    async (id: string) => {
      if (archivingId !== null) return;

      setArchivingId(id);
      const previous = summaries;

      try {
        await repository.archivePresentation(id);
        if (!mountedRef.current) return;

        const items = await repository.listPresentations({ includeArchived: true });
        if (mountedRef.current) {
          setSummaries(items);
          setSelectedId(null);
        }
      } catch (error) {
        console.error("Library: could not archive presentation", error);
        if (mountedRef.current) {
          setActionError(t("library.couldNotArchive"));
          setSummaries(previous);
        }
      } finally {
        if (mountedRef.current) setArchivingId(null);
      }
    },
    [archivingId, repository, summaries, t],
  );

  const handleRestore = useCallback(
    async (id: string) => {
      if (restoringId !== null) return;

      setRestoringId(id);
      setActionError(null);
      const previous = summaries;

      try {
        await repository.restorePresentation(id);
        if (!mountedRef.current) return;

        const items = await repository.listPresentations({ includeArchived: true });
        if (mountedRef.current) {
          setSummaries(items);
          setSelectedId(null);
        }
      } catch (error) {
        console.error("Library: could not restore presentation", error);
        if (mountedRef.current) {
          setActionError(t("library.couldNotRestore"));
          setSummaries(previous);
        }
      } finally {
        if (mountedRef.current) setRestoringId(null);
      }
    },
    [restoringId, repository, summaries, t],
  );

  const handleRequestDelete = useCallback((summary: PresentationSummary) => {
    if (!summary.archived) {
      return;
    }

    setDeleteTargetId(summary.id);
    setDeleteError(null);
  }, []);

  const handleCancelDelete = useCallback(() => {
    if (deletingId !== null) return;

    setDeleteTargetId(null);
    setDeleteError(null);
  }, [deletingId]);

  const handleConfirmDelete = useCallback(async () => {
    if (deleteTargetId === null || deletingId !== null) return;

    const id = deleteTargetId;
    setDeletingId(id);
    const previous = summaries;

    try {
      await repository.deleteArchivedPresentation(id);
      if (!mountedRef.current) return;

      const items = await repository.listPresentations({ includeArchived: true });
      if (!mountedRef.current) return;

      setSummaries(items);
      setSelectedId(null);
      setDeleteTargetId(null);
      setDeleteError(null);
    } catch (error) {
      console.error("Library: could not delete presentation", error);
      if (mountedRef.current) {
        setDeleteError(t("library.deleteFailed"));
        setSummaries(previous);
      }
    } finally {
      if (mountedRef.current) setDeletingId(null);
    }
  }, [deleteTargetId, deletingId, repository, summaries, t]);

  const handleMoveFolder = useCallback(
    async (id: string, folderId: string | null) => {
      if (movingId !== null) return;

      setMovingId(id);
      setActionError(null);
      const previous = summaries;

      try {
        await repository.movePresentationToFolder(id, folderId);
        if (!mountedRef.current) return;

        const items = await repository.listPresentations({ includeArchived: true });
        if (!mountedRef.current) return;

        setSummaries(items);

        const updated = items.find((summary) => summary.id === id);
        if (!updated || !isSummaryVisibleInDestination(updated, destination)) {
          setSelectedId(null);
        }
      } catch (error) {
        console.error("Library: could not move presentation", error);
        if (mountedRef.current) {
          setActionError(t("library.couldNotMoveFolder"));
          setSummaries(previous);
        }
      } finally {
        if (mountedRef.current) setMovingId(null);
      }
    },
    [movingId, repository, summaries, destination, t],
  );

  const handlePresent = useCallback(
    async (summary: PresentationSummary) => {
      if (!summary.publication) return;

      try {
        await activateLivePresentation(
          summary.publication.publicationId,
          summary.publication.currentVersionId,
        );
        router.push(STUDIO_ROUTES.control);
      } catch (error) {
        console.error("Library: present failed", error);
        if (mountedRef.current) setActionError(t("library.couldNotActivate"));
      }
    },
    [router, t],
  );

  const handleEnd = useCallback(async () => {
    try {
      await endLivePresentation();
    } catch (error) {
      console.error("Library: end failed", error);
      if (mountedRef.current) setActionError(t("library.couldNotEnd"));
    }
  }, [t]);

  const handleOpenNewFolder = useCallback(() => {
    setNewFolderOpen(true);
    setFolderError(null);
  }, []);

  const handleCancelNewFolder = useCallback(() => {
    setNewFolderOpen(false);
    setFolderError(null);
  }, []);

  const handleCreateFolder = useCallback(
    async (name: string) => {
      if (creatingFolder) return;

      setCreatingFolder(true);
      setFolderError(null);

      try {
        const folderId = await folderRepository.createFolder(name);
        if (!mountedRef.current) return;

        // Reload the folder list so the new folder appears in the sidebar,
        // then navigate by the stable id returned from createFolder (never by
        // name). A reload failure must not block navigation.
        try {
          const items = await folderRepository.listFolders();
          if (mountedRef.current) {
            setFolders(items);
            setFolderStatus("ready");
          }
        } catch (error) {
          console.error("Library: could not reload folders after create", error);
          if (mountedRef.current) setFolderStatus("error");
        }

        if (!mountedRef.current) return;

        setNewFolderOpen(false);
        setFolderError(null);
        setDestination({ kind: "folder", folderId });
        setSelectedId(null);
      } catch (error) {
        console.error("Library: could not create folder", error);
        if (mountedRef.current) setFolderError(t("library.folderCreateFailed"));
      } finally {
        if (mountedRef.current) setCreatingFolder(false);
      }
    },
    [creatingFolder, folderRepository, t],
  );

  const handleStartFolderRename = useCallback((folder: PresentationFolder) => {
    setRenamingFolderId(folder.id);
    setRenamingFolderValue(folder.name);
    setRenamingFolderSaving(false);
    setFolderRenameError(null);
  }, []);

  useEffect(() => {
    if (renamingFolderId === null) return;

    const input = folderRenameInputRef.current;
    input?.focus();
    input?.select();
  }, [renamingFolderId]);

  const handleCancelFolderRename = useCallback(() => {
    if (renamingFolderSaving) return;

    setRenamingFolderId(null);
    setRenamingFolderValue("");
    setFolderRenameError(null);
  }, [renamingFolderSaving]);

  const handleCommitFolderRename = useCallback(async () => {
    if (renamingFolderId === null || renamingFolderSaving) return;

    const currentFolder = folders.find((folder) => folder.id === renamingFolderId);
    if (!currentFolder) return;

    const normalizedName = normalizeFolderName(renamingFolderValue);
    if (normalizedName === currentFolder.name) {
      setRenamingFolderId(null);
      setRenamingFolderValue("");
      setFolderRenameError(null);
      return;
    }

    setRenamingFolderSaving(true);
    setFolderRenameError(null);

    try {
      await folderRepository.renameFolder(currentFolder.id, normalizedName);

      if (!mountedRef.current) return;

      setFolders((current) =>
        current.map((folder) =>
          folder.id === currentFolder.id
            ? { ...folder, name: normalizedName }
            : folder,
        ),
      );
      setRenamingFolderId(null);
      setRenamingFolderValue("");
    } catch (error) {
      console.error("Library: could not rename folder", error);
      if (mountedRef.current) setFolderRenameError(t("library.folderRenameFailed"));
    } finally {
      if (mountedRef.current) setRenamingFolderSaving(false);
    }
  }, [folderRepository, folders, renamingFolderId, renamingFolderSaving, renamingFolderValue, t]);

  const handleRequestDeleteFolder = useCallback(() => {
    if (!isFolderDestination(destination) || renamingFolderId !== null || deletingFolderId !== null) {
      return;
    }

    if (!folders.some((folder) => folder.id === destination.folderId)) return;

    setDeleteFolderTargetId(destination.folderId);
    setDeleteFolderError(null);
  }, [deletingFolderId, destination, folders, renamingFolderId]);

  const handleCancelDeleteFolder = useCallback(() => {
    if (deletingFolderId !== null) return;

    setDeleteFolderTargetId(null);
    setDeleteFolderError(null);
  }, [deletingFolderId]);

  const handleConfirmDeleteFolder = useCallback(async () => {
    if (deleteFolderTargetId === null || deletingFolderId !== null) return;

    const folderId = deleteFolderTargetId;
    setDeletingFolderId(folderId);
    setDeleteFolderError(null);

    try {
      const authoritativeSummaries = await repository.listPresentations({
        includeArchived: true,
      });
      const members = authoritativeSummaries.filter(
        (summary) => summary.folderId === folderId,
      );

      for (const summary of members) {
        await repository.movePresentationToFolder(summary.id, null);
      }

      await folderRepository.deleteFolder(folderId);

      if (!mountedRef.current) return;

      let items = authoritativeSummaries.map((summary) =>
        summary.folderId === folderId ? { ...summary, folderId: null } : summary,
      );
      try {
        items = await repository.listPresentations({ includeArchived: true });
      } catch (refreshError) {
        console.error("Library: could not refresh presentations after folder deletion", refreshError);
      }
      if (!mountedRef.current) return;

      setSummaries(items);
      setFolders((current) => current.filter((folder) => folder.id !== folderId));
      setDestination("all");
      setSelectedId(null);
      setRenamingFolderId(null);
      setRenamingFolderValue("");
      setFolderRenameError(null);
      setDeleteFolderTargetId(null);
      setDeleteFolderError(null);
    } catch (error) {
      console.error("Library: could not delete folder", error);
      if (mountedRef.current) {
        try {
          const items = await repository.listPresentations({ includeArchived: true });
          if (mountedRef.current) setSummaries(items);
        } catch (refreshError) {
          console.error("Library: could not refresh presentations after folder deletion failure", refreshError);
        }

        if (mountedRef.current) setDeleteFolderError(t("library.folderDeleteFailed"));
      }
    } finally {
      if (mountedRef.current) setDeletingFolderId(null);
    }
  }, [deleteFolderTargetId, deletingFolderId, folderRepository, repository, t]);

  const deleteTarget =
    summaries.find((summary) => summary.id === deleteTargetId) ?? null;
  const presentationDestination = isPresentationDestination(destination);
  const storageDestination = destination === "storage";
  const stylesDestination = destination === "styles";
  const palettesDestination = destination === "palettes";
  const fontsDestination = destination === "fonts";
  const filesDestination = destination === "files";
  const paletteMutationPending = paletteWriteState !== null || deletingCustomLibraryPaletteId !== null;
  const fontMutationPending = customLibraryFontWriteState !== null || deletingCustomLibraryFontId !== null;
  const fileMutationPending = customLibraryFileUploadState !== null || pendingCustomLibraryFilePersistence !== null || customLibraryFileRenamePending || deletingCustomLibraryFileId !== null;
  const activeFolder = isFolderDestination(destination)
    ? folders.find((folder) => folder.id === destination.folderId) ?? null
    : null;
  const deleteFolderTarget =
    folders.find((folder) => folder.id === deleteFolderTargetId) ?? null;
  const visibleSummaries = useMemo(
    () => filterPresentationsByDestination(summaries, destination),
    [summaries, destination],
  );

  const emptyMessage =
    destination === "archived"
      ? t("library.archivedEmpty")
      : isFolderDestination(destination)
        ? t("library.folderEmpty")
        : t("library.empty");

  return (
    <div className={styles.library}>
      <Topbar className={styles.libraryTopbar}>
        <ProductSurfaceBrand surface="library" />

        <TopbarActions>
          {user?.displayName ?? user?.email ? (
            <span className={styles.headerUser}>
              {user?.displayName ?? user?.email}
            </span>
          ) : null}

          <Button
            variant="secondary"
            size="compact"
            disabled={signingOut}
            onClick={handleSignOut}
          >
            {signingOut ? t("auth.signingOut") : t("auth.signOut")}
          </Button>
        </TopbarActions>

        <TopbarLocale className={styles.mobileHidden}>
          <LocaleSelector />
        </TopbarLocale>
      </Topbar>

      {actionError ? (
        <p className={styles.errorText} role="alert">
          {actionError}
        </p>
      ) : null}

      <div className={styles.workspace} onKeyDown={handleWorkspaceKeyDown}>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => void handleImportFile(event)}
          aria-label={t("library.import")}
        />
        <input
          ref={customLibraryFileInputRef}
          type="file"
          accept={CUSTOM_LIBRARY_FILE_ACCEPT}
          hidden
          onChange={(event) => void handleUploadCustomLibraryFile(event)}
          aria-label={t("customLibrary.fileBrowser.upload")}
        />
        <input
          ref={storageFileInputRef}
          type="file"
          accept={CUSTOM_LIBRARY_FILE_ACCEPT}
          hidden
          onChange={(event) => void handleStorageUpload(event)}
          aria-label={t("library.storage.upload")}
        />
        <StudioSidebar
          destination={destination}
          onDestinationChange={handleDestinationChange}
          folders={folders}
          folderStatus={folderStatus}
          newFolderOpen={newFolderOpen}
          creatingFolder={creatingFolder}
          folderError={folderError}
          onCancelNewFolder={handleCancelNewFolder}
          onCreateFolder={(name) => void handleCreateFolder(name)}
          onRetryFolders={() => void loadFolders()}
        />

        <main className={styles.main}>
          <div className={`${styles.workspaceHeading} ${storageDestination || fontsDestination ? styles.workspaceHeadingWithAction : ""}`}>
            <div>
              <p className={styles.eyebrow}>
                {destinationSectionTitle(destination, t)}
              </p>
              {activeFolder && renamingFolderId === activeFolder.id ? (
                <>
                  <h1>
                    <input
                      ref={folderRenameInputRef}
                      className={styles.workspaceFolderRenameInput}
                      type="text"
                      value={renamingFolderValue}
                      aria-label={t("library.folderNamePlaceholder")}
                      aria-busy={renamingFolderSaving}
                      readOnly={renamingFolderSaving}
                      onChange={(event) => setRenamingFolderValue(event.target.value)}
                      onBlur={() => void handleCommitFolderRename()}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void handleCommitFolderRename();
                        } else if (event.key === "Escape") {
                          event.preventDefault();
                          handleCancelFolderRename();
                        }
                      }}
                    />
                  </h1>
                  {folderRenameError ? (
                    <p className={styles.workspaceFolderRenameError} role="alert">
                      {folderRenameError}
                    </p>
                  ) : null}
                </>
              ) : (
                <h1>
                  {activeFolder ? (
                    <button
                      type="button"
                      className={styles.workspaceFolderTitle}
                      title={activeFolder.name}
                      aria-label={t("library.renameFolder", { name: activeFolder.name })}
                      onClick={() => handleStartFolderRename(activeFolder)}
                    >
                      {activeFolder.name}
                    </button>
                  ) : (
                    destinationTitle(destination, t, folders)
                  )}
                </h1>
              )}
            </div>
            {presentationDestination ? (
              <PresentationToolbar
                selected={selected}
                liveState={liveState}
                creating={creating}
                openingId={openingId}
                archivingId={archivingId}
                restoringId={restoringId}
                deletingId={deletingId}
                transferBusy={transferBusy}
                newFolderDisabled={newFolderOpen || creatingFolder}
                folderDestination={activeFolder !== null}
                folderDeleteDisabled={
                  renamingFolderId !== null || deletingFolderId !== null
                }
                onNew={() => void handleNew()}
                onNewFolder={handleOpenNewFolder}
                onDeleteFolder={handleRequestDeleteFolder}
                onEdit={handleOpen}
                onPresent={(summary) => void handlePresent(summary)}
                onControl={() => router.push(STUDIO_ROUTES.control)}
                onEnd={() => void handleEnd()}
                onArchive={(id) => void handleArchive(id)}
                onRestore={(id) => void handleRestore(id)}
                onDelete={handleRequestDelete}
                onImport={handleImport}
                onExport={() => void handleExport()}
              />
            ) : null}
            {palettesDestination && customLibraryPaletteStatus === "ready" ? (
              <Button
                className={styles.mobileHidden}
                size="compact"
                disabled={paletteMutationPending || paletteAuthoring !== null}
                onClick={() => beginPaletteAuthoring({ kind: "create" })}
              >
                {t("customLibrary.paletteManagement.new")}
              </Button>
            ) : null}
            {fontsDestination && customLibraryFontStatus === "ready" ? (
              <Button
                size="compact"
                disabled={fontMutationPending || customLibraryFontAuthoring}
                onClick={() => {
                  setCustomLibraryFontError(null);
                  setCustomLibraryFontAuthoring(true);
                }}
              >
                {t("customLibrary.fontManagement.add")}
              </Button>
            ) : null}
            {storageDestination ? (
              <Button
                size="compact"
                disabled={storageUploading}
                onClick={() => storageFileInputRef.current?.click()}
              >
                {storageUploading ? t("library.storage.uploading") : t("library.storage.upload")}
              </Button>
            ) : null}
            {filesDestination && customLibraryFileStatus === "ready" ? (
              <Button
                className={styles.mobileHidden}
                size="compact"
                disabled={fileMutationPending}
                onClick={() => customLibraryFileInputRef.current?.click()}
              >
                {customLibraryFileUploadState === "uploading"
                  ? t("customLibrary.fileBrowser.uploading")
                  : customLibraryFileUploadState === "saving"
                    ? t("customLibrary.uploadError.retryingPersistence")
                    : t("customLibrary.fileBrowser.upload")}
              </Button>
            ) : null}
          </div>

          <div className={styles.workspaceBody}>
            {storageDestination ? (
              <StorageManager
                key={storageUsageRefreshKey}
                files={customLibraryFiles}
                fonts={customLibraryFonts}
                uploading={storageUploading}
                uploadError={storageUploadError}
                libraryRefreshFailed={storageLibraryRefreshFailed}
                usageRefreshKey={storageUsageRefreshKey}
                focusPathname={storageFocusPathname}
                onFocusResolved={handleStorageFocusResolved}
                onPhysicalDelete={() => {
                  setStorageUsageRefreshKey((value) => value + 1);
                  void loadCustomLibraryFiles();
                  void loadCustomLibraryFonts();
                }}
                onManagedAssetAvailabilityChange={handleManagedAssetAvailabilityChange}
                onManagedAssetReconciled={handleManagedAssetReconciled}
              />
            ) : <>
            <section
              className={styles.browserPane}
              aria-live="polite"
              onClick={handleBrowserBackgroundClick}
            >
              {presentationDestination ? (
                <>
                  {status === "loading" ? (
                    <p className={styles.stateBlock}>{t("library.loading")}</p>
                  ) : null}

                  {status === "error" ? (
                    <div className={styles.stateBlock}>
                      <p>{t("library.couldNotLoad")}</p>
                      <Button size="compact" onClick={() => void loadPresentations()}>
                        {t("library.retry")}
                      </Button>
                    </div>
                  ) : null}

                  {status === "ready" && visibleSummaries.length === 0 ? (
                    <p className={styles.stateBlock}>{emptyMessage}</p>
                  ) : null}

                  {status === "ready" && visibleSummaries.length > 0 ? (
                    <PresentationList
                      summaries={visibleSummaries}
                      selectedId={selectedId}
                      liveState={liveState}
                      openingId={openingId}
                      onSelect={handleToggleSelection}
                    />
                  ) : null}
                </>
              ) : stylesDestination ? (
                <>
                  {customLibraryStatus === "loading" ? (
                    <p className={styles.stateBlock}>{t("customLibrary.browser.loading")}</p>
                  ) : null}
                  {customLibraryStatus === "error" ? (
                    <div className={styles.stateBlock}>
                      <p>{customLibraryError ?? t("customLibrary.browser.loadFailed")}</p>
                      <Button size="compact" onClick={() => void loadCustomLibraryItems()}>
                        {t("customLibrary.browser.retry")}
                      </Button>
                    </div>
                  ) : null}
                  {customLibraryStatus === "ready" && customLibraryItems.length === 0 ? (
                    <div className={styles.stateBlock}>
                      <p>{t("customLibrary.browser.empty")}</p>
                      <p>{t("customLibrary.browser.emptyHint")}</p>
                    </div>
                  ) : null}
                  {customLibraryStatus === "ready" && customLibraryItems.length > 0 ? (
                    <CustomLibraryBrowser
                      items={customLibraryItems}
                      selectedId={selectedCustomLibraryItemId}
                      onSelect={handleToggleCustomLibrarySelection}
                    />
                  ) : null}
                </>
              ) : palettesDestination ? (
                <>
                  {customLibraryPaletteStatus === "loading" ? (
                    <p className={styles.stateBlock}>{t("customLibrary.paletteBrowser.loading")}</p>
                  ) : null}
                  {customLibraryPaletteStatus === "error" ? (
                    <div className={styles.stateBlock}>
                      <p>{customLibraryPaletteError ?? t("customLibrary.paletteBrowser.loadFailed")}</p>
                      <Button size="compact" onClick={() => void loadCustomLibraryPalettes()}>
                        {t("customLibrary.paletteBrowser.retry")}
                      </Button>
                    </div>
                  ) : null}
                  {customLibraryPaletteStatus === "ready" && customLibraryPalettes.length === 0 ? (
                    <div className={styles.stateBlock}>
                      <p>{t("customLibrary.paletteBrowser.empty")}</p>
                      <p>{t("customLibrary.paletteBrowser.emptyHint")}</p>
                    </div>
                  ) : null}
                  {customLibraryPaletteStatus === "ready" && customLibraryPalettes.length > 0 ? (
                    <CustomLibraryPaletteBrowser
                      records={customLibraryPalettes}
                      selectedId={selectedCustomLibraryPaletteId}
                      onSelect={handleToggleCustomLibraryPaletteSelection}
                    />
                  ) : null}
                </>
              ) : fontsDestination ? (
                <>
                  {customLibraryFontStatus === "loading" ? (
                    <p className={styles.stateBlock}>{t("customLibrary.fontBrowser.loading")}</p>
                  ) : null}
                  {customLibraryFontStatus === "error" ? (
                    <div className={styles.stateBlock}>
                      <p>{customLibraryFontError ?? t("customLibrary.fontBrowser.loadFailed")}</p>
                      <Button size="compact" onClick={() => void loadCustomLibraryFonts()}>
                        {t("customLibrary.fontBrowser.retry")}
                      </Button>
                    </div>
                  ) : null}
                  {customLibraryFontStatus === "ready" && customLibraryFonts.length === 0 ? (
                    <p className={styles.stateBlock}>{t("customLibrary.fontBrowser.empty")}</p>
                  ) : null}
                  {customLibraryFontStatus === "ready" && customLibraryFonts.length > 0 ? (
                    <CustomLibraryFontBrowser
                      records={customLibraryFonts}
                      selectedId={selectedCustomLibraryFontId}
                      onSelect={handleToggleCustomLibraryFontSelection}
                    />
                  ) : null}
                </>
              ) : filesDestination ? (
                <>
                  {customLibraryFileError && customLibraryFileStatus === "ready" ? (
                    <div>
                      <p className={styles.errorText} role="alert">{customLibraryFileError}</p>
                      {pendingCustomLibraryFilePersistence ? (
                        <Button
                          size="compact"
                          disabled={customLibraryFileUploadState !== null}
                          onClick={() => void handleRetryCustomLibraryFilePersistence()}
                        >
                          {t("customLibrary.uploadError.retryPersistence")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  {customLibraryFileStatus === "loading" ? (
                    <p className={styles.stateBlock}>{t("customLibrary.fileBrowser.loading")}</p>
                  ) : null}
                  {customLibraryFileStatus === "error" ? (
                    <div className={styles.stateBlock}>
                      <p>{customLibraryFileError ?? t("customLibrary.fileBrowser.loadFailed")}</p>
                      <Button size="compact" onClick={() => void loadCustomLibraryFiles()}>
                        {t("customLibrary.fileBrowser.retry")}
                      </Button>
                    </div>
                  ) : null}
                  {customLibraryFileStatus === "ready" && customLibraryFiles.length === 0 ? (
                    <p className={styles.stateBlock}>{t("customLibrary.fileBrowser.empty")}</p>
                  ) : null}
                  {customLibraryFileStatus === "ready" && customLibraryFiles.length > 0 ? (
                    <CustomLibraryFileBrowser
                      records={customLibraryFiles}
                      selectedId={selectedCustomLibraryFileId}
                      onSelect={handleToggleCustomLibraryFileSelection}
                    />
                  ) : null}
                </>
              ) : (
                <div className={styles.placeholder}>
                  <p className={styles.placeholderTitle}>
                    {destinationTitle(destination, t, folders)}
                  </p>
                  {isCustomLibraryDestination(destination) ? (
                    <p>{t(`library.destination.${destination}`)}</p>
                  ) : null}
                </div>
              )}
            </section>

            {stylesDestination ? (
              <CustomLibraryDetails
                record={selectedCustomLibraryItem}
                onDelete={handleRequestCustomLibraryDelete}
              />
            ) : palettesDestination ? (
              paletteAuthoring ? (
                <aside className={`${styles.detailsPane} ${styles.paletteDetailsPane}`} aria-label={t("library.details")}>
                  {paletteWriteState === "saving" ? <p className={styles.stateBlock}>{t("customLibrary.paletteManagement.saving")}</p> : null}
                  <CustomLibraryPaletteEditor
                    mode={paletteAuthoring.kind}
                    initialPalette={paletteAuthoring.kind === "edit" || paletteAuthoring.kind === "copy" ? paletteAuthoring.initialPalette : undefined}
                    submitting={paletteWriteState === "saving"}
                    error={customLibraryPaletteError}
                    onSubmit={handlePaletteSubmit}
                    onCancel={handleCancelPaletteAuthoring}
                  />
                </aside>
              ) : (
                <CustomLibraryPaletteDetails
                  record={selectedCustomLibraryPalette}
                  pending={paletteMutationPending}
                  onEdit={selectedCustomLibraryPalette ? () => beginPaletteAuthoring({ kind: "edit", recordId: selectedCustomLibraryPalette.id, initialPalette: selectedCustomLibraryPalette.palette }) : undefined}
                  onCopy={selectedCustomLibraryPalette ? () => beginPaletteAuthoring({ kind: "copy", initialPalette: selectedCustomLibraryPalette.palette }) : undefined}
                  onDelete={handleRequestCustomLibraryPaletteDelete}
                />
              )
            ) : fontsDestination ? (
              customLibraryFontAuthoring ? (
                <aside className={styles.detailsPane} aria-label={t("library.details")}>
                  <CustomLibraryFontAcquisition
                    fontFamilies={customLibraryFontFamilies}
                    onAddFontFace={handleAddCustomLibraryFontFace}
                    onRetryFontFacePersistence={handleAddCustomLibraryFontFace}
                    onPhysicalUpload={() => {
                      if (mountedRef.current) setStorageUsageRefreshKey((value) => value + 1);
                    }}
                    saving={customLibraryFontWriteState === "saving"}
                    error={customLibraryFontError}
                    onClose={() => {
                      if (customLibraryFontWriteState === null) {
                        setCustomLibraryFontAuthoring(false);
                        setCustomLibraryFontError(null);
                      }
                    }}
                  />
                </aside>
              ) : (
                <CustomLibraryFontDetails
                  record={selectedCustomLibraryFont}
                  pending={fontMutationPending}
                  onDelete={handleRequestCustomLibraryFontDelete}
                  ownerId={user?.uid ?? null}
                  onViewInStorage={handleViewFontInStorage}
                  resolvedAssetKeys={resolvedManagedAssetKeys}
                  onManagedAssetAvailabilityChange={handleManagedAssetAvailabilityChange}
                  onManagedAssetReconciled={handleManagedAssetReconciled}
                />
              )
            ) : filesDestination ? (
              <CustomLibraryFileDetails
                record={selectedCustomLibraryFile}
                pending={fileMutationPending}
                renamePending={customLibraryFileRenamePending}
                renameError={customLibraryFileRenameError}
                onRename={handleRenameCustomLibraryFile}
                onDelete={handleRequestCustomLibraryFileDelete}
              />
            ) : (
              <PresentationDetails
                summary={presentationDestination ? selected : null}
                liveState={liveState}
                folders={folders}
                movingId={movingId}
                onMoveFolder={(folderId) => {
                  if (selected) void handleMoveFolder(selected.id, folderId);
                }}
              />
            )}
            </>}
          </div>
        </main>
      </div>

      {deleteTargetId !== null ? (
        <DeletePresentationDialog
          key={deleteTargetId}
          summary={deleteTarget}
          deleting={deletingId !== null}
          error={deleteError}
          onCancel={handleCancelDelete}
          onConfirm={() => void handleConfirmDelete()}
        />
      ) : null}

      {deleteFolderTarget ? (
        <DeleteFolderDialog
          folderName={deleteFolderTarget.name}
          deleting={deletingFolderId !== null}
          error={deleteFolderError}
          onCancel={handleCancelDeleteFolder}
          onConfirm={() => void handleConfirmDeleteFolder()}
        />
      ) : null}

      {customLibraryDeleteTargetId !== null ? (
        <CustomLibraryDeleteDialog
          record={customLibraryItems.find((record) => record.id === customLibraryDeleteTargetId) ?? null}
          deleting={deletingCustomLibraryItemId !== null}
          error={customLibraryError}
          onCancel={handleCancelCustomLibraryDelete}
          onConfirm={() => void handleConfirmCustomLibraryDelete()}
        />
      ) : null}

      {customLibraryPaletteDeleteTargetId !== null ? (
        <CustomLibraryPaletteDeleteDialog
          record={customLibraryPalettes.find((record) => record.id === customLibraryPaletteDeleteTargetId) ?? null}
          deleting={deletingCustomLibraryPaletteId !== null}
          error={customLibraryPaletteError}
          onCancel={handleCancelCustomLibraryPaletteDelete}
          onConfirm={() => void handleConfirmCustomLibraryPaletteDelete()}
        />
      ) : null}

      {customLibraryFontDeleteTargetId !== null ? (
        <CustomLibraryFontDeleteDialog
          record={customLibraryFonts.find((record) => record.id === customLibraryFontDeleteTargetId) ?? null}
          deleting={deletingCustomLibraryFontId !== null}
          error={customLibraryFontDeleteError}
          onCancel={handleCancelCustomLibraryFontDelete}
          onConfirm={() => void handleConfirmCustomLibraryFontDelete()}
        />
      ) : null}

      {customLibraryFileDeleteTargetId !== null ? (
        <DangerConfirmDialog
          title={t("customLibrary.fileDelete.title")}
          message={t("customLibrary.fileDelete.body", {
            name: customLibraryFiles.find((record) => record.id === customLibraryFileDeleteTargetId)?.file.name ?? "",
          })}
          confirmLabel={t("customLibrary.fileDetails.delete")}
          busyConfirmLabel={t("customLibrary.fileDelete.deleting")}
          cancelLabel={t("customLibrary.fileDetails.cancel")}
          busy={deletingCustomLibraryFileId !== null}
          error={customLibraryFileDeleteError}
          onCancel={handleCancelCustomLibraryFileDelete}
          onConfirm={() => void handleConfirmCustomLibraryFileDelete()}
        />
      ) : null}
    </div>
  );
}
