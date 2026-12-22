import {
  AgentMandateSchema,
  AmountConversionError,
  decimalToAtomicForCurrency,
  normalizeAgentMandate,
  type AgentMandateJson,
} from "@swaraj/schemas";
import { lintMandate, type MandateIssue } from "@swaraj/rules";

export type PerPaymentCapEdit = {
  type: "per_payment_cap";
  currency: string;
  amount: string;
  scope: "PAYMENT" | "REFUND" | "PAYMENT_AND_REFUND";
};

export type ChangedRuleIds = { added: string[]; changed: string[]; removed: string[] };

export type ApplySuccess = {
  ok: true;
  status: "valid" | "invalid";
  mandate: AgentMandateJson;
  changedRuleIds: ChangedRuleIds;
  lintIssues: MandateIssue[];
  collisionNotes: string[];
  issues: Array<{ path: string; message: string }>;
};

export type ApplyAmbiguous = {
  ok: false;
  kind: "ambiguous";
  candidates: string[];
  message: string;
};

export type ApplyRejected = {
  ok: false;
  kind: "rejected";
  reason: string;
};

export type ApplyResult = ApplySuccess | ApplyAmbiguous | ApplyRejected;

type WirePredicate = {
  field: string;
  operator: string;
  value?: string | boolean | number;
  values?: string[];
  name?: string;
};

type WireRule = {
  ruleId: string;
  effect: string;
  action: string;
  predicates: WirePredicate[];
};

