import { useEffect, useState } from "react";
import {
  ApiError, loadMandateHistory, loadMandateRevision, restoreMandateRevision,
  type AgentMandateView, type HistoryPage, type MandateRevision, type ProjectRecord,
} from "./api.js";
import "./history.css";

type Project = Pick<ProjectRecord, "slug" | "applicationId" | "displayName">;
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function describeChanges(before: AgentMandateView, after: AgentMandateView) {
  const prior = new Map(before.rules.map((rule) => [rule.ruleId, rule]));
  const next = new Map(after.rules.map((rule) => [rule.ruleId, rule]));
  const details: string[] = [];
  for (const [id, rule] of next) {
    if (!prior.has(id)) details.push(`Add rule ${id}`);
    else if (JSON.stringify(prior.get(id)) !== JSON.stringify(rule)) details.push(`Change rule ${id}`);
  }
  for (const id of prior.keys()) {
    if (!next.has(id)) details.push(`Remove rule ${id}`);
  }
  const labels = {
    mandateId: "mandate ID", agent: "agent", validFrom: "start date", validUntil: "expiry",
    agentSigner: "agent signer", programCertifier: "program certifier",
  } as const;
  for (const key of Object.keys(labels) as Array<keyof typeof labels>) {
    if (before[key] !== after[key]) details.push(`Change ${labels[key]}`);
  }
  return details;
}

export function HistoryPanel({ project }: { project: Project }) {
  const hash = new URLSearchParams(window.location.search).get("hash");
  return <ProjectHistory key={JSON.stringify([project.slug, hash])} project={project} initialHash={hash} />;
}

