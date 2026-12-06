/** Person 3 — operations routes in isolation (fixture auth + memory store). */
import assert from "node:assert/strict";
import Fastify from "fastify";
import test from "node:test";
import {
  createBearerAuthorizeProject,
  createMemoryOperationsStore,
  registerOperationsRoutes,
} from "../dist/dashboard/operations.js";

const agentToken = "development-test-token-at-least-32-characters";
const ownerToken = "approver-test-token-at-least-32-characters";
const agent = { authorization: `Bearer ${agentToken}` };
const owner = { authorization: `Bearer ${ownerToken}` };

const projects = {
  zunno: { slug: "zunno", applicationId: "app_zunno", displayName: "Zunno" },
  zolo: { slug: "zolo", applicationId: "app_zolo", displayName: "Zolo" },
};

async function buildOpsApp(store = createMemoryOperationsStore()) {
  const app = Fastify();
  registerOperationsRoutes(app, {
    store,
    authorizeProject: createBearerAuthorizeProject({ agentToken, ownerToken }),
    resolveProject: async (slug) => projects[slug] ?? null,
    canDecide: (actorId) => actorId === "owner",
    onApprovalDecision: async (ownedApp, approvalId, decision, actorId, reply) => {
      const result = await store.decideApproval(ownedApp, approvalId, decision, actorId);
      if (!result.ok) return reply.code(result.error === "approval_not_found" ? 404 : 409).send(result);
      return { approval: result.record, decision: decision === "APPROVE" ? "ALLOW" : "BLOCK" };
    },
  });
  await app.ready();
  return { app, store };
}

function activity(overrides = {}) {
  return {
    id: overrides.id ?? `activity_${Math.random().toString(16).slice(2, 10)}`,
    at: overrides.at ?? Date.now(),
    applicationId: overrides.applicationId ?? "app_zunno",
    action: overrides.action ?? "PAYMENT",
    idempotencyKey: overrides.idempotencyKey ?? `idem_${Math.random().toString(16).slice(2)}`,
    decision: overrides.decision ?? "ALLOW",
    ...overrides,
  };
}

function approval(overrides = {}) {
  return {
    approvalId: overrides.approvalId ?? `appr_${Math.random().toString(16).slice(2, 10)}`,
    applicationId: overrides.applicationId ?? "app_zunno",
    status: overrides.status ?? "PENDING",
    revision: overrides.revision ?? 1,
    action: overrides.action ?? { action: "PAYMENT", context: { amount: "50" } },
    mandateHash: overrides.mandateHash ?? "0x" + "ab".repeat(32),
    matchedRuleIds: overrides.matchedRuleIds ?? ["review_large"],
    requestedAt: overrides.requestedAt ?? Date.now(),
    ...overrides,
  };
}

test("activity is project-scoped with filters and pagination", async () => {
  const { app, store } = await buildOpsApp();
  try {
    await store.appendActivity(activity({ id: "a1", at: 1000, decision: "ALLOW", action: "PAYMENT" }));
    await store.appendActivity(activity({ id: "a2", at: 2000, decision: "BLOCK", action: "PAYMENT" }));
    await store.appendActivity(activity({ id: "a3", at: 3000, decision: "ALLOW", action: "DEPLOY" }));
    await store.appendActivity(
      activity({ id: "b1", at: 4000, applicationId: "app_zolo", decision: "ALLOW" }),
    );

    const listed = await app.inject({
      method: "GET",
      url: "/v1/dashboard/projects/zunno/activity?decision=ALLOW&limit=1",
      headers: agent,
    });
    assert.equal(listed.statusCode, 200);
    const body = listed.json();
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].id, "a3");
    assert.ok(body.nextCursor);

    const page2 = await app.inject({
      method: "GET",
      url: `/v1/dashboard/projects/zunno/activity?decision=ALLOW&limit=10&cursor=${encodeURIComponent(body.nextCursor)}`,
      headers: agent,
    });
    assert.equal(page2.statusCode, 200);
    assert.deepEqual(
      page2.json().items.map((i) => i.id),
      ["a1"],
    );

    const other = await app.inject({
      method: "GET",
      url: "/v1/dashboard/projects/zolo/activity",
      headers: agent,
    });
    assert.equal(other.json().items.length, 1);
    assert.equal(other.json().items[0].id, "b1");
  } finally {
    await app.close();
  }
});

