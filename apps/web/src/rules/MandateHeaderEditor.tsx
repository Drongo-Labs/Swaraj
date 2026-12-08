import { useEffect, useRef } from "react";
import type { AgentMandateView } from "../api.js";
import type { FieldIssue } from "./draftModel.js";

type Props = {
  slug?: string;
  mandate: AgentMandateView;
  disabled?: boolean;
  issues: FieldIssue[];
  onChange: (next: AgentMandateView) => void;
};

function toLocalDatetimeValue(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalDatetimeValue(val: string, fallback: number): number {
  if (!val) return fallback;
  const parsed = Date.parse(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatShortDate(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return String(ms);
  }
}

const HEADER_PREFIXES = [
  "mandateId",
  "version",
  "agent",
  "validFrom",
  "validUntil",
  "agentSigner",
  "programCertifier",
];

function fieldIssues(issues: FieldIssue[], prefix: string): FieldIssue[] {
  return issues.filter((i) => i.path === prefix || i.path.startsWith(`${prefix}.`));
}

export function MandateHeaderEditor({
  slug,
  mandate,
  disabled = false,
  issues,
  onChange,
}: Props) {
  const isWildcardAgent = mandate.agent === "*";
  const lastSpecificAgent = useRef<string>(
    mandate.agent !== "*" ? mandate.agent : slug ? `${slug}-agent` : "project-agent",
  );

  useEffect(() => {
    if (mandate.agent && mandate.agent !== "*") {
      lastSpecificAgent.current = mandate.agent;
    }
  }, [mandate.agent]);

  const hasHeaderIssues = HEADER_PREFIXES.some(
    (prefix) => fieldIssues(issues, prefix).length > 0,
  );

  const updateOptionalAddress = (
    key: "agentSigner" | "programCertifier",
    raw: string,
  ) => {
    const trimmed = raw.trim();
    const next: AgentMandateView = { ...mandate };
    if (trimmed === "") {
      delete next[key];
    } else {
      next[key] = trimmed;
    }
    onChange(next);
  };

  return (
    <details className="re-templates re-scope-details" open={hasHeaderIssues || undefined}>
      <summary className="re-scope-summary">
        <div className="re-scope-meta">
          <strong>Scope &amp; Trust Anchors</strong>
          <span className="re-hint">
            Agent <code>{mandate.agent}</code>
          </span>
          <span className="re-hint">
            Valid until {formatShortDate(mandate.validUntil)}
          </span>
          {mandate.agentSigner && <span className="re-hint">Signed</span>}
          {mandate.programCertifier && <span className="re-hint">Certified</span>}
        </div>
        {hasHeaderIssues && <span className="re-pill re-pill-err">Needs attention</span>}
      </summary>

      <fieldset className="re-header-body" disabled={disabled}>
        <div className="re-header-grid">
          <label className="re-field">
            <span>Mandate ID</span>
            <input
              type="text"
              value={mandate.mandateId}
              onChange={(e) => onChange({ ...mandate, mandateId: e.target.value })}
              placeholder={`${slug || "project"}_mandate_v1`}
            />
            {fieldIssues(issues, "mandateId").map((i, idx) => (
              <small key={idx} className="re-inline-err">{i.message}</small>
            ))}
          </label>

          <label className="re-field">
            <span>Version</span>
            <input
              type="number"
              min={1}
              step={1}
              value={mandate.version}
              onChange={(e) => {
                const v = Number.parseInt(e.target.value, 10);
                onChange({ ...mandate, version: Number.isFinite(v) && v >= 1 ? v : 1 });
              }}
            />
            {fieldIssues(issues, "version").map((i, idx) => (
              <small key={idx} className="re-inline-err">{i.message}</small>
            ))}
          </label>

          <div className="re-field">
            <span>Agent scope</span>
            <div className="re-inline-row">
              <label className="re-checkbox">
                <input
                  type="checkbox"
                  checked={isWildcardAgent}
                  onChange={(e) =>
                    onChange({
                      ...mandate,
                      agent: e.target.checked
                        ? "*"
                        : lastSpecificAgent.current || (slug ? `${slug}-agent` : "project-agent"),
                    })
                  }
                />
                <span>Any agent (<code>*</code>)</span>
              </label>
              {!isWildcardAgent && (
                <input
                  type="text"
                  aria-label="Agent ID"
                  value={mandate.agent}
                  onChange={(e) => {
                    lastSpecificAgent.current = e.target.value;
                    onChange({ ...mandate, agent: e.target.value });
                  }}
                  placeholder={slug ? `${slug}-agent` : "agent-id"}
                />
              )}
            </div>
            {fieldIssues(issues, "agent").map((i, idx) => (
              <small key={idx} className="re-inline-err">{i.message}</small>
            ))}
          </div>

          <label className="re-field">
            <span>Valid from</span>
            <input
              type="datetime-local"
              value={toLocalDatetimeValue(mandate.validFrom)}
              onChange={(e) =>
                onChange({
                  ...mandate,
                  validFrom: fromLocalDatetimeValue(e.target.value, mandate.validFrom),
                })
              }
            />
            <small className="re-hint mono">Epoch ms: {mandate.validFrom}</small>
            {fieldIssues(issues, "validFrom").map((i, idx) => (
              <small key={idx} className="re-inline-err">{i.message}</small>
            ))}
          </label>

          <label className="re-field">
            <span>Valid until</span>
            <input
              type="datetime-local"
              value={toLocalDatetimeValue(mandate.validUntil)}
              onChange={(e) =>
                onChange({
                  ...mandate,
                  validUntil: fromLocalDatetimeValue(e.target.value, mandate.validUntil),
                })
              }
            />
            <small className="re-hint mono">Epoch ms: {mandate.validUntil}</small>
            {fieldIssues(issues, "validUntil").map((i, idx) => (
              <small key={idx} className="re-inline-err">{i.message}</small>
            ))}
          </label>

          <label className="re-field">
            <span>Agent signer (optional secp256k1 0x address)</span>
            <input
              type="text"
              className="mono"
              value={mandate.agentSigner ?? ""}
              onChange={(e) => updateOptionalAddress("agentSigner", e.target.value)}
              placeholder="0x0000000000000000000000000000000000000000"
            />
            {fieldIssues(issues, "agentSigner").map((i, idx) => (
              <small key={idx} className="re-inline-err">{i.message}</small>
            ))}
          </label>

          <label className="re-field">
            <span>Program certifier (optional secp256k1 0x address)</span>
            <input
              type="text"
              className="mono"
              value={mandate.programCertifier ?? ""}
              onChange={(e) => updateOptionalAddress("programCertifier", e.target.value)}
              placeholder="0x0000000000000000000000000000000000000000"
            />
            {fieldIssues(issues, "programCertifier").map((i, idx) => (
              <small key={idx} className="re-inline-err">{i.message}</small>
            ))}
          </label>
        </div>
      </fieldset>
    </details>
  );
}
