import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import * as browserRules from "@swaraj/rules/browser";
import * as serverRules from "@swaraj/rules";
import { AgentMandateSchema } from "@swaraj/schemas";

const distDir = fileURLToPath(new URL("../dist/", import.meta.url));

describe("@swaraj/rules/browser entrypoint", () => {
  it("exports pure evaluator, lint, and diff helpers without Node/Z3 cross-check", () => {
    for (const name of [
      "evaluateMandate",
      "evaluateParsedMandate",
      "ruleMatches",
      "predicateMatches",
      "lintMandate",
      "diffMandates",
      "ruleCanNeverMatch",
    ]) {
      assert.equal(typeof browserRules[name], "function", `missing ${name} in @swaraj/rules/browser`);
      assert.equal(typeof serverRules[name], "function", `missing ${name} in @swaraj/rules`);
    }

    assert.equal("crossCheckMandateDecision" in browserRules, false);
    assert.equal("z3MandateDecision" in browserRules, false);
    assert.equal("z3VerdictsForAction" in browserRules, false);
    assert.equal(typeof serverRules.crossCheckMandateDecision, "function");
  });

  it("compiled browser modules do not import node:* or @swaraj/smt", async () => {
    for (const file of ["browser.js", "evaluator.js", "analysis.js"]) {
      const source = await readFile(new URL(file, `file://${distDir}`), "utf8");
      assert.equal(source.includes("node:"), false, `${file} must not reference node: builtins`);
      assert.equal(source.includes("@swaraj/smt"), false, `${file} must not reference @swaraj/smt`);
      assert.equal(source.includes("crosscheck"), false, `${file} must not reference crosscheck`);
    }
  });

  it("evaluates, lints, and diffs mandates identically from the browser entrypoint", () => {
    const rawBaseMandate = {
      mandateId: "browser_test_v1",
      version: 1,
      agent: "zunno-agent",
      defaultEffect: "DENY",
      validFrom: 1789990000000,
      validUntil: 1900000000000,
      rules: [
        {
          ruleId: "forbid_wager_over_cap",
          effect: "FORBID",
          action: "PAYMENT",
          predicates: [
            { field: "resource.service", operator: "EQ", value: "zunno_wager" },
            { field: "context.amount", operator: "GT", value: "5000000" },
          ],
        },
        {
          ruleId: "permit_wager_in_cap",
          effect: "PERMIT",
          action: "PAYMENT",
          predicates: [
            { field: "resource.service", operator: "EQ", value: "zunno_wager" },
            { field: "context.amount", operator: "LTE", value: "5000000" },
            { field: "context.currency", operator: "EQ", value: "USDC" },
          ],
        },
      ],
    };

    const sevenUsdcWager = {
      intentId: "wager-7-usdc",
      agent: "zunno-agent",
      policyHash: `0x${"ab".repeat(32)}`,
      timestamp: 1800000000000,
      expiry: 1800060000000,
      idempotencyKey: "wager-7-usdc",
      signature: `0x${"cd".repeat(65)}`,
      action: "PAYMENT",
      resource: { service: "zunno_wager" },
      context: {
        amount: "7000000",
        currency: "USDC",
        recipient: "0x82b2cce9a52c7e56838a5c46833067f9eb006911",
      },
    };

    const blocked = browserRules.evaluateMandate(rawBaseMandate, sevenUsdcWager);
    assert.equal(blocked.decision, "BLOCK");
    assert.equal(blocked.reason, "FORBID_MATCH");

    const rawUpdatedMandate = {
      ...rawBaseMandate,
      rules: rawBaseMandate.rules.map((rule) => ({
        ...rule,
        predicates: rule.predicates.map((p) =>
          p.field === "context.amount" ? { ...p, value: "10000000" } : p,
        ),
      })),
    };

    const allowed = browserRules.evaluateMandate(rawUpdatedMandate, sevenUsdcWager);
    assert.equal(allowed.decision, "ALLOW");
    assert.equal(allowed.reason, "PERMIT_MATCH");

    const parsedBase = AgentMandateSchema.parse(rawBaseMandate);
    const parsedUpdated = AgentMandateSchema.parse(rawUpdatedMandate);
    assert.deepEqual(browserRules.lintMandate(parsedUpdated), []);
    const diff = browserRules.diffMandates(parsedBase, parsedUpdated);
    assert.deepEqual(diff.rulesChanged, ["forbid_wager_over_cap", "permit_wager_in_cap"]);
    assert.ok(diff.newlyAllowed.length > 0);
  });
});
