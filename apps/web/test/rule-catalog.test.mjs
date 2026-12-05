import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith(".") &&
      specifier.endsWith(".js") &&
      context.parentURL &&
      context.parentURL.includes("/apps/web/src/")
    ) {
      const tsUrl = new URL(specifier.replace(/\.js$/, ".ts"), context.parentURL);
      if (existsSync(fileURLToPath(tsUrl))) {
        return { url: tsUrl.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  createStarterMandate,
  formatMandateJson,
  parseAndValidateMandateJson,
} = await import("../src/rules/draftModel.ts");
const {
  ACTION_SPECS,
  RULE_TEMPLATES,
  applyTemplateRules,
  atomicToDecimalString,
  decimalToAtomicString,
  filterRules,
  findTemplateCollisions,
  inferAssetUnit,
  upsertRule,
} = await import("../src/rules/schemaCatalog.ts");

describe("Phase 3: Schema catalog, exact atomic units, templates & round-trip", () => {
  it("converts decimal strings to exact atomic integer strings without float drift", () => {
    assert.deepEqual(decimalToAtomicString("7", 6), { ok: true, atomic: "7000000" });
    assert.deepEqual(decimalToAtomicString("7.5", 6), { ok: true, atomic: "7500000" });
    assert.deepEqual(decimalToAtomicString("0.000001", 6), { ok: true, atomic: "1" });
    // 18-decimal ETH value beyond JS safe integer precision
    assert.deepEqual(decimalToAtomicString("12345.678901234567890123", 18), {
      ok: true,
      atomic: "12345678901234567890123",
    });
    assert.equal(
      atomicToDecimalString("12345678901234567890123", 18),
      "12345.678901234567890123",
    );
    assert.equal(atomicToDecimalString("5000000", 6), "5");
    assert.equal(atomicToDecimalString("7500000", 6), "7.5");

    // Rejects excess decimals or negative values
    assert.equal(decimalToAtomicString("1.1234567", 6).ok, false);
    assert.equal(decimalToAtomicString("-5", 6).ok, false);
  });

  it("constructs and round-trips a rule for every supported action type through JSON", () => {
    let mandate = createStarterMandate(
      { slug: "multi", applicationId: "app_multi", displayName: "Multi" },
      1800000000000,
    );

    const sampleRules = [
      {
        ruleId: "r_spot_trade",
        effect: "PERMIT",
        action: "SPOT_TRADE",
        predicates: [
          { field: "resource.venue", operator: "EQ", value: "uniswap-v3" },
          { field: "context.assetIn", operator: "EQ", value: "USDC" },
          { field: "context.amount", operator: "LTE", value: "100000000" },
          { field: "context.slippageBps", operator: "LTE", value: 50 },
        ],
      },
      {
        ruleId: "r_payment",
        effect: "PERMIT",
        action: "PAYMENT",
        predicates: [
          { field: "resource.service", operator: "EQ", value: "zunno_wager" },
          { field: "context.currency", operator: "EQ", value: "USDC" },
          { field: "context.amount", operator: "LTE", value: "10000000" },
        ],
      },
      {
        ruleId: "r_deploy",
        effect: "REQUIRE_APPROVAL",
        action: "DEPLOY",
        predicates: [
          { field: "resource.repo", operator: "EQ", value: "drongo/swaraj" },
          { field: "context.environment", operator: "IN", values: ["staging", "production"] },
        ],
      },
      {
        ruleId: "r_delete",
        effect: "FORBID",
        action: "DELETE",
        predicates: [
          { field: "resource.service", operator: "EQ", value: "records" },
          { field: "context.hardDelete", operator: "EQ", value: true },
        ],
      },
      {
        ruleId: "r_refund",
        effect: "PERMIT",
        action: "REFUND",
        predicates: [
          { field: "resource.service", operator: "EQ", value: "billing" },
          { field: "context.currency", operator: "EQ", value: "USDC" },
          { field: "context.amount", operator: "LTE", value: "5000000" },
        ],
      },
      {
        ruleId: "r_app_action",
        effect: "PERMIT",
        action: "APP_ACTION",
        predicates: [
          { field: "resource.app", operator: "EQ", value: "zunno" },
          { field: "context.name", operator: "IN", values: ["play_card", "draw_card"] },
          { field: "context.param", name: "cardValue", operator: "LTE", value: "104" },
          { field: "context.paramString", name: "tableId", operator: "EQ", value: "table-1" },
          { field: "context.paramBool", name: "onTurn", operator: "EQ", value: true },
        ],
      },
    ];

    // Confirm we covered every action type in ACTION_SPECS
    const covered = new Set(sampleRules.map((r) => r.action));
    for (const spec of ACTION_SPECS) {
      assert.equal(covered.has(spec.action), true, `missing action ${spec.action}`);
    }

    for (const rule of sampleRules) {
      mandate = upsertRule(mandate, rule);
    }

    // Rules are strictly ascending by ruleId, and IN values are sorted ascending
    const json = formatMandateJson(mandate);
    const parsed = parseAndValidateMandateJson(json);
    assert.equal(parsed.ok, true, parsed.ok ? "" : JSON.stringify(parsed.issues));
    assert.equal(parsed.wire.rules.length, ACTION_SPECS.length);

    const deployRule = parsed.wire.rules.find((r) => r.ruleId === "r_deploy");
    assert.deepEqual(deployRule.predicates[1].values, ["production", "staging"]);

    const paymentRule = parsed.wire.rules.find((r) => r.ruleId === "r_payment");
    assert.equal(inferAssetUnit(paymentRule)?.symbol, "USDC");
  });

  it("filters rules by query, effect, and action type", () => {
    const mandate = applyTemplateRules(
      createStarterMandate({ slug: "zunno", applicationId: "app_z", displayName: "Zunno" }, 1800000000000),
      [...RULE_TEMPLATES[0].build("zunno"), ...RULE_TEMPLATES[1].build("zunno")],
      true,
    );

    assert.equal(
      filterRules(mandate.rules, { query: "cardValue", effect: "ALL", action: "ALL" }).length,
      1,
    );
    assert.equal(
      filterRules(mandate.rules, { query: "", effect: "FORBID", action: "PAYMENT" }).length,
      1,
    );
    assert.equal(
      filterRules(mandate.rules, { query: "", effect: "PERMIT", action: "APP_ACTION" }).length,
      1,
    );
  });

  it("detects template collisions and supports replace vs. keep-existing merge", () => {
    const tpl = RULE_TEMPLATES[0];
    const base = applyTemplateRules(
      createStarterMandate({ slug: "zunno", applicationId: "app_z", displayName: "Zunno" }, 1800000000000),
      tpl.build("zunno"),
      true,
    );

    // Edit cap on existing forbid rule to 10 USDC
    const editedForbid = structuredClone(
      base.rules.find((r) => r.ruleId === "forbid_wager_over_cap"),
    );
    editedForbid.predicates[1].value = "10000000";
    const modified = upsertRule(base, editedForbid, editedForbid.ruleId);

    const incoming = tpl.build("zunno");
    const collisions = findTemplateCollisions(modified, incoming);
    assert.deepEqual(collisions, ["forbid_wager_over_cap", "permit_wager_in_cap"]);

    // Keep existing leaves 10 USDC untouched
    const kept = applyTemplateRules(modified, incoming, false);
    assert.equal(
      kept.rules.find((r) => r.ruleId === "forbid_wager_over_cap").predicates[1].value,
      "10000000",
    );

    // Replace overwrites back to template's 5 USDC
    const replaced = applyTemplateRules(modified, incoming, true);
    assert.equal(
      replaced.rules.find((r) => r.ruleId === "forbid_wager_over_cap").predicates[1].value,
      "5000000",
    );
  });
});