type WireMandate = {
  mandateId: string;
  version: number;
  agent: string;
  defaultEffect: "DENY";
  validFrom: number;
  validUntil: number;
  rules: WireRule[];
  agentSigner?: string;
  programCertifier?: string;
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function jsonKey(value: unknown): string {
  return JSON.stringify(value);
}

function isCurrencyEq(predicate: WirePredicate, currency: string): boolean {
  return predicate.field === "context.currency" && predicate.operator === "EQ" && predicate.value === currency;
}

function amountCapIndex(rule: WireRule): number {
  return rule.predicates.findIndex((predicate) =>
    predicate.field === "context.amount" && (predicate.operator === "GT" || predicate.operator === "GTE"));
}

function capCandidates(mandate: WireMandate, action: "PAYMENT" | "REFUND", currency: string): WireRule[] {
  return mandate.rules.filter((rule) =>
    rule.effect === "FORBID" &&
    rule.action === action &&
    rule.predicates.some((predicate) => isCurrencyEq(predicate, currency)) &&
    amountCapIndex(rule) >= 0);
}

function nextRuleId(existing: Set<string>, base: string): { ruleId: string; collided: boolean } {
  if (!existing.has(base)) return { ruleId: base, collided: false };
  for (let n = 2; n < 1000; n++) {
    const ruleId = `${base}_${n}`;
    if (!existing.has(ruleId)) return { ruleId, collided: true };
  }
  throw new Error("rule_id_exhausted");
}

function baseRuleId(action: "PAYMENT" | "REFUND"): string {
  return action === "PAYMENT" ? "forbid_payment_over_cap" : "forbid_refund_over_cap";
}

function applyForAction(
  mandate: WireMandate,
  action: "PAYMENT" | "REFUND",
  currency: string,
  atomic: string,
  collisionNotes: string[],
): ApplyAmbiguous | WireMandate {
  const candidates = capCandidates(mandate, action, currency);
  if (candidates.length > 1) {
    return {
      ok: false,
      kind: "ambiguous",
      candidates: candidates.map((rule) => rule.ruleId).sort(),
      message: `More than one ${action} cap matches ${currency}. Choose which rule to update.`,
    };
  }
  const next = clone(mandate);
  if (candidates.length === 1) {
    const targetId = candidates[0]!.ruleId;
    next.rules = next.rules.map((rule) => {
      if (rule.ruleId !== targetId) return rule;
      const index = amountCapIndex(rule);
      const predicates = rule.predicates.map((predicate, i) =>
        i === index ? { ...predicate, value: atomic } : predicate);
      return { ...rule, predicates };
    });
    return next;
  }
  const existing = new Set(next.rules.map((rule) => rule.ruleId));
  const { ruleId, collided } = nextRuleId(existing, baseRuleId(action));
  if (collided) {
    collisionNotes.push(`Rule id ${baseRuleId(action)} was taken; added ${ruleId} instead.`);
  }
  next.rules = [...next.rules, {
    ruleId,
    effect: "FORBID",
    action,
    predicates: [
      { field: "context.currency", operator: "EQ", value: currency },
      { field: "context.amount", operator: "GT", value: atomic },
    ],
  }];
  return next;
}

function changedIds(before: WireMandate, after: WireMandate): ChangedRuleIds {
  const oldRules = new Map(before.rules.map((rule) => [rule.ruleId, jsonKey(rule)]));
  const newRules = new Map(after.rules.map((rule) => [rule.ruleId, jsonKey(rule)]));
  return {
    added: [...newRules.keys()].filter((id) => !oldRules.has(id)).sort(),
    removed: [...oldRules.keys()].filter((id) => !newRules.has(id)).sort(),
    changed: [...newRules.keys()].filter((id) => oldRules.has(id) && oldRules.get(id) !== newRules.get(id)).sort(),
  };
}

function unrelatedPreserved(before: WireMandate, after: WireMandate, changed: ChangedRuleIds): boolean {
  const touched = new Set([...changed.added, ...changed.changed, ...changed.removed]);
  const afterById = new Map(after.rules.map((rule) => [rule.ruleId, jsonKey(rule)]));
  return before.rules.every((rule) => touched.has(rule.ruleId) || afterById.get(rule.ruleId) === jsonKey(rule));
}

/** Apply a per-payment cap edit. Pure: no I/O and no model output beyond the typed edit. */
export function applyPerPaymentCap(mandateInput: AgentMandateJson, edit: PerPaymentCapEdit): ApplyResult {
  let atomic: string;
  try {
    atomic = decimalToAtomicForCurrency(edit.amount, edit.currency);
  } catch (error) {
    if (error instanceof AmountConversionError) return { ok: false, kind: "rejected", reason: error.message };
    throw error;
  }

  const original = clone(mandateInput) as WireMandate;
  if (!Array.isArray(original.rules)) {
    return { ok: false, kind: "rejected", reason: "mandate is missing a rules array" };
  }

  const actions: Array<"PAYMENT" | "REFUND"> =
    edit.scope === "PAYMENT_AND_REFUND" ? ["PAYMENT", "REFUND"]
      : edit.scope === "REFUND" ? ["REFUND"]
        : ["PAYMENT"];

  const collisionNotes: string[] = [];
  let current = original;
  for (const action of actions) {
    const applied = applyForAction(current, action, edit.currency, atomic, collisionNotes);
    if ("ok" in applied && applied.ok === false) return applied;
    current = applied as WireMandate;
  }

  const normalized = normalizeAgentMandate(current) as WireMandate;
  const changedRuleIds = changedIds(original, normalized);
  if (!unrelatedPreserved(original, normalized, changedRuleIds)) {
    return { ok: false, kind: "rejected", reason: "unrelated rules were not preserved" };
  }

  const mandateJson = normalized as AgentMandateJson;
  const parsed = AgentMandateSchema.safeParse(normalized);
  if (!parsed.success) {
    return {
      ok: true,
      status: "invalid",
      mandate: mandateJson,
      changedRuleIds,
      lintIssues: [],
      collisionNotes,
      issues: parsed.error.issues.slice(0, 10).map((issue) => ({
        path: issue.path.join(".") || "(root)",
        message: issue.message,
      })),
    };
  }

  return {
    ok: true,
    status: "valid",
    mandate: mandateJson,
    changedRuleIds,
    lintIssues: lintMandate(parsed.data),
    collisionNotes,
    issues: [],
  };
}
