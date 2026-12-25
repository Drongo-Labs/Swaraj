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
  issues?: { code: string; message: string; ruleId?: string }[];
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

export type AsuraSampleDecision = {
  decision: "ALLOW" | "BLOCK" | "NEEDS_APPROVAL" | "INVALID";
  reason: string;
  matchedRuleIds: string[];
};

export type AsuraPreviewSample = {
  label: string;
  action: "PAYMENT" | "REFUND";
  currency: string;
  amount: string;
  rawAmount: string;
  draft: AsuraSampleDecision;
  active: AsuraSampleDecision | null;
  changed: boolean;
};

export type AsuraProposal = {
  kind: "proposal";
  status: "valid" | "invalid";
  extraction: {
    type: "per_payment_cap";
    currency: string;
    amount: string;
    scope: "PAYMENT" | "REFUND" | "PAYMENT_AND_REFUND";
  };
  interpretation?: string;
  mandate?: AgentMandateView;
  changedRuleIds: { added: string[]; changed: string[]; removed: string[] };
  lintIssues: { code: string; message: string; ruleId?: string }[];
  issues: { path: string; message: string }[];
  collisionNotes: string[];
  samples: AsuraPreviewSample[];
  expectedDraftRevision: string | null;
};

export type AsuraDraftResponse =
  | AsuraProposal
  | { kind: "clarification"; question: string }
  | { kind: "unsupported"; reason: string }
  | {
      kind: "ambiguous";
      message: string;
      candidates: string[];
      extraction: AsuraProposal["extraction"];
      interpretation: string;
      expectedDraftRevision: string | null;
    };

export const requestAsuraDraft = (slug: string, instruction: string, expectedDraftRevision: string | null) =>
  api<AsuraDraftResponse>(`/v1/dashboard/projects/${encodeURIComponent(slug)}/asura/draft`, {
    method: "POST",
    body: JSON.stringify({ instruction, expectedDraftRevision }),
  });

/** Person 3 — dashboard operations (activity + approvals). */
export type DashboardProject = {
  slug: string;
  applicationId: string;
  displayName: string;
};

export type DashboardActivityItem = ActivityItem & {
  applicationId?: string;
  approvalId?: string;
};

export type DashboardApproval = {
  approvalId: string;
  applicationId: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "STALE";
  revision: number;
  action: unknown;
  mandateHash: string;
  matchedRuleIds: string[];
  requestedAt: number;
  decidedBy?: string;
  decidedAt?: number;
  expiresAt?: number;
};

export type ActivityListQuery = {
  decision?: "ALLOW" | "BLOCK" | "NEEDS_APPROVAL";
  action?: string;
  proofStatus?: string;
  from?: number;
  to?: number;
  cursor?: string;
  limit?: number;
};

function activityQuery(query: ActivityListQuery = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === "") continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const listDashboardActivity = (slug: string, query: ActivityListQuery = {}) =>
  api<{ project: DashboardProject; items: DashboardActivityItem[]; nextCursor: string | null }>(
    `/v1/dashboard/projects/${encodeURIComponent(slug)}/activity${activityQuery(query)}`,
  );

export const getDashboardActivity = (slug: string, activityId: string) =>
  api<{ project: DashboardProject; item: DashboardActivityItem }>(
    `/v1/dashboard/projects/${encodeURIComponent(slug)}/activity/${encodeURIComponent(activityId)}`,
  );

export const listDashboardApprovals = (slug: string, status: "OPEN" | DashboardApproval["status"] = "OPEN") =>
  api<{ project: DashboardProject; items: DashboardApproval[]; pendingCount: number; canDecide: boolean }>(
    `/v1/dashboard/projects/${encodeURIComponent(slug)}/approvals?status=${encodeURIComponent(status)}`,
  );

export const getDashboardApproval = (slug: string, approvalId: string) =>
  api<{ project: DashboardProject; approval: DashboardApproval }>(
    `/v1/dashboard/projects/${encodeURIComponent(slug)}/approvals/${encodeURIComponent(approvalId)}`,
  );

export const decideDashboardApproval = (
  slug: string,
  approvalId: string,
  body: { decision: "APPROVE" | "REJECT" },
) =>
  api<{
    approval: DashboardApproval;
    decision: "ALLOW" | "BLOCK";
    productStatus: string;
  }>(`/v1/dashboard/projects/${encodeURIComponent(slug)}/approvals/${encodeURIComponent(approvalId)}/decision`, {
    method: "POST",
    headers: asOwner,
    body: JSON.stringify(body),
  });

export type WorkspaceSection = "rules" | "history" | "activity" | "approvals" | "settings";

export const WORKSPACE_SECTIONS: WorkspaceSection[] = [
  "rules",
  "history",
  "activity",
  "approvals",
  "settings",
];

export function parseWorkspacePath(pathname: string): {
  slug: string | null;
  section: WorkspaceSection | null;
} {
  const match = pathname.match(/^\/projects\/([^/]+)(?:\/([^/]+))?\/?$/);
  if (!match) return { slug: null, section: null };
  const slug = decodeURIComponent(match[1]!);
  const sectionRaw = match[2] ? decodeURIComponent(match[2]) : "rules";
  const section = WORKSPACE_SECTIONS.includes(sectionRaw as WorkspaceSection)
    ? (sectionRaw as WorkspaceSection)
    : null;
  return { slug, section };
}
