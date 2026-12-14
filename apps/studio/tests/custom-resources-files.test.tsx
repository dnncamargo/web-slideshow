// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PresentationSchema, type Presentation, type PresentationFileResource } from "@web-slideshow/document-schema";

import type { CustomLibraryFileRecord } from "../src/features/custom-library/custom-library-file";
import type { CustomLibraryFileRepository } from "../src/features/custom-library/custom-library-file-repository";
import type { CustomLibraryFontRepository } from "../src/features/custom-library/custom-library-font-repository";
import type { CustomLibraryPaletteRepository } from "../src/features/custom-library/custom-library-palette-repository";
import { CustomResourcesWorkspace } from "../src/features/editor/resources/custom-resources-workspace";
import { StudioI18nProvider } from "../src/features/i18n/studio-i18n-context";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const paletteRepository: CustomLibraryPaletteRepository = {
  savePalette: vi.fn(async () => "palette"), updatePalette: vi.fn(async () => undefined),
  listPalettes: vi.fn(async () => []), getPalette: vi.fn(async () => null), deletePalette: vi.fn(async () => undefined),
};

const fontRepository: CustomLibraryFontRepository = {
  saveFont: vi.fn(async () => "font"), updateFont: vi.fn(async () => undefined),
  listFonts: vi.fn(async () => []), getFont: vi.fn(async () => null), deleteFont: vi.fn(async () => undefined),
};

const libraryFile: CustomLibraryFileRecord = {
  id: "private-library-record",
  file: {
    name: "lesson-notes.txt",
    kind: "text",
    representation: "text",
    source: {
      assetId: "private-asset-id",
      storagePath: "private/storage/path",
      downloadUrl: "https://example.com/lesson-notes.txt",
      contentType: "text/plain",
      sizeBytes: 2048,
    },
  },
};

const legacyLibraryFontFile: CustomLibraryFileRecord = {
  id: "legacy-font-record",
  file: {
    name: "legacy-font.woff2",
    kind: "font",
    representation: "binary",
    source: {
      assetId: "legacy-font-asset",
      storagePath: "private/storage/legacy-font.woff2",
      downloadUrl: "https://example.com/legacy-font.woff2",
      contentType: "font/woff2",
      sizeBytes: 1024,
    },
  },
};

function repository(records: CustomLibraryFileRecord[] = [libraryFile]): CustomLibraryFileRepository {
  return {
    saveFile: vi.fn(async () => "new-file"),
    updateFile: vi.fn(async () => undefined),
    listFiles: vi.fn(async () => records),
    getFile: vi.fn(async () => null),
    deleteFile: vi.fn(async () => undefined),
  };
}

function presentationFiles(): PresentationFileResource[] {
  return [{
    id: "local-file-id",
    name: "local.png",
    kind: "image",
    representation: "binary",
    contentType: "image/png",
    source: { type: "url", url: "https://example.com/local.png" },
  }];
}

function makePresentation(): Presentation {
  return PresentationSchema.parse({
    schemaVersion: 1,
    id: "files-resources",
    title: "Files",
    slides: [{ id: "slide", title: "Slide", elements: [] }],
  });
}

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

