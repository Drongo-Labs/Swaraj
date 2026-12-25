import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  createProject,
  listProjects,
  shortHash,
  type ProjectRecord,
} from "./api.js";
import { AssurancePanel } from "./rules/AssurancePanel.js";
import { MandateHeaderEditor } from "./rules/MandateHeaderEditor.js";
import { ReviewPanel } from "./rules/ReviewPanel.js";
import { RuleListPanel } from "./rules/RuleListPanel.js";
import { SimulationPanel } from "./rules/SimulationPanel.js";
import {
  describeActiveEnforcement,
  describeSaveTarget,
  type FieldIssue,
} from "./rules/draftModel.js";
import { analyzeMandateForReview } from "./rules/simulation.js";
import type { MandateTransport } from "./rules/transport.js";
import {
  useMandateDraft,
  type MandateProjectRef,
} from "./rules/useMandateDraft.js";
import { DraftFromInstructions } from "./asura/DraftFromInstructions.js";
import "./rules/rules-editor.css";

export type RulesPanelProps = {
  project: MandateProjectRef;
  onDirtyChange?: (dirty: boolean) => void;
  /** Optional injectable transport for standalone fixtures and tests. */
  transport?: MandateTransport;
};

type SectionTab = "editor" | "simulate" | "review" | "assurance";

/**
 * Person 1's exported RulesPanel for the project workspace.
 * Owns visual + JSON editing, browser-local lint/diff/simulation,
 * Save/Publish UX, reload protection, and draft recovery.
 */
