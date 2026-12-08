import { useState } from "react";
import type { MandateIssue } from "@swaraj/rules/browser";
import type { MandatePredicate, MandateRule } from "../api.js";
import type { FieldIssue } from "./draftModel.js";
import {
  ACTION_SPECS,
  EFFECT_META,
  FIELD_SPECS,
  KNOWN_ASSETS,
  OPERATOR_LABELS,
  atomicToDecimalString,
  decimalToAtomicString,
  defaultPredicateForField,
  getFieldsForAction,
  inferAssetUnit,
  isFieldValidForAction,
  sortUniqueStrings,
  type AssetUnit,
} from "./schemaCatalog.js";

type Props = {
  rule: MandateRule;
  isNew?: boolean;
  existingRuleIds: string[];
  disabled?: boolean;
  lintIssues?: MandateIssue[];
  fieldIssues?: FieldIssue[];
  onSave: (next: MandateRule) => void;
  onCancel: () => void;
  onDelete?: () => void;
};

type AmountInputProps = {
  value: string;
  assetUnit: AssetUnit | null;
  showRaw: boolean;
  disabled: boolean;
  onChange: (nextAtomic: string) => void;
};

function AmountPredicateInput({
  value,
  assetUnit,
  showRaw,
  disabled,
  onChange,
}: AmountInputProps) {
  const [unitOverride, setUnitOverride] = useState<string>(assetUnit?.symbol ?? "");
  const effectiveUnit =
    (unitOverride && KNOWN_ASSETS[unitOverride]) || assetUnit || null;

  const [draftHuman, setDraftHuman] = useState<string>(() =>
    effectiveUnit && /^\d+$/.test(value)
      ? atomicToDecimalString(value, effectiveUnit.decimals)
      : value,
  );
  const [unitError, setUnitError] = useState<string | null>(null);

  if (showRaw || !effectiveUnit) {
    return (
      <div className="re-amount-wrap">
        <input
          type="text"
          className="mono"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\s+/g, ""))}
          placeholder="Atomic integer string (e.g. 5000000)"
        />
        <select
          aria-label="Display asset unit"
          disabled={disabled}
          value={unitOverride}
          onChange={(e) => {
            const sym = e.target.value;
            setUnitOverride(sym);
            const unit = KNOWN_ASSETS[sym];
            if (unit && /^\d+$/.test(value)) {
              setDraftHuman(atomicToDecimalString(value, unit.decimals));
              setUnitError(null);
            }
          }}
        >
          <option value="">Raw units</option>
          {Object.keys(KNOWN_ASSETS).map((sym) => (
            <option key={sym} value={sym}>{sym}</option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="re-amount-wrap">
      <input
        type="text"
        disabled={disabled}
        value={draftHuman}
        onChange={(e) => {
          const text = e.target.value;
          setDraftHuman(text);
          const conv = decimalToAtomicString(text, effectiveUnit.decimals);
          if (conv.ok) {
            setUnitError(null);
            onChange(conv.atomic);
          } else {
            setUnitError(conv.error);
          }
        }}
        placeholder={`Amount in ${effectiveUnit.symbol}`}
      />
      <span className="re-unit-badge" title={`${effectiveUnit.decimals} decimals · raw: ${value}`}>
        {effectiveUnit.symbol}
      </span>
      <small className="re-hint mono">raw: {value}</small>
      {unitError && <small className="re-inline-err">{unitError}</small>}
    </div>
  );
}

export function RuleEditorCard({
  rule,
  isNew = false,
  existingRuleIds,
  disabled = false,
  lintIssues = [],
  fieldIssues = [],
  onSave,
  onCancel,
  onDelete,
}: Props) {
  const [draft, setDraft] = useState<MandateRule>(() => structuredClone(rule));
  const [showRawAmounts, setShowRawAmounts] = useState(false);
  const [confirmCatchAll, setConfirmCatchAll] = useState(false);
  const [actionDropNote, setActionDropNote] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const validFields = getFieldsForAction(draft.action);
  const assetUnit = inferAssetUnit(draft);

  const trimmedId = draft.ruleId.trim();
  const idCollision =
    trimmedId.length > 0 &&
    trimmedId !== rule.ruleId &&
    existingRuleIds.includes(trimmedId);

  const handleActionChange = (nextAction: string) => {
    const kept = draft.predicates.filter((p) => isFieldValidForAction(nextAction, p.field));
    const dropped = draft.predicates.length - kept.length;
    setActionDropNote(
      dropped > 0
        ? `Removed ${dropped} condition${dropped === 1 ? "" : "s"} incompatible with ${nextAction}.`
        : null,
    );
    setDraft({ ...draft, action: nextAction, predicates: kept });
  };

  const updatePredicate = (index: number, next: MandatePredicate) => {
    const predicates = draft.predicates.map((p, i) => (i === index ? next : p));
    setDraft({ ...draft, predicates });
  };

  const removePredicate = (index: number) => {
    setDraft({
      ...draft,
      predicates: draft.predicates.filter((_, i) => i !== index),
    });
  };

  const addPredicate = () => {
    const preferred = validFields.find(
      (f) => !draft.predicates.some((p) => p.field === f.field),
    ) ?? validFields[0];
    if (!preferred) return;
    setDraft({
      ...draft,
      predicates: [...draft.predicates, defaultPredicateForField(preferred.field)],
    });
    setConfirmCatchAll(false);
  };

  const handleSubmit = () => {
    if (!trimmedId) {
      setLocalError("Rule ID is required.");
      return;
    }
    if (idCollision) {
      setLocalError(`Another rule already uses ID "${trimmedId}".`);
      return;
    }
    if (draft.predicates.length === 0 && !confirmCatchAll) {
      setLocalError(
        `This rule has no conditions and will match every ${draft.action} action. Confirm catch-all below to apply.`,
      );
      return;
    }
    setLocalError(null);
    onSave({ ...draft, ruleId: trimmedId });
  };

  return (
    <div className="re-card" role="region" aria-label={`Edit rule ${draft.ruleId || "new rule"}`}>
      <div className="re-card-grid">
        <label className="re-field">
          <span>Rule ID</span>
          <input
            type="text"
            className="mono"
            disabled={disabled}
            value={draft.ruleId}
            onChange={(e) => {
              setDraft({ ...draft, ruleId: e.target.value });
              setLocalError(null);
            }}
            placeholder="e.g. permit_action_in_cap"
          />
          {idCollision && (
            <small className="re-inline-err">Rule ID already exists in this mandate.</small>
          )}
        </label>

        <label className="re-field">
          <span>Effect</span>
          <select
            disabled={disabled}
            value={draft.effect}
            onChange={(e) =>
              setDraft({
                ...draft,
                effect: e.target.value as MandateRule["effect"],
              })
            }
          >
            <option value="FORBID">FORBID (always wins)</option>
            <option value="REQUIRE_APPROVAL">REQUIRE_APPROVAL (human review)</option>
            <option value="PERMIT">PERMIT (allow if not forbidden)</option>
          </select>
          <small className="re-hint">{EFFECT_META[draft.effect].summary}</small>
        </label>

        <label className="re-field">
          <span>Action type</span>
          <select
            disabled={disabled}
            value={draft.action}
            onChange={(e) => handleActionChange(e.target.value)}
          >
            {ACTION_SPECS.map((spec) => (
              <option key={spec.action} value={spec.action}>
                {spec.label} ({spec.action})
              </option>
            ))}
          </select>
        </label>
      </div>

      {actionDropNote && <p className="re-note">{actionDropNote}</p>}

      <div className="re-conditions-head">
        <div>
          <strong>Conditions</strong>{" "}
          <span className="re-hint">All conditions combine with AND (every condition must match).</span>
        </div>
        <div className="re-inline-row">
          <label className="re-checkbox">
            <input
              type="checkbox"
              checked={showRawAmounts}
              onChange={(e) => setShowRawAmounts(e.target.checked)}
            />
            <span>Raw atomic values</span>
          </label>
          <button type="button" className="btn-ghost" disabled={disabled} onClick={addPredicate}>
            + Add condition
          </button>
        </div>
      </div>

      {draft.predicates.length === 0 ? (
        <div className="re-catchall-box">
          <p>
            <strong>Catch-all rule:</strong> No conditions are set. This rule will match{" "}
            <em>every</em> <code>{draft.action}</code> action.
          </p>
          <label className="re-checkbox">
            <input
              type="checkbox"
              disabled={disabled}
              checked={confirmCatchAll}
              onChange={(e) => {
                setConfirmCatchAll(e.target.checked);
                setLocalError(null);
              }}
            />
            <span>I confirm this rule should match all {draft.action} actions.</span>
          </label>
        </div>
      ) : (
        <ul className="re-pred-list">
          {draft.predicates.map((pred, idx) => {
            const spec = FIELD_SPECS[pred.field];
            const ops = spec?.operators ?? ["EQ"];
            const isParam =
              spec?.kind === "param_atomic" ||
              spec?.kind === "param_string" ||
              spec?.kind === "param_bool";

            return (
              <li key={idx} className="re-pred-row">
                {idx > 0 && <span className="re-and-badge">AND</span>}

                <select
                  aria-label="Condition field"
                  disabled={disabled}
                  value={pred.field}
                  onChange={(e) =>
                    updatePredicate(idx, defaultPredicateForField(e.target.value))
                  }
                >
                  {validFields.map((f) => (
                    <option key={f.field} value={f.field}>
                      {f.label} ({f.field})
                    </option>
                  ))}
                </select>

                {isParam && (
                  <input
                    type="text"
                    className="mono"
                    aria-label="Custom parameter name"
                    disabled={disabled}
                    value={pred.name ?? ""}
                    onChange={(e) =>
                      updatePredicate(idx, { ...pred, name: e.target.value })
                    }
                    placeholder="paramName"
                  />
                )}

                <select
                  aria-label="Condition operator"
                  disabled={disabled}
                  value={pred.operator}
                  onChange={(e) => {
                    const nextOp = e.target.value;
                    if (nextOp === "IN") {
                      const seed =
                        pred.values && pred.values.length > 0
                          ? pred.values
                          : pred.value
                            ? [String(pred.value)]
                            : [];
                      updatePredicate(idx, {
                        field: pred.field,
                        operator: "IN",
                        values: sortUniqueStrings(seed),
                      });
                    } else if (pred.operator === "IN") {
                      updatePredicate(idx, {
                        field: pred.field,
                        operator: nextOp,
                        value: pred.values?.[0] ?? "",
                      });
                    } else {
                      updatePredicate(idx, { ...pred, operator: nextOp });
                    }
                  }}
                >
                  {ops.map((op) => (
                    <option key={op} value={op}>
                      {OPERATOR_LABELS[op] ?? op}
                    </option>
                  ))}
                </select>

                {/* Typed value editor */}
                {pred.operator === "IN" ? (
                  <input
                    type="text"
                    aria-label="Comma-separated list values"
                    disabled={disabled}
                    value={(pred.values ?? []).join(", ")}
                    onChange={(e) =>
                      updatePredicate(idx, {
                        field: pred.field,
                        operator: "IN",
                        values: e.target.value.split(",").map((v) => v.trim()),
                      })
                    }
                    placeholder="draw_card, play_card"
                  />
                ) : spec?.kind === "boolean" || spec?.kind === "param_bool" ? (
                  <select
                    aria-label="Boolean value"
                    disabled={disabled}
                    value={pred.value ? "true" : "false"}
                    onChange={(e) =>
                      updatePredicate(idx, { ...pred, value: e.target.value === "true" })
                    }
                  >
                    <option value="true">true</option>
                    <option value="false">false</option>
                  </select>
                ) : spec?.kind === "atomic" ? (
                  <AmountPredicateInput
                    value={String(pred.value ?? "0")}
                    assetUnit={assetUnit}
                    showRaw={showRawAmounts}
                    disabled={disabled}
                    onChange={(atomic) =>
                      updatePredicate(idx, { ...pred, value: atomic })
                    }
                  />
                ) : spec?.kind === "integer" ? (
                  <input
                    type="number"
                    min={0}
                    step={1}
                    aria-label="Integer value"
                    disabled={disabled}
                    value={Number(pred.value ?? 0)}
                    onChange={(e) => {
                      const n = Number.parseInt(e.target.value, 10);
                      updatePredicate(idx, {
                        ...pred,
                        value: Number.isFinite(n) && n >= 0 ? n : 0,
                      });
                    }}
                  />
                ) : spec?.kind === "param_atomic" ? (
                  <input
                    type="text"
                    className="mono"
                    aria-label="Integer parameter value"
                    disabled={disabled}
                    value={String(pred.value ?? "0")}
                    onChange={(e) =>
                      updatePredicate(idx, {
                        ...pred,
                        value: e.target.value.replace(/\s+/g, ""),
                      })
                    }
                    placeholder="104"
                  />
                ) : (
                  <input
                    type="text"
                    aria-label="String value"
                    disabled={disabled}
                    value={String(pred.value ?? "")}
                    onChange={(e) =>
                      updatePredicate(idx, { ...pred, value: e.target.value })
                    }
                    placeholder={spec?.placeholder ?? "value"}
                  />
                )}

                <button
                  type="button"
                  className="btn-ghost re-icon-x"
                  aria-label={`Remove condition ${idx + 1}`}
                  disabled={disabled}
                  onClick={() => removePredicate(idx)}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {(localError || fieldIssues.length > 0 || lintIssues.length > 0) && (
        <div className="re-issues-box">
          {localError && <p className="re-inline-err">{localError}</p>}
          {fieldIssues.map((issue, idx) => (
            <p key={`f-${idx}`} className="re-inline-err">
              <code>{issue.path}</code>: {issue.message}
            </p>
          ))}
          {lintIssues.map((issue, idx) => (
            <p key={`l-${idx}`} className="re-lint-warn">
              <strong>{issue.code}</strong>: {issue.message}
            </p>
          ))}
        </div>
      )}

      <div className="re-card-actions">
        <button type="button" className="btn-primary" disabled={disabled} onClick={handleSubmit}>
          {isNew ? "Add rule" : "Apply rule changes"}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        {!isNew && onDelete && (
          <button
            type="button"
            className="btn-danger"
            disabled={disabled}
            onClick={onDelete}
          >
            Delete rule
          </button>
        )}
      </div>
    </div>
  );
}
