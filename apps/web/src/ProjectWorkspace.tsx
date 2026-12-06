import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Link,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  WORKSPACE_SECTIONS,
  listProjects,
  type DashboardProject,
  type HealthView,
  type ProjectRecord,
  type WorkspaceSection,
} from "./api.js";
import { HistoryPanel } from "./HistoryPanel.js";
import { ActivityPanel } from "./panels/ActivityPanel.js";
import { ApprovalsPanel } from "./panels/ApprovalsPanel.js";
import { RulesPanel } from "./panels/RulesPanel.js";
import { SettingsPanel } from "./panels/SettingsPanel.js";

type Props = {
  apiOk: boolean;
  health: HealthView | null;
  canCreateProject?: boolean;
};

function sectionLabel(section: WorkspaceSection): string {
  return section[0]!.toUpperCase() + section.slice(1);
}

export function ProjectWorkspace({ apiOk, health, canCreateProject = false }: Props) {
  const [projects, setProjects] = useState<ProjectRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!apiOk) return;
    let cancelled = false;
    void (async () => {
      try {
        const data = await listProjects();
        if (!cancelled) {
          setProjects(data.projects);
          setLoadError(null);
        }
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiOk]);

  const confirmLeave = useCallback(() => {
    if (!dirty) return true;
    return window.confirm("You have unsaved rule changes. Leave this section anyway?");
  }, [dirty]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  if (!apiOk) return null;

  if (loadError) {
    return (
      <p className="err">
        Could not load projects: {loadError}.{" "}
        <button type="button" className="linkish" onClick={() => window.location.reload()}>
          Retry
        </button>
      </p>
    );
  }

  if (!projects) return <p className="muted" role="status">Loading projects…</p>;

  if (projects.length === 0) {
    return (
      <p className="muted">
        No projects assigned.
        {canCreateProject ? " Create one from the legacy editor if needed." : null}
      </p>
    );
  }

  return (
    <Routes>
      <Route index element={<Navigate to={`/projects/${projects[0]!.slug}/rules`} replace />} />
      <Route
        path=":slug/:section?"
        element={
          <WorkspaceFrame
            projects={projects}
            apiOk={apiOk}
            health={health}
            dirty={dirty}
            onDirtyChange={setDirty}
            confirmLeave={confirmLeave}
          />
        }
      />
    </Routes>
  );
}

function WorkspaceFrame({
  projects,
  apiOk,
  health,
  dirty,
  onDirtyChange,
  confirmLeave,
}: {
  projects: ProjectRecord[];
  apiOk: boolean;
  health: HealthView | null;
  dirty: boolean;
  onDirtyChange: (dirty: boolean) => void;
  confirmLeave: () => boolean;
}) {
  const navigate = useNavigate();
  const { slug = "", section: sectionParam } = useParams();
  const [searchParams] = useSearchParams();
  const section = (sectionParam as WorkspaceSection | undefined) ?? "rules";

  const project = useMemo(
    () => projects.find((p) => p.slug === slug) ?? null,
    [projects, slug],
  );

  if (!project) {
    return (
      <p className="err">
        Unknown project <span className="mono">{slug}</span>.{" "}
        <Link to={`/projects/${projects[0]!.slug}/rules`}>Go to {projects[0]!.displayName}</Link>
      </p>
    );
  }

  if (!WORKSPACE_SECTIONS.includes(section)) {
    return <Navigate to={`/projects/${project.slug}/rules`} replace />;
  }

  const dashboardProject: DashboardProject = {
    slug: project.slug,
    applicationId: project.applicationId,
    displayName: project.displayName,
  };

  const envLive = health?.live === true;
  const activityId = searchParams.get("id");

  const currentSlug = project.slug;

  function go(nextSlug: string, nextSection: WorkspaceSection) {
    if ((nextSlug !== currentSlug || nextSection !== section) && !confirmLeave()) return;
    if (nextSlug !== currentSlug || nextSection !== section) onDirtyChange(false);
    void navigate(`/projects/${nextSlug}/${nextSection}`);
  }

  return (
    <div className="workspace">
      <div className="workspace-chrome">
        <div className="workspace-identity">
          <label className="project-switcher">
            <span className="mono-label">Project</span>
            <select
              value={project.slug}
              aria-label="Selected project"
              onChange={(e) => go(e.target.value, section)}
            >
              {projects.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.displayName}
                </option>
              ))}
            </select>
          </label>
          <div className="workspace-meta">
            <span className={`env-pill ${envLive ? "live" : "mock"}`}>
              {envLive ? "Live" : "Mock"}
            </span>
            <span className="mono small muted">{project.applicationId}</span>
            {dirty && <span className="dirty-pill">Unsaved rules</span>}
          </div>
        </div>

        <nav className="section-tabs" aria-label="Project sections">
          {WORKSPACE_SECTIONS.map((id) => (
            <button
              key={id}
              type="button"
              className={`tab ${section === id ? "active" : ""}`}
              aria-current={section === id ? "page" : undefined}
              onClick={() => go(project.slug, id)}
            >
              {sectionLabel(id)}
            </button>
          ))}
        </nav>
      </div>

      <div className="workspace-body">
        {section === "rules" && (
          <RulesPanel key={project.slug} project={project} onDirtyChange={onDirtyChange} />
        )}
        {section === "history" && <HistoryPanel project={dashboardProject} />}
        {section === "activity" && (
          <ActivityPanel key={project.slug} project={dashboardProject} activityId={activityId} />
        )}
        {section === "approvals" && <ApprovalsPanel key={project.slug} project={dashboardProject} />}
        {section === "settings" && (
          <SettingsPanel key={project.slug} project={dashboardProject} health={health} apiOk={apiOk} />
        )}
      </div>
    </div>
  );
}