export function RulesPanel({
  project,
  onDirtyChange,
  transport,
}: RulesPanelProps) {
  const {
    state,
    dirty,
    reload,
    updateVisual,
    updateJson,
    switchMode,
    revertToLastValid,
    discard,
    keepRecovered,
    discardRecovered,
    startWithStarter,
    save,
    acceptProposal,
    publish,
    acceptServerAfterConflict,
    dismissConflictKeepEdits,
  } = useMandateDraft({
    project,
    ...(transport ? { transport } : {}),
    ...(onDirtyChange ? { onDirtyChange } : {}),
  });

  const [tab, setTab] = useState<SectionTab>("editor");
  const [modeNote, setModeNote] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    setModeNote(null);
    setStatusNotice(null);
  }, [project.slug]);

  const reviewAnalysis = useMemo(
    () =>
      analyzeMandateForReview(
        state.lastValidMandate,
        state.workspace?.active?.mandate ?? null,
      ),
    [state.lastValidMandate, state.workspace?.active?.mandate],
  );

  const allFieldIssues: FieldIssue[] = useMemo(
    () => [...state.schemaIssues, ...state.apiIssues],
    [state.schemaIssues, state.apiIssues],
  );

  const canWrite = state.workspace?.canWrite ?? true;
  const saveMeta = state.workspace ? describeSaveTarget(state.workspace) : null;
  const activeMeta = state.workspace
    ? describeActiveEnforcement(state.workspace)
    : null;
  const hasSchemaErrors =
    state.parseError !== null || state.schemaIssues.length > 0;

  const handleModeSwitch = (target: "rules" | "json") => {
    const res = switchMode(target);
    setModeNote(res.switched ? null : (res.reason ?? null));
  };

  const handleSave = async () => {
    setStatusNotice(null);
    const ok = await save();
    if (ok) {
      setStatusNotice(
        saveMeta?.affectsLocalDemoImmediately
          ? "Saved to local project file. Embedded demos read this file on their next move."
          : "Draft saved on server.",
      );
    }
  };

  const handlePublish = async () => {
    setStatusNotice(null);
    const ok = await publish();
    if (ok) {
      setStatusNotice("Published to the API gateway. Active revision updated.");
      setTab("editor");
    }
  };

  return (
    <div className="re-shell" data-project-slug={project.slug}>
      {/* Compact enforcement & target strip */}
      <div className="re-status-bar">
        <div className="re-status-meta">
          {saveMeta && (
            <span className="re-meta-item" title={saveMeta.detail}>
              <span className="re-meta-key">Save target</span>
              <strong className="re-meta-val">{saveMeta.targetLabel}</strong>
            </span>
          )}
          {activeMeta && (
            <span className="re-meta-item" title={activeMeta.detail}>
              <span className="re-meta-key">Gateway</span>
              <strong
                className={`re-meta-val ${
                  activeMeta.kind === "REGISTERED"
                    ? "re-text-allow"
                    : activeMeta.kind === "DERIVED"
                      ? "re-text-warn"
                      : ""
                }`}
              >
                {activeMeta.label}
              </strong>
              {state.workspace?.active?.policyHash && (
                <code className="re-hash-inline">
                  {shortHash(state.workspace.active.policyHash)}
                </code>
              )}
            </span>
          )}
          {!canWrite && (
            <span className="re-meta-item">
              <span className="re-meta-key">Access</span>
              <strong className="re-meta-val">Read-only</strong>
            </span>
          )}
        </div>
        <div className="re-inline-row">
          <button
            type="button"
            className="btn-ghost"
            disabled={state.status === "loading" || state.busyAction !== null}
            onClick={() => void reload()}
          >
            Reload
          </button>
        </div>
      </div>

      {/* Recovered local draft banner */}
      {state.recoveredDraft && (
        <div className="re-banner re-banner-warn" role="status">
          <p>
            <strong>Recovered unsaved draft</strong> from{" "}
            {new Date(state.recoveredDraft.savedAt).toLocaleString()}. Review your
            recovered changes or discard them to return to the server draft.
          </p>
          <div className="re-inline-row">
            <button type="button" className="btn-primary" onClick={keepRecovered}>
              Keep recovered edits
            </button>
            <button type="button" className="btn-ghost" onClick={discardRecovered}>
              Discard recovered edits
            </button>
          </div>
        </div>
      )}

      {/* 409 revision conflict banner */}
      {state.conflict && (
        <div className="re-banner re-banner-err" role="alert">
          <p>
            <strong>Revision conflict on {state.conflict.action}:</strong> Another
            update landed on the server while you were editing or reviewing. The latest
            server revision has been reloaded while preserving your local edits.
          </p>
          <div className="re-inline-row">
            <button
              type="button"
              className="btn-primary"
              onClick={acceptServerAfterConflict}
            >
              Load server latest (discard my edits)
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={dismissConflictKeepEdits}
            >
              Keep my local edits &amp; review
            </button>
          </div>
        </div>
      )}

      {/* General status / error notices */}
      {statusNotice && <p className="re-ok" role="status">{statusNotice}</p>}
      {state.errorMessage && !state.conflict && state.status === "ready" && (
        <div className="re-banner re-banner-err" role="alert">
          <p>{state.errorMessage}</p>
          {state.apiIssues.length > 0 && (
            <ul className="re-list">
              {state.apiIssues.map((issue, idx) => (
                <li key={idx} className="re-inline-err">
                  <code>{issue.path}</code>: {issue.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Distinct load / failure states */}
      {state.status === "loading" ? (
        <div className="re-panel">
          <p className="re-hint">Loading mandate workspace for {project.displayName}…</p>
        </div>
      ) : state.status === "unauthorized" ? (
        <div className="re-banner re-banner-err" role="alert">
          <p>{state.errorMessage ?? "Sign in required to access this mandate."}</p>
          <div className="re-inline-row">
            <a className="btn-primary" href="/history.html">
              Sign in
            </a>
            <button type="button" className="btn-ghost" onClick={() => void reload()}>
              Retry
            </button>
          </div>
        </div>
      ) : state.status === "forbidden" ? (
        <div className="re-banner re-banner-err" role="alert">
          <p>{state.errorMessage ?? "You do not have permission to view this mandate."}</p>
          <button type="button" className="btn-ghost" onClick={() => void reload()}>
            Retry
          </button>
        </div>
      ) : state.status === "offline" ? (
        <div className="re-banner re-banner-warn" role="alert">
          <p>
            <strong>API unavailable:</strong>{" "}
            {state.errorMessage ?? "Could not reach the API server."}
          </p>
          <button type="button" className="btn-primary" onClick={() => void reload()}>
            Retry connection
          </button>
        </div>
      ) : state.status === "error" ? (
        <div className="re-banner re-banner-err" role="alert">
          <p>{state.errorMessage ?? "Failed to load project mandate."}</p>
          <button type="button" className="btn-primary" onClick={() => void reload()}>
            Retry
          </button>
        </div>
      ) : state.status === "empty" ? (
        <div className="re-panel">
          <h3>No draft mandate yet</h3>
          <p className="re-hint">
            This project does not have a saved Agent Mandate yet
            {state.workspace?.active
              ? ` (gateway currently uses ${activeMeta?.label}).`
              : " and no active gateway mandate is registered."}
          </p>
          <div className="re-inline-row">
            <button
              type="button"
              className="btn-primary"
              disabled={!canWrite}
              onClick={startWithStarter}
            >
              Create starter mandate
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Section tabs + inline Visual/JSON mode switch */}
          <div className="re-tabs-row">
            <div className="re-tabs" role="tablist" aria-label="Mandate workspace views">
              <button
                type="button"
                role="tab"
                className="re-tab"
                aria-selected={tab === "editor"}
                onClick={() => setTab("editor")}
              >
                Rules &amp; JSON{" "}
                <span className="re-tab-count">
                  {state.lastValidMandate?.rules.length ?? 0}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                className="re-tab"
                aria-selected={tab === "simulate"}
                onClick={() => setTab("simulate")}
              >
                Simulate
              </button>
              <button
                type="button"
                role="tab"
                className="re-tab"
                aria-selected={tab === "review"}
                onClick={() => setTab("review")}
              >
                Review &amp; Publish
                {reviewAnalysis.lintIssues.length > 0 && (
                  <span className="re-tab-count re-tab-count-warn">
                    {reviewAnalysis.lintIssues.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                className="re-tab"
                aria-selected={tab === "assurance"}
                onClick={() => setTab("assurance")}
              >
                Assurance
              </button>
            </div>

            {tab === "editor" && (
              <div className="re-segmented" role="group" aria-label="Editor mode">
                <button
                  type="button"
                  aria-pressed={state.mode === "rules"}
                  onClick={() => handleModeSwitch("rules")}
                >
                  Visual
                </button>
                <button
                  type="button"
                  aria-pressed={state.mode === "json"}
                  onClick={() => handleModeSwitch("json")}
                >
                  JSON
                </button>
              </div>
            )}
          </div>

          {tab === "editor" && (
            <>
              {modeNote && <p className="re-inline-err">{modeNote}</p>}

              {state.mode === "rules" && state.lastValidMandate ? (
                <>
                  <DraftFromInstructions
                    slug={project.slug}
                    expectedDraftRevision={state.workspace?.draft?.revision ?? null}
                    canWrite={canWrite}
                    disabled={state.busyAction !== null || state.conflict !== null}
                    onConflict={() => {
                      setStatusNotice("The draft changed. Reloading the latest version.");
                      void reload();
                    }}
                    onAccept={async (next, proposalRevision) => {
                      const ok = await acceptProposal(next, proposalRevision);
                      if (ok) {
                        setStatusNotice("Asura proposal saved into the draft. Review, then publish.");
                      }
                      // On failure the controller reloads and raises the
                      // conflict; the panel drops the stale proposal either way.
                      return ok;
                    }}
                  />
                  <MandateHeaderEditor
                    slug={project.slug}
                    mandate={state.lastValidMandate}
                    disabled={!canWrite}
                    issues={allFieldIssues}
                    onChange={updateVisual}
                  />
                  <RuleListPanel
                    slug={project.slug}
                    mandate={state.lastValidMandate}
                    disabled={!canWrite}
                    lintIssues={reviewAnalysis.lintIssues}
                    fieldIssues={allFieldIssues}
                    onChange={updateVisual}
                  />
                </>
              ) : (
                <section className="re-panel" aria-label="Raw JSON mandate editor">
                  <div className="re-panel-head">
                    <h3>Raw Mandate JSON</h3>
                    {(state.parseError || state.schemaIssues.length > 0) &&
                      state.lastValidMandate && (
                        <button
                          type="button"
                          className="btn-ghost"
                          onClick={revertToLastValid}
                        >
                          Revert to last valid form state
                        </button>
                      )}
                  </div>
                  <textarea
                    className="re-json-editor"
                    aria-label="Mandate JSON"
                    readOnly={!canWrite}
                    value={state.jsonText}
                    onChange={(e) => updateJson(e.target.value)}
                    spellCheck={false}
                  />
                  {state.parseError && (
                    <p className="re-inline-err">
                      JSON syntax error: {state.parseError}
                    </p>
                  )}
                  {state.schemaIssues.length > 0 && (
                    <ul className="re-list">
                      {state.schemaIssues.map((issue, idx) => (
                        <li key={idx} className="re-inline-err">
                          <code>{issue.path}</code>: {issue.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </>
          )}

          {tab === "simulate" && (
            <SimulationPanel
              slug={project.slug}
              draftMandate={state.lastValidMandate}
              activeMandate={state.workspace?.active?.mandate ?? null}
            />
          )}

          {tab === "review" && (
            <ReviewPanel
              analysis={reviewAnalysis}
              dirty={dirty}
              canWrite={canWrite}
              hasSchemaErrors={hasSchemaErrors}
              busyPublish={state.busyAction === "publish"}
              activeLabel={activeMeta?.label ?? "No active gateway mandate"}
              onPublish={() => void handlePublish()}
            />
          )}

          {tab === "assurance" && <AssurancePanel />}

          {/* Sticky bottom action bar (390px mobile-friendly) */}
          <div className="re-sticky-bar" role="region" aria-label="Save and publish actions">
            <div className="re-inline-row">
              {dirty ? (
                <span className="re-lint-warn">Unsaved local changes</span>
              ) : state.workspace?.draftMatchesActive ? (
                <span className="re-ok">Saved draft matches active gateway revision</span>
              ) : (
                <span className="re-hint">Saved draft differs from active gateway revision</span>
              )}
            </div>
            <div className="re-inline-row">
              {dirty && (
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={state.busyAction !== null}
                  onClick={discard}
                >
                  Discard
                </button>
              )}
              <button
                type="button"
                className="btn-primary"
                disabled={
                  !canWrite ||
                  !dirty ||
                  hasSchemaErrors ||
                  state.busyAction !== null
                }
                onClick={() => void handleSave()}
              >
                {state.busyAction === "save"
                  ? "Saving…"
                  : (saveMeta?.actionLabel ?? "Save draft")}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={!canWrite || state.busyAction !== null}
                onClick={() => setTab("review")}
              >
                Review &amp; Publish
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Legacy ProjectsView wrapper (keeps main.tsx working until P3's shell merges)
// ---------------------------------------------------------------------------

type ProjectsViewProps = { apiOk: boolean; canCreateProject: boolean };

function slugFromName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

export function ProjectsView({ apiOk, canCreateProject }: ProjectsViewProps) {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [slug, setSlug] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!apiOk) return;
    let active = true;
    listProjects()
      .then((res) => {
        if (!active) return;
        setProjects(res.projects);
        setSelectedSlug((prev) => prev ?? res.projects[0]?.slug ?? null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load projects.");
      });
    return () => {
      active = false;
    };
  }, [apiOk]);

  const selectedProject =
    projects.find((p) => p.slug === selectedSlug) ?? projects[0] ?? null;

  const handleSelectProject = (nextSlug: string) => {
    if (nextSlug === selectedProject?.slug) return;
    if (
      dirty &&
      !window.confirm("You have unsaved mandate edits. Switch projects anyway?")
    ) {
      return;
    }
    setSelectedSlug(nextSlug);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    setError(null);
    try {
      const created = await createProject({
        displayName: displayName.trim(),
        ...(slug.trim() ? { slug: slug.trim() } : {}),
      });
      setProjects((prev) => [...prev, created.project]);
      setSelectedSlug(created.project.slug);
      setDisplayName("");
      setSlug("");
      setShowAdd(false);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not create project.",
      );
    }
  };

  return (
    <div className="re-shell">
      <div className="re-status-bar">
        <div className="re-inline-row">
          <label className="re-inline-row">
            <span>Project:</span>
            <select
              aria-label="Select project"
              value={selectedProject?.slug ?? ""}
              onChange={(e) => handleSelectProject(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.displayName} ({p.slug})
                </option>
              ))}
            </select>
          </label>
        </div>
        {canCreateProject && (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setShowAdd((v) => !v)}
          >
            {showAdd ? "Close" : "+ New project"}
          </button>
        )}
      </div>

      {error && <p className="re-inline-err">{error}</p>}

      {showAdd && (
        <form className="re-panel" onSubmit={(e) => void handleCreate(e)}>
          <div className="re-header-grid">
            <label className="re-field">
              <span>Project name</span>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  setSlug(slugFromName(e.target.value));
                }}
                placeholder="My Agent App"
              />
            </label>
            <label className="re-field">
              <span>Slug</span>
              <input
                type="text"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="my-agent-app"
              />
            </label>
          </div>
          <div className="re-inline-row">
            <button type="submit" className="btn-primary">
              Create project
            </button>
          </div>
        </form>
      )}

      {selectedProject ? (
        <RulesPanel project={selectedProject} onDirtyChange={setDirty} />
      ) : (
        <p className="re-empty">
          {apiOk
            ? "No registered projects found."
            : "Connect to the API server to load projects."}
        </p>
      )}
    </div>
  );
}
