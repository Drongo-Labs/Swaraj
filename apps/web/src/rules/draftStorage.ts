import type { SavedLocalDraft } from "./draftModel.js";

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

const STORAGE_PREFIX = "swaraj.rules.draft.v1:";

function defaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== "undefined" && "localStorage" in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted/private contexts.
  }
  return null;
}

function keyFor(slug: string): string {
  return `${STORAGE_PREFIX}${encodeURIComponent(slug)}`;
}

export function readLocalDraft(slug: string, storage: StorageLike | null = defaultStorage()): SavedLocalDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(keyFor(slug));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLocalDraft>;
    if (
      parsed &&
      parsed.slug === slug &&
      typeof parsed.jsonText === "string" &&
      typeof parsed.savedAt === "number"
    ) {
      return {
        slug: parsed.slug,
        jsonText: parsed.jsonText,
        baseRevision: typeof parsed.baseRevision === "string" ? parsed.baseRevision : null,
        savedAt: parsed.savedAt,
      };
    }
  } catch {
    // Ignore corrupt local draft entries.
  }
  return null;
}

export function writeLocalDraft(draft: SavedLocalDraft, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(keyFor(draft.slug), JSON.stringify(draft));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function clearLocalDraft(slug: string, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(keyFor(slug));
  } catch {
    // Ignore storage errors.
  }
}
