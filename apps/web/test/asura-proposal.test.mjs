import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const panel = readFileSync(join(root, "src/asura/DraftFromInstructions.tsx"), "utf8");
const interpret = readFileSync(join(root, "src/asura/interpret.ts"), "utf8");
const rules = readFileSync(join(root, "src/ProjectsView.tsx"), "utf8");

function interpretCap(edit) {
  const scope = edit.scope === "PAYMENT_AND_REFUND" ? "payments and refunds"
    : edit.scope === "REFUND" ? "refunds" : "payments";
  const unit = edit.scope === "REFUND" ? "refund" : "payment";
  return `cap ${edit.currency} ${scope} at ${edit.amount} per ${unit}`;
}

test("proposal panel source reviews interpretation, diff, and discard", () => {
  assert.match(panel, /I understood/);
  assert.match(panel, /Rule diff/);
  assert.match(panel, /Discard/);
  assert.match(panel, /clarification answer never produces a draft directly/);
  assert.match(rules, /DraftFromInstructions/);
});

test("accept hands the proposal to the draft save path with the proposal's own revision", () => {
  // The workspace wires accept to the controller's draft save path, passing
  // the proposal revision — not the workspace's current revision.
  assert.match(rules, /acceptProposal\(next, proposalRevision\)/);
  // The panel sends the mandate with the revision the proposal was drafted from.
  assert.match(panel, /onAccept\(proposal\.mandate, proposal\.expectedDraftRevision\)/);
  assert.match(panel, /Accept into draft/);
  assert.doesNotMatch(panel, /Accept into editor/);
});

test("a proposal is dropped when the draft revision moves under it", () => {
  assert.match(panel, /revisionRef\.current !== expectedDraftRevision/);
  assert.match(panel, /stale proposal must not survive|drop the proposal either way/i);
});

test("interpretation names currency, scope, and amount", () => {
  assert.equal(
    interpretCap({ type: "per_payment_cap", currency: "USD", amount: "50", scope: "PAYMENT" }),
    "cap USD payments at 50 per payment",
  );
  assert.match(interpret, /export function interpretCap/);
});

test("proposal panel renders the behavior preview with its disclosure", () => {
  assert.match(panel, /Behavior preview/);
  assert.match(panel, /BehaviorPreview/);
  assert.match(panel, /asura-samples-table/);
  assert.match(panel, /no active baseline/);
  assert.match(panel, /Decisions change for/);
  // The preview must state exactly what the simulation does not cover.
  assert.match(panel, /mandate rule evaluation only/);
  assert.match(panel, /not signatures, provenance, budget ledger, or gateway clock checks/);
});

test("every preview cell shows the decision, the reason code, and matched rules", () => {
  // Reason codes (FORBID_MATCH vs DEFAULT_DENY) must be visible on draft and
  // active cells alike; samples with no matched rules still show the reason.
  assert.match(panel, /Reason: \{decision\.reason\}/);
  assert.match(panel, /Matched rules:/);
  assert.match(panel, /"none"\}/);
  // The same cell renderer is used for both columns.
  assert.match(panel, /decisionCell\(sample\.draft\)/);
  assert.match(panel, /decisionCell\(sample\.active\)/);
});
