import type {
  AgentMandateView,
  MandatePredicate,
  MandateRule,
} from "../api.js";

export type UnifiedActionKind =
  | "SPOT_TRADE"
  | "PAYMENT"
  | "DEPLOY"
  | "DELETE"
  | "REFUND"
  | "APP_ACTION";

export type PredicateFieldKind =
  | "string"
  | "atomic"
  | "integer"
  | "boolean"
  | "param_atomic"
  | "param_string"
  | "param_bool";

export type FieldSpec = {
  field: string;
  label: string;
  kind: PredicateFieldKind;
  operators: readonly string[];
  placeholder?: string;
  common?: boolean;
};

export type ActionSpec = {
  action: UnifiedActionKind;
  label: string;
  description: string;
  fields: readonly string[];
};

export const ACTION_SPECS: readonly ActionSpec[] = [
  {
    action: "PAYMENT",
    label: "Payment",
    description: "Transfer or wager in a currency to a recipient or service.",
    fields: ["resource.service", "context.amount", "context.currency", "context.recipient"],
  },
  {
    action: "SPOT_TRADE",
    label: "Spot Trade",
    description: "Swap one asset for another on a trading venue.",
    fields: ["resource.venue", "context.amount", "context.assetIn", "context.assetOut", "context.slippageBps"],
  },
  {
    action: "APP_ACTION",
    label: "App Action",
    description: "Application-specific action with typed custom parameters.",
    fields: [
      "resource.app",
      "resource.target",
      "context.name",
      "context.param",
      "context.paramString",
      "context.paramBool",
    ],
  },
  {
    action: "DEPLOY",
    label: "Deploy",
    description: "Deploy a repository commit or branch to an environment.",
    fields: ["resource.repo", "context.branch", "context.commitHash", "context.environment"],
  },
  {
    action: "DELETE",
    label: "Delete",
    description: "Delete a resource object in a service.",
    fields: [
      "resource.service",
      "resource.objectType",
      "resource.objectId",
      "context.hardDelete",
      "context.reason",
    ],
  },
  {
    action: "REFUND",
    label: "Refund",
    description: "Refund a previous payment in a service.",
    fields: [
      "resource.service",
      "context.amount",
      "context.currency",
      "context.recipient",
      "context.originalPaymentId",
    ],
  },
];

const STRING_OPS = ["EQ", "IN"] as const;
const NUMERIC_OPS = ["EQ", "LT", "LTE", "GT", "GTE"] as const;
const EQ_ONLY = ["EQ"] as const;

export const FIELD_SPECS: Record<string, FieldSpec> = {
  // Common fields valid for every action type
  agent: { field: "agent", label: "Agent ID", kind: "string", operators: STRING_OPS, placeholder: "zunno-agent", common: true },
  timestamp: { field: "timestamp", label: "Timestamp (ms)", kind: "integer", operators: NUMERIC_OPS, placeholder: "1800000000000", common: true },
  expiry: { field: "expiry", label: "Expiry (ms)", kind: "integer", operators: NUMERIC_OPS, placeholder: "1800060000000", common: true },
  "provenance.untrusted": { field: "provenance.untrusted", label: "Untrusted provenance", kind: "boolean", operators: EQ_ONLY, common: true },

  // SPOT_TRADE
  "resource.venue": { field: "resource.venue", label: "Venue", kind: "string", operators: STRING_OPS, placeholder: "uniswap-v3" },
  "context.assetIn": { field: "context.assetIn", label: "Asset In", kind: "string", operators: STRING_OPS, placeholder: "USDC" },
  "context.assetOut": { field: "context.assetOut", label: "Asset Out", kind: "string", operators: STRING_OPS, placeholder: "WETH" },
  "context.slippageBps": { field: "context.slippageBps", label: "Slippage (bps)", kind: "integer", operators: NUMERIC_OPS, placeholder: "50" },

  // PAYMENT / REFUND / SPOT_TRADE
  "context.amount": { field: "context.amount", label: "Amount", kind: "atomic", operators: NUMERIC_OPS, placeholder: "5000000" },
  "context.currency": { field: "context.currency", label: "Currency", kind: "string", operators: STRING_OPS, placeholder: "USDC" },
  "context.recipient": { field: "context.recipient", label: "Recipient", kind: "string", operators: STRING_OPS, placeholder: "0x..." },
  "context.originalPaymentId": { field: "context.originalPaymentId", label: "Original Payment ID", kind: "string", operators: STRING_OPS, placeholder: "pay_123" },

  // PAYMENT / DELETE / REFUND
  "resource.service": { field: "resource.service", label: "Service", kind: "string", operators: STRING_OPS, placeholder: "zunno_wager" },

  // DEPLOY
  "resource.repo": { field: "resource.repo", label: "Repository", kind: "string", operators: STRING_OPS, placeholder: "org/repo" },
  "context.branch": { field: "context.branch", label: "Branch", kind: "string", operators: STRING_OPS, placeholder: "main" },
  "context.commitHash": { field: "context.commitHash", label: "Commit Hash", kind: "string", operators: STRING_OPS, placeholder: "abc1234" },
  "context.environment": { field: "context.environment", label: "Environment", kind: "string", operators: STRING_OPS, placeholder: "production" },

  // DELETE
  "resource.objectType": { field: "resource.objectType", label: "Object Type", kind: "string", operators: STRING_OPS, placeholder: "record" },
  "resource.objectId": { field: "resource.objectId", label: "Object ID", kind: "string", operators: STRING_OPS, placeholder: "obj_123" },
  "context.hardDelete": { field: "context.hardDelete", label: "Hard Delete", kind: "boolean", operators: EQ_ONLY },
  "context.reason": { field: "context.reason", label: "Reason", kind: "string", operators: STRING_OPS, placeholder: "cleanup" },

  // APP_ACTION
  "resource.app": { field: "resource.app", label: "App", kind: "string", operators: STRING_OPS, placeholder: "zunno" },
  "resource.target": { field: "resource.target", label: "Target", kind: "string", operators: STRING_OPS, placeholder: "0x..." },
  "context.name": { field: "context.name", label: "Action Name", kind: "string", operators: STRING_OPS, placeholder: "play_card" },
  "context.param": { field: "context.param", label: "Custom Integer Param", kind: "param_atomic", operators: NUMERIC_OPS, placeholder: "104" },
  "context.paramString": { field: "context.paramString", label: "Custom String Param", kind: "param_string", operators: EQ_ONLY, placeholder: "table-42" },
  "context.paramBool": { field: "context.paramBool", label: "Custom Boolean Param", kind: "param_bool", operators: EQ_ONLY },
};

