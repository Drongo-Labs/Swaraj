import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { AgentMandateJson } from "@swaraj/schemas";
import { getProject, ProjectSlugSchema, type ProjectRecord } from "../projects.js";
import type { DashboardAccess, DashboardMode } from "./access.js";
import { applyPerPaymentCap, type PerPaymentCapEdit } from "./asura-apply.js";
import { buildPreviewSamples, type PreviewSample } from "./asura-preview.js";
import {
  ASURA_SYSTEM_PROMPT,
  EXTRACTION_JSON_SCHEMA,
  fixtureExtract,
  interpretEdit,
  parseExtraction,
  preflightInstruction,
  type Extraction,
} from "./asura-extract.js";
import { activeMandate, RevisionConflict, type MandateStore, type Transaction } from "./mandate-store.js";
import { readLocalDraft } from "./mandates.js";

const DraftRevision = z.string().min(1).max(128);
const DraftRequest = z.strictObject({
  instruction: z.string(),
  expectedDraftRevision: DraftRevision.nullable(),
});

export type AsuraExtractor = (instruction: string) => Promise<unknown>;

export type AsuraOptions = {
  access: DashboardAccess;
  mode: DashboardMode;
  examplesRoot: string;
  store: MandateStore;
  openaiApiKey?: string;
  openaiModel?: string;
  extract?: AsuraExtractor;
};

async function extractWithOpenAI(instruction: string, apiKey: string, model: string): Promise<unknown> {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "asura_extraction",
          strict: true,
          schema: EXTRACTION_JSON_SCHEMA,
        },
      },
      messages: [
        { role: "system", content: ASURA_SYSTEM_PROMPT },
        { role: "user", content: instruction },
      ],
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("asura_provider_failed");
  const payload = await response.json() as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  if (!content) throw new Error("asura_provider_failed");
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return { kind: "malformed" };
  }
}

function extractionInstruction(instruction: string): string {
  const answer = instruction.match(/\nOwner answer:\s*([\s\S]+)$/i)?.[1]?.trim();
  if (!answer) return instruction;
  const original = instruction.replace(/\nOwner answer:\s*[\s\S]+$/i, "").trim();
  return `Original instruction: ${original}\nOwner clarification: ${answer}`;
}

export function registerAsuraRoutes(app: FastifyInstance, options: AsuraOptions) {
  const { access, mode, examplesRoot, store } = options;
  const apiKey = options.openaiApiKey?.trim() || undefined;
  const model = options.openaiModel?.trim() || "gpt-4o-mini";
  const local = mode === "local";
  const allowFixture = mode === "local" && process.env.SWARAJ_ASURA_FIXTURE === "1";
  const extract = options.extract
    ?? (apiKey ? (instruction: string) => extractWithOpenAI(instruction, apiKey, model) : undefined)
    ?? (allowFixture ? async (instruction: string) => fixtureExtract(instruction) : undefined);

  const urls = [
    "/v1/dashboard/projects/:slug/asura/draft",
    "/v1/projects/:slug/asura/draft",
  ];

  for (const url of urls) {
    app.post<{ Params: { slug: string } }>(url, async (request, reply) => {
      reply.header("cache-control", "no-store");
      const slug = ProjectSlugSchema.safeParse(request.params.slug);
      if (!slug.success) return reply.code(400).send({ error: "invalid_slug" });
      if (!await access.principal(request)) return reply.code(401).send({ error: "unauthorized" });
      const project = await getProject(examplesRoot, slug.data);
      if (!project) return reply.code(404).send({ error: "project_not_found" });
      const actor = await access.authorizeProject(request, reply, project.applicationId, "owner");
      if (!actor) return;

      const body = DraftRequest.safeParse(request.body);
      if (!body.success) return reply.code(400).send({ error: "invalid_instruction" });
      const instruction = body.data.instruction.trim();
      if (!instruction || instruction.length > 500) return reply.code(400).send({ error: "invalid_instruction" });

      const preflight = preflightInstruction(instruction);
      if (preflight.kind === "clarification") {
        return { kind: "clarification" as const, question: preflight.question };
      }
      if (preflight.kind === "unsupported") {
        return { kind: "unsupported" as const, reason: preflight.reason };
      }
      if (!extract) return reply.code(503).send({ error: "asura_unavailable" });

      try {
        return await store.run(project.applicationId, (tx) => draftProposal({
          tx, project, local, examplesRoot, instruction,
          expectedDraftRevision: body.data.expectedDraftRevision,
          extract,
        }, reply));
      } catch (error) {
        if (error instanceof RevisionConflict) return reply.code(409).send({ error: "revision_conflict" });
        throw error;
      }
    });
  }
}

async function draftProposal(ctx: {
  tx: Transaction;
  project: ProjectRecord;
  local: boolean;
  examplesRoot: string;
  instruction: string;
  expectedDraftRevision: string | null;
  extract: AsuraExtractor;
}, reply: FastifyReply) {
  const draft = ctx.local ? await readLocalDraft(ctx.examplesRoot, ctx.project) : await ctx.tx.draft();
  if (ctx.expectedDraftRevision !== (draft?.revision ?? null)) throw new RevisionConflict();

  const active = await activeMandate(ctx.tx);
  const current = (draft?.mandate ?? active?.mandate) as AgentMandateJson | undefined;
  if (!current) return reply.code(404).send({ error: "mandate_not_found" });

  let raw: unknown;
  try {
    raw = await ctx.extract(extractionInstruction(ctx.instruction));
  } catch {
    return reply.code(503).send({ error: "asura_unavailable" });
  }
  const extraction: Extraction = parseExtraction(raw);
  if (extraction.kind === "clarification") {
    return { kind: "clarification" as const, question: extraction.question };
  }
  if (extraction.kind === "unsupported") {
    return { kind: "unsupported" as const, reason: extraction.reason };
  }

  const edit: PerPaymentCapEdit = extraction.edit;
  const applied = applyPerPaymentCap(current, edit);
  if (!applied.ok && applied.kind === "ambiguous") {
    return {
      kind: "ambiguous" as const,
      message: applied.message,
      candidates: applied.candidates,
      extraction: edit,
      interpretation: interpretEdit(edit),
      expectedDraftRevision: draft?.revision ?? null,
    };
  }
  if (!applied.ok) {
    return { kind: "unsupported" as const, reason: applied.reason };
  }

  // Phase 2: boundary samples and unrelated-currency replay, evaluated with the
  // shared rule engine. Only a schema-valid draft is previewable.
  // Baseline: the registered/derived active mandate when one exists; in local
  // mode the project file is what the embedded gateway enforces, so the
  // pre-edit mandate is the baseline the proposal is actually changing.
  const baseline = active?.mandate ?? (ctx.local ? (current ?? null) : null);
  const samples: PreviewSample[] = applied.status === "valid"
    ? buildPreviewSamples({
        draftMandate: applied.mandate,
        activeMandate: baseline,
        edit,
        nowMs: Date.now(),
      })
    : [];

  return {
    kind: "proposal" as const,
    status: applied.status,
    extraction: edit,
    interpretation: interpretEdit(edit),
    ...(applied.status === "valid" ? { mandate: applied.mandate } : {}),
    changedRuleIds: applied.changedRuleIds,
    lintIssues: applied.lintIssues,
    issues: applied.issues,
    collisionNotes: applied.collisionNotes,
    samples,
    expectedDraftRevision: draft?.revision ?? null,
  };
}
