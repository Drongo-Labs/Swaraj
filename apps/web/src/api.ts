// Browser requests use the same-origin API proxy and a server-issued session.
export const APP_ID = import.meta.env.VITE_SWARAJ_APPLICATION_ID ?? "app_demo";
// The legacy Owner view still passes this while it migrates to the project shell.
export const asOwner = {};

export class ApiError extends Error {
  constructor(public readonly status: number, public readonly detail: unknown) {
    super(detail && typeof detail === "object" && "error" in detail
      ? String(detail.error)
      : `Request failed (${status})`);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("x-swaraj-dashboard", "1");
  headers.set("accept", "application/json");
  if (init?.body) headers.set("content-type", "application/json");
  const response = await fetch(path, { ...init, headers, credentials: "same-origin" });
  if (!response.ok) {
    const detail: unknown = await response.json().catch(() => null);
    throw new ApiError(response.status, detail);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export type HealthView = {
  mode: string;
  live?: boolean;
  network?: string;
  chainId?: number;
  account?: string;
  phases: {
    base?: string;
    execution?: string;
    capabilityStore?: string;
    policyStore?: string;
    proofQueue?: string;
    evidenceFinality?: string;
    zkVerify?: string;
    kurier?: string;
    sp1?: string;
    lean?: string;
    autoProve?: string;
  };
};

export type LiveStateView = {
  applicationId: string;
  account: string;
  source: string;
  snapshot: {
    balances?: Array<{ asset: string; amount: string }>;
    reservedBudget?: string;
    usedDailyTurnover?: string;
    timestamp?: number;
  };
};

export type PolicyView = {
  policyId: string;
  version: number;
  status: string;
  policyHash?: string;
  definition: Record<string, unknown>;
};

/** Phase 2 product-facing status (honest mapping of engine state). */
export type ProductStatus = "allowed" | "blocked" | "proved" | "cant_prove" | "needs_approval";

export type ActionResult =
  | {
      decision: "ALLOW";
      receiptId: string;
      status: string;
      productStatus?: ProductStatus;
      capabilityId?: string;
      intentHash?: string;
      policyHash?: string;
      proof?: { status: string; claimScope?: string; kurierUrl?: string };
      activityId?: string;
    }
  | {
      decision: "BLOCK";
      violations: Array<{ ruleId: string; reason: string }>;
      productStatus?: ProductStatus;
      intentHash?: string;
      policyHash?: string;
      decisionReceipt?: {
        status: string;
        id?: string;
        reasonCode?: string;
        violatedRuleIds?: number[];
      };
      activityId?: string;
    };

export type ActivityItem = {
  id: string;
  at: number;
  action: string;
  idempotencyKey: string;
  decision: "ALLOW" | "BLOCK" | "NEEDS_APPROVAL";
  intentHash?: string;
  policyHash?: string;
  violations?: Array<{ ruleId: string; reason: string }>;
  receiptId?: string;
  capabilityId?: string;
  status?: string;
  productStatus?: ProductStatus;
  decisionReceipt?: { id?: string; status?: string };
  proof?: { status?: string; kurierUrl?: string; transactionHash?: string };
};

/** Destination publication of a Kurier aggregation (separate from zkVerify verification). */
export type ProofDestination = {
  chainId: number;
  name?: string;
  status: string;
  transactionHash?: string;
  url?: string;
  error?: string;
};

/** Proof-job fields shared by trade and Decision Receipt views. */
export type ProofJobFields = {
  attempts?: number;
  network?: string;
  transactionHash?: string;
  statement?: string;
  aggregationId?: string;
  /** Same as zkVerifyUrl; kept for older callers. */
  kurierUrl?: string;
  zkVerifyUrl?: string;
  provider?: string;
  kurierJobId?: string;
  kurierStatus?: string;
  statusCheckedAt?: string;
  lastError?: string;
  destination?: ProofDestination;
};

export type ReceiptView = {
  receiptId: string;
  status: string;
  productStatus?: ProductStatus;
  claim?: string;
  evidenceRoot?: string;
  intentHash?: string;
  policyHash?: string;
  assumptions?: Record<string, string>;
  proof?: ProofJobFields & { status: string; reference?: string };
};

export type DecisionReceiptView = {
  id: string;
  status: string;
  violatedRuleIds: number[];
  intentHash: string;
  policyHash: string;
  decisionLogEntryHash: string;
  proof?: ProofJobFields & { status: string; claimScope?: string };
};

export function shortHash(value: string | undefined, size = 6): string {
  if (!value) return "—";
  if (value.length <= size * 2 + 4) return value;
  return `${value.slice(0, 2 + size)}…${value.slice(-size)}`;
}

export function formatAtomicUsdc(value: unknown): string {
  if (value === undefined || value === null) return "—";
  const raw = String(value);
  if (!/^\d+$/.test(raw)) return raw;
  try {
    const n = Number(BigInt(raw)) / 1e6;
    return `${n.toLocaleString("en-US", { maximumFractionDigits: 6 })} USDC`;
  } catch {
    return raw;
  }
}

export function usdcFieldToAtomic(usdc: number): string {
  if (!Number.isFinite(usdc) || usdc < 0) return "0";
  return String(Math.round(usdc * 1e6));
}

export function atomicToUsdc(atomic: unknown): number {
  const raw = String(atomic ?? "0");
  if (!/^\d+$/.test(raw)) return 0;
  return Number(BigInt(raw)) / 1e6;
}

export type ProjectRecord = {
  slug: string;
  displayName: string;
  applicationId: string;
  mandatePath: string;
  createdAt: string;
};

export type MandatePredicate = {
  field: string;
  operator: string;
  value?: string | boolean | number;
  values?: string[];
  name?: string;
};

export type MandateRule = {
  ruleId: string;
  effect: "PERMIT" | "FORBID" | "REQUIRE_APPROVAL";
  action: string;
  predicates: MandatePredicate[];
};

export type AgentMandateView = {
  mandateId: string;
  version: number;
  agent: string;
  defaultEffect: "DENY";
  validFrom: number;
  validUntil: number;
  rules: MandateRule[];
  agentSigner?: string;
  programCertifier?: string;
};

export type ProjectsListView = { projects: ProjectRecord[] };
export type ProjectMandateView = {
  project: ProjectRecord;
  mandate: AgentMandateView;
  saved: boolean;
  live: boolean;
  canWrite: boolean;
  saveTarget: MandateWorkspace["saveTarget"];
  issues?: unknown[];
};
export type ProjectActivateView = {
  project: ProjectRecord;
  mandateId: string;
  version: number;
  policyHash: string;
  ruleCount: number;
  issues?: unknown[];
};

export const listProjects = () => api<ProjectsListView>("/v1/projects");

export const createProject = (body: { displayName: string; slug?: string; applicationId?: string }) =>
  api<{ project: ProjectRecord }>("/v1/projects", { method: "POST", headers: asOwner, body: JSON.stringify(body) });

export type MandateWorkspace = {
  draft: { mandate: AgentMandateView; revision: string } | null;
  active: {
    mandate: AgentMandateView;
    version: number;
    policyHash: string;
    source: "REGISTERED" | "DERIVED";
  } | null;
  saveTarget: "LOCAL_FILE" | "DRAFT_STORE";
  canWrite: boolean;
  draftMatchesActive: boolean;
  issues?: unknown[];
};

export type MandateRevision = {
  mandate: AgentMandateView;
  version: number;
  policyHash: string;
  publishedAt: string;
  publishedBy: string | null;
};

export type HistoryPage = {
  items: MandateRevision[];
  canRestore: boolean;
  active: MandateWorkspace["active"];
  nextBeforeVersion: number | null;
};

export type DashboardSession = { actorId: string; mode: "shared" | "local" };
export const getDashboardSession = () => api<DashboardSession>("/v1/dashboard/session");
export const createDashboardSession = (actorId: string, credential: string) =>
  api<DashboardSession>("/v1/dashboard/session", {
    method: "POST", body: JSON.stringify({ actorId, credential }),
  });
export const endDashboardSession = () => api<void>("/v1/dashboard/session", { method: "DELETE" });

const mandatePath = (slug: string) => `/v1/dashboard/projects/${encodeURIComponent(slug)}/mandate`;
export const loadMandateWorkspace = (slug: string, signal?: AbortSignal) =>
  api<MandateWorkspace>(mandatePath(slug), signal ? { signal } : undefined);
export const saveMandateDraft = (slug: string, mandate: AgentMandateView, expectedDraftRevision: string | null) =>
  api<MandateWorkspace>(mandatePath(slug), {
    method: "PUT", body: JSON.stringify({ mandate, expectedDraftRevision }),
  });
export const publishMandateDraft = (slug: string, draftRevision: string, expectedActiveHash: string | null) =>
  api<MandateWorkspace>(mandatePath(slug) + "/publish", {
    method: "POST", body: JSON.stringify({ draftRevision, expectedActiveHash }),
  });
export const loadMandateHistory = (slug: string, beforeVersion?: number, signal?: AbortSignal) =>
  api<HistoryPage>(mandatePath(slug) + "/revisions" + (beforeVersion === undefined ? "" : `?beforeVersion=${beforeVersion}`),
    signal ? { signal } : undefined);
export const loadMandateRevision = (slug: string, hash: string, signal?: AbortSignal) =>
  api<MandateRevision>(mandatePath(slug) + `/revisions/${encodeURIComponent(hash)}`, signal ? { signal } : undefined);
export const restoreMandateRevision = (slug: string, hash: string, expectedActiveHash: string | null) =>
  api<MandateWorkspace>(mandatePath(slug) + `/revisions/${encodeURIComponent(hash)}/restore`, {
    method: "POST", body: JSON.stringify({ expectedActiveHash }),
  });

// Adapters for the current Projects view until the Rules panel uses the workspace contract directly.
const loadedProjects = new Map<string, ProjectRecord>();
const loadedWorkspaces = new Map<string, MandateWorkspace>();

export async function loadProjectMandate(slug: string): Promise<ProjectMandateView> {
  const [list, workspace] = await Promise.all([listProjects(), loadMandateWorkspace(slug)]);
  const project = list.projects.find((item) => item.slug === slug);
  if (!project) throw new Error("No project loaded");
  const definition: AgentMandateView = workspace.draft?.mandate ?? workspace.active?.mandate ?? {
    mandateId: slug,
    version: 1,
    agent: "*",
    defaultEffect: "DENY",
    validFrom: 0,
    validUntil: Date.now() + 365 * 24 * 60 * 60 * 1000,
    rules: [],
  };
  loadedProjects.set(slug, project);
  loadedWorkspaces.set(slug, workspace);
  return {
    project, mandate: definition, saved: !!workspace.draft, live: workspace.draftMatchesActive,
    canWrite: workspace.canWrite, saveTarget: workspace.saveTarget,
  };
}

export async function saveProjectMandate(slug: string, mandate: AgentMandateView): Promise<ProjectMandateView> {
  const project = loadedProjects.get(slug);
  const previous = loadedWorkspaces.get(slug);
  if (!project || !previous) throw new Error("Reload the mandate before saving");
  const workspace = await saveMandateDraft(slug, mandate, previous.draft?.revision ?? null);
  loadedWorkspaces.set(slug, { ...workspace, active: previous.active });
  return {
    project, mandate: workspace.draft!.mandate, saved: true, live: workspace.draftMatchesActive,
    canWrite: workspace.canWrite, saveTarget: workspace.saveTarget, issues: workspace.issues ?? [],
  };
}

export async function activateProjectMandate(slug: string): Promise<ProjectActivateView> {
  const project = loadedProjects.get(slug);
  const previous = loadedWorkspaces.get(slug);
  if (!project || !previous?.draft) throw new Error("Save the draft before publishing");
  const workspace = await publishMandateDraft(slug, previous.draft.revision, previous.active?.policyHash ?? null);
  loadedWorkspaces.set(slug, workspace);
  const active = workspace.active!;
  return {
    project, mandateId: active.mandate.mandateId, version: active.version,
    policyHash: active.policyHash, ruleCount: active.mandate.rules.length,
  };
}
