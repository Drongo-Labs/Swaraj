import { useEffect, useMemo, useState } from "react";
import type { MandateDecision } from "@swaraj/rules/browser";
import type { AgentMandateView } from "../api.js";
import {
  ACTION_SPECS,
  KNOWN_ASSETS,
  atomicToDecimalString,
  decimalToAtomicString,
  type UnifiedActionKind,
} from "./schemaCatalog.js";
import {
  createDefaultSimulationInput,
  simulateDraftVsActive,
  type SimulationFormInput,
} from "./simulation.js";

type Props = {
  slug: string;
  draftMandate: AgentMandateView | null;
  activeMandate: AgentMandateView | null;
};

function DecisionCard({
  title,
  decision,
  emptyMessage,
}: {
  title: string;
  decision: MandateDecision | null;
  emptyMessage?: string;
}) {
  if (!decision) {
    return (
      <div className="re-sim-card">
        <h4>{title}</h4>
        <p className="re-hint">{emptyMessage ?? "Not available."}</p>
      </div>
    );
  }
  const tone =
    decision.decision === "ALLOW"
      ? "allow"
      : decision.decision === "NEEDS_APPROVAL"
        ? "approval"
        : "block";

  return (
    <div className={`re-sim-card re-sim-${tone}`}>
      <div className="re-sim-card-head">
        <h4>{title}</h4>
        <span className={`re-pill re-pill-${tone}`}>{decision.decision}</span>
      </div>
      <p className="re-hint">
        Reason: <code>{decision.reason}</code>
      </p>
      {decision.matchedRuleIds.length > 0 ? (
        <p className="re-hint">
          Matched rules: <code>{decision.matchedRuleIds.join(", ")}</code>
        </p>
      ) : (
        <p className="re-hint">Matched rules: none</p>
      )}
    </div>
  );
}

