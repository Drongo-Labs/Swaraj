import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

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

const { createMandateController } = await import("../src/rules/controller.ts");
const { createFixtureTransport } = await import("../src/rules/fixtures.ts");

const zunnoMandate = JSON.parse(
  readFileSync(
    new URL("../../../examples/zunno/mandate/zunno-mandate.json", import.meta.url),
    "utf8",
  ),
);

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

describe("Phase 5: RulesPanel contract & all 5 mocked HTTP fixture scenarios", () => {
  it("exports RulesPanel from ProjectsView.tsx with P3's project + onDirtyChange seam", () => {
    const source = readFileSync(
      new URL("../src/ProjectsView.tsx", import.meta.url),
      "utf8",
    );
    assert.match(source, /export function RulesPanel\(/);
    assert.match(source, /onDirtyChange\?: \(dirty: boolean\) => void/);
    assert.match(source, /export function ProjectsView\(/);
  });

  it("fixture 1: first_draft with active: null creates, saves, and publishes first revision", async () => {
    const ctrl = createMandateController(
      createFixtureTransport("first_draft", zunnoMandate),
      { storage: memoryStorage() },
    );
    await ctrl.load("zunno");
    assert.equal(ctrl.getState().status, "empty");
    assert.equal(ctrl.getState().workspace?.active, null);

    ctrl.startWithStarter({ slug: "zunno", applicationId: "app_zunno", displayName: "Zunno" });
    assert.equal(await ctrl.save(), true);
    assert.equal(ctrl.getState().workspace?.active, null);

    assert.equal(await ctrl.publish(), true);
    assert.equal(ctrl.getState().workspace?.active?.source, "REGISTERED");
    assert.equal(ctrl.getState().workspace?.draftMatchesActive, true);
  });

  it("fixture 2: active_diff shows saved draft differing from active gateway revision", async () => {
    const ctrl = createMandateController(
      createFixtureTransport("active_diff", zunnoMandate),
      { storage: memoryStorage() },
    );
    await ctrl.load("zunno");
    assert.equal(ctrl.getState().status, "ready");
    assert.equal(ctrl.getState().workspace?.draftMatchesActive, false);
    assert.notEqual(
      ctrl.getState().workspace?.draft?.mandate.version,
      ctrl.getState().workspace?.active?.version,
    );
  });

  it("fixture 3: derived_base identifies DERIVED Base mandate and replaces on publish", async () => {
    const ctrl = createMandateController(
      createFixtureTransport("derived_base", zunnoMandate),
      { storage: memoryStorage() },
    );
    await ctrl.load("zunno");
    assert.equal(ctrl.getState().workspace?.active?.source, "DERIVED");

    assert.equal(await ctrl.publish(), true);
    assert.equal(ctrl.getState().workspace?.active?.source, "REGISTERED");
  });

  it("fixture 4: stale_publish triggers 409 conflict, reloads server state, and allows retry after review", async () => {
    const ctrl = createMandateController(
      createFixtureTransport("stale_publish", zunnoMandate),
      { storage: memoryStorage() },
    );
    await ctrl.load("zunno");
    assert.equal(await ctrl.publish(), false);
    assert.equal(ctrl.getState().conflict?.action, "publish");
    assert.ok(ctrl.getState().workspace?.draft?.revision.startsWith("draft-remote-"));

    ctrl.acceptServerAfterConflict();
    assert.equal(ctrl.getState().conflict, null);
    assert.equal(await ctrl.publish(), true);
  });

  it("fixture 5: offline reports distinct offline status", async () => {
    const ctrl = createMandateController(
      createFixtureTransport("offline", zunnoMandate),
      { storage: memoryStorage() },
    );
    await ctrl.load("zunno");
    assert.equal(ctrl.getState().status, "offline");
  });
});
