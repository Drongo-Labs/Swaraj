import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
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
  ApiError,
  WORKSPACE_SECTIONS,
  createProject,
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

export type TopbarSlots = {
  brand: HTMLSpanElement | null;
  center: HTMLDivElement | null;
  right: HTMLSpanElement | null;
};

type Props = {
  apiOk: boolean;
  health: HealthView | null;
  canCreateProject?: boolean;
  topbarSlots?: TopbarSlots;
};

function slugFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

function sectionLabel(section: WorkspaceSection): string {
  return section[0]!.toUpperCase() + section.slice(1);
}

export function ProjectWorkspace({
  apiOk,
  health,
  canCreateProject = false,
  topbarSlots,
}: Props) {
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
      <div className="workspace">
        <p className="muted">No projects assigned yet.</p>
        {canCreateProject && (
          <NewProjectForm
            onCreated={(created) => {
              setProjects([created]);
            }}
          />
        )}
      </div>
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
            canCreateProject={canCreateProject}
            topbarSlots={topbarSlots}
            onDirtyChange={setDirty}
            onProjectCreated={(created) => {
              setProjects((prev) => (prev ? [...prev, created] : [created]));
            }}
            confirmLeave={confirmLeave}
          />
        }
      />
    </Routes>
  );
}

function NewProjectForm({
  onCreated,
  onCancel,
}: {
  onCreated: (project: ProjectRecord) => void;
  onCancel?: () => void;
}) {
  const [displayName, setDisplayName] = useState("");
  const [slug, setSlug] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!displayName.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await createProject({
        displayName: displayName.trim(),
        ...(slug.trim() ? { slug: slug.trim() } : {}),
      });
      setDisplayName("");
      setSlug("");
      onCreated(res.project);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create project.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="ws-new-project" onSubmit={(e) => void handleSubmit(e)}>
      <div className="ws-new-project-head">
        <strong>Create a new project</strong>
        <span className="muted small">Scaffolds a starter Agent Mandate and registers it in this workspace.</span>
      </div>
      <div className="ws-new-project-grid">
        <label className="ws-field">
          <span>Project name</span>
          <input
            type="text"
            required
            autoFocus
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setSlug(slugFromName(e.target.value));
            }}
            placeholder="My Agent App"
          />
        </label>
        <label className="ws-field">
          <span>Slug</span>
          <input
            type="text"
            className="mono"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="my-agent-app"
          />
        </label>
        <div className="ws-new-project-actions">
          {onCancel && (
            <button type="button" className="btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          )}
          <button type="submit" className="cta" disabled={busy}>
            {busy ? "Creating…" : "Create project"}
          </button>
        </div>
      </div>
      {error && <p className="err">{error}</p>}
    </form>
  );
}

function WorkspaceFrame({
  projects,
  apiOk,
  health,
  dirty,
  canCreateProject,
  topbarSlots,
  onDirtyChange,
  onProjectCreated,
  confirmLeave,
}: {
  projects: ProjectRecord[];
  apiOk: boolean;
  health: HealthView | null;
  dirty: boolean;
  canCreateProject: boolean;
  topbarSlots?: TopbarSlots | undefined;
  onDirtyChange: (dirty: boolean) => void;
  onProjectCreated: (project: ProjectRecord) => void;
  confirmLeave: () => boolean;
}) {
  const navigate = useNavigate();
  const { slug = "", section: sectionParam } = useParams();
  const [searchParams] = useSearchParams();
  const [showNewProject, setShowNewProject] = useState(false);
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

  const projectSelect = (
    <select
      className="topbar-project-select"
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
  );

  const sectionTabs = (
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
  );

  const rightControls = (
    <>
      {dirty && <span className="dirty-pill">Unsaved</span>}
      {canCreateProject && (
        <button
          type="button"
          className="btn-ghost"
          onClick={() => setShowNewProject((v) => !v)}
        >
          {showNewProject ? "Close" : "+ New project"}
        </button>
      )}
    </>
  );

  const hasTopbarSlots = Boolean(
    topbarSlots?.brand && topbarSlots?.center && topbarSlots?.right,
  );

  return (
    <div className="workspace">
      {topbarSlots?.brand ? createPortal(projectSelect, topbarSlots.brand) : null}
      {topbarSlots?.center ? createPortal(sectionTabs, topbarSlots.center) : null}
      {topbarSlots?.right ? createPortal(rightControls, topbarSlots.right) : null}

      {!hasTopbarSlots && (
        <div className="workspace-chrome workspace-chrome-compact">
          <div className="workspace-meta">
            {projectSelect}
            {rightControls}
          </div>
          {sectionTabs}
        </div>
      )}

      {showNewProject && (
        <NewProjectForm
          onCreated={(created) => {
            onProjectCreated(created);
            setShowNewProject(false);
            onDirtyChange(false);
            void navigate(`/projects/${created.slug}/rules`);
          }}
          onCancel={() => setShowNewProject(false)}
        />
      )}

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