function ProjectHistory({ project, initialHash }: { project: Project; initialHash: string | null }) {
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [selected, setSelected] = useState<MandateRevision | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setSelected(null);
    void (async () => {
      try {
        const result = await loadMandateHistory(project.slug, undefined, controller.signal);
        let revision = result.items[0] ?? null;
        if (initialHash) {
          try {
            revision = result.items.find((item) => item.policyHash === initialHash)
              ?? await loadMandateRevision(project.slug, initialHash, controller.signal);
          } catch {
            if (!controller.signal.aborted) setError("The requested revision could not be loaded.");
          }
        }
        if (!controller.signal.aborted) {
          setPage(result);
          setSelected(revision);
        }
      } catch {
        if (!controller.signal.aborted) setError("Could not load revision history.");
      }
    })();
    return () => controller.abort();
  }, [project.slug, initialHash, refresh]);

  async function more(beforeVersion: number) {
    setBusy(true);
    setError(null);
    try {
      const next = await loadMandateHistory(project.slug, beforeVersion);
      setPage((current) => ({
        ...next,
        items: [...(current?.items ?? []), ...next.items],
        active: current?.active ?? next.active,
      }));
    } catch {
      setError("Could not load older revisions.");
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!selected || !page || busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const updated = await restoreMandateRevision(project.slug, selected.policyHash, page.active?.policyHash ?? null);
      setNote(`Restored revision ${selected.version} as revision ${updated.active?.version}.`);
      setRefresh((value) => value + 1);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setError("The active mandate changed. Review the latest revision before restoring.");
        setRefresh((value) => value + 1);
      } else {
        setError(cause instanceof ApiError && cause.status === 403
          ? "Only a project owner can restore a revision."
          : "Could not restore this revision.");
      }
    } finally {
      setConfirm(false);
      setBusy(false);
    }
  }

  const changes = selected && page?.active ? describeChanges(page.active.mandate, selected.mandate) : [];
  const isActive = selected?.policyHash === page?.active?.policyHash;
  const selectedExpired = !!selected && selected.mandate.validUntil <= Date.now();
  return (
    <section className="panel history-panel" aria-label={`${project.displayName} revision history`}>
      <div className="workspace-head">
        <div>
          <p className="mono-label history-project-label">Revision history</p>
          <h2>{project.displayName}</h2>
        </div>
        {page?.active?.source === "REGISTERED" && (
          <p className="history-active"><span aria-hidden="true" />Active revision {page.active.version}</p>
        )}
      </div>
      {error && (
        <div className="history-notice err" role="alert">
          <span>{error}</span>
          <button className="btn-ghost" type="button" onClick={() => { setError(null); setRefresh((n) => n + 1); }}>Reload</button>
        </div>
      )}
      {note && <p className="ok-note" role="status">{note}</p>}
      {!page && !error && <p className="history-empty muted" role="status">Loading history…</p>}
      {page?.items.length === 0 && (
        <div className="history-empty">
          <h3>No published revisions yet</h3>
          <p className="muted">Publish a mandate from the project’s rules page to start its revision history.</p>
          {page.canRestore && <a className="cta" href={`/projects/${encodeURIComponent(project.slug)}/rules`}>Open project rules</a>}
        </div>
      )}
      {(!!page?.items.length || selected) && <div className="history-columns">
        {!!page?.items.length && (
          <div className="history-versions">
            <h3 className="mono-label">Published revisions</h3>
            <ul className="history-list">
              {page.items.map((revision) => (
                <li key={revision.policyHash}>
                  <button className="history-revision" type="button" aria-pressed={selected?.policyHash === revision.policyHash} disabled={busy}
                    onClick={() => { setSelected(revision); setConfirm(false); }}>
                    <strong>Revision {revision.version}</strong>
                    <time dateTime={revision.publishedAt}>{dateFormat.format(new Date(revision.publishedAt))}</time>
                  </button>
                </li>
              ))}
            </ul>
            {page.nextBeforeVersion !== null && <button className="btn-ghost" type="button" disabled={busy} onClick={() => void more(page.nextBeforeVersion!)}>Load older revisions</button>}
          </div>
        )}
        {selected && (
          <div className="history-detail">
            <h3>Revision {selected.version}</h3>
            <dl>
              <div><dt className="label">Published by</dt><dd>{selected.publishedBy ?? "Unavailable for this revision"}</dd></div>
              <div><dt className="label">Published at</dt><dd><time dateTime={selected.publishedAt}>{dateFormat.format(new Date(selected.publishedAt))}</time></dd></div>
              <div><dt className="label">Agent</dt><dd>{selected.mandate.agent}</dd></div>
              <div><dt className="label">Expires</dt><dd>{dateFormat.format(new Date(selected.mandate.validUntil))}</dd></div>
              <div className="history-hash"><dt className="label">Policy hash</dt><dd><code>{selected.policyHash}</code></dd></div>
            </dl>
            <details className="history-definition" key={selected.policyHash}>
              <summary>View exact mandate JSON</summary>
              <pre>{JSON.stringify(selected.mandate, null, 2)}</pre>
            </details>
            {page?.active && !isActive && (
              <>
                <h4>Changes from the active mandate</h4>
                {changes.length ? <ul className="history-changes">{changes.map((change) => <li key={change}>{change}</li>)}</ul> : <p className="muted">Same rules and scope.</p>}
                {page.canRestore && (!confirm
                  ? <button className="cta secondary" type="button" disabled={busy} onClick={() => setConfirm(true)}>Review restore</button>
                  : <div className="history-confirm">
                      <p className="gate-note">
                        {selectedExpired
                          ? "This mandate has expired. Restoring it will activate a revision that blocks actions."
                          : "Restoring publishes a new revision. Pending approvals against the current revision may become stale."}
                      </p>
                      <div className="history-notice">
                        <button className="cta" type="button" disabled={busy} onClick={() => void restore()}>{busy ? "Restoring…" : "Publish restored revision"}</button>
                        <button className="btn-ghost" type="button" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
                      </div>
                    </div>)}
              </>
            )}
          </div>
        )}
      </div>}
    </section>
  );
}
