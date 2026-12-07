import {
  diffMandates,
  evaluateMandate,
  lintMandate,
  predicateMatches,
  type MandateDecision,
  type MandateDiff,
  type MandateIssue,
} from "@swaraj/rules/browser";
import { AgentMandateSchema, UnifiedActionSchema } from "@swaraj/schemas";
import type { AgentMandateView, MandatePredicate, MandateRule } from "../api.js";
import {
  OPERATOR_LABELS,
  formatPredicateValueHuman,
  inferAssetUnit,
  type UnifiedActionKind,
} from "./schemaCatalog.js";

export type SimulationParamEntry = {
  name: string;
  kind: "atomic" | "string" | "boolean";
  value: string;
};

export type SimulationFormInput = {
  action: UnifiedActionKind;
  agent: string;
  timestamp: number;
  untrustedProvenance: boolean;
  // PAYMENT / REFUND / DELETE
  service: string;
  // PAYMENT / REFUND / SPOT_TRADE
  amount: string;
  currency: string;
  recipient: string;
  // SPOT_TRADE
  venue: string;
  assetIn: string;
  assetOut: string;
  slippageBps: number;
  // DEPLOY
  repo: string;
  branch: string;
  commitHash: string;
  environment: string;
  // DELETE
  objectType: string;
  objectId: string;
  hardDelete: boolean;
  reason: string;
  // REFUND
  originalPaymentId: string;
  // APP_ACTION
  app: string;
  target: string;
  actionName: string;
  params: SimulationParamEntry[];
};

export type PermitDiagnostic = {
  ruleId: string;
  matchedCount: number;
  totalCount: number;
  failedPredicates: Array<{
    predicate: MandatePredicate;
    summary: string;
  }>;
};

export type SimulationComparison = {
  actionWire: Record<string, unknown>;
  draft: MandateDecision;
  active: MandateDecision | null;
  changed: boolean;
  explanation: string;
  permitDiagnostics: PermitDiagnostic[];
};

export type ReviewAnalysis = {
  lintIssues: MandateIssue[];
  diff: MandateDiff | null;
  hasActiveBaseline: boolean;
  isBoundedPreview: boolean;
};

const DUMMY_HASH = `0x${"ab".repeat(32)}`;
const DUMMY_SIG = `0x${"cd".repeat(65)}`;
const DUMMY_ADDR = "0x82b2cce9a52c7e56838a5c46833067f9eb006911";

export function createDefaultSimulationInput(
  mandate: AgentMandateView | null,
  slug: string,
): SimulationFormInput {
  const agent =
    mandate && mandate.agent && mandate.agent !== "*"
      ? mandate.agent
      : `${slug || "project"}-agent`;
  const timestamp =
    mandate && mandate.validUntil > mandate.validFrom
      ? Math.floor(mandate.validFrom + (mandate.validUntil - mandate.validFrom) / 4)
      : Date.now();

  const rules = mandate?.rules ?? [];
  const firstAction = (rules[0]?.action as UnifiedActionKind | undefined) ?? "PAYMENT";

  const findEqString = (field: string): string | undefined => {
    const val = rules
      .flatMap((r) => r.predicates)
      .find((p) => p.field === field && p.operator === "EQ" && typeof p.value === "string")
      ?.value;
    return typeof val === "string" ? val : undefined;
  };

  const firstActionName = (() => {
    const pred = rules
      .flatMap((r) => r.predicates)
      .find((p) => p.field === "context.name");
    if (!pred) return "execute";
    if (pred.operator === "EQ" && typeof pred.value === "string") return pred.value;
    if (pred.operator === "IN" && pred.values && pred.values.length > 0) return pred.values[0]!;
    return "execute";
  })();

  const firstAmount =
    rules
      .flatMap((r) => r.predicates)
      .find((p) => p.field === "context.amount" && typeof p.value === "string")
      ?.value;

  return {
    action: firstAction,
    agent,
    timestamp,
    untrustedProvenance: false,
    service: findEqString("resource.service") ?? `${slug || "project"}_service`,
    amount: typeof firstAmount === "string" ? firstAmount : "0",
    currency: findEqString("context.currency") ?? "USDC",
    recipient: findEqString("context.recipient") ?? DUMMY_ADDR,
    venue: findEqString("resource.venue") ?? "venue",
    assetIn: findEqString("context.assetIn") ?? "USDC",
    assetOut: findEqString("context.assetOut") ?? "ETH",
    slippageBps: 50,
    repo: findEqString("resource.repo") ?? "org/repo",
    branch: findEqString("context.branch") ?? "main",
    commitHash: "abc1234",
    environment: findEqString("context.environment") ?? "staging",
    objectType: findEqString("resource.objectType") ?? "record",
    objectId: "obj_1",
    hardDelete: false,
    reason: "cleanup",
    originalPaymentId: "pay_1",
    app: findEqString("resource.app") ?? (slug || "app"),
    target: findEqString("resource.target") ?? DUMMY_ADDR,
    actionName: firstActionName,
    params: [],
  };
}

