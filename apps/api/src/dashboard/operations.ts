/** Durable dashboard activity and approval inbox. */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

export type ActivityItem = {
  id: string;
  at: number;
  applicationId: string;
  action: string;
  idempotencyKey: string;
  decision: "ALLOW" | "BLOCK" | "NEEDS_APPROVAL";
  approvalId?: string;
  intentHash?: string;
  policyHash?: string;
  violations?: Array<{ ruleId: string; reason: string }>;
  receiptId?: string;
  capabilityId?: string;
  status?: string;
  productStatus?: string;
  decisionReceipt?: Record<string, unknown>;
  proof?: Record<string, unknown>;
};

export type ApprovalRecord = {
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

export type ProjectRef = {
  slug: string;
  applicationId: string;
  displayName: string;
};

export type AuthorizeProject = (
  request: FastifyRequest,
  reply: FastifyReply,
  applicationId: string,
  access: "read" | "owner",
) => Promise<{ actorId: string } | null>;

export type ActivityListFilter = {
  decision?: ActivityItem["decision"];
  action?: string;
  proofStatus?: string;
  fromMs?: number;
  toMs?: number;
  limit?: number;
  cursor?: string;
};

export type ActivityListResult = {
  items: ActivityItem[];
  nextCursor: string | null;
};

export type ApprovalListFilter = {
  status?: ApprovalRecord["status"] | "OPEN";
  limit?: number;
};

export type OperationsStore = {
  appendActivity(item: ActivityItem): Promise<ActivityItem>;
  listActivity(applicationId: string, filter?: ActivityListFilter): Promise<ActivityListResult>;
  getActivity(applicationId: string, activityId: string): Promise<ActivityItem | null>;
  upsertApproval(record: ApprovalRecord): Promise<ApprovalRecord>;
  listApprovals(applicationId: string, filter?: ApprovalListFilter): Promise<ApprovalRecord[]>;
  getApproval(applicationId: string, approvalId: string): Promise<ApprovalRecord | null>;
  decideApproval(
    applicationId: string,
    approvalId: string,
    decision: "APPROVE" | "REJECT",
    actorId: string,
    nowMs?: number,
  ): Promise<
    | { ok: true; record: ApprovalRecord }
    | { ok: false; error: "approval_not_found" | "approval_already_decided" | "approval_expired"; status?: string }
  >;
  closeApproval(
    applicationId: string,
    approvalId: string,
    status: Exclude<ApprovalRecord["status"], "PENDING">,
    actorId: string,
    nowMs: number,
    client?: PoolClient,
  ): Promise<ApprovalRecord | null>;
  countPending(applicationId: string): Promise<number>;
};

export type OperationsDeps = {
  authorizeProject: AuthorizeProject;
  resolveProject: (slug: string) => Promise<ProjectRef | null>;
  store: OperationsStore;
  canDecide: (actorId: string, applicationId: string) => boolean;
  onApprovalDecision: (
    applicationId: string,
    approvalId: string,
    decision: "APPROVE" | "REJECT",
    actorId: string,
    reply: FastifyReply,
  ) => Promise<unknown>;
};

const DecisionSchema = z.enum(["ALLOW", "BLOCK", "NEEDS_APPROVAL"]);
const ApprovalStatusSchema = z.enum(["PENDING", "APPROVED", "REJECTED", "EXPIRED", "STALE"]);
const DecideBodySchema = z.strictObject({
  decision: z.enum(["APPROVE", "REJECT"]),
  approver: z.string().min(1).max(128).optional(),
});

function encodeCursor(at: number, id: string): string {
  return Buffer.from(JSON.stringify({ at, id }), "utf8").toString("base64url");
}

function decodeCursor(raw: string | undefined): { at: number; id: string } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as { at?: unknown; id?: unknown };
    if (typeof parsed.at !== "number" || typeof parsed.id !== "string") return null;
    return { at: parsed.at, id: parsed.id };
  } catch {
    return null;
  }
}

