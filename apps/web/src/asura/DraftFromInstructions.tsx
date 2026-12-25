import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  requestAsuraDraft,
  type AgentMandateView,
  type AsuraDraftResponse,
  type AsuraPreviewSample,
  type AsuraProposal,
} from "../api.js";
import { composeClarification, interpretCap } from "./interpret.js";

type Props = {
  slug: string;
  expectedDraftRevision: string | null;
  canWrite: boolean;
  disabled: boolean;
  /** Accept saves the proposal through the draft path with the proposal's own revision. */
  onAccept: (mandate: AgentMandateView, proposalRevision: string | null) => Promise<boolean>;
  onConflict: () => void;
};

export function DraftFromInstructions({
  slug, expectedDraftRevision, canWrite, disabled, onAccept, onConflict,
}: Props) {
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AsuraDraftResponse | null>(null);
  const revisionRef = useRef(expectedDraftRevision);

  // A proposal is only valid against the revision it was drafted from. When the
  // draft revision moves (reload, conflict recovery, accept), drop the proposal
  // and make the owner draft again.
  useEffect(() => {
    if (revisionRef.current !== expectedDraftRevision) {
      revisionRef.current = expectedDraftRevision;
      setResult(null);
      setAnswer("");
      setError(null);
    }
  }, [expectedDraftRevision]);

  if (!canWrite) return null;

  function resetProposal() {
    setResult(null);
    setAnswer("");
    setError(null);
  }

  async function submit(nextInstruction: string) {
    setBusy(true);
    setError(null);
    try {
      const next = await requestAsuraDraft(slug, nextInstruction, expectedDraftRevision);
      setResult(next);
      if (next.kind === "clarification") setAnswer("");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        onConflict();
        setError("The draft changed. Reload and draft again.");
        return;
      }
      if (cause instanceof ApiError && cause.status === 503) {
        setError("Asura is unavailable until an OpenAI key is configured on the API.");
        return;
      }
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function onDraft(event: FormEvent) {
    event.preventDefault();
    const text = instruction.trim();
    if (!text) return;
    resetProposal();
    await submit(text);
  }

  async function onClarify(event: FormEvent) {
    event.preventDefault();
    const text = answer.trim();
    if (!text) return;
    // A clarification answer never produces a draft directly: it re-enters extraction.
    await submit(composeClarification(instruction, text));
  }

  const proposal = result?.kind === "proposal" ? result : null;

  return (
    <section className="asura-panel" aria-labelledby="asura-heading">
      <div className="asura-head">
        <div>
          <p className="mono-label" id="asura-heading">Asura</p>
          <p className="hint">Describe a limit in plain language. Asura drafts a reviewable mandate change; you still save and publish.</p>
        </div>
        <button
          type="button"
          className="btn-ghost"
          disabled={disabled || busy}
          onClick={() => {
            setOpen((value) => !value);
            resetProposal();
          }}
        >
          {open ? "Close" : "Draft from instructions"}
        </button>
      </div>

      {open && (
        <>
          <form className="asura-form" onSubmit={(event) => void onDraft(event)}>
            <label className="field">
              <span>Instruction</span>
              <textarea
                value={instruction}
                maxLength={500}
                rows={3}
                disabled={disabled || busy}
                placeholder="Cap USD payments at $50 per payment"
                onChange={(event) => setInstruction(event.target.value)}
              />
            </label>
            <button type="submit" className="cta" disabled={disabled || busy || !instruction.trim()}>
              {busy ? "Drafting…" : "Draft"}
            </button>
          </form>

          {error && <p className="err">{error}</p>}

          {result?.kind === "clarification" && (
            <form className="asura-form" onSubmit={(event) => void onClarify(event)}>
              <p className="gate-note"><strong>Need a detail.</strong> {result.question}</p>
              <label className="field">
                <span>Your answer</span>
                <input
                  value={answer}
                  maxLength={240}
                  disabled={disabled || busy}
                  onChange={(event) => setAnswer(event.target.value)}
                />
              </label>
              <button type="submit" className="cta" disabled={disabled || busy || !answer.trim()}>
                Continue
              </button>
            </form>
          )}

          {result?.kind === "unsupported" && (
            <p className="gate-note"><strong>Unsupported.</strong> {result.reason} Nothing was drafted.</p>
          )}

          {result?.kind === "ambiguous" && (
            <div className="gate-note">
              <strong>Ambiguous cap.</strong> {result.message} Candidates: {result.candidates.join(", ")}.
              Nothing was applied.
            </div>
          )}

          {proposal && (
            <ProposalReview
              proposal={proposal}
              busy={busy || disabled}
              onAccept={async (mandate, proposalRevision) => {
                setBusy(true);
                try {
                  await onAccept(mandate, proposalRevision);
                } finally {
                  setBusy(false);
                }
                // Drop the proposal either way: it was consumed by the accept,
                // or the draft moved and a stale proposal must not survive.
                resetProposal();
                setInstruction("");
              }}
              onDiscard={() => {
                resetProposal();
                setInstruction("");
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function ProposalReview({
  proposal, busy, onAccept, onDiscard,
}: {
  proposal: AsuraProposal;
  busy: boolean;
  onAccept: (mandate: AgentMandateView, proposalRevision: string | null) => Promise<unknown>;
  onDiscard: () => void;
}) {
  const interpretation = proposal.interpretation ?? interpretCap(proposal.extraction);
  return (
    <div className="asura-proposal">
      <p className="gate-note">
        <strong>I understood:</strong> {interpretation}. Review the interpretation, not just the JSON.
      </p>
      {proposal.status === "invalid" && (
        <p className="err">This draft is invalid and cannot be accepted.</p>
      )}
      <p className="section-label mono-label">Rule diff</p>
      <ul className="asura-diff">
        {proposal.changedRuleIds.added.map((id) => <li key={`a-${id}`}>Added <code>{id}</code></li>)}
        {proposal.changedRuleIds.changed.map((id) => <li key={`c-${id}`}>Changed <code>{id}</code></li>)}
        {proposal.changedRuleIds.removed.map((id) => <li key={`r-${id}`}>Removed <code>{id}</code></li>)}
        {proposal.changedRuleIds.added.length + proposal.changedRuleIds.changed.length + proposal.changedRuleIds.removed.length === 0 && (
          <li>No rule changes.</li>
        )}
      </ul>
      {proposal.collisionNotes.length > 0 && (
        <ul className="publish-warnings">
          {proposal.collisionNotes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
      <BehaviorPreview samples={proposal.samples} />
      {(proposal.lintIssues.length > 0 || proposal.issues.length > 0) && (
        <ul className="publish-warnings">
          {proposal.issues.map((issue) => <li key={`${issue.path}-${issue.message}`}>{issue.path}: {issue.message}</li>)}
          {proposal.lintIssues.map((issue) => <li key={`${issue.code}-${issue.ruleId ?? ""}`}>{issue.message}{issue.ruleId ? ` (${issue.ruleId})` : ""}</li>)}
        </ul>
      )}
      {proposal.mandate && (
        <pre className="asura-json" aria-label="Proposed mandate JSON">{JSON.stringify(proposal.mandate, null, 2)}</pre>
      )}
      <div className="publish-actions">
        <button
          type="button"
          className="cta"
          disabled={busy || proposal.status !== "valid" || !proposal.mandate}
          onClick={() => proposal.mandate && void onAccept(proposal.mandate, proposal.expectedDraftRevision)}
        >
          Accept into draft
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onDiscard}>Discard</button>
      </div>
    </div>
  );
}

function BehaviorPreview({ samples }: { samples: AsuraPreviewSample[] }) {
  if (samples.length === 0) return null;
  const noBaseline = samples.every((sample) => sample.active === null);
  const changed = samples.filter((sample) => sample.active !== null && sample.changed);
  const decisionCell = (decision: AsuraPreviewSample["draft"]) => (
    <div className="sample-decision">
      <strong className={`decision-${decision.decision.toLowerCase()}`}>{decision.decision}</strong>
      <span className="sample-reason">Reason: {decision.reason}</span>
      <span className="sample-rules">
        Matched rules: {decision.matchedRuleIds.length > 0 ? decision.matchedRuleIds.join(", ") : "none"}
      </span>
    </div>
  );
  return (
    <div className="asura-samples">
      <p className="section-label mono-label">Behavior preview</p>
      <div className="asura-samples-scroll">
        <table className="asura-samples-table">
          <thead>
            <tr>
              <th>Sample</th><th>Action</th><th>Amount</th>
              <th>Draft decision</th><th>Active decision</th>
            </tr>
          </thead>
          <tbody>
            {samples.map((sample) => (
              <tr key={`${sample.action}-${sample.currency}-${sample.label}`}>
                <td>{sample.label}</td>
                <td>{sample.action}</td>
                <td>{sample.amount} {sample.currency}</td>
                <td>{decisionCell(sample.draft)}</td>
                <td>
                  {sample.active ? decisionCell(sample.active) : <span className="hint">no active baseline</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {noBaseline && <p className="hint">No active mandate yet — draft decisions are shown without a baseline.</p>}
      {changed.length > 0 && (
        <p className="publish-warnings-note">
          Decisions change for: {changed.map((sample) => `${sample.action} ${sample.label}`).join("; ")}.
        </p>
      )}
      <p className="hint">
        Preview covers mandate rule evaluation only — not signatures, provenance, budget ledger, or gateway clock checks.
      </p>
    </div>
  );
}