export function buildSimulatedActionWire(input: SimulationFormInput): Record<string, unknown> {
  const base: Record<string, unknown> = {
    intentId: "sim-local-preview",
    agent: input.agent.trim() || "sim-agent",
    policyHash: DUMMY_HASH,
    timestamp: input.timestamp,
    expiry: input.timestamp + 60_000,
    idempotencyKey: "sim-local-preview",
    signature: DUMMY_SIG,
    action: input.action,
  };

  if (input.untrustedProvenance) {
    base.provenance = { untrusted: true };
  }

  switch (input.action) {
    case "PAYMENT":
      return {
        ...base,
        resource: { service: input.service.trim() || "service" },
        context: {
          amount: input.amount.trim() || "0",
          currency: input.currency.trim() || "USDC",
          recipient: input.recipient.trim() || DUMMY_ADDR,
        },
      };
    case "SPOT_TRADE":
      return {
        ...base,
        resource: { venue: input.venue.trim() || "uniswap-v3" },
        context: {
          amount: input.amount.trim() || "0",
          assetIn: input.assetIn.trim() || "USDC",
          assetOut: input.assetOut.trim() || "WETH",
          slippageBps: input.slippageBps,
        },
      };
    case "DEPLOY":
      return {
        ...base,
        resource: { repo: input.repo.trim() || "org/repo" },
        context: {
          branch: input.branch.trim() || "main",
          commitHash: input.commitHash.trim() || "abc1234",
          environment: input.environment.trim() || "staging",
        },
      };
    case "DELETE":
      return {
        ...base,
        resource: {
          service: input.service.trim() || "service",
          objectType: input.objectType.trim() || "record",
          objectId: input.objectId.trim() || "obj_1",
        },
        context: {
          hardDelete: input.hardDelete,
          reason: input.reason.trim() || "cleanup",
        },
      };
    case "REFUND":
      return {
        ...base,
        resource: { service: input.service.trim() || "billing" },
        context: {
          amount: input.amount.trim() || "0",
          currency: input.currency.trim() || "USDC",
          recipient: input.recipient.trim() || DUMMY_ADDR,
          originalPaymentId: input.originalPaymentId.trim() || "pay_1",
        },
      };
    case "APP_ACTION": {
      const params: Record<string, string | boolean> = {};
      for (const entry of input.params) {
        const key = entry.name.trim();
        if (!key) continue;
        if (entry.kind === "boolean") {
          params[key] = entry.value === "true";
        } else {
          params[key] = entry.value;
        }
      }
      return {
        ...base,
        resource: {
          app: input.app.trim() || "app",
          target: input.target.trim() || DUMMY_ADDR,
        },
        context: {
          name: input.actionName.trim() || "action",
          params,
        },
      };
    }
  }
}

function summarizePredicate(pred: MandatePredicate, rule: MandateRule): string {
  const unit = inferAssetUnit(rule);
  const label = pred.name ? `${pred.field}[${pred.name}]` : pred.field;
  const op = OPERATOR_LABELS[pred.operator] ?? pred.operator;
  const val = formatPredicateValueHuman(pred, unit);
  return `${label} ${op} ${val}`;
}

function diagnosePermits(
  mandateWire: AgentMandateView,
  actionWire: Record<string, unknown>,
): PermitDiagnostic[] {
  const parsedMandate = AgentMandateSchema.safeParse(mandateWire);
  const parsedAction = UnifiedActionSchema.safeParse(actionWire);
  if (!parsedMandate.success || !parsedAction.success) return [];

  const diagnostics: PermitDiagnostic[] = [];
  for (let i = 0; i < parsedMandate.data.rules.length; i++) {
    const parsedRule = parsedMandate.data.rules[i]!;
    const wireRule = mandateWire.rules[i]!;
    if (parsedRule.effect !== "PERMIT" || parsedRule.action !== parsedAction.data.action) {
      continue;
    }
    const failedPredicates: PermitDiagnostic["failedPredicates"] = [];
    for (let j = 0; j < parsedRule.predicates.length; j++) {
      const pParsed = parsedRule.predicates[j]!;
      const pWire = wireRule.predicates[j]!;
      if (!predicateMatches(parsedAction.data, pParsed)) {
        failedPredicates.push({
          predicate: pWire,
          summary: summarizePredicate(pWire, wireRule),
        });
      }
    }
    diagnostics.push({
      ruleId: parsedRule.ruleId,
      matchedCount: parsedRule.predicates.length - failedPredicates.length,
      totalCount: parsedRule.predicates.length,
      failedPredicates,
    });
  }

  const isNumericFailureOnly = (d: PermitDiagnostic) =>
    d.failedPredicates.length > 0 &&
    d.failedPredicates.every(
      (f) =>
        f.predicate.field === "context.amount" ||
        f.predicate.field === "context.slippageBps" ||
        f.predicate.field === "context.param",
    );

  return diagnostics.sort((a, b) => {
    if (a.failedPredicates.length !== b.failedPredicates.length) {
      return a.failedPredicates.length - b.failedPredicates.length;
    }
    const aNum = isNumericFailureOnly(a) ? 0 : 1;
    const bNum = isNumericFailureOnly(b) ? 0 : 1;
    if (aNum !== bNum) return aNum - bNum;
    return b.matchedCount - a.matchedCount;
  });
}

