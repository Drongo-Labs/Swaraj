import { useEffect } from "react";
import type { DashboardProject } from "../api.js";

/** Fixture until Person 1 exports the visual Rules panel from ProjectsView. */
type Props = {
  project: DashboardProject;
  onDirtyChange?: (dirty: boolean) => void;
};

export function RulesPanel({ project, onDirtyChange }: Props) {
  useEffect(() => {
    onDirtyChange?.(false);
  }, [project.slug, onDirtyChange]);

  return (
    <section className="panel enter" aria-labelledby="rules-fixture-title">
      <div className="panel-head">
        <h2 id="rules-fixture-title">Rules</h2>
        <p>
          Mandate editor for <strong>{project.displayName}</strong> mounts here. Person 1 owns the
          visual builder, simulation, and Save / Publish UX.
        </p>
      </div>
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
      <p className="muted small">
        Until that panel lands, use the legacy Projects editor for mandate edits. Dirty-state and
        unsaved navigation are owned by this workspace shell.
      </p>
    </section>
  );
}