function rowToActivity(row: Record<string, unknown>): ActivityItem {
  const item: ActivityItem = {
    id: String(row.id),
    at: Number(row.at_ms),
    applicationId: String(row.application_id),
    action: String(row.action),
    idempotencyKey: String(row.idempotency_key),
    decision: DecisionSchema.parse(row.decision),
  };
  if (row.approval_id) item.approvalId = String(row.approval_id);
  if (row.intent_hash) item.intentHash = String(row.intent_hash);
  if (row.policy_hash) item.policyHash = String(row.policy_hash);
  if (row.receipt_id) item.receiptId = String(row.receipt_id);
  if (row.capability_id) item.capabilityId = String(row.capability_id);
  if (row.status) item.status = String(row.status);
  if (row.product_status) item.productStatus = String(row.product_status);
  if (Array.isArray(row.violations) && row.violations.length > 0) {
    item.violations = row.violations as Array<{ ruleId: string; reason: string }>;
  } else if (typeof row.violations === "string") {
    try {
      const parsed = JSON.parse(row.violations) as Array<{ ruleId: string; reason: string }>;
      if (Array.isArray(parsed) && parsed.length > 0) item.violations = parsed;
    } catch {
      /* ignore */
    }
  }
  if (row.decision_receipt && typeof row.decision_receipt === "object") {
    item.decisionReceipt = row.decision_receipt as Record<string, unknown>;
  }
  if (row.proof && typeof row.proof === "object") {
    item.proof = row.proof as Record<string, unknown>;
  }
  return item;
}

function rowToApproval(row: Record<string, unknown>): ApprovalRecord {
  const matched =
    typeof row.matched_rule_ids === "string"
      ? (JSON.parse(row.matched_rule_ids) as string[])
      : ((row.matched_rule_ids as string[]) ?? []);
  const action =
    typeof row.action === "string" ? (JSON.parse(row.action) as unknown) : row.action;
  const record: ApprovalRecord = {
    approvalId: String(row.approval_id),
    applicationId: String(row.application_id),
    status: ApprovalStatusSchema.parse(row.status),
    revision: Number(row.revision),
    action,
    mandateHash: String(row.mandate_hash),
    matchedRuleIds: matched,
    requestedAt: Number(row.requested_at_ms),
  };
  if (row.decided_by) record.decidedBy = String(row.decided_by);
  if (row.decided_at_ms != null) record.decidedAt = Number(row.decided_at_ms);
  if (row.expires_at_ms != null) record.expiresAt = Number(row.expires_at_ms);
  return record;
}

