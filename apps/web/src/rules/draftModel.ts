import { AgentMandateSchema, type AgentMandate } from "@swaraj/schemas";
import type { AgentMandateView, MandateWorkspace } from "../api.js";

export type EditorMode = "rules" | "json";

export type FieldIssue = {
  path: string;
  message: string;
};

export type MandateLoadStatus =
  | "idle"
  | "loading"
  | "ready"
  | "empty"
  | "offline"
  | "unauthorized"
  | "forbidden"
  | "error";

export type MandateConflict = {
  action: "save" | "publish";
  serverWorkspace: MandateWorkspace | null;
  detectedAt: number;
};

export type SavedLocalDraft = {
  slug: string;
  jsonText: string;
  baseRevision: string | null;
  savedAt: number;
};

export type MandateDraftState = {
  slug: string;
  status: MandateLoadStatus;
  workspace: MandateWorkspace | null;
  mode: EditorMode;
  lastValidMandate: AgentMandateView | null;
  parsedMandate: AgentMandate | null;
  jsonText: string;
  savedJsonText: string;
  parseError: string | null;
  schemaIssues: FieldIssue[];
  apiIssues: FieldIssue[];
  errorMessage: string | null;
  conflict: MandateConflict | null;
  recoveredDraft: SavedLocalDraft | null;
  busyAction: "save" | "publish" | null;
};

export type ParseMandateResult =
  | { ok: true; wire: AgentMandateView; parsed: AgentMandate }
  | { ok: false; parseError: string | null; issues: FieldIssue[] };

export function formatMandateJson(mandate: AgentMandateView): string {
  return JSON.stringify(mandate, null, 2);
}

/**
 * Validates raw JSON text against AgentMandateSchema and returns both the
 * JSON-wire object (numeric strings preserved for visual controls & PUT) and
 * the Zod-parsed object (bigints for @swaraj/rules/browser).
 */
export function parseAndValidateMandateJson(jsonText: string): ParseMandateResult {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      parseError: err instanceof Error ? err.message : "Invalid JSON syntax",
      issues: [],
    };
  }
  const parsed = AgentMandateSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      parseError: null,
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.length > 0 ? issue.path.join(".") : "mandate",
        message: issue.message,
      })),
    };
  }
  return {
    ok: true,
    wire: raw as AgentMandateView,
    parsed: parsed.data,
  };
}

export function createInitialDraftState(slug: string): MandateDraftState {
  return {
    slug,
    status: "loading",
    workspace: null,
    mode: "rules",
    lastValidMandate: null,
    parsedMandate: null,
    jsonText: "",
    savedJsonText: "",
    parseError: null,
    schemaIssues: [],
    apiIssues: [],
    errorMessage: null,
    conflict: null,
    recoveredDraft: null,
    busyAction: null,
  };
}

export function createStarterMandate(
  project: { slug: string; applicationId: string; displayName: string },
  nowMs = Date.now(),
): AgentMandateView {
  const safeId = project.slug.replace(/[^a-zA-Z0-9_-]/g, "_") || "project";
  return {
    mandateId: `${safeId}_mandate_v1`,
    version: 1,
    agent: `${project.slug}-agent`,
    defaultEffect: "DENY",
    validFrom: nowMs - 60_000,
    validUntil: nowMs + 365 * 24 * 60 * 60 * 1000,
    rules: [],
  };
}

export function isDraftDirty(state: MandateDraftState): boolean {
  if (state.status === "loading" || state.status === "idle") return false;
  if (state.jsonText.trim() === "" && state.savedJsonText.trim() === "") return false;
  return state.jsonText !== state.savedJsonText;
}