function setSearchValue(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Custom Resources Files", () => {
  let root: Root | undefined;

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    root = undefined;
    document.body.innerHTML = "";
  });

  function renderWorkspace(options: {
    fileRepository?: CustomLibraryFileRepository;
    listManagedAssetLibraryFiles?: () => Promise<CustomLibraryFileRecord[]>;
    files?: PresentationFileResource[];
    onAdd?: (file: CustomLibraryFileRecord) => Promise<"added" | "unchanged" | "conflict" | "load-error">;
    onCreate?: (filename: string) => "created" | "empty" | "unsupported" | "dirty";
    onEdit?: (id: string) => void;
    onRemove?: (id: string) => void;
    textEditingDirty?: boolean;
  } = {}): HTMLDivElement {
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root?.render(<StudioI18nProvider><CustomResourcesWorkspace
      customLibraryPaletteRepository={paletteRepository}
      customLibraryFontRepository={fontRepository}
      customLibraryFileRepository={options.fileRepository ?? repository()}
      listManagedAssetLibraryFiles={options.listManagedAssetLibraryFiles}
      presentationColors={[]}
      presentationFonts={[]}
      presentationFiles={options.files}
      onAddLibraryPalette={() => ({ ok: true, addedColors: [] })}
      onAddLibraryFont={() => ({ kind: "unchanged", addedFaces: 0 })}
      onAddLibraryFile={options.onAdd}
      onCreatePresentationTextFile={options.onCreate}
      onEditPresentationFile={options.onEdit}
      textEditingDirty={options.textEditingDirty}
      onApplyElementStyle={() => ({ ok: true })}
      onAddPresentationColor={() => undefined}
      onUpdatePresentationColor={() => undefined}
      onRemovePresentationColor={() => undefined}
      onRemovePresentationFont={() => "not-found"}
      onRemovePresentationFile={options.onRemove}
      isPresentationFontInUse={() => false}
    /></StudioI18nProvider>));
    return container;
  }

  it("loads library files, exposes loading/error/retry and adds without rendering private fields", async () => {
    let rejectFirst: ((reason?: unknown) => void) | undefined;
    let resolveSecond: ((records: CustomLibraryFileRecord[]) => void) | undefined;
    const firstRequest = new Promise<CustomLibraryFileRecord[]>((_, reject) => { rejectFirst = reject; });
    const secondRequest = new Promise<CustomLibraryFileRecord[]>((resolve) => { resolveSecond = resolve; });
    const listFiles = vi.fn().mockReturnValueOnce(firstRequest).mockReturnValueOnce(secondRequest);
    const fileRepository = repository();
    fileRepository.listFiles = listFiles;
    const onAdd = vi.fn(async () => "added" as const);
    const container = renderWorkspace({ fileRepository, onAdd });

    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    expect(container.textContent).toContain("Loading files…");
    rejectFirst?.(new Error("offline"));
    await flush();
    expect(container.textContent).toContain("Could not load files.");

    const retry = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === "Retry");
    await act(async () => retry?.click());
    resolveSecond?.([libraryFile]);
    await flush();
    expect(container.textContent).toContain("lesson-notes.txt");
    expect(container.textContent).toContain("Text · 2 KB");
    expect(container.querySelector("[data-custom-resource-file] [data-managed-asset-availability]")).toBeNull();
    expect(container.textContent).not.toContain(libraryFile.id);
    expect(container.textContent).not.toContain(libraryFile.file.source.assetId);
    expect(container.textContent).not.toContain(libraryFile.file.source.storagePath);

    const add = container.querySelector<HTMLButtonElement>("[aria-label='Add lesson-notes.txt']");
    await act(async () => add?.click());
    expect(onAdd).toHaveBeenCalledWith(libraryFile);
    await flush();
    expect(container.textContent).toContain("lesson-notes.txt added to this presentation.");
  });

  it("keeps an already-added library row visible but disables only that record", async () => {
    const duplicateMetadataRecord: CustomLibraryFileRecord = {
      ...libraryFile,
      id: "different-library-record",
    };
    const container = renderWorkspace({
      fileRepository: repository([libraryFile, duplicateMetadataRecord]),
      files: [{
        id: "file-private-library-record",
        name: libraryFile.file.name,
        kind: libraryFile.file.kind,
        representation: "text",
        contentType: libraryFile.file.source.contentType,
        source: { type: "text", content: "notes" },
      }],
    });
    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();

    expect(container.textContent).toContain("lesson-notes.txt");
    expect(container.textContent).toContain("Already added");
    const addButtons = Array.from(container.querySelectorAll<HTMLButtonElement>("[aria-label='Add lesson-notes.txt']"));
    expect(addButtons).toHaveLength(2);
    expect(addButtons[0]?.disabled).toBe(true);
    expect(addButtons[1]?.disabled).toBe(false);
    expect(container.querySelectorAll("[data-custom-resource-file] [data-managed-asset-availability]")).toHaveLength(0);
  });

  it("filters legacy font records and shows the empty state when no other library files exist", async () => {
    const container = renderWorkspace({ fileRepository: repository([legacyLibraryFontFile]) });
    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();

    expect(container.querySelector("[data-custom-resource-file]")).toBeNull();
    expect(container.textContent).not.toContain("legacy-font.woff2");
    expect(container.textContent).toContain("No Library files.");
  });

  it("filters legacy font records while keeping other library files visible and addable", async () => {
    const onAdd = vi.fn(async () => "added" as const);
    const container = renderWorkspace({ fileRepository: repository([legacyLibraryFontFile, libraryFile]), onAdd });
    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();

    expect(container.textContent).toContain("lesson-notes.txt");
    expect(container.textContent).not.toContain("legacy-font.woff2");
    expect(container.querySelectorAll("[data-custom-resource-file]")).toHaveLength(1);
    expect(container.querySelector("[data-custom-resource-file] [data-managed-asset-availability]")).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Add lesson-notes.txt"]')?.click());
    expect(onAdd).toHaveBeenCalledWith(libraryFile);
  });

  it("shows physically projected files when the legacy collection is empty and keeps stable selection IDs", async () => {
    const binary: CustomLibraryFileRecord = {
      id: "123e4567-e89b-42d3-a456-426614174001",
      file: {
        name: "photo.png",
        kind: "image",
        representation: "binary",
        source: {
          assetId: "123e4567-e89b-42d3-a456-426614174001",
          storagePath: "users/owner-1/assets/123e4567-e89b-42d3-a456-426614174001.png",
          downloadUrl: "https://verified-store.public.blob.vercel-storage.com/users/owner-1/assets/123e4567-e89b-42d3-a456-426614174001.png",
          contentType: "image/png",
          sizeBytes: 1024,
        },
      },
    };
    const onAdd = vi.fn(async () => "added" as const);
    const container = renderWorkspace({
      fileRepository: repository(),
      listManagedAssetLibraryFiles: async () => [libraryFile, binary],
      onAdd,
    });
    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();

    expect(container.textContent).toContain("lesson-notes.txt");
    expect(container.textContent).toContain("photo.png");
    const textAdd = container.querySelector<HTMLButtonElement>("[aria-label='Add lesson-notes.txt']");
    const binaryAdd = container.querySelector<HTMLButtonElement>("[aria-label='Add photo.png']");
    await act(async () => textAdd?.click());
    await flush();
    await act(async () => binaryAdd?.click());
    expect(onAdd).toHaveBeenCalledWith(libraryFile);
    expect(onAdd).toHaveBeenCalledWith(binary);
  });

  it("still shows verified projected files when the legacy Firestore listing is unavailable", async () => {
    const unavailableRepository = repository();
    unavailableRepository.listFiles = vi.fn(async () => { throw new Error("Firestore unavailable"); });
    const container = renderWorkspace({
      fileRepository: unavailableRepository,
      listManagedAssetLibraryFiles: async () => [libraryFile],
    });
    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();

    expect(container.textContent).toContain("lesson-notes.txt");
    expect(container.textContent).not.toContain("Could not load files.");
  });

  it("keeps Already added behavior for a projected asset ID without changing presentation descriptors", async () => {
    const id = "123e4567-e89b-42d3-a456-426614174002";
    const projected: CustomLibraryFileRecord = {
      id,
      file: {
        name: "projected.png",
        kind: "image",
        representation: "binary",
        source: {
          assetId: id,
          storagePath: `users/owner-1/assets/${id}.png`,
          downloadUrl: `https://verified-store.public.blob.vercel-storage.com/users/owner-1/assets/${id}.png`,
          contentType: "image/png",
          sizeBytes: 20,
        },
      },
    };
    const descriptor: PresentationFileResource = {
      id: `file-${id}`,
      name: "existing.png",
      kind: "image",
      representation: "binary",
      contentType: "image/png",
      source: { type: "url", url: "https://verified-store.public.blob.vercel-storage.com/existing.png" },
    };
    const onAdd = vi.fn(async () => "added" as const);
    const container = renderWorkspace({
      fileRepository: repository([]),
      listManagedAssetLibraryFiles: async () => [projected],
      files: [descriptor],
      onAdd,
    });
    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();

    expect(container.textContent).toContain("Already added");
    expect(container.querySelector<HTMLButtonElement>("[aria-label='Add projected.png']")?.disabled).toBe(true);
    expect(onAdd).not.toHaveBeenCalled();
    expect(container.querySelector("[data-presentation-file-row]")?.textContent).toContain("existing.png");
  });

  it("uses the current managed alias in the chooser and existing presentation rows without rewriting the document", async () => {
    const id = "123e4567-e89b-42d3-a456-426614174003";
    const storagePath = `users/owner-1/assets/${id}.png`;
    const url = `https://verified-store.public.blob.vercel-storage.com/${storagePath}`;
    const renamed: CustomLibraryFileRecord = {
      id,
      file: {
        name: "Current storage alias.png",
        kind: "image",
        representation: "binary",
        source: { assetId: id, storagePath, downloadUrl: url, contentType: "image/png", sizeBytes: 20 },
      },
    };
    const descriptor: PresentationFileResource = {
      id: `file-${id}`,
      name: "Old presentation name.png",
      kind: "image",
      representation: "binary",
      contentType: "image/png",
      source: { type: "url", url },
    };
    const onAdd = vi.fn(async () => "added" as const);
    const container = renderWorkspace({
      fileRepository: repository([]),
      listManagedAssetLibraryFiles: async () => [{ ...renamed, managedAssetDisplayName: renamed.file.name }],
      files: [descriptor],
      onAdd,
    });
    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();

    expect(container.querySelector("[data-presentation-file-row] strong")?.textContent).toBe("Current storage alias.png");
    expect(container.querySelector<HTMLButtonElement>("[aria-label='Add Current storage alias.png']")).not.toBeNull();
    expect(container.querySelector<HTMLButtonElement>("[aria-label='Add Current storage alias.png']")?.disabled).toBe(true);
    expect(container.textContent).toContain("Already added");
    expect(onAdd).not.toHaveBeenCalled();
    expect(descriptor.name).toBe("Old presentation name.png");
  });

  it("adds a newly renamed managed file with the current alias as its initial name", async () => {
    const id = "123e4567-e89b-42d3-a456-426614174004";
    const storagePath = `users/owner-1/assets/${id}.png`;
    const url = `https://verified-store.public.blob.vercel-storage.com/${storagePath}`;
    const renamed: CustomLibraryFileRecord = {
      id,
      file: {
        name: "Current storage alias.png",
        kind: "image",
        representation: "binary",
        source: { assetId: id, storagePath, downloadUrl: url, contentType: "image/png", sizeBytes: 20 },
      },
    };
    const onAdd = vi.fn(async () => "added" as const);
    const container = renderWorkspace({
      fileRepository: repository([]),
      listManagedAssetLibraryFiles: async () => [{ ...renamed, managedAssetDisplayName: renamed.file.name }],
      files: [],
      onAdd,
    });
    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();
    await act(async () => container.querySelector<HTMLButtonElement>("[aria-label='Add Current storage alias.png']")?.click());
    expect(onAdd).toHaveBeenCalledWith(renamed);
  });

  it("searches the displayed managed alias, restores results on clear, and resets when reopened", async () => {
    const id = "123e4567-e89b-42d3-a456-426614174005";
    const storagePath = `users/owner-1/assets/${id}.txt`;
    const url = `https://verified-store.public.blob.vercel-storage.com/${storagePath}`;
    const oldRecord: CustomLibraryFileRecord = {
      id,
      file: {
        name: "original-notes.txt",
        kind: "text",
        representation: "text",
        source: { assetId: id, storagePath, downloadUrl: url, contentType: "text/plain", sizeBytes: 20 },
      },
    };
    const aliasRecord: CustomLibraryFileRecord = {
      ...oldRecord,
      file: { ...oldRecord.file, name: "Quarterly Report.txt" },
    };
    const otherId = "123e4567-e89b-42d3-a456-426614174006";
    const otherPath = `users/owner-1/assets/${otherId}.csv`;
    const otherRecord: CustomLibraryFileRecord = {
      id: otherId,
      file: {
        name: "Meeting agenda.csv",
        kind: "structured-data",
        representation: "text",
        source: {
          assetId: otherId,
          storagePath: otherPath,
          downloadUrl: `https://verified-store.public.blob.vercel-storage.com/${otherPath}`,
          contentType: "text/csv",
          sizeBytes: 40,
        },
      },
    };
    const localFile: PresentationFileResource = {
      id: `file-${id}`,
      name: "local-preserved-name.txt",
      kind: "text",
      representation: "text",
      contentType: "text/plain",
      source: { type: "text", content: "local copy" },
    };
    const fileRepository = repository([oldRecord]);
    const listManagedAssetLibraryFiles = async () => [
      { ...aliasRecord, managedAssetDisplayName: aliasRecord.file.name },
      otherRecord,
    ];
    const container = renderWorkspace({
      fileRepository,
      listManagedAssetLibraryFiles,
      files: [localFile],
    });
    await flush();
    expect(container.querySelector("input[type='search'][aria-label='Search Custom Library files']")).toBeNull();

    const openFonts = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add font");
    await act(async () => openFonts?.click());
    const fontSearch = container.querySelector<HTMLInputElement>("input[type='search'][aria-label='Search Custom Library fonts']");
    expect(fontSearch).not.toBeNull();
    await act(async () => { if (fontSearch) setSearchValue(fontSearch, "independent font query"); });

    const open = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => open?.click());
    await flush();
    const search = container.querySelector<HTMLInputElement>("input[type='search'][aria-label='Search Custom Library files']");
    const close = search?.previousElementSibling as HTMLButtonElement | null | undefined;
    expect(search?.placeholder).toBe("Search files…");
    expect(close?.textContent).toBe("Close");
    expect(close?.nextElementSibling).toBe(search);
    expect(fontSearch?.value).toBe("independent font query");
    expect(search?.value).toBe("");
    expect(container.querySelectorAll("[data-custom-resource-file]")).toHaveLength(2);

    await act(async () => { if (search) setSearchValue(search, "rEpOrT"); });
    expect(container.querySelectorAll("[data-custom-resource-file]")).toHaveLength(1);
    expect(container.querySelector("[data-custom-resource-file] strong")?.textContent).toBe("Quarterly Report.txt");
    expect(container.querySelector("[data-presentation-file-row] strong")?.textContent).toBe("local-preserved-name.txt");

    await act(async () => { if (search) setSearchValue(search, "no-match"); });
    expect(container.textContent).toContain("No files match your search.");
    expect(container.textContent).not.toContain("No Library files.");
    expect(container.querySelector("[data-presentation-file-row]")).not.toBeNull();

    await act(async () => { if (search) setSearchValue(search, ""); });
    expect(container.querySelectorAll("[data-custom-resource-file]")).toHaveLength(2);
    expect(container.querySelector("[data-custom-resource-file] strong")?.textContent).toBe("Quarterly Report.txt");
    await act(async () => close?.click());
    expect(container.querySelector("input[type='search'][aria-label='Search Custom Library files']")).toBeNull();
    expect(fontSearch?.value).toBe("independent font query");
    const reopen = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === "+ Add file");
    await act(async () => reopen?.click());
    expect(container.querySelector<HTMLInputElement>("input[type='search'][aria-label='Search Custom Library files']")?.value).toBe("");
    expect(container.querySelectorAll("[data-custom-resource-file]")).toHaveLength(2);
  });

  it("renders presentation-owned files with canonical metadata and removes by local ID", async () => {
    const onRemove = vi.fn();
    const fileRepository = repository([]);
    const container = renderWorkspace({ fileRepository, files: presentationFiles(), onRemove });

    expect(container.textContent).toContain("local.png");
    expect(container.textContent).toContain("Image · image/png");
    expect(container.querySelector("[data-presentation-file-row] [data-managed-asset-availability]")).not.toBeNull();
    expect(container.textContent).not.toContain("https://example.com/local.png");
    expect(container.textContent).not.toContain("local-file-id");
    const remove = container.querySelector<HTMLButtonElement>("[aria-label='Remove local.png']");
    await act(async () => remove?.click());
    expect(onRemove).toHaveBeenCalledWith("local-file-id");
    expect(fileRepository.deleteFile).not.toHaveBeenCalled();
  });

  it("offers Edit only for textual Presentation Files", async () => {
    const onEdit = vi.fn();
    const container = renderWorkspace({
      fileRepository: repository([]),
      files: [
        {
          id: "local-text-id",
          name: "notes.txt",
          kind: "text",
          representation: "text",
          contentType: "text/plain",
          source: { type: "text", content: "notes" },
        },
        ...presentationFiles(),
      ],
      onEdit,
    });

    const edit = container.querySelector<HTMLButtonElement>("[data-presentation-file-row] [data-resource-action='edit']");
    expect(edit?.textContent).toBe("Edit");
    expect(container.querySelectorAll("[data-presentation-file-row] [data-resource-action='edit']")).toHaveLength(1);

    await act(async () => edit?.click());
    expect(onEdit).toHaveBeenCalledWith("local-text-id");
  });

  it("creates a local Presentation File through the compact form", async () => {
    const onCreate = vi.fn(() => "created" as const);
    const container = renderWorkspace({ fileRepository: repository([]), onCreate });
    const toggle = container.querySelector<HTMLButtonElement>("[data-presentation-file-create-toggle]");
    expect(toggle).not.toBeNull();
    await act(async () => toggle?.click());

    const input = container.querySelector<HTMLInputElement>("[data-presentation-file-name-input]");
    if (!input) throw new Error("Local file name input was not rendered");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, " notes.md ");
    await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
    await act(async () => container.querySelector<HTMLButtonElement>("[data-presentation-file-create]")?.click());

    expect(onCreate).toHaveBeenCalledWith(" notes.md ");
    expect(container.querySelector("[data-presentation-file-create-form]")).toBeNull();
  });

  it("keeps the local file form open and reports unsupported names", async () => {
    const onCreate = vi.fn(() => "unsupported" as const);
    const container = renderWorkspace({ fileRepository: repository([]), onCreate });
    await act(async () => container.querySelector<HTMLButtonElement>("[data-presentation-file-create-toggle]")?.click());
    const input = container.querySelector<HTMLInputElement>("[data-presentation-file-name-input]");
    if (!input) throw new Error("Local file name input was not rendered");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, "notes.exe");
    await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
    await act(async () => container.querySelector<HTMLButtonElement>("[data-presentation-file-create]")?.click());

    expect(container.textContent).toContain("Use a supported file extension.");
    expect(container.querySelector("[data-presentation-file-create-form]")).not.toBeNull();
  });

  it("reports an empty local file name without mutating the Presentation", async () => {
    const onCreate = vi.fn(() => "empty" as const);
    const container = renderWorkspace({ fileRepository: repository([]), onCreate });
    await act(async () => container.querySelector<HTMLButtonElement>("[data-presentation-file-create-toggle]")?.click());
    await act(async () => container.querySelector<HTMLButtonElement>("[data-presentation-file-create]")?.click());

    expect(onCreate).toHaveBeenCalledWith("");
    expect(container.textContent).toContain("Enter a file name.");
    expect(container.querySelector("[data-presentation-file-create-form]")).not.toBeNull();
  });

  it("disables local file creation while the active text editor is dirty", async () => {
    const container = renderWorkspace({ fileRepository: repository([]), textEditingDirty: true });
    await flush();
    expect(container.querySelector<HTMLButtonElement>("[data-presentation-file-create-toggle]")?.disabled).toBe(true);
  });
});
