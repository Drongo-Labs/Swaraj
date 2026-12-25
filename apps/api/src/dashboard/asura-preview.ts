import { atomicToDecimalString, assetDecimals, decimalToAtomicForCurrency } from "@swaraj/schemas";
import { evaluateMandate } from "@swaraj/rules";
import type { PerPaymentCapEdit } from "./asura-apply.js";

/**
 * Phase 2 behavior preview: boundary samples evaluated with the shared rule
 * engine on synthetic actions, plus an unrelated-currency replay that detects
 * unintended changes. Pure: no I/O, no LLM, no execution route.
 *
 * The preview covers mandate rule evaluation only — not signatures,
 * provenance, budget ledger, or gateway clock checks. The samples carry
 * dummy hash/signature fields solely to satisfy the action schema.
 */

export type SampleDecision = {
  decision: "ALLOW" | "BLOCK" | "NEEDS_APPROVAL" | "INVALID";
  reason: string;
  matchedRuleIds: string[];
};

export type PreviewSample = {
  label: string;
  action: "PAYMENT" | "REFUND";
  currency: string;
  amount: string;
  rawAmount: string;
  draft: SampleDecision;
  active: SampleDecision | null;
  changed: boolean;
};

const DUMMY_HASH = `0x${"ab".repeat(32)}`;
const DUMMY_SIG = `0x${"cd".repeat(65)}`;
const DUMMY_ADDR = "0x82b2cce9a52c7e56838a5c46833067f9eb006911";
const PREVIEW_WINDOW_MS = 60_000;

type WireMandate = {
  agent?: unknown;
  rules?: Array<{ predicates?: Array<{ field?: unknown; operator?: unknown; value?: unknown }> }>;
};

function decisionOf(evaluation: ReturnType<typeof evaluateMandate>): SampleDecision {
  return {
    decision: evaluation.decision === "NEEDS_APPROVAL" ? "NEEDS_APPROVAL" : evaluation.decision,
    reason: evaluation.reason,
    matchedRuleIds: evaluation.matchedRuleIds,
  };
}

function sampleDecision(mandate: unknown, actionWire: Record<string, unknown>): SampleDecision {
  return decisionOf(evaluateMandate(mandate, actionWire));
}

/** One minimal atomic unit in `decimals` terms, as a bigint-power helper on strings. */
function atomicPow10(exp: number): bigint {
  return 10n ** BigInt(exp);
}

/**
 * Boundary atomic amounts around the cap: below / at / above. Steps by one
 * cent when the currency supports it (the readable 49.99 / 50.00 / 50.01
 * walk), else by one atomic unit so sub-cent caps still get exact boundaries.
 * A zero cap has nothing below it, so `below` is undefined.
 */
export function boundaryAtomicAmounts(capAtomic: string, decimals: number): {
  below: string | null;
  at: string;
  above: string;
} {
  const cap = BigInt(capAtomic);
  const cent = decimals >= 2 ? atomicPow10(decimals - 2) : 1n;
  const step = cap >= cent ? cent : 1n;
  return {
    below: cap > 0n ? (cap - step).toString() : null,
    at: cap.toString(),
    above: (cap + step).toString(),
  };
}

function actionWire(input: {
  action: "PAYMENT" | "REFUND";
  agent: string;
  currency: string;
  atomicAmount: string;
  service: string;
  nowMs: number;
  key: string;
}): Record<string, unknown> {
  const context: Record<string, unknown> = {
    amount: input.atomicAmount,
    currency: input.currency,
    recipient: DUMMY_ADDR,
  };
  if (input.action === "REFUND") context.originalPaymentId = "pay_asura_preview";
  return {
    action: input.action,
    intentId: input.key,
    agent: input.agent,
    policyHash: DUMMY_HASH,
    timestamp: input.nowMs,
    expiry: input.nowMs + PREVIEW_WINDOW_MS,
    idempotencyKey: input.key,
    signature: DUMMY_SIG,
    resource: { service: input.service },
    context,
  };
}

/** Prefer a `resource.service` the mandate already constrains, so the sample is realistic. */
function serviceFromRules(mandate: WireMandate, fallback: string): string {
  for (const rule of mandate.rules ?? []) {
    for (const predicate of rule.predicates ?? []) {
      if (predicate.field === "resource.service" && predicate.operator === "EQ" && typeof predicate.value === "string") {
        return predicate.value;
      }
    }
  }
  return fallback;
}

/** Any other known currency, so the replay shows the cap did not leak across currencies. */
export function unrelatedCurrency(currency: string): string | null {
  for (const candidate of ["EUR", "GBP", "USD", "USDC", "USDT", "DAI", "BTC", "ETH", "NEAR"]) {
    if (candidate !== currency && assetDecimals(candidate) !== undefined) return candidate;
  }
  return null;
}