export function applyWorkspaceLoaded(
  prev: MandateDraftState,
  workspace: MandateWorkspace,
  recoveredDraft: SavedLocalDraft | null,
): MandateDraftState {
  const serverMandate = workspace.draft?.mandate ?? null;
  const savedJsonText = serverMandate ? formatMandateJson(serverMandate) : "";

  if (!serverMandate) {
    // If there is a recovered local draft for a project that has no server draft yet, surface it.
    if (recoveredDraft && recoveredDraft.jsonText.trim() !== "") {
      const check = parseAndValidateMandateJson(recoveredDraft.jsonText);
      return {
        ...prev,
        status: "ready",
        workspace,
        mode: check.ok ? prev.mode : "json",
        lastValidMandate: check.ok ? check.wire : null,
        parsedMandate: check.ok ? check.parsed : null,
        jsonText: recoveredDraft.jsonText,
        savedJsonText: "",
        parseError: check.ok ? null : check.parseError,
        schemaIssues: check.ok ? [] : check.issues,
        apiIssues: [],
        errorMessage: null,
        conflict: null,
        recoveredDraft,
        busyAction: null,
      };
    }

    return {
      ...prev,
      status: "empty",
      workspace,
      lastValidMandate: null,
      parsedMandate: null,
      jsonText: "",
      savedJsonText: "",
      parseError: null,
      schemaIssues: [],
      apiIssues: [],
      errorMessage: null,
      conflict: null,
      recoveredDraft: null,
      busyAction: null,
    };
  }

  // Check if recovered draft actually differs from the server draft.
  const hasDistinctRecovery =
    recoveredDraft !== null &&
    recoveredDraft.jsonText.trim() !== "" &&
    recoveredDraft.jsonText !== savedJsonText;

  if (hasDistinctRecovery) {
    const serverCheck = parseAndValidateMandateJson(savedJsonText);
    const recCheck = parseAndValidateMandateJson(recoveredDraft.jsonText);
    return {
      ...prev,
      status: "ready",
      workspace,
      mode: recCheck.ok ? prev.mode : "json",
      lastValidMandate: recCheck.ok
        ? recCheck.wire
        : serverCheck.ok
          ? serverCheck.wire
          : serverMandate,
      parsedMandate: recCheck.ok
        ? recCheck.parsed
        : serverCheck.ok
          ? serverCheck.parsed
          : null,
      jsonText: recoveredDraft.jsonText,
      savedJsonText,
      parseError: recCheck.ok ? null : recCheck.parseError,
      schemaIssues: recCheck.ok ? [] : recCheck.issues,
      apiIssues: [],
      errorMessage: null,
      conflict: null,
      recoveredDraft,
      busyAction: null,
    };
  }

  const check = parseAndValidateMandateJson(savedJsonText);
  return {
    ...prev,
    status: "ready",
    workspace,
    lastValidMandate: check.ok ? check.wire : serverMandate,
    parsedMandate: check.ok ? check.parsed : null,
    jsonText: savedJsonText,
    savedJsonText,
    parseError: check.ok ? null : check.parseError,
    schemaIssues: check.ok ? [] : check.issues,
    apiIssues: [],
    errorMessage: null,
    conflict: null,
    recoveredDraft: null,
    busyAction: null,
  };
}

export function applyVisualEdit(
  state: MandateDraftState,
  nextMandate: AgentMandateView,
): MandateDraftState {
  const jsonText = formatMandateJson(nextMandate);
  const check = parseAndValidateMandateJson(jsonText);
  return {
    ...state,
    status: state.status === "empty" ? "ready" : state.status,
    lastValidMandate: nextMandate,
    parsedMandate: check.ok ? check.parsed : state.parsedMandate,
    jsonText,
    parseError: check.ok ? null : check.parseError,
    schemaIssues: check.ok ? [] : check.issues,
    apiIssues: [],
    errorMessage: null,
  };
}

export function applyJsonEdit(
  state: MandateDraftState,
  nextJsonText: string,
): MandateDraftState {
  const check = parseAndValidateMandateJson(nextJsonText);
  if (check.ok) {
    return {
      ...state,
      status: state.status === "empty" ? "ready" : state.status,
      lastValidMandate: check.wire,
      parsedMandate: check.parsed,
      jsonText: nextJsonText,
      parseError: null,
      schemaIssues: [],
      apiIssues: [],
      errorMessage: null,
    };
  }
  return {
    ...state,
    status: state.status === "empty" ? "ready" : state.status,
    jsonText: nextJsonText,
    parseError: check.parseError,
    schemaIssues: check.issues,
    apiIssues: [],
  };
}

export function switchEditorMode(
  state: MandateDraftState,
  target: EditorMode,
): { state: MandateDraftState; switched: boolean; reason?: string } {
  if (state.mode === target) {
    return { state, switched: true };
  }
  if (target === "json") {
    const jsonText =
      state.jsonText !== ""
        ? state.jsonText
        : state.lastValidMandate
          ? formatMandateJson(state.lastValidMandate)
          : "";
    return {
      state: { ...state, mode: "json", jsonText },
      switched: true,
    };
  }

  // Switching JSON -> Rules requires valid JSON & schema compliance.
  if (state.jsonText.trim() === "" && state.lastValidMandate === null) {
    return {
      state: { ...state, mode: "rules" },
      switched: true,
    };
  }
  const check = parseAndValidateMandateJson(state.jsonText);
  if (!check.ok) {
    return {
      state: {
        ...state,
        parseError: check.parseError,
        schemaIssues: check.issues,
      },
      switched: false,
      reason: check.parseError
        ? `Fix JSON syntax before switching to Rules: ${check.parseError}`
        : `Fix ${check.issues.length} schema validation issue${check.issues.length === 1 ? "" : "s"} before switching to Rules.`,
    };
  }

  return {
    state: {
      ...state,
      mode: "rules",
      lastValidMandate: check.wire,
      parsedMandate: check.parsed,
      parseError: null,
      schemaIssues: [],
    },
    switched: true,
  };
}

export function revertJsonToLastValid(state: MandateDraftState): MandateDraftState {
  if (!state.lastValidMandate) return state;
  const jsonText = formatMandateJson(state.lastValidMandate);
  const check = parseAndValidateMandateJson(jsonText);
  return {
    ...state,
    jsonText,
    parsedMandate: check.ok ? check.parsed : state.parsedMandate,
    parseError: null,
    schemaIssues: [],
    apiIssues: [],
    errorMessage: null,
  };
}

