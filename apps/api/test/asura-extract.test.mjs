import assert from "node:assert/strict";
import test from "node:test";
import { parseExtraction, preflightInstruction } from "../dist/dashboard/asura-extract.js";

test("extraction contract accepts edit, clarification, and unsupported", () => {
  assert.equal(parseExtraction({
    kind: "edit",
    edit: { type: "per_payment_cap", currency: "USD", amount: "50", scope: "PAYMENT" },
  }).kind, "edit");
  assert.equal(parseExtraction({ kind: "clarification", question: "Per payment or cumulative?" }).kind, "clarification");
  assert.equal(parseExtraction({ kind: "unsupported", reason: "Cannot raise a daily budget." }).kind, "unsupported");
});

test("malformed model output fails closed as unsupported", () => {
  assert.equal(parseExtraction({ kind: "edit", edit: { type: "per_payment_cap" } }).kind, "unsupported");
  assert.equal(parseExtraction({ policy: "FORBID everything" }).kind, "unsupported");
  assert.equal(parseExtraction("draft a mandate").kind, "unsupported");
});

test("ambiguous spending instructions ask for clarification", () => {
  const result = preflightInstruction("Cap spending at $50");
  assert.equal(result.kind, "clarification");
  assert.match(result.question, /per-payment|cumulative/i);
});

test("clear per-payment USD instructions continue to extraction", () => {
  assert.equal(preflightInstruction("Cap USD payments at $50 per payment").kind, "continue");
});

test("a cumulative clarification answer fails closed", () => {
  const result = preflightInstruction("Cap spending at $50\nOwner answer: cumulative monthly budget");
  assert.equal(result.kind, "unsupported");
});
