import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  decideDashboardApproval,
  getDashboardApproval,
  listDashboardApprovals,
  type DashboardApproval,
  type DashboardProject,
} from "../api.js";

type Props = {
  project: DashboardProject;
};

export function ApprovalsPanel({ project }: Props) {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("id");
  const [items, setItems] = useState<DashboardApproval[]>([]);
  const [canDecide, setCanDecide] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [selected, setSelected] = useState<DashboardApproval | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await listDashboardApprovals(project.slug, "OPEN");
      setItems(result.items);
      setPendingCount(result.pendingCount);
      setCanDecide(result.canDecide);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [project.slug]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!selectedId) {
      setSelected(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const result = await getDashboardApproval(project.slug, selectedId);
        if (!cancelled) setSelected(result.approval);
      } catch (err) {
        if (!cancelled) {
          setSelected(null);
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [project.slug, selectedId]);

  async function decide(decision: "APPROVE" | "REJECT") {
    if (!selectedId) return;
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const result = await decideDashboardApproval(project.slug, selectedId, { decision });
      setSelected(result.approval);
      setNote(`${decision} recorded · ${result.productStatus}`);
      await refresh();
    } catch (err) {
      await refresh();
      const latest = await getDashboardApproval(project.slug, selectedId).catch(() => null);
      if (latest) setSelected(latest.approval);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ops-layout">
      <section className="panel enter" aria-labelledby="approvals-title">
        <div className="panel-head">
          <h2 id="approvals-title">Approvals</h2>
          <p>
            Inbox for {project.displayName}.{" "}
            <strong className="mono">{pendingCount}</strong> pending.
          </p>
        </div>
        {error && <p className="err">{error}</p>}
        {loading && <p className="muted">Loading inbox…</p>}
        {!loading && items.length === 0 && <p className="muted">No open approvals.</p>}
        <ul className="activity-list" aria-label="Approvals inbox">
          {items.map((item) => (
            <li key={item.approvalId}>
              <button
                type="button"
                className={`activity-row ${selectedId === item.approvalId ? "active" : ""}`}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.set("id", item.approvalId);
                  setParams(next);
                }}
              >
                <div className="activity-row-main">
                  <span className="product-badge status-needs_approval">needs approval</span>
                  <strong className="mono">
                    {typeof item.action === "object" &&
                    item.action &&
                    "action" in (item.action as object)
                      ? String((item.action as { action?: string }).action)
                      : "ACTION"}
                  </strong>
                  <span className="muted small">{new Date(item.requestedAt).toLocaleString()}</span>
                </div>
                <span className="muted mono small">{item.approvalId}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel enter" aria-labelledby="approval-detail-title">
        <div className="panel-head">
          <h2 id="approval-detail-title">Review</h2>
          <p>Confirm action, matched rules, mandate revision, and expiry before deciding.</p>
        </div>
        {!selected && <p className="muted">Select an approval from the inbox.</p>}
        {note && <p className="ok-banner" role="status">{note}</p>}
        {selected && (
          <>
            <dl className="detail-grid">
              <div>
                <dt>Status</dt>
                <dd className="mono">{selected.status}</dd>
              </div>
              <div>
                <dt>Requested</dt>
                <dd>{new Date(selected.requestedAt).toLocaleString()}</dd>
              </div>
              <div>
                <dt>Expires</dt>
                <dd>
                  {selected.expiresAt ? new Date(selected.expiresAt).toLocaleString() : "—"}
                </dd>
              </div>
              <div>
                <dt>Mandate hash</dt>
                <dd>
                  <Link
                    className="linkish"
                    to={`/projects/${project.slug}/history?hash=${encodeURIComponent(selected.mandateHash)}`}
                  >
                    {selected.mandateHash.slice(0, 18)}…
                  </Link>
                </dd>
              </div>
              <div className="span-2">
                <dt>Matched rules</dt>
                <dd className="mono small">{selected.matchedRuleIds.join(", ") || "—"}</dd>
              </div>
              <div className="span-2">
                <dt>Action</dt>
                <dd>
                  <pre className="json-block">{JSON.stringify(selected.action, null, 2)}</pre>
                </dd>
              </div>
            </dl>
            {selected.status === "PENDING" && !canDecide && <p className="muted">Read-only access.</p>}
            {selected.status === "PENDING" && canDecide && (
              <div className="sticky-actions">
                <button type="button" className="primary" disabled={busy} onClick={() => void decide("APPROVE")}>
                  Approve
                </button>
                <button type="button" className="danger" disabled={busy} onClick={() => void decide("REJECT")}>
                  Reject
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
