import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { ApiError, createDashboardSession, endDashboardSession, getDashboardSession, listProjects, type DashboardSession, type ProjectRecord } from "./api.js";
import { HistoryPanel } from "./HistoryPanel.js";
import "./style.css";

function HistoryPage() {
  const [session, setSession] = useState<DashboardSession | null | undefined>(undefined);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [slug, setSlug] = useState(new URLSearchParams(window.location.search).get("project") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getDashboardSession().then(setSession).catch(() => setSession(null));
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
      setProjects([]);
    } catch {
      setError("Could not sign out.");
    }
  }

  const project = projects.find((item) => item.slug === slug);
  return (
    <main className="history-page">
      <h1>Swaraj mandate history</h1>
      {error && <p role="alert">{error}</p>}
      {session === undefined && <p role="status">Checking session…</p>}
      {session === null && (
        <form className="history-toolbar" onSubmit={(event) => void signIn(event)}>
          <label>Account ID <input name="actorId" autoComplete="username" required /></label>
          <label>Dashboard credential <input name="credential" type="password" autoComplete="current-password" required /></label>
          <button disabled={busy} type="submit">{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      )}
      {session && (
        <>
          <div className="history-toolbar">
            <label>Project
              <select value={slug} onChange={(event) => {
                setSlug(event.target.value);
                const url = new URL(window.location.href);
                url.searchParams.set("project", event.target.value);
                url.searchParams.delete("hash");
                window.history.replaceState(null, "", url);
              }}>
                {projects.map((item) => <option key={item.slug} value={item.slug}>{item.displayName}</option>)}
              </select>
            </label>
            <a href="/">Open dashboard</a>
            {session.mode === "shared" && <button type="button" onClick={() => void signOut()}>Sign out</button>}
          </div>
          {project && <HistoryPanel project={project} />}
        </>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<HistoryPage />);