export const COMMON_FIELD_NAMES = ["agent", "timestamp", "expiry", "provenance.untrusted"] as const;

export const OPERATOR_LABELS: Record<string, string> = {
  EQ: "equals (=)",
  IN: "is one of (in)",
  LT: "less than (<)",
  LTE: "at most (≤)",
  GT: "greater than (>)",
  GTE: "at least (≥)",
};

export const EFFECT_META: Record<
  MandateRule["effect"],
  { label: string; precedence: number; summary: string }
> = {
  FORBID: {
    label: "Forbid",
    precedence: 1,
    summary: "Highest precedence — always blocks matching actions, even if a permit also matches.",
  },
  REQUIRE_APPROVAL: {
    label: "Require approval",
    precedence: 2,
    summary: "Holds matching actions for human approval unless a Forbid rule also matches.",
  },
  PERMIT: {
    label: "Permit",
    precedence: 3,
    summary: "Allows matching actions only when no Forbid or Require approval rule matches.",
  },
};

export function getFieldsForAction(action: string): FieldSpec[] {
  const spec = ACTION_SPECS.find((item) => item.action === action);
  const names = [...(spec?.fields ?? []), ...COMMON_FIELD_NAMES];
  return names
    .map((name) => FIELD_SPECS[name])
    .filter((entry): entry is FieldSpec => entry !== undefined);
}

export function isFieldValidForAction(action: string, field: string): boolean {
  if ((COMMON_FIELD_NAMES as readonly string[]).includes(field)) return true;
  const spec = ACTION_SPECS.find((item) => item.action === action);
  return spec ? spec.fields.includes(field) : false;
}

export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortUniqueStrings(values: string[]): string[] {
  const cleaned = values.map((v) => v.trim()).filter((v) => v.length > 0);
  return [...new Set(cleaned)].sort(compareCodeUnits);
}

export function defaultPredicateForField(field: string): MandatePredicate {
  const spec = FIELD_SPECS[field];
  if (!spec) {
    return { field, operator: "EQ", value: "" };
  }
  switch (spec.kind) {
    case "atomic":
      return { field: spec.field, operator: "LTE", value: "0" };
    case "integer":
      return { field: spec.field, operator: "LTE", value: 0 };
    case "boolean":
      return { field: spec.field, operator: "EQ", value: true };
    case "param_atomic":
      return { field: "context.param", name: "param", operator: "LTE", value: "0" };
    case "param_string":
      return { field: "context.paramString", name: "param", operator: "EQ", value: "" };
    case "param_bool":
      return { field: "context.paramBool", name: "param", operator: "EQ", value: true };
    case "string":
    default:
      return { field: spec.field, operator: "EQ", value: "" };
  }
}

