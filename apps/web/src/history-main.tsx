import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, createDashboardSession, endDashboardSession, getDashboardSession, listProjects, type DashboardSession, type ProjectRecord } from "./api.js";
import { HistoryPanel } from "./HistoryPanel.js";
import "./style.css";

function HistoryPage() {
  const [session, setSession] = useState<DashboardSession | null | undefined>(undefined);
  const [projects, setProjects] = useState<ProjectRecord[] | null>(null);
  const [slug, setSlug] = useState(new URLSearchParams(window.location.search).get("project") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getDashboardSession().then(setSession).catch((cause: unknown) => {
      setSession(null);
      if (!(cause instanceof ApiError && cause.status === 401)) setError("Could not connect to the dashboard.");
    });
  }, []);
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    void listProjects().then(({ projects: items }) => {
      if (cancelled) return;
      setProjects(items);
      setSlug((previous) => items.some((project) => project.slug === previous) ? previous : items[0]?.slug ?? "");
    }).catch(() => {
      if (!cancelled) setError("Could not load your projects.");
    });
    return () => { cancelled = true; };
  }, [session]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      setSession(await createDashboardSession(String(fields.get("actorId")), String(fields.get("credential"))));
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 401
        ? "The account ID or credential was rejected."
        : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setError(null);
    try {
      await endDashboardSession();
      setSession(null);
      setProjects(null);
    } catch {
      setError("Could not sign out.");
    }
  }

  const project = projects?.find((item) => item.slug === slug);
  const returnTo = new URLSearchParams(window.location.search).get("returnTo");
  const workspacePath = returnTo?.startsWith("/projects/") || returnTo === "/projects" ? returnTo :
    project ? `/projects/${encodeURIComponent(project.slug)}/rules` : "/projects";
  return (
    <div className="shell">
      <div className="atmosphere" aria-hidden="true" />
      <header className="topbar history-topbar">
        <a className="topbar-brand history-brand" href="/">
          <img className="brand-logo" src="/swaraj-logo.png" alt="Swaraj" />
          <span className="brand-sub">Dashboard</span>
        </a>
        <div className="topbar-meta">
          <a className="btn-ghost" href={workspacePath}>Open dashboard</a>
          {session?.mode === "shared" && <button className="btn-ghost" type="button" onClick={() => void signOut()}>Sign out</button>}
        </div>
      </header>

      <main>
        <div className="page-intro">
          <h1>{session === null ? "Sign in to Swaraj" : "Mandate history"}</h1>
          <p className="lede">{session === null ? "Use your dashboard credentials to manage project mandates." : "Review published mandates and restore a previous revision."}</p>
        </div>

        {session === undefined && <p className="panel muted" role="status">Checking session…</p>}
        {session === null && (
          <form className="panel history-sign-in intent-form" onSubmit={(event) => void signIn(event)}>
            {error && <p className="err" role="alert">{error}</p>}
            <label className="field">
              <span>Account ID</span>
              <input name="actorId" autoComplete="username" required />
            </label>
            <label className="field">
              <span>Dashboard credential</span>
              <input name="credential" type="password" autoComplete="current-password" required />
            </label>
            <button className="cta" disabled={busy} type="submit">{busy ? "Signing in…" : "Sign in"}</button>
          </form>
        )}
        {session && (
          <div className="projects-layout history-layout">
            <aside className="projects-rail" aria-label="Projects">
              <div className="rail-head"><h2 className="mono-label">Your projects</h2></div>
              {!projects && !error && <p className="muted" role="status">Loading projects…</p>}
              {projects?.length === 0 && <p className="muted">No projects available.</p>}
              <ul className="project-list">
                {projects?.map((item) => (
                  <li key={item.slug}>
                    <button className={`project-row${item.slug === slug ? " selected" : ""}`}
                      type="button" aria-pressed={item.slug === slug} onClick={() => {
                        if (item.slug === slug) return;
                        const url = new URL(window.location.href);
                        url.searchParams.set("project", item.slug);
                        url.searchParams.delete("hash");
                        window.history.replaceState(null, "", url);
                        setSlug(item.slug);
                      }}>
                      <span className="glyph" aria-hidden="true">{item.displayName.charAt(0).toUpperCase()}</span>
                      <strong>{item.displayName}</strong>
                      <span className="mono">{item.slug}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </aside>
            <div className="history-content">
              {error && <p className="panel err" role="alert">{error}</p>}
              {project && <HistoryPanel project={project} />}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<HistoryPage />);
