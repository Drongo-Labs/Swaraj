import type { AgentMandateView, MandateWorkspace } from "../api.js";
import {
  applyJsonEdit,
  applyVisualEdit,
  applyWorkspaceLoaded,
  classifyApiError,
  createInitialDraftState,
  createStarterMandate,
  discardUnsavedEdits,
  formatMandateJson,
  isDraftDirty,
  parseAndValidateMandateJson,
  revertJsonToLastValid,
  switchEditorMode,
  type EditorMode,
  type MandateDraftState,
} from "./draftModel.js";
import {
  clearLocalDraft,
  readLocalDraft,
  writeLocalDraft,
  type StorageLike,
} from "./draftStorage.js";

export type MandateTransport = {
  loadWorkspace(slug: string, signal?: AbortSignal): Promise<MandateWorkspace>;
  saveDraft(
    slug: string,
    mandate: AgentMandateView,
    expectedDraftRevision: string | null,
  ): Promise<MandateWorkspace>;
  publishDraft(
    slug: string,
    draftRevision: string,
    expectedActiveHash: string | null,
  ): Promise<MandateWorkspace>;
};

export type MandateControllerOptions = {
  storage?: StorageLike | null;
  now?: () => number;
};

export type MandateListener = (state: MandateDraftState) => void;

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "AbortError" || /aborted/i.test(err.message))
  );
}

/**
 * Framework-agnostic project-scoped mandate controller.
 * Scopes every load, save, and publish to the active project slug and discards
 * stale responses whenever the user switches projects mid-flight.
 */
