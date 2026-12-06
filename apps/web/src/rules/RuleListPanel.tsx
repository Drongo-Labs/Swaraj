import { useMemo, useRef, useState } from "react";
import type { MandateIssue } from "@swaraj/rules/browser";
import type { AgentMandateView, MandateRule } from "../api.js";
import {
  formatMandateJson,
  parseAndValidateMandateJson,
  type FieldIssue,
} from "./draftModel.js";
import { RuleEditorCard } from "./RuleEditorCard.js";
import {
  ACTION_SPECS,
  EFFECT_META,
  OPERATOR_LABELS,
  RULE_TEMPLATES,
  applyTemplateRules,
  filterRules,
  findTemplateCollisions,
  formatPredicateValueHuman,
  inferAssetUnit,
  removeRule,
  upsertRule,
  type RuleFilter,
  type RuleTemplate,
  type UnifiedActionKind,
} from "./schemaCatalog.js";

type Props = {
  slug: string;
  mandate: AgentMandateView;
  disabled?: boolean;
  lintIssues: MandateIssue[];
  fieldIssues: FieldIssue[];
  onChange: (next: AgentMandateView) => void;
};

export function RuleListPanel({
  slug,
  mandate,
  disabled = false,
  lintIssues,
  fieldIssues,
  onChange,
}: Props) {
  const [filter, setFilter] = useState<RuleFilter>({
    query: "",
    effect: "ALL",
    action: "ALL",
  });
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [creatingRule, setCreatingRule] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState<{
    template: RuleTemplate;
    rules: MandateRule[];
    collisions: string[];
  } | null>(null);
  const [showAllDomains, setShowAllDomains] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isGameProject = useMemo(
    () =>
      slug.toLowerCase().includes("zunno") ||
      slug.toLowerCase().includes("zolo") ||
      mandate.rules.some(
        (r) => r.ruleId.includes("wager") || r.ruleId.includes("wild_draw_four"),
      ),
    [slug, mandate.rules],
  );

  const visibleTemplates = useMemo(() => {
    if (showAllDomains || !isGameProject) return RULE_TEMPLATES;
    return RULE_TEMPLATES.filter((t) => t.domain === "Zunno / Games");
  }, [showAllDomains, isGameProject]);

  const filteredRules = useMemo(
    () => filterRules(mandate.rules, filter),
    [mandate.rules, filter],
  );

  const existingRuleIds = useMemo(
    () => mandate.rules.map((r) => r.ruleId),
    [mandate.rules],
  );

  const handlePickTemplate = (template: RuleTemplate) => {
    const rules = template.build(slug);
    const collisions = findTemplateCollisions(mandate, rules);
    if (collisions.length > 0) {
      setPendingTemplate({ template, rules, collisions });
      return;
    }
    onChange(applyTemplateRules(mandate, rules, false));
  };

  const handleExportJson = () => {
    const blob = new Blob([formatMandateJson(mandate)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${mandate.mandateId || slug}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseAndValidateMandateJson(text);
      if (!parsed.ok) {
        setImportError(
          parsed.parseError
            ? `Import failed (invalid JSON): ${parsed.parseError}`
            : `Import failed (${parsed.issues.length} schema issue${parsed.issues.length === 1 ? "" : "s"}): ${parsed.issues[0]?.path} — ${parsed.issues[0]?.message}`,
        );
        return;
      }
      setImportError(null);
      onChange(parsed.wire);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Could not read file.");
    }
  };

  const ruleLintMap = useMemo(() => {
    const map = new Map<string, MandateIssue[]>();
    for (const issue of lintIssues) {
      if (!issue.ruleId) continue;
      map.set(issue.ruleId, [...(map.get(issue.ruleId) ?? []), issue]);
    }
    return map;
  }, [lintIssues]);

  const ruleFieldIssues = (ruleIndex: number) =>
    fieldIssues.filter(
      (i) => i.path === `rules.${ruleIndex}` || i.path.startsWith(`rules.${ruleIndex}.`),
    );

  return (
    <section className="re-rules-section" aria-label="Mandate rules">
      <div className="re-precedence-bar">
        <span>
          <strong>Precedence:</strong>{" "}
          <span className="re-pill re-pill-forbid">1. FORBID</span> →{" "}
          <span className="re-pill re-pill-approval">2. REQUIRE_APPROVAL</span> →{" "}
          <span className="re-pill re-pill-permit">3. PERMIT</span> →{" "}
          <span className="re-pill">Default DENY</span>
        </span>
        <div className="re-inline-row">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              void handleImportFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            className="btn-ghost"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
          >
            Import JSON
          </button>
          <button type="button" className="btn-ghost" onClick={handleExportJson}>
            Export JSON
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={disabled}
            onClick={() => {
              setEditingRuleId(null);
              setCreatingRule(true);
            }}
          >
            + Add rule
          </button>
        </div>
      </div>

      {importError && <p className="re-inline-err">{importError}</p>}

      {/* Search & filters */}
      <div className="re-filter-bar">
        <input
          type="search"
          aria-label="Search rules"
          value={filter.query}
          onChange={(e) => setFilter({ ...filter, query: e.target.value })}
          placeholder="Search rule ID, field, param, or value…"
        />
        <select
          aria-label="Filter by effect"
          value={filter.effect}
          onChange={(e) =>
            setFilter({ ...filter, effect: e.target.value as RuleFilter["effect"] })
          }
        >
          <option value="ALL">All effects</option>
          <option value="FORBID">Forbid</option>
          <option value="REQUIRE_APPROVAL">Require approval</option>
          <option value="PERMIT">Permit</option>
        </select>
        <select
          aria-label="Filter by action type"
          value={filter.action}
          onChange={(e) =>
            setFilter({
              ...filter,
              action: e.target.value as "ALL" | UnifiedActionKind,
            })
          }
        >
          <option value="ALL">All actions</option>
          {ACTION_SPECS.map((spec) => (
            <option key={spec.action} value={spec.action}>
              {spec.label} ({spec.action})
            </option>
          ))}
        </select>
        <span className="re-hint">
          Showing {filteredRules.length} of {mandate.rules.length}
        </span>
      </div>

      {/* Domain templates */}
      <details className="re-templates">
        <summary>
          Rule templates ({visibleTemplates.length}
          {isGameProject && !showAllDomains ? " for this project" : ""})
        </summary>
        {isGameProject && (
          <div className="re-inline-row" style={{ marginTop: "0.6rem" }}>
            <label className="re-checkbox">
              <input
                type="checkbox"
                checked={showAllDomains}
                onChange={(e) => setShowAllDomains(e.target.checked)}
              />
              <span>Show templates for other domains (trading, ops)</span>
            </label>
          </div>
        )}
        <div className="re-template-grid">
          {visibleTemplates.map((tpl) => (
            <div key={tpl.id} className="re-template-card">
              <span className="re-hint">{tpl.domain}</span>
              <strong>{tpl.label}</strong>
              <p className="re-hint">{tpl.description}</p>
              <button
                type="button"
                className="btn-ghost"
                disabled={disabled}
                onClick={() => handlePickTemplate(tpl)}
              >
                Apply template
              </button>
            </div>
          ))}
        </div>
      </details>

      {pendingTemplate && (
        <div className="re-collision-banner" role="alert">
          <p>
            <strong>Template collision:</strong> "{pendingTemplate.template.label}" shares rule ID
            {pendingTemplate.collisions.length === 1 ? "" : "s"}{" "}
            <code>{pendingTemplate.collisions.join(", ")}</code> with your current draft.
          </p>
          <div className="re-inline-row">
            <button
              type="button"
              className="btn-primary"
              onClick={() => {
                onChange(applyTemplateRules(mandate, pendingTemplate.rules, true));
                setPendingTemplate(null);
              }}
            >
              Replace colliding rules
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                onChange(applyTemplateRules(mandate, pendingTemplate.rules, false));
                setPendingTemplate(null);
              }}
            >
              Keep existing &amp; add non-colliding
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setPendingTemplate(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* New rule form */}
      {creatingRule && (
        <RuleEditorCard
          isNew
          rule={{
            ruleId: `rule_${mandate.rules.length + 1}`,
            effect: "PERMIT",
            action: "PAYMENT",
            predicates: [],
          }}
          existingRuleIds={existingRuleIds}
          disabled={disabled}
          onSave={(nextRule) => {
            onChange(upsertRule(mandate, nextRule));
            setCreatingRule(false);
          }}
          onCancel={() => setCreatingRule(false)}
        />
      )}

      {/* Rule list */}
      {filteredRules.length === 0 ? (
        <p className="re-empty">
          {mandate.rules.length === 0
            ? "No rules yet. Every action is blocked by default deny until you add a PERMIT rule or apply a template."
            : "No rules match the current search or filter."}
        </p>
      ) : (
        <ul className="re-rule-list">
          {filteredRules.map((rule) => {
            const ruleIndex = mandate.rules.findIndex((r) => r.ruleId === rule.ruleId);
            const isEditing = editingRuleId === rule.ruleId;
            const assetUnit = inferAssetUnit(rule);
            const rLint = ruleLintMap.get(rule.ruleId) ?? [];
            const rField = ruleIndex >= 0 ? ruleFieldIssues(ruleIndex) : [];

            return (
              <li key={rule.ruleId} className="re-rule-item">
                {isEditing ? (
                  <RuleEditorCard
                    rule={rule}
                    existingRuleIds={existingRuleIds}
                    disabled={disabled}
                    lintIssues={rLint}
                    fieldIssues={rField}
                    onSave={(nextRule) => {
                      onChange(upsertRule(mandate, nextRule, rule.ruleId));
                      setEditingRuleId(null);
                    }}
                    onCancel={() => setEditingRuleId(null)}
                    onDelete={() => {
                      onChange(removeRule(mandate, rule.ruleId));
                      setEditingRuleId(null);
                    }}
                  />
                ) : (
                  <div className="re-rule-summary">
                    <div className="re-rule-meta">
                      <span
                        className={`re-pill re-pill-${rule.effect.toLowerCase()}`}
                        title={EFFECT_META[rule.effect].summary}
                      >
                        {rule.effect}
                      </span>
                      <span className="re-pill">{rule.action}</span>
                      <code className="re-rule-id">{rule.ruleId}</code>
                      {rLint.length > 0 && (
                        <span className="re-pill re-pill-warn">
                          {rLint.length} lint warning{rLint.length === 1 ? "" : "s"}
                        </span>
                      )}
                      {rField.length > 0 && (
                        <span className="re-pill re-pill-err">
                          {rField.length} error{rField.length === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>

                    <div className="re-pred-chips">
                      {rule.predicates.length === 0 ? (
                        <span className="re-hint">Matches every {rule.action} action</span>
                      ) : (
                        rule.predicates.map((p, idx) => (
                          <span key={idx} className="re-chip">
                            {idx > 0 && <em>AND </em>}
                            <code>{p.name ? `${p.field}[${p.name}]` : p.field}</code>{" "}
                            {OPERATOR_LABELS[p.operator] ?? p.operator}{" "}
                            <strong>{formatPredicateValueHuman(p, assetUnit)}</strong>
                          </span>
                        ))
                      )}
                    </div>

                    <div className="re-inline-row">
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => {
                          setCreatingRule(false);
                          setEditingRuleId(rule.ruleId);
                        }}
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
