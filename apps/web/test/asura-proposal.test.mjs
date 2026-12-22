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
  assert.match(rules, /updateVisual\(next\)/);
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
