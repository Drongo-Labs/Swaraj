import assert from "node:assert/strict";
import test from "node:test";
import {
  boundaryAtomicAmounts,
  buildPreviewSamples,
  formatBoundaryAmount,
  unrelatedCurrency,
} from "../dist/dashboard/asura-preview.js";

const nowMs = 1_800_000_000_000;

const baseMandate = {
  mandateId: "preview_test",
  version: 1,
  agent: "asura-preview-agent",
  defaultEffect: "DENY",
  validFrom: 0,
  validUntil: 4_102_444_800_000,
  rules: [
    {
      ruleId: "permit_payment",
      action: "PAYMENT",
      effect: "PERMIT",
      predicates: [{ field: "context.currency", operator: "EQ", value: "USD" }],
    },
  ],
};

const forbidCap = {
  ruleId: "forbid_payment_over_cap",
  action: "PAYMENT",
  effect: "FORBID",
  predicates: [
    { field: "context.currency", operator: "EQ", value: "USD" },
    { field: "context.amount", operator: "GT", value: "50000000" },
  ],
};

const capEdit = { type: "per_payment_cap", currency: "USD", amount: "50", scope: "PAYMENT" };

/** The mandate validator requires rule ids strictly ascending, so insert the cap first. */
function draftWithCap(extraRules = []) {
  const draft = structuredClone(baseMandate);
  draft.rules = [structuredClone(forbidCap), ...draft.rules, ...extraRules];
  return draft;
}

test("boundaryAtomicAmounts steps by a cent when the cap allows it", () => {
  assert.deepEqual(boundaryAtomicAmounts("50000000", 6), {
    below: "49990000",
    at: "50000000",
    above: "50010000",
  });
  assert.deepEqual(boundaryAtomicAmounts("5000", 2), { below: "4999", at: "5000", above: "5001" });
});

test("boundaryAtomicAmounts falls back to one atomic unit for sub-cent caps", () => {
  assert.deepEqual(boundaryAtomicAmounts("1", 6), { below: "0", at: "1", above: "2" });
  // A zero cap has nothing below it.
  assert.deepEqual(boundaryAtomicAmounts("0", 6), { below: null, at: "0", above: "1" });
});

test("unrelatedCurrency picks a different known currency", () => {
  assert.equal(unrelatedCurrency("USD"), "EUR");
  assert.notEqual(unrelatedCurrency("EUR"), "EUR");
});

test("formatBoundaryAmount pads the boundary form so the at-cap value is unambiguous", () => {
  assert.equal(formatBoundaryAmount("50000000", 6), "50.00");
  assert.equal(formatBoundaryAmount("49990000", 6), "49.99");
  assert.equal(formatBoundaryAmount("50010000", 6), "50.01");
  assert.equal(formatBoundaryAmount("1", 6), "0.000001");
  assert.equal(formatBoundaryAmount("5000", 2), "50.00");
  assert.equal(formatBoundaryAmount("123", 0), "123");
});

test("preview shows the cap boundary: below and at allow, above blocks via the forbid rule", () => {
  const draft = draftWithCap();
  const samples = buildPreviewSamples({ draftMandate: draft, activeMandate: baseMandate, edit: capEdit, nowMs });

  const byLabel = Object.fromEntries(samples.map((sample) => [sample.label, sample]));
  assert.equal(samples.length, 4, "below/at/above plus unrelated currency");

  assert.equal(byLabel["below cap"].amount, "49.99");
  assert.equal(byLabel["below cap"].draft.decision, "ALLOW");
  assert.equal(byLabel["below cap"].changed, false, "below-cap payments were already allowed");

  assert.equal(byLabel["at cap"].amount, "50.00");
  assert.equal(byLabel["at cap"].draft.decision, "ALLOW", "GT semantics: the cap itself is allowed");
  assert.equal(byLabel["at cap"].changed, false);

  assert.equal(byLabel["above cap"].amount, "50.01");
  assert.equal(byLabel["above cap"].draft.decision, "BLOCK");
  assert.equal(byLabel["above cap"].draft.reason, "FORBID_MATCH");
  assert.deepEqual(byLabel["above cap"].draft.matchedRuleIds, ["forbid_payment_over_cap"]);
  assert.equal(byLabel["above cap"].changed, true, "the new cap changes the above-cap decision");

  assert.equal(byLabel["unrelated currency"].currency, "EUR");
  assert.equal(byLabel["unrelated currency"].draft.decision, byLabel["unrelated currency"].active.decision);
  assert.equal(byLabel["unrelated currency"].changed, false, "the cap does not leak across currencies");
});