/**
 * Exact conversion for the display column, padded so the at-cap boundary is
 * unambiguous: `50` renders as `50.00` on a 6-decimal asset, while `0.000001`
 * keeps its exact digits. `rawAmount` always carries the untouched atomic value.
 */
export function formatBoundaryAmount(atomic: string, decimals: number): string {
  const decimal = atomicToDecimalString(atomic, decimals);
  if (decimals < 2) return decimal;
  const [whole, fraction = ""] = decimal.split(".");
  if (fraction.length >= 2) return decimal;
  return `${whole}.${fraction.padEnd(2, "0")}`;
}

function sampleOf(input: {
  label: string;
  action: "PAYMENT" | "REFUND";
  currency: string;
  atomicAmount: string;
  decimals: number;
  draftMandate: unknown;
  activeMandate: unknown;
  agent: string;
  service: string;
  nowMs: number;
  key: string;
}): PreviewSample {
  const wire = actionWire({
    action: input.action,
    agent: input.agent,
    currency: input.currency,
    atomicAmount: input.atomicAmount,
    service: input.service,
    nowMs: input.nowMs,
    key: input.key,
  });
  const draft = sampleDecision(input.draftMandate, wire);
  const active = input.activeMandate === null ? null : sampleDecision(input.activeMandate, wire);
  const changed = active === null || draft.decision !== active.decision || draft.reason !== active.reason;
  return {
    label: input.label,
    action: input.action,
    currency: input.currency,
    amount: formatBoundaryAmount(input.atomicAmount, input.decimals),
    rawAmount: input.atomicAmount,
    draft,
    active,
    changed,
  };
}

/**
 * Build the preview for a valid per-payment cap edit. Returns one below/at/above
 * triple per action in scope plus one unrelated-currency replay for the first
 * action in scope. `activeMandate` may be null (no active baseline); each sample
 * then reports `active: null` and `changed: true`.
 */
export function buildPreviewSamples(input: {
  draftMandate: unknown;
  activeMandate: unknown | null;
  edit: PerPaymentCapEdit;
  nowMs: number;
}): PreviewSample[] {
  const decimals = assetDecimals(input.edit.currency);
  if (decimals === undefined) return [];
  const capAtomic = decimalToAtomicForCurrency(input.edit.amount, input.edit.currency);

  const wireMandate = (input.draftMandate ?? {}) as WireMandate;
  const agent = typeof wireMandate.agent === "string" && wireMandate.agent !== "*"
    ? wireMandate.agent
    : "asura-preview-agent";
  const actions: Array<"PAYMENT" | "REFUND"> = input.edit.scope === "PAYMENT_AND_REFUND"
    ? ["PAYMENT", "REFUND"]
    : input.edit.scope === "REFUND" ? ["REFUND"] : ["PAYMENT"];

  const samples: PreviewSample[] = [];
  for (const action of actions) {
    const service = serviceFromRules(wireMandate, `${action.toLowerCase()}_service`);
    const boundaries = boundaryAtomicAmounts(capAtomic, decimals);
    const cases: Array<{ label: string; atomic: string | null }> = [
      { label: "below cap", atomic: boundaries.below },
      { label: "at cap", atomic: boundaries.at },
      { label: "above cap", atomic: boundaries.above },
    ];
    for (const item of cases) {
      if (item.atomic === null) continue;
      samples.push(sampleOf({
        label: item.label,
        action,
        currency: input.edit.currency,
        atomicAmount: item.atomic,
        decimals,
        draftMandate: input.draftMandate,
        activeMandate: input.activeMandate,
        agent,
        service,
        nowMs: input.nowMs,
        key: `asura_preview_${action.toLowerCase()}_${item.label.replace(/\s+/g, "_")}`,
      }));
    }
  }

  const primaryAction = actions[0]!;
  const other = unrelatedCurrency(input.edit.currency);
  if (other !== null) {
    const otherDecimals = assetDecimals(other)!;
    const otherCap = decimalToAtomicForCurrency(input.edit.amount, other);
    samples.push(sampleOf({
      label: "unrelated currency",
      action: primaryAction,
      currency: other,
      atomicAmount: otherCap,
      decimals: otherDecimals,
      draftMandate: input.draftMandate,
      activeMandate: input.activeMandate,
      agent,
      service: serviceFromRules(wireMandate, `${primaryAction.toLowerCase()}_service`),
      nowMs: input.nowMs,
      key: `asura_preview_${primaryAction.toLowerCase()}_unrelated`,
    }));
  }
  return samples;
}
