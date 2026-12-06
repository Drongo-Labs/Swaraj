import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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
  analyzeMandateForReview,
  getSimulationPresets,
  simulateDraftVsActive,
} = await import("../src/rules/simulation.ts");

const zunnoMandate = JSON.parse(
  readFileSync(
    new URL("../../../examples/zunno/mandate/zunno-mandate.json", import.meta.url),
    "utf8",
  ),
);

function setRuleAmount(mandate, ruleId, newAmount) {
  const copy = structuredClone(mandate);
  const rule = copy.rules.find((r) => r.ruleId === ruleId);
  assert.ok(rule, `expected rule ${ruleId}`);
  const amountPred = rule.predicates.find((p) => p.field === "context.amount");
  assert.ok(amountPred, `expected context.amount predicate on ${ruleId}`);
  amountPred.value = newAmount;
  return copy;
}

describe("Phase 4: Side-effect-free simulation & pre-publish review", () => {
  it("explains why both Zunno wager cap rules must change for a 7 USDC wager and shows both edits in review", () => {
    const presets = getSimulationPresets("zunno", zunnoMandate);
    // Zunno must only receive Zunno-relevant presets (no unrelated Spot Trade or Deploy presets).
    assert.equal(
      presets.some((p) => p.input.action === "SPOT_TRADE" || p.input.action === "DEPLOY"),
      false,
      "Zunno presets should not include unrelated SPOT_TRADE or DEPLOY actions",
    );
    const sevenUsdcPreset = presets.find((p) => p.id === "zunno_wager_7_usdc");
    assert.ok(sevenUsdcPreset, "expected 7 USDC Zunno wager preset");

    // 1. Baseline: blocked by FORBID_MATCH (forbid_wager_over_cap)
    const baseline = simulateDraftVsActive(zunnoMandate, zunnoMandate, sevenUsdcPreset.input);
    assert.equal(baseline.draft.decision, "BLOCK");
    assert.equal(baseline.draft.reason, "FORBID_MATCH");
    assert.deepEqual(baseline.draft.matchedRuleIds, ["forbid_wager_over_cap"]);
    assert.match(baseline.explanation, /permit_wager_near_in_cap/);

    // 2. Raising ONLY forbid_wager_over_cap from 5 -> 10 USDC still blocks via DEFAULT_DENY
    const onlyForbidRaised = setRuleAmount(zunnoMandate, "forbid_wager_over_cap", "10000000");
    const afterForbidOnly = simulateDraftVsActive(
      onlyForbidRaised,
      zunnoMandate,
      sevenUsdcPreset.input,
    );
    assert.equal(afterForbidOnly.draft.decision, "BLOCK");
    assert.equal(afterForbidOnly.draft.reason, "DEFAULT_DENY");
    assert.equal(afterForbidOnly.active?.reason, "FORBID_MATCH");
    assert.match(afterForbidOnly.explanation, /DEFAULT_DENY/);
    assert.match(afterForbidOnly.explanation, /permit_wager_near_in_cap/);
    assert.match(afterForbidOnly.explanation, /5 USDC/);

    // 3. Raising BOTH forbid_wager_over_cap and permit_wager_near_in_cap to 10 USDC allows 7 USDC
    const bothRaised = setRuleAmount(onlyForbidRaised, "permit_wager_near_in_cap", "10000000");
    const afterBoth = simulateDraftVsActive(bothRaised, zunnoMandate, sevenUsdcPreset.input);
    assert.equal(afterBoth.draft.decision, "ALLOW");
    assert.equal(afterBoth.draft.reason, "PERMIT_MATCH");
    assert.equal(afterBoth.active?.decision, "BLOCK");
    assert.equal(afterBoth.changed, true);

    // 4. Pre-publish review shows both edited rules and newly allowed examples
    const review = analyzeMandateForReview(bothRaised, zunnoMandate);
    assert.equal(review.hasActiveBaseline, true);
    assert.deepEqual(review.lintIssues, []);
    assert.ok(review.diff);
    assert.deepEqual(review.diff.rulesChanged, [
      "forbid_wager_over_cap",
      "permit_wager_near_in_cap",
    ]);
    assert.ok(review.diff.newlyAllowed.length > 0);
  });

  it("handles missing active baseline cleanly and never performs network fetch during simulation", () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = () => {
      fetchCalls++;
      throw new Error("Simulation must never call fetch");
    };
    try {
      const presets = getSimulationPresets("zunno", zunnoMandate);
      const fourUsdc = presets.find((p) => p.id === "zunno_wager_4_usdc");
      assert.ok(fourUsdc);

      const sim = simulateDraftVsActive(zunnoMandate, null, fourUsdc.input);
      assert.equal(sim.active, null);
      assert.equal(sim.draft.decision, "ALLOW");

      const review = analyzeMandateForReview(zunnoMandate, null);
      assert.equal(review.hasActiveBaseline, false);
      assert.equal(review.diff, null);
      assert.equal(fetchCalls, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
