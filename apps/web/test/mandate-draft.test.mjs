import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// Remap relative .js imports inside apps/web/src to .ts so Node 24 executes the real TypeScript modules.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith(".") &&
      specifier.endsWith(".js") &&
      context.parentURL &&
      context.parentURL.includes("/apps/web/src/")
    ) {
      const tsUrl = new URL(specifier.replace(/\.js$/, ".ts"), context.parentURL);
      if (existsSync(fileURLToPath(tsUrl))) {
        return { url: tsUrl.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  describeActiveEnforcement,
  describeSaveTarget,
  formatMandateJson,
  isDraftDirty,
} = await import("../src/rules/draftModel.ts");
const { createMandateController } = await import("../src/rules/controller.ts");

function makeHttpError(status, detail) {
  const err = new Error(detail?.error ?? `Request failed (${status})`);
  err.status = status;
  err.detail = detail;
  return err;
}

const zunnoMandate = JSON.parse(
  readFileSync(
    new URL("../../../examples/zunno/mandate/zunno-mandate.json", import.meta.url),
    "utf8",
  ),
);

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function makeWorkspace(overrides = {}) {
  return {
    draft: { mandate: structuredClone(zunnoMandate), revision: "rev-1" },
    active: {
      mandate: structuredClone(zunnoMandate),
      version: 2,
      policyHash: "0x" + "11".repeat(32),
      source: "REGISTERED",
    },
    saveTarget: "LOCAL_FILE",
    canWrite: true,
    draftMatchesActive: true,
    ...overrides,
  };
}

describe("Phase 2: Mandate draft model & project-scoped controller", () => {
  it("supports valid JSON edits across mode switching and preserves broken JSON safely", async () => {
    const storage = createMemoryStorage();
    let savedPayload = null;
    const transport = {
      async loadWorkspace() {
        return makeWorkspace();
      },
      async saveDraft(_slug, mandate, expectedRev) {
        savedPayload = { mandate, expectedRev };
        return makeWorkspace({
          draft: { mandate, revision: "rev-2" },
          draftMatchesActive: false,
        });
      },
      async publishDraft() {
        throw new Error("unused");
      },
    };

    const ctrl = createMandateController(transport, { storage });
    await ctrl.load("zunno");
    assert.equal(ctrl.getState().status, "ready");
    assert.equal(isDraftDirty(ctrl.getState()), false);

    // Switch to JSON mode and make a valid edit (version 2 -> 3)
    assert.equal(ctrl.switchMode("json").switched, true);
    const edited = structuredClone(zunnoMandate);
    edited.version = 3;
    ctrl.updateJson(formatMandateJson(edited));
    assert.equal(isDraftDirty(ctrl.getState()), true);
    assert.equal(ctrl.getState().lastValidMandate.version, 3);

    // Switch back to Rules mode: edit survives
    assert.equal(ctrl.switchMode("rules").switched, true);
    assert.equal(ctrl.getState().lastValidMandate.version, 3);

    // Switch to JSON and introduce syntax error
    assert.equal(ctrl.switchMode("json").switched, true);
    ctrl.updateJson("{ broken json");
    assert.ok(ctrl.getState().parseError);
    assert.equal(ctrl.getState().jsonText, "{ broken json");
    // Last valid mandate is still preserved
    assert.equal(ctrl.getState().lastValidMandate.version, 3);

    // Switching to Rules is blocked while JSON is invalid
    const blocked = ctrl.switchMode("rules");
    assert.equal(blocked.switched, false);
    assert.equal(ctrl.getState().mode, "json");
    assert.equal(ctrl.getState().jsonText, "{ broken json");

    // Reverting to last valid restores valid JSON and lets user switch + save
    ctrl.revertToLastValid();
    assert.equal(ctrl.getState().parseError, null);
    assert.equal(ctrl.switchMode("rules").switched, true);
    const saved = await ctrl.save();
    assert.equal(saved, true);
    assert.equal(savedPayload.mandate.version, 3);
    assert.equal(savedPayload.expectedRev, "rev-1");
    assert.equal(isDraftDirty(ctrl.getState()), false);
  });

  it("recovers unsaved local work when returning to a project and supports discard", async () => {
    const storage = createMemoryStorage();
    const transport = {
      async loadWorkspace() {
        return makeWorkspace();
      },
      async saveDraft() {
        throw new Error("unused");
      },
      async publishDraft() {
        throw new Error("unused");
      },
    };

    const ctrl1 = createMandateController(transport, { storage });
    await ctrl1.load("zunno");
    const edited = structuredClone(zunnoMandate);
    edited.agent = "zunno-agent-v2";
    ctrl1.updateVisual(edited);
    assert.equal(isDraftDirty(ctrl1.getState()), true);

    // New controller simulating returning to the project after reload/navigation
    const ctrl2 = createMandateController(transport, { storage });
    await ctrl2.load("zunno");
    assert.ok(ctrl2.getState().recoveredDraft);
    assert.equal(ctrl2.getState().lastValidMandate.agent, "zunno-agent-v2");
    assert.equal(isDraftDirty(ctrl2.getState()), true);

    // Explicit discard restores server draft and clears local storage
    ctrl2.discard();
    assert.equal(ctrl2.getState().recoveredDraft, null);
    assert.equal(ctrl2.getState().lastValidMandate.agent, "zunno-agent");
    assert.equal(isDraftDirty(ctrl2.getState()), false);
  });

  it("handles first draft with active: null, active diff, and DERIVED Base mandate", async () => {
    const firstDraftWorkspace = makeWorkspace({
      draft: null,
      active: null,
      saveTarget: "DRAFT_STORE",
      draftMatchesActive: false,
    });
    const derivedWorkspace = makeWorkspace({
      active: {
        mandate: structuredClone(zunnoMandate),
        version: 1,
        policyHash: "0x" + "22".repeat(32),
        source: "DERIVED",
      },
      saveTarget: "LOCAL_FILE",
      draftMatchesActive: false,
    });

    assert.equal(describeActiveEnforcement(firstDraftWorkspace).kind, "NONE");
    assert.equal(describeSaveTarget(firstDraftWorkspace).affectsLocalDemoImmediately, false);
    assert.equal(describeActiveEnforcement(derivedWorkspace).kind, "DERIVED");
    assert.equal(describeSaveTarget(derivedWorkspace).affectsLocalDemoImmediately, true);

    const ctrl = createMandateController(
      {
        async loadWorkspace(slug) {
          return slug === "fresh" ? firstDraftWorkspace : derivedWorkspace;
        },
        async saveDraft(_slug, mandate, expectedDraftRevision) {
          assert.equal(expectedDraftRevision, null);
          return makeWorkspace({
            draft: { mandate, revision: "rev-first" },
            active: null,
            saveTarget: "DRAFT_STORE",
            draftMatchesActive: false,
          });
        },
        async publishDraft() {
          throw new Error("unused");
        },
      },
      { storage: createMemoryStorage() },
    );

    await ctrl.load("fresh");
    assert.equal(ctrl.getState().status, "empty");
    ctrl.startWithStarter({ slug: "fresh", applicationId: "app_fresh", displayName: "Fresh" });
    assert.equal(ctrl.getState().status, "ready");
    assert.equal(await ctrl.save(), true);
    assert.equal(ctrl.getState().workspace.draft.revision, "rev-first");
    assert.equal(ctrl.getState().workspace.active, null);
  });

  it("ignores stale responses when switching projects mid-request", async () => {
    let resolveA;
    let resolveB;
    const transport = {
      loadWorkspace(slug) {
        return new Promise((resolve) => {
          if (slug === "proj-a") resolveA = resolve;
          else resolveB = resolve;
        });
      },
      async saveDraft() {
        throw new Error("unused");
      },
      async publishDraft() {
        throw new Error("unused");
      },
    };

    const ctrl = createMandateController(transport, { storage: createMemoryStorage() });
    const loadA = ctrl.load("proj-a");
    const loadB = ctrl.load("proj-b");

    const mandateB = structuredClone(zunnoMandate);
    mandateB.mandateId = "proj_b_mandate";
    resolveB(makeWorkspace({ draft: { mandate: mandateB, revision: "b-1" } }));
    await loadB;
    assert.equal(ctrl.getState().slug, "proj-b");
    assert.equal(ctrl.getState().lastValidMandate.mandateId, "proj_b_mandate");

    // Now proj-a resolves late — must NOT overwrite proj-b
    const mandateA = structuredClone(zunnoMandate);
    mandateA.mandateId = "proj_a_mandate";
    resolveA(makeWorkspace({ draft: { mandate: mandateA, revision: "a-1" } }));
    await loadA;
    assert.equal(ctrl.getState().slug, "proj-b");
    assert.equal(ctrl.getState().lastValidMandate.mandateId, "proj_b_mandate");
  });

  it("handles 409 revision_conflict on save and publish by reloading server state while preserving local edits", async () => {
    const serverUpdatedMandate = structuredClone(zunnoMandate);
    serverUpdatedMandate.version = 9;
    let loadCount = 0;

    const transport = {
      async loadWorkspace() {
        loadCount++;
        if (loadCount === 1) return makeWorkspace();
        return makeWorkspace({
          draft: { mandate: serverUpdatedMandate, revision: "rev-9" },
          active: {
            mandate: serverUpdatedMandate,
            version: 9,
            policyHash: "0x" + "99".repeat(32),
            source: "REGISTERED",
          },
        });
      },
      async saveDraft() {
        throw makeHttpError(409, { error: "revision_conflict" });
      },
      async publishDraft() {
        throw makeHttpError(409, { error: "revision_conflict" });
      },
    };

    const ctrl = createMandateController(transport, { storage: createMemoryStorage() });
    await ctrl.load("zunno");

    const localEdited = structuredClone(zunnoMandate);
    localEdited.agent = "my-local-agent";
    ctrl.updateVisual(localEdited);

    // Stale save triggers 409 -> reloads server rev-9, keeps local edit intact
    assert.equal(await ctrl.save(), false);
    assert.equal(ctrl.getState().conflict?.action, "save");
    assert.equal(ctrl.getState().workspace.draft.revision, "rev-9");
    assert.equal(ctrl.getState().lastValidMandate.agent, "my-local-agent");

    // Accepting server state adopts rev-9 and clears conflict
    ctrl.acceptServerAfterConflict();
    assert.equal(ctrl.getState().conflict, null);
    assert.equal(ctrl.getState().lastValidMandate.version, 9);

    // Stale publish triggers 409 conflict
    assert.equal(await ctrl.publish(), false);
    assert.equal(ctrl.getState().conflict?.action, "publish");
  });

  it("classifies 400 invalid_mandate field issues, 401/403 auth, and offline failures", async () => {
    const storage = createMemoryStorage();

    // 401 unauthorized
    const ctrl401 = createMandateController(
      {
        async loadWorkspace() {
          throw makeHttpError(401, { error: "unauthorized" });
        },
        async saveDraft() {
          throw new Error("unused");
        },
        async publishDraft() {
          throw new Error("unused");
        },
      },
      { storage },
    );
    await ctrl401.load("zunno");
    assert.equal(ctrl401.getState().status, "unauthorized");

    // Offline TypeError
    const ctrlOffline = createMandateController(
      {
        async loadWorkspace() {
          throw new TypeError("Failed to fetch");
        },
        async saveDraft() {
          throw new Error("unused");
        },
        async publishDraft() {
          throw new Error("unused");
        },
      },
      { storage },
    );
    await ctrlOffline.load("zunno");
    assert.equal(ctrlOffline.getState().status, "offline");

    // 400 invalid_mandate field issues
    const ctrl400 = createMandateController(
      {
        async loadWorkspace() {
          return makeWorkspace();
        },
        async saveDraft() {
          throw makeHttpError(400, {
            error: "invalid_mandate",
            issues: [{ path: "rules.0.predicates.0.value", message: "Must be positive" }],
          });
        },
        async publishDraft() {
          throw new Error("unused");
        },
      },
      { storage },
    );
    await ctrl400.load("zunno");
    assert.equal(await ctrl400.save(), false);
    assert.deepEqual(ctrl400.getState().apiIssues, [
      { path: "rules.0.predicates.0.value", message: "Must be positive" },
    ]);
  });

  it("acceptProposal saves an Asura proposal with the proposal's own revision and fails closed on 409", async () => {
    const storage = createMemoryStorage();
    const proposalMandate = structuredClone(zunnoMandate);
    proposalMandate.version = 42;

    let savedWith = null;
    let acceptCount = 0;
    const transport = {
      async loadWorkspace() {
        // After the conflict, the server state shows a newer draft revision.
        return makeWorkspace(
          acceptCount === 0
            ? {}
            : { draft: { mandate: structuredClone(zunnoMandate), revision: "rev-moved" } },
        );
      },
      async saveDraft(_slug, mandate, expectedRev) {
        acceptCount++;
        savedWith = { mandate, expectedRev };
        if (expectedRev === "rev-stale") {
          throw makeHttpError(409, { error: "revision_conflict" });
        }
        return makeWorkspace({
          draft: { mandate, revision: "rev-accepted" },
          draftMatchesActive: false,
        });
      },
      async publishDraft() {
        throw new Error("unused");
      },
    };

    const ctrl = createMandateController(transport, { storage });
    await ctrl.load("zunno");

    // 1. Accepting a fresh proposal saves through the draft path with the
    //    proposal's revision — not the workspace's current revision.
    const ok = await ctrl.acceptProposal(proposalMandate, "rev-1");
    assert.equal(ok, true);
    assert.deepEqual(savedWith, { mandate: proposalMandate, expectedRev: "rev-1" });
    assert.equal(ctrl.getState().workspace.draft.revision, "rev-accepted");
    assert.equal(ctrl.getState().conflict, null);
    assert.equal(isDraftDirty(ctrl.getState()), false, "the accepted proposal is the saved draft");

    // 2. A stale proposal revision gets 409: the workspace reloads, the
    //    conflict is raised, and the stale proposal is not saved.
    const stale = await ctrl.acceptProposal(proposalMandate, "rev-stale");
    assert.equal(stale, false);
    assert.equal(savedWith.expectedRev, "rev-stale");
    assert.ok(ctrl.getState().conflict, "conflict raised for the owner to resolve");
    assert.equal(
      ctrl.getState().workspace.draft.revision,
      "rev-moved",
      "the newer server draft is loaded, not overwritten",
    );
  });
});
