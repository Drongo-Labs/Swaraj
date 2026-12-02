import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { hashObject } from "@swaraj/crypto";
import { ObjectType } from "@swaraj/schemas";
import { agentMandateFromMandatePolicy, MANDATE_POLICY_ID } from "../pipeline/index.js";

export type Definition = Record<string, unknown>;
export type Draft = { mandate: Definition; revision: string };
export type Revision = {
  mandate: Definition;
  version: number;
  policyHash: string;
  publishedAt: string;
  publishedBy: string | null;
};
export type Active = Pick<Revision, "mandate" | "version" | "policyHash"> & {
  source: "REGISTERED" | "DERIVED";
};

type StoredRevision = Revision & { active: boolean };
export type Transaction = {
  draft(): Promise<Draft | null>;
  save(draft: Draft): Promise<void>;
  current(): Promise<Revision | undefined>;
  latest(): Promise<number>;
  byHash(hash: string): Promise<Revision | undefined>;
  history(beforeVersion: number | null, limit: number): Promise<Revision[]>;
  publish(revision: Revision): Promise<void>;
  basePolicy(): Promise<Definition | undefined>;
};

export class RevisionConflict extends Error {}

export function mandateHash(definition: Definition) {
  return hashObject(ObjectType.POLICY_PROFILE, definition);
}

export async function activeMandate(tx: Transaction): Promise<Active | null> {
  const registered = await tx.current();
  if (registered) {
    const { mandate, version, policyHash } = registered;
    return { mandate, version, policyHash, source: "REGISTERED" };
  }
  const base = await tx.basePolicy();
  if (!base) return null;
  const mandate = agentMandateFromMandatePolicy(base);
  return { mandate, version: Number(mandate.version), policyHash: mandateHash(mandate), source: "DERIVED" };
}

export async function publishMandate(tx: Transaction, draft: Definition, actorId: string, requestedVersion = 1) {
  const version = Math.max(1, requestedVersion, (await tx.latest()) + 1);
  if (!Number.isSafeInteger(version) || version > 2_147_483_647) throw new RevisionConflict("version_exhausted");
  const mandate = { ...draft, version };
  const revision: Revision = {
    mandate, version, policyHash: mandateHash(mandate), publishedAt: new Date().toISOString(), publishedBy: actorId,
  };
  await tx.publish(revision);
  return revision;
}

export function newDraft(mandate: Definition): Draft {
  return { mandate, revision: randomUUID() };
}

