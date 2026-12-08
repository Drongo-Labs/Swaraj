import type { AgentMandateView, MandateWorkspace } from "../api.js";
import type { MandateTransport } from "./controller.js";

export type FixtureScenarioId =
  | "first_draft"
  | "active_diff"
  | "derived_base"
  | "stale_publish"
  | "offline";

export type FixtureScenario = {
  id: FixtureScenarioId;
  label: string;
  description: string;
  transport: MandateTransport;
};

function makeHttpError(status: number, detail: unknown): Error & { status: number; detail: unknown } {
  const err = new Error(
    detail && typeof detail === "object" && "error" in detail
      ? String((detail as { error: unknown }).error)
      : `Request failed (${status})`,
  ) as Error & { status: number; detail: unknown };
  err.status = status;
  err.detail = detail;
  return err;
}

/**
 * Creates a mocked MandateTransport covering the 5 required standalone
 * scenarios from the dashboard plan, seeded with a checked-in mandate (e.g. Zunno).
 */
export function createFixtureTransport(
  scenario: FixtureScenarioId,
  seedMandate: AgentMandateView,
): MandateTransport {
  let revisionCounter = 1;
  let versionCounter = seedMandate.version;

  const makeHash = (n: number) =>
    `0x${n.toString(16).padStart(2, "0").repeat(32)}`;

  if (scenario === "offline") {
    return {
      async loadWorkspace() {
        throw new TypeError("Failed to fetch (simulated offline API)");
      },
      async saveDraft() {
        throw new TypeError("Failed to fetch (simulated offline API)");
      },
      async publishDraft() {
        throw new TypeError("Failed to fetch (simulated offline API)");
      },
    };
  }

  let currentWorkspace: MandateWorkspace;
  if (scenario === "first_draft") {
    currentWorkspace = {
      draft: null,
      active: null,
      saveTarget: "DRAFT_STORE",
      canWrite: true,
      draftMatchesActive: false,
    };
  } else if (scenario === "active_diff") {
    const editedDraft = structuredClone(seedMandate);
    editedDraft.version = seedMandate.version + 1;
    currentWorkspace = {
      draft: { mandate: editedDraft, revision: "draft-rev-2" },
      active: {
        mandate: structuredClone(seedMandate),
        version: seedMandate.version,
        policyHash: makeHash(seedMandate.version),
        source: "REGISTERED",
      },
      saveTarget: "LOCAL_FILE",
      canWrite: true,
      draftMatchesActive: false,
    };
  } else if (scenario === "derived_base") {
    currentWorkspace = {
      draft: { mandate: structuredClone(seedMandate), revision: "draft-base-1" },
      active: {
        mandate: structuredClone(seedMandate),
        version: 1,
        policyHash: makeHash(11),
        source: "DERIVED",
      },
      saveTarget: "DRAFT_STORE",
      canWrite: true,
      draftMatchesActive: false,
    };
  } else {
    // stale_publish: first publish fails with 409 revision_conflict and advances server state
    currentWorkspace = {
      draft: { mandate: structuredClone(seedMandate), revision: "draft-rev-1" },
      active: {
        mandate: structuredClone(seedMandate),
        version: seedMandate.version,
        policyHash: makeHash(seedMandate.version),
        source: "REGISTERED",
      },
      saveTarget: "LOCAL_FILE",
      canWrite: true,
      draftMatchesActive: true,
    };
  }

  let stalePublishTriggered = false;

  return {
    async loadWorkspace() {
      return structuredClone(currentWorkspace);
    },
    async saveDraft(_slug, mandate, expectedDraftRevision) {
      const currentRev = currentWorkspace.draft?.revision ?? null;
      if (expectedDraftRevision !== currentRev) {
        throw makeHttpError(409, { error: "revision_conflict" });
      }
      revisionCounter++;
      const nextRev = `draft-rev-${revisionCounter}`;
      currentWorkspace = {
        ...currentWorkspace,
        draft: { mandate: structuredClone(mandate), revision: nextRev },
        draftMatchesActive: false,
      };
      return structuredClone(currentWorkspace);
    },
    async publishDraft(_slug, draftRevision, expectedActiveHash) {
      if (scenario === "stale_publish" && !stalePublishTriggered) {
        stalePublishTriggered = true;
        versionCounter++;
        const remoteMandate = structuredClone(seedMandate);
        remoteMandate.version = versionCounter;
        currentWorkspace = {
          ...currentWorkspace,
          draft: { mandate: remoteMandate, revision: `draft-remote-${versionCounter}` },
          active: {
            mandate: remoteMandate,
            version: versionCounter,
            policyHash: makeHash(versionCounter),
            source: "REGISTERED",
          },
          draftMatchesActive: true,
        };
        throw makeHttpError(409, { error: "revision_conflict" });
      }
      const currentRev = currentWorkspace.draft?.revision;
      const currentHash = currentWorkspace.active?.policyHash ?? null;
      if (!currentRev || currentRev !== draftRevision || expectedActiveHash !== currentHash) {
        throw makeHttpError(409, { error: "revision_conflict" });
      }
      versionCounter++;
      currentWorkspace = {
        ...currentWorkspace,
        active: {
          mandate: structuredClone(currentWorkspace.draft!.mandate),
          version: versionCounter,
          policyHash: makeHash(versionCounter),
          source: "REGISTERED",
        },
        draftMatchesActive: true,
      };
      return structuredClone(currentWorkspace);
    },
  };
}
