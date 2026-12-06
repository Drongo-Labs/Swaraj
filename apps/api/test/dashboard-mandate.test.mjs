import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { applyMigrations, openPool } from "@swaraj/database";
import { buildApp } from "../dist/app.js";

const agentToken = "development-test-token-at-least-32-characters";
const credentials = {
  alice: "test-dashboard-owner-credential-at-least-32",
  bob: "test-dashboard-reader-credential-at-least-32",
};
const localOrigin = "http://127.0.0.1:5173";
const sharedOrigin = "https://dashboard.example.test";
const url = "/v1/dashboard/projects/zunno/mandate";
const session = "/v1/dashboard/session";
const mandate = (cap) => ({
  mandateId: "test_mandate", version: 1, agent: "*", defaultEffect: "DENY",
  validFrom: 0, validUntil: 4_102_444_800_000,
  rules: [{
    ruleId: "permit_payment", action: "PAYMENT", effect: "PERMIT",
    predicates: [{ field: "context.amount", operator: "LTE", value: String(cap) }],
  }],
});

async function fixture(t) {
  const examplesRoot = await mkdtemp(join(tmpdir(), "swaraj-dashboard-"));
  t.after(() => rm(examplesRoot, { recursive: true, force: true }));
  const applicationId = `test_${randomUUID()}`;
  const otherId = `test_${randomUUID()}`;
  const mandatePath = join(examplesRoot, "zunno.json");
  const projects = [
    { slug: "zunno", displayName: "Zunno", applicationId, mandatePath: "zunno.json" },
    { slug: "other", displayName: "Other", applicationId: otherId, mandatePath: "other.json" },
    { slug: "base", displayName: "Base", applicationId: "app_demo", mandatePath: "base.json" },
  ];
  await writeFile(join(examplesRoot, "projects.json"), JSON.stringify({ projects }));
  await writeFile(mandatePath, JSON.stringify(mandate(5)));
  return { examplesRoot, applicationId, otherId, mandatePath };
}

function fetchFrom(app, headers = {}) {
  return (method, url, payload, extra = {}) => app.inject({
    method, url, headers: { ...headers, ...extra }, ...(payload ? { payload } : {}),
  });
}

test("local browser lifecycle enforces reviewed snapshots and leaves immutable history", async (t) => {
  const data = await fixture(t);
  const app = await buildApp(agentToken, { pipelineMode: "mock", dashboardMode: "local", databaseUrl: "", examplesRoot: data.examplesRoot });
  t.after(() => app.close());
  const request = fetchFrom(app, { host: "127.0.0.1:5173", origin: localOrigin });
  const original = (await request("GET", url)).json();
  assert.equal(original.saveTarget, "LOCAL_FILE");
  assert.equal(original.active, null);
  const derived = (await request("GET", url.replace("zunno", "base"))).json();
  assert.equal(derived.active.source, "DERIVED");
  assert.equal(derived.active.policyHash, (await request("GET", url.replace("zunno", "base"))).json().active.policyHash);
  assert.equal((await request("PUT", url, { mandate: mandate(6), expectedDraftRevision: original.draft.revision }, {
    origin: "https://foreign.example.test",
  })).statusCode, 401);
  const invalid = await request("PUT", url, { mandate: {}, expectedDraftRevision: original.draft.revision });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().error, "invalid_mandate");

  await writeFile(data.mandatePath, JSON.stringify(mandate(7)));
  assert.equal((await request("POST", url + "/publish", {
    draftRevision: original.draft.revision, expectedActiveHash: null,
  })).statusCode, 409);

  const reviewed = (await request("GET", url)).json();
  const writes = await Promise.all(Array.from({ length: 24 }, (_, index) =>
    request("PUT", url, { mandate: mandate(10 + index), expectedDraftRevision: reviewed.draft.revision })));
  const saved = onlyOneWinner(writes);
  assert.deepEqual(JSON.parse(await readFile(data.mandatePath)), saved.draft.mandate);
  const publishes = await Promise.all(Array.from({ length: 24 }, () =>
    request("POST", url + "/publish", { draftRevision: saved.draft.revision, expectedActiveHash: null })));
  const live = onlyOneWinner(publishes).active;
  const agent = fetchFrom(app, { authorization: `Bearer ${agentToken}` });
  const gateway = (await agent("GET", `/v1/applications/${data.applicationId}/mandates`)).json();
  assert.deepEqual(gateway, { mandate: live.mandate, policyHash: live.policyHash });
  assert.equal((await agent("POST", `/v1/applications/${data.applicationId}/mandates`, mandate(500))).statusCode, 409);
  assert.equal((await agent("POST", `/v1/applications/${data.applicationId}/policies`, { policyId: "mandate" })).statusCode, 400);

  const secondDraft = (await request("PUT", url, { mandate: mandate(70), expectedDraftRevision: saved.draft.revision })).json();
  const second = (await request("POST", url + "/publish", {
    draftRevision: secondDraft.draft.revision, expectedActiveHash: live.policyHash,
  })).json().active;
  const restored = (await request("POST", `${url}/revisions/${live.policyHash}/restore`, { expectedActiveHash: second.policyHash })).json();
  assert.equal(restored.active.version, second.version + 1);
  assert.notEqual(restored.active.policyHash, live.policyHash);
  assert.deepEqual(restored.active.mandate.rules, live.mandate.rules);
  assert.deepEqual(restored.draft, secondDraft.draft);
  assert.deepEqual((await request("GET", `${url}/revisions/${live.policyHash}`)).json().mandate, live.mandate);
  assert.equal((await request("GET", `${url}/revisions?beforeVersion=${restored.active.version}`)).json().items.length, 2);
});