export function discardUnsavedEdits(state: MandateDraftState): MandateDraftState {
  if (!state.workspace) {
    return {
      ...state,
      jsonText: state.savedJsonText,
      parseError: null,
      schemaIssues: [],
      apiIssues: [],
      conflict: null,
      recoveredDraft: null,
      errorMessage: null,
    };
  }
  return applyWorkspaceLoaded(
    { ...state, mode: state.mode },
    state.workspace,
    null,
  );
}

export type ClassifiedApiError = {
  status: MandateLoadStatus;
  message: string;
  issues: FieldIssue[];
  isConflict: boolean;
};

type HttpErrorLike = Error & { status: number; detail?: unknown };

function isHttpError(err: unknown): err is HttpErrorLike {
  return (
    err instanceof Error &&
    "status" in err &&
    typeof (err as { status: unknown }).status === "number"
  );
}

export function classifyApiError(err: unknown): ClassifiedApiError {
  if (isHttpError(err)) {
    const detail = err.detail as
      | { error?: string; message?: string; issues?: Array<{ path?: unknown; message?: unknown }> }
      | null;

    if (err.status === 401) {
      return {
        status: "unauthorized",
        message: "Sign in to view or edit this project's mandate.",
        issues: [],
        isConflict: false,
      };
    }
    if (err.status === 403) {
      return {
        status: "forbidden",
        message: "Your account does not have permission for this project action.",
        issues: [],
        isConflict: false,
      };
    }
    if (err.status === 409) {
      return {
        status: "ready",
        message:
          "The mandate changed on the server while you were editing or reviewing. Latest server state has been reloaded; your local edits were preserved.",
        issues: [],
        isConflict: true,
      };
    }
    if (err.status === 400) {
      const issues: FieldIssue[] = Array.isArray(detail?.issues)
        ? detail.issues.map((issue) => ({
            path: Array.isArray(issue.path)
              ? issue.path.join(".")
              : String(issue.path ?? "mandate"),
            message: String(issue.message ?? "Invalid value"),
          }))
        : [];
      return {
        status: "ready",
        message:
          issues.length > 0
            ? `Mandate validation failed with ${issues.length} issue${issues.length === 1 ? "" : "s"}.`
            : detail?.message ?? detail?.error ?? "Mandate validation failed (400).",
        issues,
        isConflict: false,
      };
    }
    if (err.status === 404) {
      return {
        status: "error",
        message: "Project mandate endpoint was not found (404).",
        issues: [],
        isConflict: false,
      };
    }
    return {
      status: "error",
      message: detail?.message ?? detail?.error ?? err.message,
      issues: [],
      isConflict: false,
    };
  }

  if (err instanceof TypeError || (err instanceof Error && /fetch|network|offline/i.test(err.message))) {
    return {
      status: "offline",
      message: "API is unreachable. Your local edits are kept safe until the connection returns.",
      issues: [],
      isConflict: false,
    };
  }

  return {
    status: "error",
    message: err instanceof Error ? err.message : "Unexpected error loading mandate.",
    issues: [],
    isConflict: false,
  };
}

export function describeSaveTarget(workspace: MandateWorkspace): {
  actionLabel: string;
  targetLabel: string;
  detail: string;
  affectsLocalDemoImmediately: boolean;
} {
  if (workspace.saveTarget === "LOCAL_FILE") {
    return {
      actionLabel: "Save to local file",
      targetLabel: "Local project file",
      detail:
        "Writes atomically to the local mandate file. Embedded demos (such as Zunno) read this file on their next move; the API gateway continues enforcing its active revision until you publish.",
      affectsLocalDemoImmediately: true,
    };
  }
  return {
    actionLabel: "Save draft",
    targetLabel: "Shared draft store",
    detail:
      "Saves this draft on the server without changing gateway enforcement. Publish when ready to activate it.",
    affectsLocalDemoImmediately: false,
  };
}

export function describeActiveEnforcement(workspace: MandateWorkspace): {
  kind: "NONE" | "REGISTERED" | "DERIVED";
  label: string;
  detail: string;
} {
  if (!workspace.active) {
    return {
      kind: "NONE",
      label: "No active gateway mandate",
      detail: "The API gateway has no active mandate registered for this project yet.",
    };
  }
  if (workspace.active.source === "DERIVED") {
    return {
      kind: "DERIVED",
      label: `Derived from Base policy (v${workspace.active.version})`,
      detail:
        "This active mandate is derived from the Base trading policy profile. Publishing an Agent Mandate here replaces it with an explicitly registered revision.",
    };
  }
  return {
    kind: "REGISTERED",
    label: `Active gateway revision v${workspace.active.version}`,
    detail: "Enforced by the API gateway for incoming agent actions.",
  };
}