// Runtime reads use the same rows updated by publication. The application-level
// lock also serializes the first publish, when there is no active row to lock.
function sqlTransaction(client: PoolClient, applicationId: string): Transaction {
  const select = `SELECT p.definition AS mandate, p.version, p.policy_hash AS "policyHash",
    p.created_at AS "publishedAt", a.actor_id AS "publishedBy"
    FROM runtime_policies p LEFT JOIN dashboard_mandate_publications a
    ON a.application_id = p.application_id AND a.version = p.version
    WHERE p.application_id = $1 AND p.id = $2`;

  async function revisions(suffix: string, ...params: unknown[]): Promise<Revision[]> {
    const result = await client.query<Revision>(select + suffix, [applicationId, MANDATE_POLICY_ID, ...params]);
    return result.rows.map((row) => ({ ...row, publishedAt: new Date(row.publishedAt).toISOString() }));
  }

  return {
    async draft() {
      const result = await client.query<Draft>(
        "SELECT definition AS mandate, revision FROM dashboard_mandate_drafts WHERE application_id = $1",
        [applicationId],
      );
      return result.rows[0] ?? null;
    },
    async save(draft) {
      await client.query(
        `INSERT INTO dashboard_mandate_drafts (application_id, revision, definition) VALUES ($1, $2, $3)
         ON CONFLICT (application_id) DO UPDATE SET revision = EXCLUDED.revision, definition = EXCLUDED.definition`,
        [applicationId, draft.revision, draft.mandate],
      );
    },
    async current() {
      return (await revisions(" AND p.status = 'ACTIVE'"))[0];
    },
    async latest() {
      const result = await client.query<{ version: number }>(
        "SELECT coalesce(max(version), 0) AS version FROM runtime_policies WHERE application_id = $1 AND id = $2",
        [applicationId, MANDATE_POLICY_ID],
      );
      return result.rows[0]!.version;
    },
    async byHash(hash) {
      return (await revisions(" AND p.policy_hash = $3 ORDER BY p.version DESC LIMIT 1", hash))[0];
    },
    history(beforeVersion, limit) {
      return revisions(" AND ($3::integer IS NULL OR p.version < $3) ORDER BY p.version DESC LIMIT $4", beforeVersion, limit);
    },
    async publish(revision) {
      await client.query("INSERT INTO runtime_applications (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING", [applicationId]);
      await client.query(
        "UPDATE runtime_policies SET status = 'RETIRED' WHERE application_id = $1 AND id = $2 AND status = 'ACTIVE'",
        [applicationId, MANDATE_POLICY_ID],
      );
      await client.query(
        `INSERT INTO runtime_policies (application_id, id, version, action_type, status, definition, policy_hash, created_at)
         VALUES ($1, $2, $3, 'SPOT_TRADE', 'ACTIVE', $4, $5, $6)`,
        [applicationId, MANDATE_POLICY_ID, revision.version, revision.mandate, revision.policyHash, revision.publishedAt],
      );
      await client.query(
        "INSERT INTO dashboard_mandate_publications (application_id, version, actor_id) VALUES ($1, $2, $3)",
        [applicationId, revision.version, revision.publishedBy],
      );
    },
    async basePolicy() {
      const result = await client.query<{ definition: Definition }>(
        "SELECT definition FROM runtime_policies WHERE application_id = $1 AND id = 'policy_demo' AND status = 'ACTIVE'",
        [applicationId],
      );
      return result.rows[0]?.definition;
    },
  };
}

export function createMandateStore(pool: Pool | undefined, loadBasePolicy: (id: string) => Promise<Definition | undefined>) {
  const drafts = new Map<string, Draft>();
  const revisions = new Map<string, StoredRevision[]>();
  const pending = new Map<string, Promise<unknown>>();

  async function run<T>(id: string, work: (tx: Transaction, client?: PoolClient) => Promise<T>): Promise<T> {
    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dashboard-mandate:' || $1::text, 0))", [id]);
        const result = await work(sqlTransaction(client, id), client);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }

    const previous = pending.get(id) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(async () => {
      const rows = revisions.get(id) ?? [];
      const revisionOf = ({ active: _active, ...row }: StoredRevision) => row;
      return work({
        async draft() { return drafts.get(id) ?? null; },
        async save(draft) { drafts.set(id, draft); },
        async current() { return rows[0]?.active ? revisionOf(rows[0]) : undefined; },
        async latest() { return rows[0]?.version ?? 0; },
        async byHash(hash) {
          const row = rows.find((entry) => entry.policyHash === hash);
          return row && revisionOf(row);
        },
        async history(beforeVersion, limit) {
          return rows.filter((row) => beforeVersion === null || row.version < beforeVersion).slice(0, limit).map(revisionOf);
        },
        async publish(revision) {
          if (rows[0]) rows[0].active = false;
          rows.unshift({ ...revision, active: true });
          revisions.set(id, rows);
        },
        basePolicy: () => loadBasePolicy(id),
      });
    });

    pending.set(id, current);
    try {
      return await current;
    } finally {
      if (pending.get(id) === current) pending.delete(id);
    }
  }

  return {
    run,
    memoryActive: (id: string) => revisions.get(id)?.[0]?.mandate,
  };
}

export type MandateStore = ReturnType<typeof createMandateStore>;
