import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  getDashboardActivity,
  listDashboardActivity,
  type DashboardActivityItem,
  type DashboardProject,
} from "../api.js";
import { ProductStatusBadge } from "../AgentView.js";
import { Hash } from "../Hash.js";

type Props = {
  project: DashboardProject;
  activityId?: string | null;
};

type Filters = {
  decision: "" | "ALLOW" | "BLOCK" | "NEEDS_APPROVAL";
  action: string;
  proofStatus: string;
};

const EMPTY_FILTERS: Filters = { decision: "", action: "", proofStatus: "" };

/** Gateway activity `at` is unix seconds; tolerate ms if already converted. */
function formatActivityAt(at: number): string {
  const ms = at < 1e12 ? at * 1000 : at;
  return new Date(ms).toLocaleString();
}

export function ActivityPanel({ project, activityId }: Props) {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [items, setItems] = useState<DashboardActivityItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [detail, setDetail] = useState<DashboardActivityItem | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const load = useCallback(
    async (cursor?: string | null) => {
      const appending = Boolean(cursor);
      if (appending) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const result = await listDashboardActivity(project.slug, {
          ...(filters.decision ? { decision: filters.decision } : {}),
          ...(filters.action.trim() ? { action: filters.action.trim() } : {}),
          ...(filters.proofStatus.trim() ? { proofStatus: filters.proofStatus.trim() } : {}),
          ...(cursor ? { cursor } : {}),
          limit: 25,
        });
        setItems((prev) => (appending ? [...prev, ...result.items] : result.items));
        setNextCursor(result.nextCursor);
        setStale(false);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (appending || items.length > 0) setStale(true);
        else setError(message);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [filters, project.slug, items.length],
  );

  useEffect(() => {
    setItems([]);
    setNextCursor(null);
    void load(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on project/filter change only
  }, [project.slug, filters.decision, filters.action, filters.proofStatus]);

  useEffect(() => {
    if (!activityId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      setDetailError(null);
      try {
        const result = await getDashboardActivity(project.slug, activityId);
        if (!cancelled) setDetail(result.item);
      } catch (err) {
        if (!cancelled) {
          setDetail(null);
          setDetailError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activityId, project.slug]);

  return (
    <div className="ops-layout">
      <section className="panel enter" aria-labelledby="activity-title">
        <div className="panel-head">
          <h2 id="activity-title">Activity</h2>
          <p>Decisions and receipts for {project.displayName}. Scoped to this project only.</p>
        </div>

        <form
          className="filters-row"
          onSubmit={(e) => {
            e.preventDefault();
            void load(null);
          }}
        >
          <label className="field">
            <span>Decision</span>
            <select
              value={filters.decision}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  decision: e.target.value as Filters["decision"],
                }))
              }
            >
              <option value="">Any</option>
              <option value="ALLOW">ALLOW</option>
              <option value="BLOCK">BLOCK</option>
              <option value="NEEDS_APPROVAL">NEEDS_APPROVAL</option>
            </select>
          </label>
          <label className="field">
            <span>Action</span>
            <input
              value={filters.action}
              placeholder="PAYMENT"
              onChange={(e) => setFilters((f) => ({ ...f, action: e.target.value }))}
            />
          </label>
          <label className="field">
            <span>Proof status</span>
            <input
              value={filters.proofStatus}
              placeholder="PROVED"
              onChange={(e) => setFilters((f) => ({ ...f, proofStatus: e.target.value }))}
            />
          </label>
          <button type="button" className="ghost" onClick={() => setFilters(EMPTY_FILTERS)}>
            Clear
          </button>
        </form>

        {stale && (
          <p className="warn-banner" role="status">
            Showing last loaded activity. Refresh failed —{" "}
            <button type="button" className="linkish" onClick={() => void load(null)}>
              retry
            </button>
          </p>
        )}
        {error && <p className="err">{error}</p>}
        {loading && items.length === 0 && <p className="muted">Loading activity…</p>}
        {!loading && !error && items.length === 0 && (
          <p className="muted">No decisions yet for this project.</p>
        )}

        <ul className="activity-list" aria-label="Activity feed">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                className={`activity-row ${activityId === item.id ? "active" : ""}`}
                to={`/projects/${project.slug}/activity?id=${encodeURIComponent(item.id)}`}
              >
                <div className="activity-row-main">
                  <ProductStatusBadge status={item.productStatus ?? item.status} decision={item.decision} />
                  <strong className="mono">{item.action}</strong>
                  <span className="muted small">{formatActivityAt(item.at)}</span>
                </div>
                <span className="muted mono small">{item.id}</span>
              </Link>
            </li>
          ))}
        </ul>

        {nextCursor && (
          <button
            type="button"
            className="ghost"
            disabled={loadingMore}
            onClick={() => void load(nextCursor)}
          >
            {loadingMore ? "Loading…" : "Load more"}
          </button>
        )}
      </section>

      <section className="panel enter" aria-labelledby="activity-detail-title">
        <div className="panel-head">
          <h2 id="activity-detail-title">Decision detail</h2>
          <p>Authorization, execution, and proof states stay distinct.</p>
        </div>
        {!activityId && <p className="muted">Select a decision from the feed.</p>}
        {detailError && <p className="err">{detailError}</p>}
        {detail && <DecisionDetail project={project} item={detail} />}
      </section>
    </div>
  );
}