export function SimulationPanel({ slug, draftMandate, activeMandate }: Props) {
  const [form, setForm] = useState<SimulationFormInput>(() =>
    createDefaultSimulationInput(draftMandate, slug),
  );
  const [initializedFor, setInitializedFor] = useState<string>(
    `${slug}:${draftMandate ? "loaded" : "pending"}`,
  );
  const [userEditedAgent, setUserEditedAgent] = useState(false);
  const [humanAmountError, setHumanAmountError] = useState<string | null>(null);

  useEffect(() => {
    const nextKey = `${slug}:${draftMandate ? "loaded" : "pending"}`;
    if (nextKey !== initializedFor) {
      setForm(createDefaultSimulationInput(draftMandate, slug));
      setInitializedFor(nextKey);
      setUserEditedAgent(false);
      setHumanAmountError(null);
    }
  }, [slug, draftMandate, initializedFor]);

  // Sync agent & validity timestamp once the mandate loads (without clobbering manual edits).
  useEffect(() => {
    if (!draftMandate) return;
    setForm((prev) => {
      const nextAgent =
        !userEditedAgent && draftMandate.agent && draftMandate.agent !== "*"
          ? draftMandate.agent
          : prev.agent;
      const inWindow =
        prev.timestamp >= draftMandate.validFrom &&
        prev.timestamp < draftMandate.validUntil;
      const nextTimestamp =
        !inWindow && draftMandate.validUntil > draftMandate.validFrom
          ? Math.floor(
              draftMandate.validFrom +
                (draftMandate.validUntil - draftMandate.validFrom) / 4,
            )
          : prev.timestamp;
      if (nextAgent === prev.agent && nextTimestamp === prev.timestamp) return prev;
      return { ...prev, agent: nextAgent, timestamp: nextTimestamp };
    });
  }, [draftMandate?.agent, draftMandate?.validFrom, draftMandate?.validUntil, userEditedAgent]);

  const result = useMemo(() => {
    if (!draftMandate) return null;
    return simulateDraftVsActive(draftMandate, activeMandate, form);
  }, [draftMandate, activeMandate, form]);

  const assetSymbol =
    form.action === "SPOT_TRADE" ? form.assetIn.toUpperCase() : form.currency.toUpperCase();
  const knownUnit = KNOWN_ASSETS[assetSymbol] ?? null;

  return (
    <section className="re-panel" aria-label="Browser mandate simulation">
      <div className="re-panel-head">
        <div>
          <h3>Simulate Action</h3>
          <p className="re-hint">
            <strong>Mandate evaluation only</strong> — runs locally in your browser using the shared
            rule engine. Never calls execution routes, issues capabilities, creates receipts, or
            spends funds.
          </p>
        </div>
      </div>

      {/* Action form */}
      <div className="re-sim-grid">
        <label className="re-field">
          <span>Action type</span>
          <select
            value={form.action}
            onChange={(e) =>
              setForm({ ...form, action: e.target.value as UnifiedActionKind })
            }
          >
            {ACTION_SPECS.map((s) => (
              <option key={s.action} value={s.action}>
                {s.label} ({s.action})
              </option>
            ))}
          </select>
        </label>

        <label className="re-field">
          <span>Agent ID</span>
          <input
            type="text"
            value={form.agent}
            onChange={(e) => {
              setUserEditedAgent(true);
              setForm({ ...form, agent: e.target.value });
            }}
          />
        </label>

        {(form.action === "PAYMENT" || form.action === "REFUND") && (
          <>
            <label className="re-field">
              <span>Service</span>
              <input
                type="text"
                value={form.service}
                onChange={(e) => setForm({ ...form, service: e.target.value })}
              />
            </label>
            <label className="re-field">
              <span>Currency</span>
              <input
                type="text"
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
              />
            </label>
            <label className="re-field">
              <span>
                Amount {knownUnit ? `(${knownUnit.symbol})` : "(atomic integer)"}
              </span>
              <input
                type="text"
                value={
                  knownUnit && /^\d+$/.test(form.amount)
                    ? atomicToDecimalString(form.amount, knownUnit.decimals)
                    : form.amount
                }
                onChange={(e) => {
                  const text = e.target.value;
                  if (knownUnit) {
                    const conv = decimalToAtomicString(text, knownUnit.decimals);
                    if (conv.ok) {
                      setHumanAmountError(null);
                      setForm({ ...form, amount: conv.atomic });
                    } else {
                      setHumanAmountError(conv.error);
                    }
                  } else {
                    setForm({ ...form, amount: text });
                  }
                }}
              />
              <small className="re-hint mono">raw: {form.amount}</small>
              {humanAmountError && <small className="re-inline-err">{humanAmountError}</small>}
            </label>
          </>
        )}

        {form.action === "SPOT_TRADE" && (
          <>
            <label className="re-field">
              <span>Venue</span>
              <input
                type="text"
                value={form.venue}
                onChange={(e) => setForm({ ...form, venue: e.target.value })}
              />
            </label>
            <label className="re-field">
              <span>Asset In</span>
              <input
                type="text"
                value={form.assetIn}
                onChange={(e) => setForm({ ...form, assetIn: e.target.value })}
              />
            </label>
            <label className="re-field">
              <span>Asset Out</span>
              <input
                type="text"
                value={form.assetOut}
                onChange={(e) => setForm({ ...form, assetOut: e.target.value })}
              />
            </label>
            <label className="re-field">
              <span>Amount (atomic)</span>
              <input
                type="text"
                className="mono"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </label>
            <label className="re-field">
              <span>Slippage (bps)</span>
              <input
                type="number"
                min={0}
                value={form.slippageBps}
                onChange={(e) =>
                  setForm({ ...form, slippageBps: Number.parseInt(e.target.value, 10) || 0 })
                }
              />
            </label>
          </>
        )}

        {form.action === "APP_ACTION" && (
          <>
            <label className="re-field">
              <span>App</span>
              <input
                type="text"
                value={form.app}
                onChange={(e) => setForm({ ...form, app: e.target.value })}
              />
            </label>
            <label className="re-field">
              <span>Action Name</span>
              <input
                type="text"
                value={form.actionName}
                onChange={(e) => setForm({ ...form, actionName: e.target.value })}
              />
            </label>
            <div className="re-field re-field-wide">
              <div className="re-params-head">
                <span>Custom Params</span>
                <button
                  type="button"
                  className="btn-ghost re-btn-sm"
                  onClick={() =>
                    setForm({
                      ...form,
                      params: [...form.params, { name: "", kind: "string", value: "" }],
                    })
                  }
                >
                  + Add param
                </button>
              </div>
              <datalist id={`sim-param-names-${slug}`}>
                {[
                  ...new Set(
                    (draftMandate?.rules ?? [])
                      .flatMap((r) => r.predicates)
                      .map((p) => p.name)
                      .filter((n): n is string => Boolean(n)),
                  ),
                ].map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              {form.params.length === 0 ? (
                <p className="re-hint">No custom params added. Click + Add param to include APP_ACTION params.</p>
              ) : (
                <div className="re-params-table">
                  {form.params.map((entry, idx) => (
                    <div key={idx} className="re-param-row">
                      <input
                        type="text"
                        className="mono"
                        list={`sim-param-names-${slug}`}
                        aria-label="Param name"
                        value={entry.name}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            params: form.params.map((p, i) =>
                              i === idx ? { ...p, name: e.target.value } : p,
                            ),
                          })
                        }
                        placeholder="Param name"
                      />
                      <select
                        aria-label="Param type"
                        value={entry.kind}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            params: form.params.map((p, i) =>
                              i === idx
                                ? {
                                    ...p,
                                    kind: e.target.value as "atomic" | "string" | "boolean",
                                    value: e.target.value === "boolean" ? "true" : p.value,
                                  }
                                : p,
                            ),
                          })
                        }
                      >
                        <option value="atomic">Integer</option>
                        <option value="string">String</option>
                        <option value="boolean">Boolean</option>
                      </select>
                      {entry.kind === "boolean" ? (
                        <select
                          aria-label="Param value"
                          value={entry.value}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              params: form.params.map((p, i) =>
                                i === idx ? { ...p, value: e.target.value } : p,
                              ),
                            })
                          }
                        >
                          <option value="true">true</option>
                          <option value="false">false</option>
                        </select>
                      ) : (
                        <input
                          type="text"
                          aria-label="Param value"
                          value={entry.value}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              params: form.params.map((p, i) =>
                                i === idx ? { ...p, value: e.target.value } : p,
                              ),
                            })
                          }
                          placeholder={entry.kind === "atomic" ? "Integer value" : "Value"}
                        />
                      )}
                      <button
                        type="button"
                        className="btn-ghost re-icon-x"
                        aria-label={`Remove param ${entry.name || idx + 1}`}
                        onClick={() =>
                          setForm({
                            ...form,
                            params: form.params.filter((_, i) => i !== idx),
                          })
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {form.action === "DEPLOY" && (
          <>
            <label className="re-field">
              <span>Repository</span>
              <input
                type="text"
                value={form.repo}
                onChange={(e) => setForm({ ...form, repo: e.target.value })}
              />
            </label>
            <label className="re-field">
              <span>Environment</span>
              <input
                type="text"
                value={form.environment}
                onChange={(e) => setForm({ ...form, environment: e.target.value })}
              />
            </label>
          </>
        )}

        {form.action === "DELETE" && (
          <>
            <label className="re-field">
              <span>Service</span>
              <input
                type="text"
                value={form.service}
                onChange={(e) => setForm({ ...form, service: e.target.value })}
              />
            </label>
            <label className="re-checkbox">
              <input
                type="checkbox"
                checked={form.hardDelete}
                onChange={(e) => setForm({ ...form, hardDelete: e.target.checked })}
              />
              <span>Hard delete</span>
            </label>
          </>
        )}

        <label className="re-checkbox">
          <input
            type="checkbox"
            checked={form.untrustedProvenance}
            onChange={(e) => setForm({ ...form, untrustedProvenance: e.target.checked })}
          />
          <span>Simulate untrusted provenance</span>
        </label>
      </div>

      {/* Side-by-side comparison */}
      {result ? (
        <div className="re-sim-results">
          <div className="re-sim-compare">
            <DecisionCard
              title="Active gateway mandate"
              decision={result.active}
              emptyMessage="No active gateway mandate baseline."
            />
            <DecisionCard title="Current draft (simulated)" decision={result.draft} />
          </div>

          {result.changed && (
            <p className="re-diff-callout">
              <strong>Outcome changes:</strong>{" "}
              <code>{result.active?.decision}</code> → <code>{result.draft.decision}</code>
            </p>
          )}

          <div className="re-sim-explain">
            <strong>Why:</strong> {result.explanation}
          </div>
        </div>
      ) : (
        <p className="re-hint">Create or fix your draft mandate to run simulation.</p>
      )}
    </section>
  );
}
