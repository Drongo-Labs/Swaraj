import { useEffect, useState } from "react";
import {
  api,
  type DashboardProject,
  type HealthView,
  type PolicyView,
} from "../api.js";
import { OwnerView } from "../OwnerView.js";

type Props = {
  project: DashboardProject;
  health: HealthView | null;
  apiOk: boolean;
};

export function SettingsPanel({ project, health, apiOk }: Props) {
  const [policy, setPolicy] = useState<PolicyView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setError(null);
      setPolicy(null);
      try {
        const next = await api<PolicyView>(
          `/v1/applications/${encodeURIComponent(project.applicationId)}/policies/policy_demo`,
        );
        if (!cancelled) setPolicy(next);
      } catch (err) {
        if (!cancelled) {
          setPolicy(null);
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [project.applicationId]);

  const modeLabel =
    health?.live === true ? "Live" : health?.mode === "mock" || !health?.live ? "Mock" : health.mode;

  return (
    <div className="settings-stack">
      <section className="panel enter" aria-labelledby="project-setup-title">
        <div className="panel-head">
          <h2 id="project-setup-title">Project setup</h2>
          <p>Connection target and environment for this workspace.</p>
        </div>
        <dl className="meta-grid">
          <div>
            <dt>Display name</dt>
            <dd>{project.displayName}</dd>
          </div>
          <div>
            <dt>Slug</dt>
            <dd className="mono">{project.slug}</dd>
          </div>
          <div>
            <dt>Application ID</dt>
            <dd className="mono">{project.applicationId}</dd>
          </div>
          <div>
            <dt>Environment</dt>
            <dd>
              <span className={`env-pill ${health?.live ? "live" : "mock"}`}>{modeLabel}</span>
              {health?.network ? <span className="muted"> · {health.network}</span> : null}
            </dd>
          </div>
          <div>
            <dt>API</dt>
            <dd>{apiOk ? "Connected" : "Offline"}</dd>
          </div>
          <div>
            <dt>Proof stack</dt>
            <dd className="mono small">
              {health?.phases?.sp1 ?? "—"} / {health?.phases?.autoProve ?? "—"}
            </dd>
          </div>
        </dl>
        <p className="muted small">
          Point the agent SDK at this application ID. Demo action submission stays separate from
          mandate simulation in the Rules panel.
        </p>
      </section>

      {error && (
        <p className="muted">
          Base policy profile unavailable for this application ({error}). Mandate rules still apply.
        </p>
      )}
      {!error && (
        <OwnerView
          applicationId={project.applicationId}
          policy={policy}
          apiOk={apiOk}
          onPolicySaved={(next) => {
            setPolicy(next);
            setError(null);
          }}
        />
      )}
    </div>
  );
}
