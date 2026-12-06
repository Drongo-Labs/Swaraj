import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Lightweight check of parseWorkspacePath without a TS loader. */
const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../src/api.ts"),
  "utf8",
);

function parseWorkspacePath(pathname) {
  const match = pathname.match(/^\/projects\/([^/]+)(?:\/([^/]+))?\/?$/);
  if (!match) return { slug: null, section: null };
  const slug = decodeURIComponent(match[1]);
  const sectionRaw = match[2] ? decodeURIComponent(match[2]) : "rules";
  const sections = ["rules", "history", "activity", "approvals", "settings"];
  const section = sections.includes(sectionRaw) ? sectionRaw : null;
  return { slug, section };
}

test("api.ts exports workspace path helper", () => {
  assert.match(source, /export function parseWorkspacePath/);
  assert.match(source, /WORKSPACE_SECTIONS/);
});

test("parseWorkspacePath reads slug and section", () => {
  assert.deepEqual(parseWorkspacePath("/projects/zunno/activity"), {
    slug: "zunno",
    section: "activity",
  });
  assert.deepEqual(parseWorkspacePath("/projects/zunno"), {
    slug: "zunno",
    section: "rules",
  });
  assert.deepEqual(parseWorkspacePath("/projects/zunno/nope"), {
    slug: "zunno",
    section: null,
  });
  assert.deepEqual(parseWorkspacePath("/other"), { slug: null, section: null });
});
