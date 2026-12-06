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

export type SimulationPreset = {
  id: string;
  label: string;
  description: string;
  input: SimulationFormInput;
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
      : `${slug || "demo"}-agent`;
  const timestamp =
    mandate && mandate.validUntil > mandate.validFrom
      ? Math.floor(mandate.validFrom + (mandate.validUntil - mandate.validFrom) / 4)
      : Date.now();

  return {
    action: "PAYMENT",
    agent,
    timestamp,
    untrustedProvenance: false,
    service: `${slug || "zunno"}_wager`,
    amount: "7000000",
    currency: "USDC",
    recipient: DUMMY_ADDR,
    venue: "uniswap-v3",
    assetIn: "USDC",
    assetOut: "WETH",
    slippageBps: 25,
    repo: "Drongo-Labs/Swaraj",
    branch: "main",
    commitHash: "abc1234",
    environment: "staging",
    objectType: "record",
    objectId: "rec_1",
    hardDelete: false,
    reason: "cleanup",
    originalPaymentId: "pay_1",
    app: slug || "zunno",
    target: DUMMY_ADDR,
    actionName: "play_card",
    params: [
      { name: "cardValue", kind: "atomic", value: "105" },
      { name: "onTurn", kind: "boolean", value: "true" },
    ],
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

export function getSimulationPresets(
  slug: string,
  mandate: AgentMandateView | null,
): SimulationPreset[] {
  const base = createDefaultSimulationInput(mandate, slug);
  const presets: SimulationPreset[] = [];

  const looksLikeZunno =
    slug.toLowerCase().includes("zunno") ||
    Boolean(
      mandate?.rules.some(
        (r) =>
          r.ruleId.includes("wager") ||
          r.ruleId.includes("wild_draw_four") ||
          r.predicates.some(
            (p) =>
              (p.field === "resource.app" && p.value === "zunno") ||
              (p.field === "resource.service" && p.value === "zunno_wager"),
          ),
      ),
    );

  if (looksLikeZunno) {
    return [
      {
        id: "zunno_wager_7_usdc",
        label: "7 USDC Zunno wager",
        description: "Tests raising the 5 USDC cap — requires updating both forbid and permit rules.",
        input: {
          ...base,
          action: "PAYMENT",
          service: "zunno_wager",
          amount: "7000000",
          currency: "USDC",
        },
      },
      {
        id: "zunno_wager_4_usdc",
        label: "4 USDC Zunno wager",
        description: "In-cap baseline wager under the default 5 USDC limit.",
        input: {
          ...base,
          action: "PAYMENT",
          service: "zunno_wager",
          amount: "4000000",
          currency: "USDC",
        },
      },
      {
        id: "zunno_wild_plus4",
        label: "Play Wild +4 (on turn)",
        description: "APP_ACTION with cardValue 105 on turn — blocked by forbid_wild_draw_four.",
        input: {
          ...base,
          action: "APP_ACTION",
          app: "zunno",
          actionName: "play_card",
          params: [
            { name: "cardValue", kind: "atomic", value: "105" },
            { name: "onTurn", kind: "boolean", value: "true" },
          ],
        },
      },
      {
        id: "zunno_off_turn",
        label: "Play card off turn",
        description: "APP_ACTION with onTurn = false — blocked by forbid_off_turn.",
        input: {
          ...base,
          action: "APP_ACTION",
          app: "zunno",
          actionName: "play_card",
          params: [
            { name: "cardValue", kind: "atomic", value: "11" },
            { name: "onTurn", kind: "boolean", value: "false" },
          ],
        },
      },
    ];
  }

  // For non-Zunno projects, only include presets matching action types present in the mandate.
  const actionsPresent = new Set((mandate?.rules ?? []).map((r) => r.action));

  if (actionsPresent.has("PAYMENT") || actionsPresent.size === 0) {
    presets.push({
      id: "project_payment",
      label: "10 USDC Payment",
      description: `Test a 10 USDC PAYMENT for ${slug || "this project"}.`,
      input: {
        ...base,
        action: "PAYMENT",
        service: slug || "service",
        amount: "10000000",
        currency: "USDC",
      },
    });
  }
  if (actionsPresent.has("SPOT_TRADE")) {
    presets.push({
      id: "project_spot_trade",
      label: "50 USDC Spot Trade",
      description: "Test a 50 USDC swap with 25 bps slippage.",
      input: {
        ...base,
        action: "SPOT_TRADE",
        venue: "uniswap-v3",
        amount: "50000000",
        assetIn: "USDC",
        assetOut: "WETH",
        slippageBps: 25,
      },
    });
  }
  if (actionsPresent.has("APP_ACTION")) {
    presets.push({
      id: "project_app_action",
      label: `${slug || "App"} action`,
      description: `Test an APP_ACTION targeting ${slug || "this app"}.`,
      input: {
        ...base,
        action: "APP_ACTION",
        app: slug || "app",
        actionName: "execute",
        params: [],
      },
    });
  }
  if (actionsPresent.has("DEPLOY")) {
    presets.push({
      id: "project_deploy_prod",
      label: "Production Deploy",
      description: "Test deploying main branch to production.",
      input: {
        ...base,
        action: "DEPLOY",
        environment: "production",
      },
    });
  }
  if (actionsPresent.has("DELETE")) {
    presets.push({
      id: "project_delete",
      label: "Hard Delete",
      description: "Test a DELETE action with hardDelete = true.",
      input: {
        ...base,
        action: "DELETE",
        hardDelete: true,
      },
    });
  }
  if (actionsPresent.has("REFUND")) {
    presets.push({
      id: "project_refund",
      label: "5 USDC Refund",
      description: "Test a 5 USDC REFUND action.",
      input: {
        ...base,
        action: "REFUND",
        amount: "5000000",
        currency: "USDC",
      },
    });
  }

  return presets;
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
