import type { ReviewAnalysis } from "./simulation.js";

type Props = {
  analysis: ReviewAnalysis;
  dirty: boolean;
  canWrite: boolean;
  hasSchemaErrors: boolean;
  busyPublish: boolean;
  activeLabel: string;
  onPublish: () => void;
  onClose?: () => void;
};

function formatExampleAction(example: unknown): string {
  try {
    return JSON.stringify(
      example,
      (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
    );
  } catch {
    return String(example);
  }
}

export function ReviewPanel({
  analysis,
  dirty,
  canWrite,
  hasSchemaErrors,
  busyPublish,
  activeLabel,
  onPublish,
  onClose,
}: Props) {
  const { lintIssues, diff, hasActiveBaseline, isBoundedPreview } = analysis;
  const publishDisabled = !canWrite || dirty || hasSchemaErrors || busyPublish;

  return (
    <section className="re-panel re-review-panel" aria-label="Publish review">
      <div className="re-panel-head">
        <div>
          <h3>Review Changes Before Publishing</h3>
          <p className="re-hint">
            Comparing your draft against <strong>{activeLabel}</strong>. Publishing activates this
            exact saved revision in the API gateway.
          </p>
        </div>
        {onClose && (
          <button type="button" className="btn-ghost" onClick={onClose}>
            Close
          </button>
        )}
      </div>

      {/* Lint findings */}
      <div className="re-review-block">
        <h4>Static Lint Checks ({lintIssues.length})</h4>
        {lintIssues.length === 0 ? (
          <p className="re-ok">No contradictions, duplicate rules, or shadowed permits found.</p>
        ) : (
          <ul className="re-list">
            {lintIssues.map((issue, idx) => (
              <li key={idx} className="re-lint-warn">
                <strong>{issue.code}</strong>
                {issue.ruleId ? (
                  <>
                    {" "}
                    on <code>{issue.ruleId}</code>
                  </>
                ) : null}
                : {issue.message}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Diff against active baseline */}
      <div className="re-review-block">
        <div className="re-inline-row">
          <h4>Rule &amp; Decision Diff</h4>
          {isBoundedPreview && (
            <span className="re-pill re-pill-warn">
              Bounded preview ({diff?.checked.toLocaleString()} probes checked)
            </span>
          )}
        </div>

        {!hasActiveBaseline ? (
          <p className="re-note">
            <strong>No active baseline:</strong> This project has no active gateway mandate yet.
            Publishing will register this draft as the first active revision.
          </p>
        ) : !diff ? (
          <p className="re-hint">Fix validation errors to compute diff against active mandate.</p>
        ) : (
          <div className="re-diff-grid">
            <div>
              <strong>Rules added ({diff.rulesAdded.length}):</strong>{" "}
              {diff.rulesAdded.length > 0 ? (
                <code>{diff.rulesAdded.join(", ")}</code>
              ) : (
                <span className="re-hint">none</span>
              )}
            </div>
            <div>
              <strong>Rules removed ({diff.rulesRemoved.length}):</strong>{" "}
              {diff.rulesRemoved.length > 0 ? (
                <code>{diff.rulesRemoved.join(", ")}</code>
              ) : (
                <span className="re-hint">none</span>
              )}
            </div>
            <div>
              <strong>Rules changed ({diff.rulesChanged.length}):</strong>{" "}
              {diff.rulesChanged.length > 0 ? (
                <code>{diff.rulesChanged.join(", ")}</code>
              ) : (
                <span className="re-hint">none</span>
              )}
            </div>
            {diff.scopeChanged.length > 0 && (
              <div>
                <strong>Mandate scope changed:</strong>{" "}
                <code>{diff.scopeChanged.join(", ")}</code>
              </div>
            )}

            {diff.newlyAllowed.length > 0 && (
              <div>
                <strong>Examples newly ALLOWED ({diff.newlyAllowed.length}):</strong>
                <ul className="re-example-list">
                  {diff.newlyAllowed.map((ex, i) => (
                    <li key={i} className="mono">{formatExampleAction(ex)}</li>
                  ))}
                </ul>
              </div>
            )}
            {diff.newlyBlocked.length > 0 && (
              <div>
                <strong>Examples newly BLOCKED ({diff.newlyBlocked.length}):</strong>
                <ul className="re-example-list">
                  {diff.newlyBlocked.map((ex, i) => (
                    <li key={i} className="mono">{formatExampleAction(ex)}</li>
                  ))}
                </ul>
              </div>
            )}
            {diff.newlyNeedsApproval.length > 0 && (
              <div>
                <strong>Examples newly REQUIRING APPROVAL ({diff.newlyNeedsApproval.length}):</strong>
                <ul className="re-example-list">
                  {diff.newlyNeedsApproval.map((ex, i) => (
                    <li key={i} className="mono">{formatExampleAction(ex)}</li>
                  ))}
                </ul>
              </div>
            )}
            {diff.newlyAllowed.length === 0 &&
              diff.newlyBlocked.length === 0 &&
              diff.newlyNeedsApproval.length === 0 && (
                <p className="re-hint">
                  No behavioural decision changes detected across {diff.checked.toLocaleString()}{" "}
                  boundary probes.
                </p>
              )}
          </div>
        )}
      </div>

      {/* Publish action */}
      <div className="re-review-footer">
        {dirty && (
          <p className="re-lint-warn">
            You have unsaved edits. Save your draft first so the published revision matches what you
            reviewed.
          </p>
        )}
        <button
          type="button"
          className="btn-primary"
          disabled={publishDisabled}
          onClick={onPublish}
        >
          {busyPublish ? "Publishing…" : "Confirm & publish to gateway"}
        </button>
      </div>
    </section>
  );
}
