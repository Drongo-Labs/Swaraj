import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type { DashboardProject } from "./api.js";
import { Hash } from "./Hash.js";

/** Fixture until Person 2 ships revision history + restore. */
type Props = {
  project: DashboardProject;
};

export function HistoryPanel({ project }: Props) {
  const [params] = useSearchParams();
  const hash = params.get("hash");
  const focus = useMemo(() => hash?.trim() || null, [hash]);

  return (
    <section className="panel enter" aria-labelledby="history-fixture-title">
      <div className="panel-head">
        <h2 id="history-fixture-title">History</h2>
        <p>
          Immutable mandate revisions for <strong>{project.displayName}</strong>. Person 2 owns
          listing, restore, and publish audit rows.
        </p>
      </div>
      {focus ? (
        <div className="callout">
          <span className="label">Linked revision</span>
          <Hash value={focus} label="Policy hash" />
          <p className="muted small">Opened from a decision detail link (`?hash=`).</p>
        </div>
      ) : (
        <p className="muted">No revision selected. Activity detail links deep-link here with a hash.</p>
      )}
      <dl className="meta-grid">
        <div>
          <dt>Project</dt>
          <dd className="mono">{project.slug}</dd>
        </div>
        <div>
          <dt>Application</dt>
          <dd className="mono">{project.applicationId}</dd>
        </div>
      </dl>
    </section>
  );
}
