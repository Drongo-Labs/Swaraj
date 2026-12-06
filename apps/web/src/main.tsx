import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import {
  APP_ID,
  api,
  getDashboardSession,
  type DashboardSession,
  type HealthView,
  type PolicyView,
} from "./api.js";
import { AgentView } from "./AgentView.js";
import { ProjectWorkspace } from "./ProjectWorkspace.js";
import { ProjectsView } from "./ProjectsView.js";
import "./style.css";

type Theme = "dark" | "light";

const THEME_STORAGE_KEY = "swaraj.dashboard.theme.v1";

function readInitialTheme(): Theme {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Ignore storage access failures.
  }
  return "dark";
}

function App() {
  const [theme, setTheme] = useState<Theme>(() => readInitialTheme());
  const [policy, setPolicy] = useState<PolicyView | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access failures.
    }
  }, [theme]);
  const [apiOk, setApiOk] = useState<boolean | null>(null);
  const [health, setHealth] = useState<HealthView | null>(null);
  const [session, setSession] = useState<DashboardSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const location = useLocation();

  useEffect(() => {
    void (async () => {
      try {
        const nextHealth = await api<HealthView>("/health");
        const currentSession = await getDashboardSession().catch(() => null);
        setHealth(nextHealth);
        setSession(currentSession);
        setApiOk(true);
        if (currentSession && nextHealth.live === true) {
          try {
            const next = await api<PolicyView>(`/v1/applications/${APP_ID}/policies/policy_demo`);
            setPolicy(next);
          } catch {
            setPolicy(null);
          }
        }
        setError(null);
      } catch (err) {
        setApiOk(false);
        setHealth(null);
        setSession(null);
        setError(err instanceof Error ? err.message : String(err));
      }
    })();
  }, []);

  const baseLive = policy !== null && health?.live === true;
  const onLegacy = location.pathname.startsWith("/legacy");
  const projectsAuthed = apiOk === true && session !== null;

  return (
    <div className="shell">
      <div className="atmosphere" aria-hidden="true" />
      <header className="topbar">
        <div className="topbar-brand">
          <Link to="/projects" className="brand-home">
            <img className="brand-logo" src="/swaraj-logo.png" alt="Swaraj" />
          </Link>
          <span className="brand-sub">Dashboard</span>
        </div>
        <nav className="view-tabs" aria-label="App views">
          <Link className={`tab ${location.pathname.startsWith("/projects") ? "active" : ""}`} to="/projects">
            Projects
          </Link>
          {baseLive && (
            <>
              <Link
                className={`tab ${location.pathname.startsWith("/legacy/agent") ? "active" : ""}`}
                to="/legacy/agent"
              >
                Agent demo
              </Link>
            </>
          )}
          {session?.mode === "local" && (
              <Link
                className={`tab ${location.pathname.startsWith("/legacy/editor") ? "active" : ""}`}
                to="/legacy/editor"
              >
                Legacy editor
              </Link>
          )}
        </nav>
        <div className="topbar-meta">
          <button
            type="button"
            className="btn-ghost"
            aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            aria-pressed={theme === "light"}
            onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
          >
            {theme === "dark" ? "☀ Light" : "☾ Dark"}
          </button>
          <a className="btn-ghost" href={session ? "/history.html" : `/history.html?returnTo=${encodeURIComponent(location.pathname + location.search)}`}>
            {session ? "History" : "Sign in"}
          </a>
          <p className={`pulse ${apiOk === false ? "down" : apiOk ? "up" : ""}`}>
            {apiOk === null ? "Connecting…" : apiOk ? "API live" : "API offline"}
          </p>
          {health && (
            <span className={`env-pill ${health.live ? "live" : "mock"}`}>
              {health.live ? "Live" : "Mock"}
            </span>
          )}
        </div>
      </header>

      {onLegacy && (
        <div className="page-intro compact">
          <h1>{location.pathname.includes("agent") ? "Agent demo" : "Legacy mandate editor"}</h1>
          <p className="lede">
            {location.pathname.includes("agent")
              ? "Propose intents against the demo application. Project-scoped activity lives under Projects."
              : "Manage a project mandate or scaffold a local example."}
          </p>
        </div>
      )}

      {error && <p className="err" role="status">Could not connect to the API. {error}</p>}

      {!session && apiOk === true && location.pathname.startsWith("/projects") && (
        <p className="err" role="status">
          Sign in to view and publish project mandates.{" "}
          <a className="linkish" href={`/history.html?returnTo=${encodeURIComponent(location.pathname + location.search)}`}>
            Open sign-in
          </a>
        </p>
      )}

      <Routes>
        <Route path="/" element={<Navigate to="/projects" replace />} />
        <Route
          path="/projects/*"
          element={
            <ProjectWorkspace
              apiOk={projectsAuthed}
              health={health}
              canCreateProject={session?.mode === "local"}
            />
          }
        />
        <Route path="/legacy/agent" element={<AgentView policy={policy} apiOk={apiOk === true} />} />
        <Route
          path="/legacy/editor"
          element={
            <ProjectsView apiOk={projectsAuthed} canCreateProject={session?.mode === "local"} />
          }
        />
        <Route path="*" element={<Navigate to="/projects" replace />} />
      </Routes>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