export function normalizePredicate(predicate: MandatePredicate): MandatePredicate {
  const spec = FIELD_SPECS[predicate.field];
  if (!spec) return predicate;
  if (spec.kind === "string" && predicate.operator === "IN") {
    return {
      field: predicate.field,
      operator: "IN",
      values: sortUniqueStrings(predicate.values ?? []),
    };
  }
  if (spec.kind === "string") {
    return {
      field: predicate.field,
      operator: "EQ",
      value: String(predicate.value ?? ""),
    };
  }
  if (spec.kind === "atomic") {
    return {
      field: predicate.field,
      operator: predicate.operator,
      value: String(predicate.value ?? "0").trim(),
    };
  }
  if (spec.kind === "integer") {
    const num = Number(predicate.value ?? 0);
    return {
      field: predicate.field,
      operator: predicate.operator,
      value: Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0,
    };
  }
  if (spec.kind === "boolean") {
    return {
      field: predicate.field,
      operator: "EQ",
      value: Boolean(predicate.value),
    };
  }
  if (spec.kind === "param_atomic") {
    return {
      field: "context.param",
      name: (predicate.name ?? "").trim(),
      operator: predicate.operator,
      value: String(predicate.value ?? "0").trim(),
    };
  }
  if (spec.kind === "param_string") {
    return {
      field: "context.paramString",
      name: (predicate.name ?? "").trim(),
      operator: "EQ",
      value: String(predicate.value ?? ""),
    };
  }
  return {
    field: "context.paramBool",
    name: (predicate.name ?? "").trim(),
    operator: "EQ",
    value: Boolean(predicate.value),
  };
}

export function normalizeMandateRules(rules: MandateRule[]): MandateRule[] {
  return [...rules]
    .map((rule) => ({
      ...rule,
      ruleId: rule.ruleId.trim(),
      predicates: rule.predicates.map(normalizePredicate),
    }))
    .sort((a, b) => compareCodeUnits(a.ruleId, b.ruleId));
}

export function upsertRule(
  mandate: AgentMandateView,
  rule: MandateRule,
  originalRuleId?: string,
): AgentMandateView {
  const normalizedRule: MandateRule = {
    ...rule,
    ruleId: rule.ruleId.trim(),
    predicates: rule.predicates.map(normalizePredicate),
  };
  const filtered = mandate.rules.filter(
    (r) => r.ruleId !== originalRuleId && r.ruleId !== normalizedRule.ruleId,
  );
  return {
    ...mandate,
    rules: normalizeMandateRules([...filtered, normalizedRule]),
  };
}

export function removeRule(mandate: AgentMandateView, ruleId: string): AgentMandateView {
  return {
    ...mandate,
    rules: mandate.rules.filter((r) => r.ruleId !== ruleId),
  };
}

// ---------------------------------------------------------------------------
// Exact asset unit & atomic integer string conversions (zero float precision loss)
// ---------------------------------------------------------------------------

export type AssetUnit = {
  symbol: string;
  decimals: number;
};

export const KNOWN_ASSETS: Record<string, AssetUnit> = {
  USDC: { symbol: "USDC", decimals: 6 },
  USDT: { symbol: "USDT", decimals: 6 },
  ETH: { symbol: "ETH", decimals: 18 },
  WETH: { symbol: "WETH", decimals: 18 },
  WBTC: { symbol: "WBTC", decimals: 8 },
  NEAR: { symbol: "NEAR", decimals: 24 },
  SOL: { symbol: "SOL", decimals: 9 },
};

export function inferAssetUnit(rule: MandateRule): AssetUnit | null {
  for (const p of rule.predicates) {
    if (
      (p.field === "context.currency" || p.field === "context.assetIn") &&
      p.operator === "EQ" &&
      typeof p.value === "string"
    ) {
      const upper = p.value.toUpperCase();
      if (KNOWN_ASSETS[upper]) return KNOWN_ASSETS[upper]!;
    }
  }
  for (const p of rule.predicates) {
    if (p.field === "resource.service" && p.operator === "EQ" && typeof p.value === "string") {
      if (/wager/i.test(p.value)) return KNOWN_ASSETS.USDC!;
    }
  }
  if (/stake/i.test(rule.ruleId)) return KNOWN_ASSETS.ETH!;
  if (/wager/i.test(rule.ruleId)) return KNOWN_ASSETS.USDC!;
  return null;
}

