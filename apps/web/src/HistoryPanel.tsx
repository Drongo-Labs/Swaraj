import { useEffect, useState } from "react";
import {
  ApiError, loadMandateHistory, loadMandateRevision, restoreMandateRevision,
  type AgentMandateView, type HistoryPage, type MandateRevision, type ProjectRecord,
} from "./api.js";
import "./history.css";

type Project = Pick<ProjectRecord, "slug" | "applicationId" | "displayName">;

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
    void loadMandateHistory(project.slug, undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setPage(result);
        if (!initialHash) setSelected(result.items[0] ?? null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Could not load revision history.");
      });
    if (initialHash) {
      void loadMandateRevision(project.slug, initialHash, controller.signal)
        .then((revision) => {
          if (!controller.signal.aborted) setSelected(revision);
        })
        .catch(() => {
          if (!controller.signal.aborted) setError("The requested revision could not be loaded.");
        });
    }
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
  return (
    <section className="history-panel" aria-label={`${project.displayName} revision history`}>
      <h2>Revision history</h2>
      {error && <p role="alert">{error} <button onClick={() => { setError(null); setRefresh((n) => n + 1); }}>Reload</button></p>}
      {note && <p role="status">{note}</p>}
      {!page && !error && <p role="status">Loading history…</p>}
      {page?.items.length === 0 && <p>No published revisions yet.</p>}
      <div className="history-columns">
        {page && page.items.length > 0 && (
          <div>
            <ul className="history-list">
              {page.items.map((revision) => (
                <li key={revision.policyHash}>
                  <button type="button" aria-pressed={selected?.policyHash === revision.policyHash} disabled={busy}
                    onClick={() => { setSelected(revision); setConfirm(false); }}>
                    Revision {revision.version}{revision.policyHash === page.active?.policyHash ? " · Active" : ""}
                    <small>{new Date(revision.publishedAt).toLocaleString()}</small>
                  </button>
                </li>
              ))}
            </ul>
            {page.nextBeforeVersion !== null && <button type="button" disabled={busy} onClick={() => void more(page.nextBeforeVersion!)}>Load older revisions</button>}
          </div>
        )}
        {selected && (
          <div className="history-detail">
            <h3>Revision {selected.version}</h3>
            <dl>
              <dt>Published by</dt><dd>{selected.publishedBy ?? "Unavailable for this revision"}</dd>
              <dt>Published at</dt><dd>{new Date(selected.publishedAt).toLocaleString()}</dd>
              <dt>Policy hash</dt><dd><code>{selected.policyHash}</code></dd>
            </dl>
            {page?.active && !isActive && (
              <>
                <h4>Changes from the active mandate</h4>
                {changes.length ? <ul>{changes.map((change) => <li key={change}>{change}</li>)}</ul> : <p>Same rules and scope.</p>}
                {page.canRestore && (!confirm
                  ? <button type="button" disabled={busy} onClick={() => setConfirm(true)}>Review restore</button>
                  : <div className="history-confirm">
                      <p>Restoring publishes a new revision. Pending approvals against the current revision may become stale.</p>
                      <button type="button" disabled={busy} onClick={() => void restore()}>{busy ? "Restoring…" : "Publish restored revision"}</button>
                      <button type="button" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
                    </div>)}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
