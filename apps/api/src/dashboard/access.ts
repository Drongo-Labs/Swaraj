import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

const Account = z.strictObject({
  actorId: z.string().regex(/^[A-Za-z0-9._:@-]{1,128}$/),
  credential: z.string().min(32).max(1024),
  projects: z.record(z.string(), z.enum(["read", "owner"])),
});
const Credentials = z.strictObject({
  actorId: Account.shape.actorId,
  credential: Account.shape.credential,
});
const COOKIE = "swaraj_dashboard";
const TTL_SECONDS = 8 * 60 * 60;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export type DashboardMode = "disabled" | "local" | "shared";

export function createDashboardAccess(options: {
  mode: DashboardMode;
  origin?: string;
  accounts?: string;
  pool?: Pool;
  agentToken: string;
  approverToken: string;
}) {
  const { mode, pool } = options;
  if (mode === "shared" && (!pool || !options.origin || !options.accounts)) {
    throw new Error("Shared dashboard requires Postgres, a dashboard origin, and dashboard accounts");
  }
  const origin = new URL(options.origin ?? "http://127.0.0.1:5173");
  if (mode === "shared" && (origin.protocol !== "https:" || origin.origin !== options.origin)) {
    throw new Error("SWARAJ_DASHBOARD_ORIGIN must be an HTTPS origin");
  }
  const accounts = new Map<string, { credentialHash: Buffer; projects: Record<string, "read" | "owner"> }>();
  if (mode === "shared") {
    let parsed;
    try {
      parsed = z.array(Account).min(1).parse(JSON.parse(options.accounts!));
    } catch {
      throw new Error("Invalid SWARAJ_DASHBOARD_ACCOUNTS configuration");
    }
    for (const account of parsed) {
      if (accounts.has(account.actorId) || [options.agentToken, options.approverToken].includes(account.credential)) {
        throw new Error("Dashboard account IDs must be unique and credentials must differ from API tokens");
      }
      accounts.set(account.actorId, { credentialHash: Buffer.from(digest(account.credential), "hex"), projects: account.projects });
    }
  }
  const localOrigins = new Set([origin.origin, "http://localhost:5173"]);
  const sessionHash = (request: FastifyRequest) => {
    const value = request.headers.cookie?.split(";").map((part) => part.trim())
      .find((part) => part.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
    return value && /^[a-f0-9]{64}$/.test(value) ? digest(value) : undefined;
  };

  function trustedRequest(request: FastifyRequest) {
    const allowed = mode === "local" ? localOrigins : new Set([origin.origin]);
    if (request.headers.origin) return allowed.has(request.headers.origin);
    return request.method === "GET" || request.method === "HEAD";
  }

  async function loadPrincipal(request: FastifyRequest) {
    if (mode === "disabled" || !trustedRequest(request)) return null;
    if (mode === "local") {
      const host = request.headers.host;
      const allowedHosts = [...localOrigins].map((value) => new URL(value).host);
      return host && allowedHosts.includes(host) ? { actorId: "local-demo" } : null;
    }
    const hash = sessionHash(request);
    if (!hash) return null;
    const result = await pool!.query<{ actor_id: string }>(
      "SELECT actor_id FROM dashboard_sessions WHERE token_hash = $1 AND expires_at > now()", [hash],
    );
    const actorId = result.rows[0]?.actor_id;
    return actorId && accounts.has(actorId) ? { actorId } : null;
  }

  const principals = new WeakMap<FastifyRequest, ReturnType<typeof loadPrincipal>>();
  function principal(request: FastifyRequest) {
    let actor = principals.get(request);
    if (!actor) {
      actor = loadPrincipal(request);
      principals.set(request, actor);
    }
    return actor;
  }

  function canAccess(actorId: string, applicationId: string, access: "read" | "owner") {
    if (mode === "local") return actorId === "local-demo";
    const projects = accounts.get(actorId)?.projects;
    if (!projects || !Object.hasOwn(projects, applicationId)) return false;
    return access === "read" || projects[applicationId] === "owner";
  }

  async function authorizeProject(request: FastifyRequest, reply: FastifyReply, applicationId: string, access: "read" | "owner") {
    const actor = await principal(request);
    if (!actor) {
      reply.code(401).send({ error: "unauthorized" });
      return null;
    }
    if (!canAccess(actor.actorId, applicationId, access)) {
      reply.code(403).send({ error: "forbidden" });
      return null;
    }
    return actor;
  }

  function register(app: FastifyInstance) {
    app.get("/v1/dashboard/session", async (request, reply) => {
      reply.header("cache-control", "no-store");
      const actor = await principal(request);
      return actor ? { ...actor, mode } : reply.code(401).send({ error: "unauthorized", mode });
    });
    app.post("/v1/dashboard/session", async (request, reply) => {
      reply.header("cache-control", "no-store");
      if (mode !== "shared" || !trustedRequest(request)) return reply.code(403).send({ error: "forbidden" });
      const body = Credentials.safeParse(request.body);
      const account = body.success ? accounts.get(body.data.actorId) : undefined;
      const supplied = Buffer.from(digest(body.success ? body.data.credential : ""), "hex");
      const matches = timingSafeEqual(supplied, account?.credentialHash ?? Buffer.alloc(32));
      if (!body.success || !account || !matches) return reply.code(401).send({ error: "unauthorized" });
      const token = randomBytes(32).toString("hex");
      const previous = sessionHash(request);
      await pool!.query("DELETE FROM dashboard_sessions WHERE token_hash = $1 OR expires_at <= now()", [previous ?? null]);
      await pool!.query("INSERT INTO dashboard_sessions VALUES ($1, $2, $3)",
        [digest(token), body.data.actorId, new Date(Date.now() + TTL_SECONDS * 1000)]);
      reply.header("set-cookie", `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${TTL_SECONDS}`);
      return { actorId: body.data.actorId, mode };
    });
    app.delete("/v1/dashboard/session", async (request, reply) => {
      if (mode !== "shared" || !trustedRequest(request)) return reply.code(403).send({ error: "forbidden" });
      const hash = sessionHash(request);
      if (hash) await pool!.query("DELETE FROM dashboard_sessions WHERE token_hash = $1", [hash]);
      reply.header("set-cookie", `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
      return reply.code(204).send();
    });
  }

  return { authorizeProject, canAccess, principal, register };
}

export type DashboardAccess = ReturnType<typeof createDashboardAccess>;