/**
 * Exact conversion from a human decimal string (e.g. "7.5") to an atomic
 * unsigned integer string (e.g. "7500000" for 6 decimals).
 */
export function decimalToAtomicString(
  input: string,
  decimals: number,
): { ok: true; atomic: string } | { ok: false; error: string } {
  const cleaned = input.trim().replace(/[_,]/g, "");
  if (cleaned.length === 0) {
    return { ok: false, error: "Amount is required." };
  }
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) {
    return { ok: false, error: "Enter a non-negative decimal number (digits and optional decimal point)." };
  }
  const [wholePart = "0", fracPart = ""] = cleaned.split(".");
  if (fracPart.length > decimals) {
    return {
      ok: false,
      error: `At most ${decimals} decimal places are supported for this asset.`,
    };
  }
  const paddedFrac = fracPart.padEnd(decimals, "0");
  const combined = `${wholePart}${paddedFrac}`.replace(/^0+(?=\d)/, "");
  return { ok: true, atomic: combined === "" ? "0" : combined };
}

/**
 * Exact conversion from an atomic unsigned integer string (e.g. "7500000")
 * to a human decimal string (e.g. "7.5" for 6 decimals).
 */
export function atomicToDecimalString(atomic: string, decimals: number): string {
  const cleaned = atomic.trim();
  if (!/^\d+$/.test(cleaned)) return cleaned;
  if (decimals === 0) return cleaned.replace(/^0+(?=\d)/, "");
  const normalized = cleaned.replace(/^0+(?=\d)/, "");
  const padded = normalized.padStart(decimals + 1, "0");
  const splitAt = padded.length - decimals;
  const whole = padded.slice(0, splitAt);
  const frac = padded.slice(splitAt).replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : whole;
}

export function formatPredicateValueHuman(
  predicate: MandatePredicate,
  assetUnit: AssetUnit | null,
  showRaw = false,
): string {
  if (predicate.operator === "IN") {
    return (predicate.values ?? []).join(", ");
  }
  if (predicate.field === "context.amount" && assetUnit && !showRaw) {
    const raw = String(predicate.value ?? "");
    if (/^\d+$/.test(raw)) {
      return `${atomicToDecimalString(raw, assetUnit.decimals)} ${assetUnit.symbol}`;
    }
  }
  const raw = String(predicate.value ?? "");
  if (!showRaw && /^0x[0-9a-f]{20,}$/i.test(raw)) {
    return `${raw.slice(0, 8)}…${raw.slice(-4)}`;
  }
  return raw;
}

// ---------------------------------------------------------------------------
// Rule list search & filters
// ---------------------------------------------------------------------------

export type RuleFilter = {
  query: string;
  effect: "ALL" | MandateRule["effect"];
  action: "ALL" | UnifiedActionKind;
};

export function filterRules(rules: MandateRule[], filter: RuleFilter): MandateRule[] {
  const q = filter.query.trim().toLowerCase();
  return rules.filter((rule) => {
    if (filter.effect !== "ALL" && rule.effect !== filter.effect) return false;
    if (filter.action !== "ALL" && rule.action !== filter.action) return false;
    if (!q) return true;
    if (rule.ruleId.toLowerCase().includes(q)) return true;
    if (rule.action.toLowerCase().includes(q)) return true;
    if (rule.effect.toLowerCase().includes(q)) return true;
    return rule.predicates.some((p) => {
      if (p.field.toLowerCase().includes(q)) return true;
      if (p.name && p.name.toLowerCase().includes(q)) return true;
      if (p.value !== undefined && String(p.value).toLowerCase().includes(q)) return true;
      if (p.values && p.values.some((v) => v.toLowerCase().includes(q))) return true;
      return false;
    });
  });
}

// ---------------------------------------------------------------------------
// Domain templates & explicit collision detection
// ---------------------------------------------------------------------------

export type RuleTemplate = {
  id: string;
  domain: "Zunno / Games" | "Payments & Trading" | "Operations";
  label: string;
  description: string;
  build: (slug: string) => MandateRule[];
};

