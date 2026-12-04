import type { FastifyInstance, FastifyReply } from "fastify";
import { AgentMandateSchema, normalizeAgentMandate, type AgentMandate } from "@swaraj/schemas";
import { lintMandate } from "@swaraj/rules";
import { z } from "zod";
import { getProject, ProjectSlugSchema, readProjectMandate, writeProjectMandate, type ProjectRecord } from "../projects.js";
import type { DashboardAccess, DashboardMode } from "./access.js";
import {
  activeMandate, mandateHash, newDraft, publishMandate, RevisionConflict,
  type Definition, type MandateStore, type Transaction,
} from "./mandate-store.js";

const DraftRevision = z.string().min(1).max(128);
const PolicyHash = z.string().regex(/^0x[0-9a-f]{64}$/);
const Save = z.strictObject({ mandate: z.unknown(), expectedDraftRevision: DraftRevision.nullable() });
const Publish = z.strictObject({ draftRevision: DraftRevision, expectedActiveHash: PolicyHash.nullable() });
const Restore = z.strictObject({ expectedActiveHash: PolicyHash.nullable() });
const HistoryQuery = z.object({ beforeVersion: z.coerce.number().int().positive().max(2_147_483_647).optional() });
const PAGE_SIZE = 25;

export function validatedMandate(raw: unknown, reply: FastifyReply) {
  const parsed = AgentMandateSchema.safeParse(raw);
  if (!parsed.success) {
    reply.code(400).send({
      error: "invalid_mandate",
      issues: parsed.error.issues.slice(0, 10).map((issue) => ({
        path: issue.path.join(".") || "(root)",
        message: issue.message,
      })),
    });
    return null;
  }
  return {
    definition: normalizeAgentMandate(raw as AgentMandate) as Definition,
    issues: lintMandate(parsed.data),
  };
}

export async function readLocalDraft(root: string, project: ProjectRecord) {
  try {
    const mandate = await readProjectMandate(root, project) as Definition;
    return { mandate, revision: mandateHash(mandate) };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function registerMandateRoutes(app: FastifyInstance, options: {
  access: DashboardAccess;
  mode: DashboardMode;
  examplesRoot: string;
  store: MandateStore;
}) {
  const { access, mode, examplesRoot, store } = options;
  const base = "/v1/dashboard/projects/:slug/mandate";
  type Params = { slug: string; policyHash?: string };
  const local = mode === "local";
  const draftOf = (tx: Transaction, project: ProjectRecord) => local ? readLocalDraft(examplesRoot, project) : tx.draft();

  async function workspace(tx: Transaction, project: ProjectRecord, actorId: string) {
    const draft = await draftOf(tx, project);
    const active = await activeMandate(tx);
    const parsed = draft && AgentMandateSchema.safeParse(draft.mandate);
    return {
      draft,
      active,
      issues: parsed?.success ? lintMandate(parsed.data) : [],
      canWrite: access.canAccess(actorId, project.applicationId, "owner"),
      draftMatchesActive: !!draft && active?.source === "REGISTERED" &&
        mandateHash({ ...draft.mandate, version: active.version }) === active.policyHash,
      saveTarget: local ? "LOCAL_FILE" : "DRAFT_STORE",
    };
  }

  function route(method: "GET" | "PUT" | "POST", suffix: string,
    work: (ctx: { tx: Transaction; project: ProjectRecord; actorId: string; body: unknown; query: unknown; hash?: string }, reply: FastifyReply) => Promise<unknown>) {
    app.route<{ Params: Params }>({
      method,
      url: base + suffix,
      async handler(request, reply) {
        const slug = ProjectSlugSchema.safeParse(request.params.slug);
        if (!slug.success) return reply.code(400).send({ error: "invalid_slug" });
        if (!await access.principal(request)) return reply.code(401).send({ error: "unauthorized" });
        const project = await getProject(examplesRoot, slug.data);
        if (!project) return reply.code(404).send({ error: "project_not_found" });
        const actor = await access.authorizeProject(request, reply, project.applicationId, method === "GET" ? "read" : "owner");
        if (!actor) return;
        try {
          const response = await store.run(project.applicationId, (tx) => work({
            tx, project, actorId: actor.actorId, body: request.body, query: request.query,
            ...(request.params.policyHash ? { hash: request.params.policyHash } : {}),
          }, reply));
          return response;
        } catch (error) {
          if (error instanceof RevisionConflict) return reply.code(409).send({ error: "revision_conflict" });
          throw error;
        }
      },
    });
  }

  route("GET", "", async ({ tx, project, actorId }) => workspace(tx, project, actorId));
  route("PUT", "", async ({ tx, project, actorId, body }, reply) => {
    const parsed = Save.safeParse(body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_draft_request" });
    const mandate = validatedMandate(parsed.data.mandate, reply);
    if (!mandate) return;
    const draft = await draftOf(tx, project);
    if (parsed.data.expectedDraftRevision !== (draft?.revision ?? null)) throw new RevisionConflict();
    if (local) {
      await writeProjectMandate(examplesRoot, project, mandate.definition);
    } else {
      await tx.save(newDraft(mandate.definition));
    }
    return workspace(tx, project, actorId);
  });
  route("POST", "/publish", async ({ tx, project, actorId, body }, reply) => {
    const parsed = Publish.safeParse(body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_publish_request" });
    const draft = await draftOf(tx, project);
    const active = await activeMandate(tx);
    if (!draft || draft.revision !== parsed.data.draftRevision ||
        (active?.policyHash ?? null) !== parsed.data.expectedActiveHash) throw new RevisionConflict();
    const mandate = validatedMandate(draft.mandate, reply);
    if (!mandate) return;
    await publishMandate(tx, mandate.definition, actorId);
    return workspace(tx, project, actorId);
  });
  route("GET", "/revisions", async ({ tx, project, actorId, query }, reply) => {
    const parsed = HistoryQuery.safeParse(query);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_history_query" });
    const revisions = await tx.history(parsed.data.beforeVersion ?? null, PAGE_SIZE + 1);
    const items = revisions.slice(0, PAGE_SIZE);
    return {
      items,
      canRestore: access.canAccess(actorId, project.applicationId, "owner"),
      active: await activeMandate(tx),
      nextBeforeVersion: revisions.length > PAGE_SIZE ? items.at(-1)!.version : null,
    };
  });
  route("GET", "/revisions/:policyHash", async ({ tx, hash }, reply) => {
    if (!PolicyHash.safeParse(hash).success) return reply.code(400).send({ error: "invalid_policy_hash" });
    return await tx.byHash(hash!) ?? reply.code(404).send({ error: "revision_not_found" });
  });
  route("POST", "/revisions/:policyHash/restore", async ({ tx, project, actorId, body, hash }, reply) => {
    const parsed = Restore.safeParse(body);
    if (!parsed.success || !PolicyHash.safeParse(hash).success) return reply.code(400).send({ error: "invalid_restore_request" });
    const previous = await tx.byHash(hash!);
    if (!previous) return reply.code(404).send({ error: "revision_not_found" });
    const current = await activeMandate(tx);
    if ((current?.policyHash ?? null) !== parsed.data.expectedActiveHash) throw new RevisionConflict();
    const mandate = validatedMandate(previous.mandate, reply);
    if (!mandate) return;
    await publishMandate(tx, mandate.definition, actorId);
    return workspace(tx, project, actorId);
  });
}