function onlyOneWinner(responses, conflict = "revision_conflict") {
  const successful = responses.filter((response) => response.statusCode === 200);
  assert.equal(successful.length, 1, responses.map((response) => [response.statusCode, response.body]).slice(0, 3).flat().join(" "));
  assert.ok(responses.every((response) => response.statusCode === 200 ||
    (response.statusCode === 409 && response.json().error === conflict)));
  return successful[0].json();
}

const databaseUrl = process.env.SWARAJ_TEST_DATABASE_URL;
test("shared sessions enforce roles and publication serializes across API instances and restarts", {
  skip: !databaseUrl && "set SWARAJ_TEST_DATABASE_URL to a disposable database",
}, async (t) => {
  const fixtureData = await fixture(t);
  const database = openPool(databaseUrl);
  await Promise.all([applyMigrations(database), applyMigrations(database)]);
  t.after(() => database.close());
  const options = {
    pipelineMode: "mock", dashboardMode: "shared", dashboardOrigin: sharedOrigin,
    dashboardAccounts: JSON.stringify([
      { actorId: "alice", credential: credentials.alice, projects: { [fixtureData.applicationId]: "owner" } },
      { actorId: "bob", credential: credentials.bob, projects: { [fixtureData.applicationId]: "read", [fixtureData.otherId]: "owner" } },
    ]),
    databaseUrl, examplesRoot: fixtureData.examplesRoot,
  };
  const instances = new Set();
  async function start() {
    const app = await buildApp(agentToken, options);
    instances.add(app);
    return app;
  }
  t.after(async () => { await Promise.all([...instances].map((app) => app.close())); });
  const first = await start();
  const second = await start();
  const open = fetchFrom(first, { origin: sharedOrigin });
  assert.equal((await open("GET", url)).statusCode, 401);
  const agent = fetchFrom(first, { authorization: `Bearer ${agentToken}`, origin: sharedOrigin });
  assert.equal((await agent("PUT", url, { mandate: mandate(8), expectedDraftRevision: null })).statusCode, 401);
  assert.equal((await agent("POST", `/v1/applications/${fixtureData.applicationId}/mandates`, mandate(8))).statusCode, 403);
  assert.equal((await agent("POST", "/v1/projects/zunno/activate")).statusCode, 403);
  assert.equal((await agent("POST", `/v1/applications/${fixtureData.applicationId}/policies`, { policyId: "policy_demo" })).statusCode, 401);

  async function login(actorId) {
    const response = await open("POST", session, { actorId, credential: credentials[actorId] });
    assert.equal(response.statusCode, 200, response.body);
    assert.match(response.headers["set-cookie"], /HttpOnly; Secure; SameSite=Strict/);
    return response.headers["set-cookie"].split(";")[0];
  }

  const alice = await login("alice");
  const bob = await login("bob");
  const request = fetchFrom(first, { cookie: alice, origin: sharedOrigin });
  const other = fetchFrom(second, { cookie: alice, origin: sharedOrigin });
  const readOnly = fetchFrom(second, { cookie: bob, origin: sharedOrigin });
  const browser = fetchFrom(first, { cookie: alice, origin: sharedOrigin, "x-swaraj-dashboard": "1" });
  assert.deepEqual((await browser("GET", "/v1/projects")).json().projects.map((item) => item.slug), ["zunno"]);
  assert.equal((await browser("GET", `/v1/applications/${fixtureData.otherId}/activity`)).statusCode, 403);
  assert.equal((await request("GET", url.replace("zunno", "other"))).statusCode, 403);
  assert.equal((await readOnly("GET", url)).statusCode, 200);
  assert.equal((await readOnly("PUT", url, { mandate: mandate(8), expectedDraftRevision: null })).statusCode, 403);
  assert.equal((await request("PUT", url, { mandate: mandate(8), expectedDraftRevision: null }, {
    origin: "https://foreign.example.test",
  })).statusCode, 401);

  const writes = await Promise.all(Array.from({ length: 48 }, (_, index) =>
    (index % 2 ? request : other)("PUT", url, { mandate: mandate(10 + index), expectedDraftRevision: null })));
  const saved = onlyOneWinner(writes);
  assert.equal(saved.saveTarget, "DRAFT_STORE");
  assert.equal(JSON.parse(await readFile(fixtureData.mandatePath)).rules[0].predicates[0].value, "5");
  const publishes = await Promise.all(Array.from({ length: 64 }, (_, index) =>
    (index % 2 ? request : other)("POST", url + "/publish", { draftRevision: saved.draft.revision, expectedActiveHash: null })));
  const live = onlyOneWinner(publishes).active;
  await first.close();
  instances.delete(first);
  await second.close();
  instances.delete(second);
  const restarted = await start();
  const afterRestart = fetchFrom(restarted, { cookie: alice, origin: sharedOrigin });
  assert.deepEqual((await afterRestart("GET", url)).json().active, live);
  const historical = (await afterRestart("GET", `${url}/revisions/${live.policyHash}`)).json();
  assert.equal(historical.publishedBy, "alice");
  assert.equal(historical.policyHash, live.policyHash);
  await assert.rejects(database.raw.query(
    "UPDATE runtime_policies SET policy_hash = 'replaced' WHERE application_id = $1 AND id = 'mandate'",
    [fixtureData.applicationId],
  ), /immutable/);
  const restore = await afterRestart("POST", `${url}/revisions/${live.policyHash}/restore`, { expectedActiveHash: live.policyHash });
  assert.equal(restore.statusCode, 200);
  const restored = restore.json();
  assert.equal(restored.active.version, live.version + 1);
  const reviewRules = {
    ...restored.draft.mandate,
    rules: [
      { ruleId: "permit_draw", effect: "PERMIT", action: "APP_ACTION", predicates: [] },
      { ruleId: "review_draw", effect: "REQUIRE_APPROVAL", action: "APP_ACTION", predicates: [] },
    ],
  };
  const reviewDraft = await afterRestart("PUT", url, {
    mandate: reviewRules, expectedDraftRevision: restored.draft.revision,
  });
  assert.equal(reviewDraft.statusCode, 200);
  const reviewLive = await afterRestart("POST", url + "/publish", {
    draftRevision: reviewDraft.json().draft.revision, expectedActiveHash: restored.active.policyHash,
  });
  assert.equal(reviewLive.statusCode, 200);

  const now = Date.now();
  const intentId = `review_${randomUUID()}`;
  const applicationPath = `/v1/applications/${fixtureData.applicationId}`;
  const agentAfterRestart = fetchFrom(restarted, { authorization: `Bearer ${agentToken}` });
  const action = {
    intentId, idempotencyKey: intentId, agent: "agent:review",
    action: "APP_ACTION", resource: { app: "zunno", target: "zunno" },
    context: { name: "draw_card", params: { onTurn: true } },
    policyHash: reviewLive.json().active.policyHash, timestamp: now, expiry: now + 60_000,
    signature: "0x" + "00".repeat(65),
  };
  const pending = await agentAfterRestart("POST", applicationPath + "/unified-actions", { action });
  assert.equal(pending.statusCode, 202, pending.body);
  const approvalId = pending.json().approvalId;
  const inbox = "/v1/dashboard/projects/zunno/approvals";
  const pendingItem = (await afterRestart("GET", inbox)).json().items[0];
  assert.equal(pendingItem.approvalId, approvalId);
  assert.equal(pendingItem.expiresAt, action.expiry);
  const anotherInstance = await start();
  const secondOwner = fetchFrom(anotherInstance, { cookie: alice, origin: sharedOrigin });
  const reader = fetchFrom(anotherInstance, { cookie: bob, origin: sharedOrigin });
  assert.equal((await reader("GET", inbox)).json().canDecide, false);
  const decisionPath = `${inbox}/${approvalId}/decision`;
  assert.equal((await reader("POST", decisionPath, { decision: "APPROVE" })).statusCode, 403);
  const decided = onlyOneWinner(await Promise.all(
    [afterRestart, secondOwner].map((client) => client("POST", decisionPath, { decision: "APPROVE", approver: "spoofed" })),
  ), "approval_already_decided");
  assert.equal(decided.approval.decidedBy, "alice");
  assert.ok(decided.receiptId);
  assert.equal((await agentAfterRestart("GET", applicationPath + "/approvals/" + approvalId)).json().status, "APPROVED");
  const activity = await afterRestart("GET", `/v1/dashboard/projects/zunno/activity?from=${now - 1000}`);
  assert.equal(activity.json().items[0].receiptId, decided.receiptId);
  assert.equal((await afterRestart("DELETE", session)).statusCode, 204);
  assert.equal((await afterRestart("GET", url)).statusCode, 401);
});