function buildExplanation(
  decision: MandateDecision,
  permitDiagnostics: PermitDiagnostic[],
): string {
  switch (decision.reason) {
    case "PERMIT_MATCH":
      return `Allowed because permit rule${decision.matchedPermitRuleIds.length === 1 ? "" : "s"} ${decision.matchedPermitRuleIds.join(", ")} matched and no FORBID or REQUIRE_APPROVAL rule matched.`;
    case "APPROVAL_REQUIRED":
      return `Held for human approval because ${decision.matchedRuleIds.join(", ")} matched (and no FORBID rule blocked it).`;
    case "FORBID_MATCH": {
      const forbidList = decision.matchedForbidRuleIds.join(", ");
      const nearestPermit = permitDiagnostics[0];
      if (decision.matchedPermitRuleIds.length > 0) {
        return `Blocked by FORBID rule ${forbidList} (FORBID always beats matching permit ${decision.matchedPermitRuleIds.join(", ")}).`;
      }
      if (nearestPermit && nearestPermit.failedPredicates.length > 0) {
        const failed = nearestPermit.failedPredicates.map((f) => f.summary).join("; ");
        return `Blocked by FORBID rule ${forbidList}. Note: changing only this FORBID rule will still leave the action blocked by DEFAULT_DENY unless a PERMIT rule also allows it (closest permit ${nearestPermit.ruleId} did not match: ${failed}).`;
      }
      return `Blocked by FORBID rule ${forbidList}. No matching PERMIT rule exists for this action either.`;
    }
    case "DEFAULT_DENY": {
      const nearestPermit = permitDiagnostics[0];
      if (nearestPermit && nearestPermit.failedPredicates.length > 0) {
        const failed = nearestPermit.failedPredicates.map((f) => f.summary).join("; ");
        return `Blocked by DEFAULT_DENY — no FORBID rule blocked it, but no PERMIT rule matched either. Closest permit "${nearestPermit.ruleId}" failed condition: ${failed}. Update both the FORBID cap and the matching PERMIT rule to allow this action.`;
      }
      return "Blocked by DEFAULT_DENY — no PERMIT rule matches this action type and parameters.";
    }
    case "MANDATE_INACTIVE":
      return "Blocked because the simulated timestamp falls outside the mandate's validFrom / validUntil window.";
    case "SUBJECT_MISMATCH":
      return "Blocked because the simulated agent ID does not match the mandate's agent scope.";
    case "INVALID_MANDATE":
      return "Mandate failed schema validation (fail closed). Fix validation errors to simulate.";
    case "INVALID_ACTION":
      return "Simulated action payload failed schema validation (fail closed). Check the action fields.";
    default:
      return `Decision: ${decision.decision} (${decision.reason}).`;
  }
}

/**
 * Pure, side-effect-free browser mandate evaluation comparing draft vs. active.
 * Never calls execution routes, issues capabilities, creates receipts, or spends funds.
 */
export function simulateDraftVsActive(
  draftWire: AgentMandateView,
  activeWire: AgentMandateView | null,
  actionInput: SimulationFormInput,
): SimulationComparison {
  const actionWire = buildSimulatedActionWire(actionInput);
  const draft = evaluateMandate(draftWire, actionWire);
  const active = activeWire ? evaluateMandate(activeWire, actionWire) : null;
  const permitDiagnostics = diagnosePermits(draftWire, actionWire);
  const explanation = buildExplanation(draft, permitDiagnostics);
  const changed =
    active !== null &&
    (active.decision !== draft.decision || active.reason !== draft.reason);

  return {
    actionWire,
    draft,
    active,
    changed,
    explanation,
    permitDiagnostics,
  };
}

export function analyzeMandateForReview(
  draftWire: AgentMandateView | null,
  activeWire: AgentMandateView | null,
): ReviewAnalysis {
  if (!draftWire) {
    return {
      lintIssues: [],
      diff: null,
      hasActiveBaseline: activeWire !== null,
      isBoundedPreview: false,
    };
  }
  const parsedDraft = AgentMandateSchema.safeParse(draftWire);
  if (!parsedDraft.success) {
    return {
      lintIssues: [],
      diff: null,
      hasActiveBaseline: activeWire !== null,
      isBoundedPreview: false,
    };
  }
  const lintIssues = lintMandate(parsedDraft.data);
  if (!activeWire) {
    return {
      lintIssues,
      diff: null,
      hasActiveBaseline: false,
      isBoundedPreview: false,
    };
  }
  const parsedActive = AgentMandateSchema.safeParse(activeWire);
  if (!parsedActive.success) {
    return {
      lintIssues,
      diff: null,
      hasActiveBaseline: true,
      isBoundedPreview: false,
    };
  }
  const diff = diffMandates(parsedActive.data, parsedDraft.data);
  return {
    lintIssues,
    diff,
    hasActiveBaseline: true,
    isBoundedPreview: !diff.complete,
  };
}