/** In-memory store for deployments without Postgres and for isolated tests. */
export function createMemoryOperationsStore(): OperationsStore {
  const activity = new Map<string, ActivityItem>();
  const approvals = new Map<string, ApprovalRecord>();
  const key = (applicationId: string, id: string) => `${applicationId}:${id}`;

  return {
    async appendActivity(item) {
      const activityKey = key(item.applicationId, item.id);
      const previous = activity.get(activityKey);
      if (previous && item.decision === "NEEDS_APPROVAL" && previous.decision !== "NEEDS_APPROVAL") return previous;
      activity.set(activityKey, { ...item });
      return item;
    },
    async listActivity(applicationId, filter = {}) {
      const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
      const cursor = decodeCursor(filter.cursor);
      let items = [...activity.values()]
        .filter((item) => item.applicationId === applicationId)
        .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
      if (filter.decision) items = items.filter((i) => i.decision === filter.decision);
      if (filter.action) items = items.filter((i) => i.action === filter.action);
      if (filter.fromMs != null) items = items.filter((i) => i.at >= filter.fromMs!);
      if (filter.toMs != null) items = items.filter((i) => i.at <= filter.toMs!);
      if (filter.proofStatus) {
        items = items.filter((i) => {
          const status = String(
            (i.proof as { status?: string } | undefined)?.status ?? i.status ?? i.productStatus ?? "",
          );
          return status.toLowerCase() === filter.proofStatus!.toLowerCase();
        });
      }
      if (cursor) {
        items = items.filter(
          (i) => i.at < cursor.at || (i.at === cursor.at && i.id < cursor.id),
        );
      }
      const page = items.slice(0, limit);
      const nextCursor =
        page.length === limit && page.length > 0
          ? encodeCursor(page[page.length - 1]!.at, page[page.length - 1]!.id)
          : null;
      return { items: page, nextCursor };
    },
    async getActivity(applicationId, activityId) {
      return activity.get(key(applicationId, activityId)) ?? null;
    },
    async upsertApproval(record) {
      const approvalKey = key(record.applicationId, record.approvalId);
      const existing = approvals.get(approvalKey);
      if (existing && existing.revision >= record.revision) return existing;
      approvals.set(approvalKey, { ...record });
      return record;
    },
    async listApprovals(applicationId, filter = {}) {
      const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
      let items = [...approvals.values()]
        .filter((a) => a.applicationId === applicationId)
        .sort((a, b) => b.requestedAt - a.requestedAt);
      if (filter.status === "OPEN" || filter.status === "PENDING") {
        items = items.filter((a) => a.status === "PENDING");
      } else if (filter.status) {
        items = items.filter((a) => a.status === filter.status);
      }
      return items.slice(0, limit);
    },
    async getApproval(applicationId, approvalId) {
      return approvals.get(key(applicationId, approvalId)) ?? null;
    },
    async decideApproval(applicationId, approvalId, decision, actorId, nowMs = Date.now()) {
      const record = approvals.get(key(applicationId, approvalId));
      if (!record) return { ok: false, error: "approval_not_found" };
      if (record.status !== "PENDING") {
        return { ok: false, error: "approval_already_decided", status: record.status };
      }
      if (decision === "APPROVE" && record.expiresAt != null && nowMs >= record.expiresAt) {
        const expired: ApprovalRecord = {
          ...record,
          status: "EXPIRED",
          revision: record.revision + 1,
          decidedBy: actorId,
          decidedAt: nowMs,
        };
        approvals.set(key(applicationId, approvalId), expired);
        return { ok: false, error: "approval_expired", status: "EXPIRED" };
      }
      const next: ApprovalRecord = {
        ...record,
        status: decision === "APPROVE" ? "APPROVED" : "REJECTED",
        revision: record.revision + 1,
        decidedBy: actorId,
        decidedAt: nowMs,
      };
      approvals.set(key(applicationId, approvalId), next);
      return { ok: true, record: next };
    },
    async closeApproval(applicationId, approvalId, status, actorId, nowMs) {
      const approvalKey = key(applicationId, approvalId);
      const record = approvals.get(approvalKey);
      if (record?.status !== "PENDING") return null;
      const next = { ...record, status, revision: record.revision + 1, decidedBy: actorId, decidedAt: nowMs };
      approvals.set(approvalKey, next);
      return next;
    },
    async countPending(applicationId) {
      return [...approvals.values()].filter(
        (a) => a.applicationId === applicationId && a.status === "PENDING",
      ).length;
    },
  };
}