export const RULE_TEMPLATES: readonly RuleTemplate[] = [
  {
    id: "zunno_wager_cap_pair",
    domain: "Zunno / Games",
    label: "Wager cap (5 USDC permit + forbid)",
    description: "Permits USDC wagers up to 5 USDC and explicitly forbids wagers over 5 USDC.",
    build: (slug) => [
      {
        ruleId: "forbid_wager_over_cap",
        effect: "FORBID",
        action: "PAYMENT",
        predicates: [
          { field: "resource.service", operator: "EQ", value: `${slug}_wager` },
          { field: "context.amount", operator: "GT", value: "5000000" },
        ],
      },
      {
        ruleId: "permit_wager_in_cap",
        effect: "PERMIT",
        action: "PAYMENT",
        predicates: [
          { field: "resource.service", operator: "EQ", value: `${slug}_wager` },
          { field: "context.amount", operator: "LTE", value: "5000000" },
          { field: "context.currency", operator: "EQ", value: "USDC" },
        ],
      },
    ],
  },
  {
    id: "zunno_on_turn_moves",
    domain: "Zunno / Games",
    label: "On-turn moves + Block Wild +4",
    description: "Allows draw/play on-turn and blocks off-turn moves and Wild +4 cards.",
    build: (slug) => [
      {
        ruleId: "a_forbid_wild_draw_four",
        effect: "FORBID",
        action: "APP_ACTION",
        predicates: [
          { field: "context.name", operator: "EQ", value: "play_card" },
          { field: "context.param", name: "cardValue", operator: "GT", value: "104" },
        ],
      },
      {
        ruleId: "a_permit_game_actions",
        effect: "PERMIT",
        action: "APP_ACTION",
        predicates: [
          { field: "resource.app", operator: "EQ", value: slug },
          { field: "context.name", operator: "IN", values: ["draw_card", "play_card"] },
          { field: "context.paramBool", name: "onTurn", operator: "EQ", value: true },
        ],
      },
      {
        ruleId: "forbid_off_turn",
        effect: "FORBID",
        action: "APP_ACTION",
        predicates: [
          { field: "context.paramBool", name: "onTurn", operator: "EQ", value: false },
        ],
      },
    ],
  },
  {
    id: "spot_trade_cap",
    domain: "Payments & Trading",
    label: "Spot trade limit (100 USDC, ≤ 50 bps slippage)",
    description: "Permits small USDC swaps with bounded slippage and requires approval above 100 USDC.",
    build: () => [
      {
        ruleId: "approve_large_spot_trade",
        effect: "REQUIRE_APPROVAL",
        action: "SPOT_TRADE",
        predicates: [
          { field: "context.assetIn", operator: "EQ", value: "USDC" },
          { field: "context.amount", operator: "GT", value: "100000000" },
        ],
      },
      {
        ruleId: "permit_small_spot_trade",
        effect: "PERMIT",
        action: "SPOT_TRADE",
        predicates: [
          { field: "context.assetIn", operator: "EQ", value: "USDC" },
          { field: "context.amount", operator: "LTE", value: "100000000" },
          { field: "context.slippageBps", operator: "LTE", value: 50 },
        ],
      },
    ],
  },
  {
    id: "ops_deploy_prod_approval",
    domain: "Operations",
    label: "Require approval for production deploys",
    description: "Allows staging deploys automatically and holds production deploys for approval.",
    build: () => [
      {
        ruleId: "approve_prod_deploy",
        effect: "REQUIRE_APPROVAL",
        action: "DEPLOY",
        predicates: [{ field: "context.environment", operator: "EQ", value: "production" }],
      },
      {
        ruleId: "permit_staging_deploy",
        effect: "PERMIT",
        action: "DEPLOY",
        predicates: [{ field: "context.environment", operator: "EQ", value: "staging" }],
      },
    ],
  },
  {
    id: "ops_forbid_hard_delete",
    domain: "Operations",
    label: "Forbid hard deletes",
    description: "Blocks any DELETE action where hardDelete is true.",
    build: () => [
      {
        ruleId: "forbid_hard_delete",
        effect: "FORBID",
        action: "DELETE",
        predicates: [{ field: "context.hardDelete", operator: "EQ", value: true }],
      },
    ],
  },
];

export function findTemplateCollisions(
  mandate: AgentMandateView,
  templateRules: MandateRule[],
): string[] {
  const existing = new Set(mandate.rules.map((r) => r.ruleId));
  return templateRules
    .map((r) => r.ruleId)
    .filter((id) => existing.has(id));
}

export function applyTemplateRules(
  mandate: AgentMandateView,
  templateRules: MandateRule[],
  replaceExisting: boolean,
): AgentMandateView {
  const existingIds = new Set(mandate.rules.map((r) => r.ruleId));
  const incoming = replaceExisting
    ? templateRules
    : templateRules.filter((r) => !existingIds.has(r.ruleId));
  const incomingIds = new Set(incoming.map((r) => r.ruleId));
  const kept = mandate.rules.filter((r) => !incomingIds.has(r.ruleId));
  return {
    ...mandate,
    rules: normalizeMandateRules([...kept, ...incoming]),
  };
}