export function createMandateController(
  transport: MandateTransport,
  options: MandateControllerOptions = {},
) {
  const storage = options.storage;
  const now = options.now ?? (() => Date.now());
  const listeners = new Set<MandateListener>();

  let state: MandateDraftState = createInitialDraftState("");
  let generation = 0;
  let activeAbort: AbortController | null = null;

  const emit = (next: MandateDraftState) => {
    state = next;
    for (const listener of listeners) {
      listener(state);
    }
  };

  const syncLocalDraft = (next: MandateDraftState) => {
    if (!next.slug) return;
    if (isDraftDirty(next)) {
      writeLocalDraft(
        {
          slug: next.slug,
          jsonText: next.jsonText,
          baseRevision: next.workspace?.draft?.revision ?? null,
          savedAt: now(),
        },
        storage,
      );
    } else {
      clearLocalDraft(next.slug, storage);
    }
  };

  const load = async (slug: string): Promise<void> => {
    const reqGen = ++generation;
    activeAbort?.abort();
    const abort = new AbortController();
    activeAbort = abort;

    emit(createInitialDraftState(slug));

    try {
      const workspace = await transport.loadWorkspace(slug, abort.signal);
      if (reqGen !== generation || state.slug !== slug) return;
      const recovered = readLocalDraft(slug, storage);
      const next = applyWorkspaceLoaded(state, workspace, recovered);
      emit(next);
    } catch (err) {
      if (reqGen !== generation || state.slug !== slug || isAbortError(err)) return;
      const classified = classifyApiError(err);
      const recovered = readLocalDraft(slug, storage);
      const base: MandateDraftState = {
        ...state,
        status: classified.status,
        errorMessage: classified.message,
        apiIssues: classified.issues,
        busyAction: null,
      };
      if (recovered && recovered.jsonText.trim() !== "") {
        const check = parseAndValidateMandateJson(recovered.jsonText);
        emit({
          ...base,
          jsonText: recovered.jsonText,
          lastValidMandate: check.ok ? check.wire : base.lastValidMandate,
          parsedMandate: check.ok ? check.parsed : base.parsedMandate,
          parseError: check.ok ? null : check.parseError,
          schemaIssues: check.ok ? [] : check.issues,
          recoveredDraft: recovered,
        });
        return;
      }
      emit(base);
    }
  };

  const reload = async (): Promise<void> => {
    if (!state.slug) return;
    await load(state.slug);
  };

  const updateVisual = (nextMandate: AgentMandateView) => {
    const next = applyVisualEdit(state, nextMandate);
    syncLocalDraft(next);
    emit(next);
  };

  const updateJson = (nextJsonText: string) => {
    const next = applyJsonEdit(state, nextJsonText);
    syncLocalDraft(next);
    emit(next);
  };

  const switchMode = (target: EditorMode): { switched: boolean; reason?: string } => {
    const result = switchEditorMode(state, target);
    emit(result.state);
    return result.reason === undefined
      ? { switched: result.switched }
      : { switched: result.switched, reason: result.reason };
  };

  const revertToLastValid = () => {
    const next = revertJsonToLastValid(state);
    syncLocalDraft(next);
    emit(next);
  };

  const discard = () => {
    const next = discardUnsavedEdits(state);
    if (next.slug) clearLocalDraft(next.slug, storage);
    emit(next);
  };

  const keepRecovered = () => {
    emit({ ...state, recoveredDraft: null });
  };

  const discardRecovered = () => {
    discard();
  };

  const startWithStarter = (project: {
    slug: string;
    applicationId: string;
    displayName: string;
  }) => {
    const starter = createStarterMandate(project, now());
    const next = applyVisualEdit(state, starter);
    syncLocalDraft(next);
    emit(next);
  };

  const handleConflict = async (
    action: "save" | "publish",
    slug: string,
    reqGen: number,
    message: string,
  ) => {
    let latest: MandateWorkspace | null = null;
    try {
      latest = await transport.loadWorkspace(slug);
    } catch {
      latest = null;
    }
    if (reqGen !== generation || state.slug !== slug) return;

    const latestSavedJson = latest?.draft?.mandate
      ? formatMandateJson(latest.draft.mandate)
      : state.savedJsonText;

    const next: MandateDraftState = {
      ...state,
      workspace: latest ?? state.workspace,
      savedJsonText: latestSavedJson,
      busyAction: null,
      errorMessage: message,
      conflict: {
        action,
        serverWorkspace: latest,
        detectedAt: now(),
      },
    };
    syncLocalDraft(next);
    emit(next);
  };

  const save = async (): Promise<boolean> => {
    const slug = state.slug;
    if (!slug || state.busyAction !== null) return false;

    const check = parseAndValidateMandateJson(state.jsonText);
    if (!check.ok) {
      emit({
        ...state,
        parseError: check.parseError,
        schemaIssues: check.issues,
        errorMessage: check.parseError
          ? `Cannot save invalid JSON: ${check.parseError}`
          : "Fix schema validation issues before saving.",
      });
      return false;
    }

    const reqGen = generation;
    const expectedDraftRevision = state.workspace?.draft?.revision ?? null;
    emit({ ...state, busyAction: "save", errorMessage: null, apiIssues: [] });

    try {
      const updated = await transport.saveDraft(slug, check.wire, expectedDraftRevision);
      if (reqGen !== generation || state.slug !== slug) return false;
      clearLocalDraft(slug, storage);
      const next = applyWorkspaceLoaded({ ...state, conflict: null }, updated, null);
      emit(next);
      return true;
    } catch (err) {
      if (reqGen !== generation || state.slug !== slug) return false;
      const classified = classifyApiError(err);
      if (classified.isConflict) {
        await handleConflict("save", slug, reqGen, classified.message);
        return false;
      }
      emit({
        ...state,
        status: classified.status === "offline" ? "offline" : state.status,
        busyAction: null,
        errorMessage: classified.message,
        apiIssues: classified.issues,
      });
      return false;
    }
  };

  /**
   * Accept an Asura proposal: save it through the existing draft path using the
   * revision the proposal was generated against — never the workspace's current
   * revision — so a stale proposal cannot overwrite a newer draft. On 409 the
   * controller reloads the latest workspace state and raises the conflict flow;
   * the caller must drop the proposal either way.
   */
  const acceptProposal = async (
    wire: AgentMandateView,
    proposalRevision: string | null,
  ): Promise<boolean> => {
    const slug = state.slug;
    if (!slug || state.busyAction !== null) return false;

    const reqGen = generation;
    emit({ ...state, busyAction: "save", errorMessage: null, apiIssues: [] });

    try {
      const updated = await transport.saveDraft(slug, wire, proposalRevision);
      if (reqGen !== generation || state.slug !== slug) return false;
      clearLocalDraft(slug, storage);
      const next = applyWorkspaceLoaded({ ...state, conflict: null }, updated, null);
      emit(next);
      return true;
    } catch (err) {
      if (reqGen !== generation || state.slug !== slug) return false;
      const classified = classifyApiError(err);
      if (classified.isConflict) {
        await handleConflict(
          "save",
          slug,
          reqGen,
          "The draft changed while the proposal was open. Draft again from the latest version.",
        );
        return false;
      }
      emit({
        ...state,
        status: classified.status === "offline" ? "offline" : state.status,
        busyAction: null,
        errorMessage: classified.message,
        apiIssues: classified.issues,
      });
      return false;
    }
  };

  const publish = async (): Promise<boolean> => {
    const slug = state.slug;
    if (!slug || state.busyAction !== null) return false;

    if (isDraftDirty(state)) {
      emit({
        ...state,
        errorMessage: "Save your draft changes before publishing to the gateway.",
      });
      return false;
    }

    const draftRevision = state.workspace?.draft?.revision;
    if (!draftRevision) {
      emit({
        ...state,
        errorMessage: "Save a draft before publishing to the gateway.",
      });
      return false;
    }

    const reqGen = generation;
    const expectedActiveHash = state.workspace?.active?.policyHash ?? null;
    emit({ ...state, busyAction: "publish", errorMessage: null, apiIssues: [] });

    try {
      const updated = await transport.publishDraft(slug, draftRevision, expectedActiveHash);
      if (reqGen !== generation || state.slug !== slug) return false;
      clearLocalDraft(slug, storage);
      const next = applyWorkspaceLoaded({ ...state, conflict: null }, updated, null);
      emit(next);
      return true;
    } catch (err) {
      if (reqGen !== generation || state.slug !== slug) return false;
      const classified = classifyApiError(err);
      if (classified.isConflict) {
        await handleConflict("publish", slug, reqGen, classified.message);
        return false;
      }
      emit({
        ...state,
        status: classified.status === "offline" ? "offline" : state.status,
        busyAction: null,
        errorMessage: classified.message,
        apiIssues: classified.issues,
      });
      return false;
    }
  };

  const acceptServerAfterConflict = () => {
    const serverWorkspace = state.conflict?.serverWorkspace ?? state.workspace;
    if (!serverWorkspace) {
      emit({ ...state, conflict: null, errorMessage: null });
      return;
    }
    clearLocalDraft(state.slug, storage);
    emit(applyWorkspaceLoaded(state, serverWorkspace, null));
  };

  const dismissConflictKeepEdits = () => {
    emit({ ...state, conflict: null, errorMessage: null });
  };

  return {
    getState: () => state,
    subscribe(listener: MandateListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      generation++;
      activeAbort?.abort();
      activeAbort = null;
      listeners.clear();
    },
    load,
    reload,
    updateVisual,
    updateJson,
    switchMode,
    revertToLastValid,
    discard,
    keepRecovered,
    discardRecovered,
    startWithStarter,
    save,
    acceptProposal,
    publish,
    acceptServerAfterConflict,
    dismissConflictKeepEdits,
  };
}

export type MandateController = ReturnType<typeof createMandateController>;