export function createOperationsStore(pool: Pool | null | undefined): OperationsStore {
  if (!pool) return createMemoryOperationsStore();

  return {
    async appendActivity(item) {
      await pool.query(
        `INSERT INTO dashboard_activity (
           id, application_id, at_ms, action, idempotency_key, decision,
           approval_id, intent_hash, policy_hash, receipt_id, capability_id,
           status, product_status, violations, decision_receipt, proof, payload
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16::jsonb,$17::jsonb
         )
         ON CONFLICT (application_id, idempotency_key) DO UPDATE SET
           at_ms = EXCLUDED.at_ms,
           decision = EXCLUDED.decision,
           approval_id = EXCLUDED.approval_id,
           intent_hash = EXCLUDED.intent_hash,
           policy_hash = EXCLUDED.policy_hash,
           receipt_id = EXCLUDED.receipt_id,
           capability_id = EXCLUDED.capability_id,
           status = EXCLUDED.status,
           product_status = EXCLUDED.product_status,
           violations = EXCLUDED.violations,
           decision_receipt = EXCLUDED.decision_receipt,
           proof = EXCLUDED.proof,
           payload = EXCLUDED.payload
         WHERE EXCLUDED.decision <> 'NEEDS_APPROVAL' OR dashboard_activity.decision = 'NEEDS_APPROVAL'
         `,
        [
          item.id,
          item.applicationId,
          item.at,
          item.action,
          item.idempotencyKey,
          item.decision,
          item.approvalId ?? null,
          item.intentHash ?? null,
          item.policyHash ?? null,
          item.receiptId ?? null,
          item.capabilityId ?? null,
          item.status ?? null,
          item.productStatus ?? null,
          JSON.stringify(item.violations ?? []),
          item.decisionReceipt ? JSON.stringify(item.decisionReceipt) : null,
          item.proof ? JSON.stringify(item.proof) : null,
          JSON.stringify({}),
        ],
      );
      return item;
    },

    async listActivity(applicationId, filter = {}) {
      const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
      const cursor = decodeCursor(filter.cursor);
      const params: unknown[] = [applicationId];
      const where = ["application_id = $1"];
      if (filter.decision) {
        params.push(filter.decision);
        where.push(`decision = $${params.length}`);
      }
      if (filter.action) {
        params.push(filter.action);
        where.push(`action = $${params.length}`);
      }
      if (filter.fromMs != null) {
        params.push(filter.fromMs);
        where.push(`at_ms >= $${params.length}`);
      }
      if (filter.toMs != null) {
        params.push(filter.toMs);
        where.push(`at_ms <= $${params.length}`);
      }
      if (filter.proofStatus) {
        params.push(filter.proofStatus.toLowerCase());
        where.push(
          `lower(coalesce(proof->>'status', status, product_status, '')) = $${params.length}`,
        );
      }
      if (cursor) {
        params.push(cursor.at, cursor.id);
        where.push(
          `(at_ms < $${params.length - 1} OR (at_ms = $${params.length - 1} AND id < $${params.length}))`,
        );
      }
      params.push(limit);
      const { rows } = await pool.query(
        `SELECT * FROM dashboard_activity
         WHERE ${where.join(" AND ")}
         ORDER BY at_ms DESC, id DESC
         LIMIT $${params.length}`,
        params,
      );
      const items = rows.map((row) => rowToActivity(row as Record<string, unknown>));
      const nextCursor =
        items.length === limit && items.length > 0
          ? encodeCursor(items[items.length - 1]!.at, items[items.length - 1]!.id)
          : null;
      return { items, nextCursor };
    },

    async getActivity(applicationId, activityId) {
      const { rows } = await pool.query(
        `SELECT * FROM dashboard_activity WHERE application_id = $1 AND id = $2`,
        [applicationId, activityId],
      );
      return rows[0] ? rowToActivity(rows[0] as Record<string, unknown>) : null;
    },

    async upsertApproval(record) {
      const { rows } = await pool.query(
        `INSERT INTO dashboard_approvals (
           approval_id, application_id, status, revision, action, mandate_hash,
           matched_rule_ids, requested_at_ms, decided_by, decided_at_ms, expires_at_ms, updated_at
         ) VALUES (
           $1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9,$10,$11, now()
         )
         ON CONFLICT (application_id, approval_id) DO UPDATE SET
           status = EXCLUDED.status,
           revision = EXCLUDED.revision,
           action = EXCLUDED.action,
           mandate_hash = EXCLUDED.mandate_hash,
           matched_rule_ids = EXCLUDED.matched_rule_ids,
           requested_at_ms = EXCLUDED.requested_at_ms,
           decided_by = EXCLUDED.decided_by,
           decided_at_ms = EXCLUDED.decided_at_ms,
           expires_at_ms = EXCLUDED.expires_at_ms,
           updated_at = now()
         WHERE dashboard_approvals.revision < EXCLUDED.revision
         RETURNING *`,
        [
          record.approvalId,
          record.applicationId,
          record.status,
          record.revision,
          JSON.stringify(record.action),
          record.mandateHash,
          JSON.stringify(record.matchedRuleIds),
          record.requestedAt,
          record.decidedBy ?? null,
          record.decidedAt ?? null,
          record.expiresAt ?? null,
        ],
      );
      if (rows[0]) return rowToApproval(rows[0] as Record<string, unknown>);
      return (await this.getApproval(record.applicationId, record.approvalId))!;
    },

    async listApprovals(applicationId, filter = {}) {
      const limit = Math.min(Math.max(filter.limit ?? 50, 1), 100);
      const params: unknown[] = [applicationId];
      const where = ["application_id = $1"];
      if (filter.status === "OPEN" || filter.status === "PENDING") {
        where.push(`status = 'PENDING'`);
      } else if (filter.status) {
        params.push(filter.status);
        where.push(`status = $${params.length}`);
      }
      params.push(limit);
      const { rows } = await pool.query(
        `SELECT * FROM dashboard_approvals
         WHERE ${where.join(" AND ")}
         ORDER BY requested_at_ms DESC
         LIMIT $${params.length}`,
        params,
      );
      return rows.map((row) => rowToApproval(row as Record<string, unknown>));
    },

    async getApproval(applicationId, approvalId) {
      const { rows } = await pool.query(
        `SELECT * FROM dashboard_approvals WHERE application_id = $1 AND approval_id = $2`,
        [applicationId, approvalId],
      );
      return rows[0] ? rowToApproval(rows[0] as Record<string, unknown>) : null;
    },

    async decideApproval(applicationId, approvalId, decision, actorId, nowMs = Date.now()) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          `SELECT * FROM dashboard_approvals
           WHERE application_id = $1 AND approval_id = $2
           FOR UPDATE`,
          [applicationId, approvalId],
        );
        if (!rows[0]) {
          await client.query("ROLLBACK");
          return { ok: false, error: "approval_not_found" };
        }
        const record = rowToApproval(rows[0] as Record<string, unknown>);
        if (record.status !== "PENDING") {
          await client.query("ROLLBACK");
          return { ok: false, error: "approval_already_decided", status: record.status };
        }
        if (decision === "APPROVE" && record.expiresAt != null && nowMs >= record.expiresAt) {
          await client.query(
            `UPDATE dashboard_approvals
             SET status = 'EXPIRED', revision = revision + 1,
                 decided_by = $3, decided_at_ms = $4, updated_at = now()
             WHERE application_id = $1 AND approval_id = $2`,
            [applicationId, approvalId, actorId, nowMs],
          );
          await client.query("COMMIT");
          return { ok: false, error: "approval_expired", status: "EXPIRED" };
        }
        const nextStatus = decision === "APPROVE" ? "APPROVED" : "REJECTED";
        await client.query(
          `UPDATE dashboard_approvals
           SET status = $3, revision = revision + 1,
               decided_by = $4, decided_at_ms = $5, updated_at = now()
           WHERE application_id = $1 AND approval_id = $2`,
          [applicationId, approvalId, nextStatus, actorId, nowMs],
        );
        await client.query("COMMIT");
        return {
          ok: true,
          record: {
            ...record,
            status: nextStatus,
            revision: record.revision + 1,
            decidedBy: actorId,
            decidedAt: nowMs,
          },
        };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },

    async closeApproval(applicationId, approvalId, status, actorId, nowMs, client = undefined) {
      const { rows } = await (client ?? pool).query(
        `UPDATE dashboard_approvals SET status = $3, revision = revision + 1,
           decided_by = $4, decided_at_ms = $5, updated_at = now()
         WHERE application_id = $1 AND approval_id = $2 AND status = 'PENDING'
         RETURNING *`,
        [applicationId, approvalId, status, actorId, nowMs],
      );
      return rows[0] ? rowToApproval(rows[0] as Record<string, unknown>) : null;
    },

    async countPending(applicationId) {
      const { rows } = await pool.query(
        `SELECT count(*)::int AS n FROM dashboard_approvals
         WHERE application_id = $1 AND status = 'PENDING'`,
        [applicationId],
      );
      return Number(rows[0]?.n ?? 0);
    },
  };
}