test("preview reports no active baseline as null and changed", () => {
  const samples = buildPreviewSamples({
    draftMandate: draftWithCap(),
    activeMandate: null,
    edit: capEdit,
    nowMs,
  });
  assert.ok(samples.length > 0);
  for (const sample of samples) {
    assert.equal(sample.active, null);
    assert.equal(sample.changed, true);
  }
});

test("preview uses the mandate's service predicate so the samples stay realistic", () => {
  const draft = structuredClone(baseMandate);
  draft.rules[0].predicates.push({ field: "resource.service", operator: "EQ", value: "billing" });
  draft.rules = [structuredClone(forbidCap), ...draft.rules];
  const samples = buildPreviewSamples({ draftMandate: draft, activeMandate: null, edit: capEdit, nowMs });
  const below = samples.find((sample) => sample.label === "below cap");
  assert.equal(below?.draft.decision, "ALLOW", "permit matches the constrained service");
});

test("REFUND scope previews refund actions", () => {
  const draft = structuredClone(baseMandate);
  draft.rules = [
    {
      ruleId: "forbid_refund_over_cap",
      action: "REFUND",
      effect: "FORBID",
      predicates: [
        { field: "context.currency", operator: "EQ", value: "USD" },
        { field: "context.amount", operator: "GT", value: "50000000" },
      ],
    },
    {
      ruleId: "permit_refund",
      action: "REFUND",
      effect: "PERMIT",
      predicates: [{ field: "context.currency", operator: "EQ", value: "USD" }],
    },
  ];
  const samples = buildPreviewSamples({
    draftMandate: draft,
    activeMandate: null,
    edit: { type: "per_payment_cap", currency: "USD", amount: "50", scope: "REFUND" },
    nowMs,
  });
  assert.equal(samples.length, 4);
  for (const sample of samples) assert.equal(sample.action, "REFUND");
  const above = samples.find((sample) => sample.label === "above cap");
  assert.equal(above?.draft.reason, "FORBID_MATCH");
  assert.deepEqual(above?.draft.matchedRuleIds, ["forbid_refund_over_cap"]);
});

test("PAYMENT_AND_REFUND scope previews both actions", () => {
  const draft = structuredClone(baseMandate);
  draft.rules.push({
    ruleId: "permit_refund",
    action: "REFUND",
    effect: "PERMIT",
    predicates: [{ field: "context.currency", operator: "EQ", value: "USD" }],
  });
  const samples = buildPreviewSamples({
    draftMandate: draft,
    activeMandate: null,
    edit: { type: "per_payment_cap", currency: "USD", amount: "50", scope: "PAYMENT_AND_REFUND" },
    nowMs,
  });
  assert.equal(samples.length, 7, "3 PAYMENT boundaries + 3 REFUND boundaries + 1 unrelated replay");
  assert.equal(samples.filter((sample) => sample.action === "PAYMENT").length, 4);
  assert.equal(samples.filter((sample) => sample.action === "REFUND").length, 3);
});

test("preview is empty for an unknown currency", () => {
  assert.deepEqual(buildPreviewSamples({
    draftMandate: baseMandate,
    activeMandate: null,
    edit: { type: "per_payment_cap", currency: "XYZ", amount: "50", scope: "PAYMENT" },
    nowMs,
  }), []);
});