function DecisionDetail({
  project,
  item,
}: {
  project: DashboardProject;
  item: DashboardActivityItem;
}) {
  const proofStatus =
    (item.proof as { status?: string } | undefined)?.status ?? item.status ?? item.productStatus;
  return (
    <dl className="detail-grid">
      <div>
        <dt>Authorization</dt>
        <dd>
          <ProductStatusBadge status={item.productStatus ?? item.status} decision={item.decision} />{" "}
          <span className="mono">{item.decision}</span>
        </dd>
      </div>
      <div>
        <dt>Action</dt>
        <dd className="mono">{item.action}</dd>
      </div>
      <div>
        <dt>When</dt>
        <dd>{formatActivityAt(item.at)}</dd>
      </div>
      <div>
        <dt>Idempotency</dt>
        <dd className="mono small">{item.idempotencyKey}</dd>
      </div>
      <div>
        <dt>Policy revision</dt>
        <dd>
          {item.policyHash ? (
            <Link
              className="linkish"
              to={`/projects/${project.slug}/history?hash=${encodeURIComponent(item.policyHash)}`}
            >
              <Hash value={item.policyHash} label="Policy hash" />
            </Link>
          ) : (
            "—"
          )}
        </dd>
      </div>
      <div>
        <dt>Intent</dt>
        <dd>
          <Hash value={item.intentHash} label="Intent hash" />
        </dd>
      </div>
      <div>
        <dt>Execution / receipt</dt>
        <dd className="mono small">{item.receiptId ?? "—"}</dd>
      </div>
      <div>
        <dt>Proof</dt>
        <dd>{proofStatus ?? "—"}</dd>
      </div>
      {item.approvalId && (
        <div>
          <dt>Approval</dt>
          <dd>
            <Link
              className="linkish mono"
              to={`/projects/${project.slug}/approvals?id=${encodeURIComponent(item.approvalId)}`}
            >
              {item.approvalId}
            </Link>
          </dd>
        </div>
      )}
      {item.violations && item.violations.length > 0 && (
        <div className="span-2">
          <dt>Matched / violated rules</dt>
          <dd>
            <ul className="plain-list">
              {item.violations.map((v) => (
                <li key={`${v.ruleId}-${v.reason}`}>
                  <span className="mono">{v.ruleId}</span> — {v.reason}
                </li>
              ))}
            </ul>
          </dd>
        </div>
      )}
    </dl>
  );
}