/**
 * Fixture / interim authorizer until Person 2 wires server-side owner sessions.
 * `read` accepts any Bearer; `owner` requires the approver/owner token when set.
 */
export function createBearerAuthorizeProject(options: {
  agentToken: string;
  ownerToken?: string;
}): AuthorizeProject {
  const owner = options.ownerToken?.trim() || options.agentToken;
  return async (request, reply, _applicationId, access) => {
    const header = request.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) {
      await reply.code(401).send({ error: "unauthorized" });
      return null;
    }
    const token = header.slice("Bearer ".length).trim();
    if (!token) {
      await reply.code(401).send({ error: "unauthorized" });
      return null;
    }
    if (access === "owner" && token !== owner) {
      await reply.code(403).send({ error: "forbidden" });
      return null;
    }
    if (access === "read" && token !== options.agentToken && token !== owner) {
      await reply.code(403).send({ error: "forbidden" });
      return null;
    }
    return { actorId: access === "owner" ? "owner" : "agent" };
  };
}

export function registerOperationsRoutes(app: FastifyInstance, deps: OperationsDeps): void {
  const { authorizeProject, resolveProject, store, canDecide, onApprovalDecision } = deps;

  const withProject = async (
    request: FastifyRequest<{ Params: { slug: string } }>,
    reply: FastifyReply,
    access: "read" | "owner",
  ) => {
    const project = await resolveProject(request.params.slug);
    if (!project) {
      await reply.code(404).send({ error: "project_not_found" });
      return null;
    }
    const principal = await authorizeProject(request, reply, project.applicationId, access);
    if (!principal) return null;
    return { project, principal };
  };

  app.get<{
    Params: { slug: string };
    Querystring: Record<string, string | undefined>;
  }>("/v1/dashboard/projects/:slug/activity", async (request, reply) => {
    const ctx = await withProject(request, reply, "read");
    if (!ctx) return;
    const q = request.query;
    const result = await store.listActivity(ctx.project.applicationId, {
      ...(q.decision && DecisionSchema.safeParse(q.decision).success
        ? { decision: q.decision as ActivityItem["decision"] }
        : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.proofStatus ? { proofStatus: q.proofStatus } : {}),
      ...(q.from && Number.isFinite(Number(q.from)) ? { fromMs: Number(q.from) } : {}),
      ...(q.to && Number.isFinite(Number(q.to)) ? { toMs: Number(q.to) } : {}),
      ...(q.cursor ? { cursor: q.cursor } : {}),
      ...(q.limit && Number.isFinite(Number(q.limit)) ? { limit: Number(q.limit) } : {}),
    });
    return {
      project: ctx.project,
      items: result.items,
      nextCursor: result.nextCursor,
    };
  });

  app.get<{ Params: { slug: string; activityId: string } }>(
    "/v1/dashboard/projects/:slug/activity/:activityId",
    async (request, reply) => {
      const ctx = await withProject(request, reply, "read");
      if (!ctx) return;
      const item = await store.getActivity(ctx.project.applicationId, request.params.activityId);
      if (!item) return reply.code(404).send({ error: "activity_not_found" });
      return { project: ctx.project, item };
    },
  );

  app.get<{
    Params: { slug: string };
    Querystring: Record<string, string | undefined>;
  }>("/v1/dashboard/projects/:slug/approvals", async (request, reply) => {
    const ctx = await withProject(request, reply, "read");
    if (!ctx) return;
    const statusRaw = request.query.status;
    const status: NonNullable<ApprovalListFilter["status"]> =
      statusRaw === "OPEN" || ApprovalStatusSchema.safeParse(statusRaw).success
        ? (statusRaw as NonNullable<ApprovalListFilter["status"]>)
        : "OPEN";
    const filter: ApprovalListFilter = { status };
    if (request.query.limit && Number.isFinite(Number(request.query.limit))) {
      filter.limit = Number(request.query.limit);
    }
    const items = await store.listApprovals(ctx.project.applicationId, filter);
    const pendingCount = await store.countPending(ctx.project.applicationId);
    return { project: ctx.project, items, pendingCount, canDecide: canDecide(ctx.principal.actorId, ctx.project.applicationId) };
  });

  app.get<{ Params: { slug: string; approvalId: string } }>(
    "/v1/dashboard/projects/:slug/approvals/:approvalId",
    async (request, reply) => {
      const ctx = await withProject(request, reply, "read");
      if (!ctx) return;
      const record = await store.getApproval(ctx.project.applicationId, request.params.approvalId);
      if (!record) return reply.code(404).send({ error: "approval_not_found" });
      return { project: ctx.project, approval: record };
    },
  );

  app.post<{ Params: { slug: string; approvalId: string } }>(
    "/v1/dashboard/projects/:slug/approvals/:approvalId/decision",
    async (request, reply) => {
      const ctx = await withProject(request, reply, "owner");
      if (!ctx) return;
      const body = DecideBodySchema.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: "invalid_approval_decision" });
      return onApprovalDecision(
        ctx.project.applicationId, request.params.approvalId,
        body.data.decision, ctx.principal.actorId, reply,
      );
    },
  );
}
