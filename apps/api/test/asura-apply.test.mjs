import assert from "node:assert/strict";
import test from "node:test";
import { applyPerPaymentCap } from "../dist/dashboard/asura-apply.js";

const mandate = (rules) => ({
  mandateId: "asura_test",
  version: 1,
  agent: "*",
  defaultEffect: "DENY",
  validFrom: 0,
  validUntil: 4_102_444_800_000,
  rules,
});

const permit = {
  ruleId: "permit_payment",
  effect: "PERMIT",
  action: "PAYMENT",
  predicates: [{ field: "context.currency", operator: "EQ", value: "USD" }],
};

const usdCap = (value, ruleId = "forbid_usd_cap") => ({
  ruleId,
  effect: "FORBID",
  action: "PAYMENT",
  predicates: [
    { field: "context.amount", operator: "GT", value },
    { field: "context.currency", operator: "EQ", value: "USD" },
  ],
});

const edit = (amount = "50") => ({
  type: "per_payment_cap",
  currency: "USD",
  amount,
  scope: "PAYMENT",
});

test("adds a new USD payment cap when none exists", () => {
  const before = mandate([permit]);
  const result = applyPerPaymentCap(before, edit());
  assert.equal(result.ok, true);
  assert.equal(result.status, "valid");
  assert.deepEqual(result.changedRuleIds.added, ["forbid_payment_over_cap"]);
  const added = result.mandate.rules.find((rule) => rule.ruleId === "forbid_payment_over_cap");
  assert.equal(added.predicates.find((p) => p.field === "context.amount").value, "50000000");
  assert.deepEqual(result.mandate.rules.find((rule) => rule.ruleId === "permit_payment"), permit);
});

test("updates exactly one matching cap and preserves the rule id", () => {
  const before = mandate([usdCap("10000000"), permit]);
  const result = applyPerPaymentCap(before, edit("50"));
  assert.equal(result.ok, true);
  assert.deepEqual(result.changedRuleIds.changed, ["forbid_usd_cap"]);
  const updated = result.mandate.rules.find((rule) => rule.ruleId === "forbid_usd_cap");
  assert.equal(updated.predicates.find((p) => p.field === "context.amount").value, "50000000");
  assert.deepEqual(result.mandate.rules.find((rule) => rule.ruleId === "permit_payment"), permit);
});

test("rejects amounts with more decimals than the asset supports", () => {
  const result = applyPerPaymentCap(mandate([permit]), edit("50.1234567"));
  assert.equal(result.ok, false);
  assert.equal(result.kind, "rejected");
});

test("returns ambiguous when more than one cap matches", () => {
  const before = mandate([
    usdCap("10000000", "forbid_a_usd"),
    usdCap("20000000", "forbid_b_usd"),
    permit,
  ]);
  const result = applyPerPaymentCap(before, edit());
  assert.equal(result.ok, false);
  assert.equal(result.kind, "ambiguous");
  assert.deepEqual(result.candidates, ["forbid_a_usd", "forbid_b_usd"]);
});

test("surfaces rule-id collisions instead of overwriting", () => {
  const before = mandate([
    {
      ruleId: "forbid_payment_over_cap",
      effect: "FORBID",
      action: "PAYMENT",
      predicates: [{ field: "context.amount", operator: "GT", value: "1" }],
    },
    permit,
  ]);
  const result = applyPerPaymentCap(before, edit());
  assert.equal(result.ok, true);
  assert.deepEqual(result.changedRuleIds.added, ["forbid_payment_over_cap_2"]);
  assert.match(result.collisionNotes[0], /forbid_payment_over_cap_2/);
});

test("boundary amounts convert exactly", () => {
  for (const [human, atomic] of [["49.99", "49990000"], ["50.00", "50000000"], ["50.01", "50010000"]]) {
    const result = applyPerPaymentCap(mandate([permit]), edit(human));
    const added = result.mandate.rules.find((rule) => rule.ruleId === "forbid_payment_over_cap");
    assert.equal(added.predicates.find((p) => p.field === "context.amount").value, atomic);
  }
});