test("unauthorized and unknown project are rejected", async () => {
  const { app } = await buildOpsApp();
  try {
    const missing = await app.inject({
      method: "GET",
      url: "/v1/dashboard/projects/missing/activity",
      headers: agent,
    });
    assert.equal(missing.statusCode, 404);

    const noAuth = await app.inject({
      method: "GET",
      url: "/v1/dashboard/projects/zunno/activity",
    });
    assert.equal(noAuth.statusCode, 401);
  } finally {
    await app.close();
  }
});

test("approvals inbox: pending, expired, and already-decided across apps", async () => {
  const { app, store } = await buildOpsApp();
  try {
    const pending = approval({ approvalId: "appr_pending", status: "PENDING" });
    const expired = approval({
      approvalId: "appr_expired",
      status: "PENDING",
      expiresAt: Date.now() - 1000,
    });
    const decided = approval({ approvalId: "appr_done", status: "APPROVED", revision: 2 });
    const otherApp = approval({
      approvalId: "appr_other",
      applicationId: "app_zolo",
      status: "PENDING",
    });
    for (const row of [pending, expired, decided, otherApp]) await store.upsertApproval(row);

    const inbox = await app.inject({
      method: "GET",
      url: "/v1/dashboard/projects/zunno/approvals?status=OPEN",
      headers: agent,
    });
    assert.equal(inbox.statusCode, 200);
    const openIds = inbox.json().items.map((i) => i.approvalId).sort();
    assert.deepEqual(openIds, ["appr_expired", "appr_pending"]);
    assert.equal(inbox.json().pendingCount, 2);

    const reject = await app.inject({
      method: "POST",
      url: "/v1/dashboard/projects/zunno/approvals/appr_pending/decision",
      headers: owner,
      payload: { decision: "REJECT", approver: "alice@example.com" },
    });
    assert.equal(reject.statusCode, 200);
    assert.equal(reject.json().approval.status, "REJECTED");
    assert.equal(reject.json().approval.decidedBy, "owner");

    const agentForbidden = await app.inject({
      method: "POST",
      url: "/v1/dashboard/projects/zunno/approvals/appr_expired/decision",
      headers: agent,
      payload: { decision: "APPROVE", approver: "agent" },
    });
    assert.equal(agentForbidden.statusCode, 403);

    const expire = await app.inject({
      method: "POST",
      url: "/v1/dashboard/projects/zunno/approvals/appr_expired/decision",
      headers: owner,
      payload: { decision: "APPROVE", approver: "alice@example.com" },
    });
    assert.equal(expire.statusCode, 409);
    assert.equal(expire.json().error, "approval_expired");

    const again = await app.inject({
      method: "POST",
      url: "/v1/dashboard/projects/zunno/approvals/appr_pending/decision",
      headers: owner,
      payload: { decision: "APPROVE", approver: "alice@example.com" },
    });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().error, "approval_already_decided");

    const zolo = await app.inject({
      method: "GET",
      url: "/v1/dashboard/projects/zolo/approvals",
      headers: agent,
    });
    assert.equal(zolo.json().items.length, 1);
    assert.equal(zolo.json().items[0].approvalId, "appr_other");
  } finally {
    await app.close();
  }
});

test("decision detail returns activity and supports revision link fields", async () => {
  const { app, store } = await buildOpsApp();
  try {
    await store.appendActivity(
      activity({
        id: "activity_detail",
        decision: "BLOCK",
        policyHash: "0x" + "11".repeat(32),
        violations: [{ ruleId: "forbid_huge", reason: "over cap" }],
        receiptId: "rcpt_1",
      }),
    );
    const res = await app.inject({
      method: "GET",
      url: "/v1/dashboard/projects/zunno/activity/activity_detail",
      headers: agent,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().item.policyHash, "0x" + "11".repeat(32));
    assert.equal(res.json().item.receiptId, "rcpt_1");
  } finally {
    await app.close();
  }
});
