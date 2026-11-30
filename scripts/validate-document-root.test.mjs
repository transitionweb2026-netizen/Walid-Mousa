import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Runs the real script (also sourced by scripts/deploy-release.sh, and run
// directly as its own early CI step) — not a reimplementation.
const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const scriptPosix = `${root.replace(/\\/g, "/")}/scripts/validate-document-root.sh`;

function run(env) {
  return spawnSync("bash", [scriptPosix], { encoding: "utf8", env: { ...process.env, ...env } });
}

test("fails when HOSTINGER_DOCUMENT_ROOT is unset", () => {
  const { status, stderr } = run({ HOSTINGER_DOCUMENT_ROOT: "" });
  assert.notEqual(status, 0);
  assert.match(stderr, /HOSTINGER_DOCUMENT_ROOT/);
});

test("fails when HOSTINGER_DOCUMENT_ROOT is a relative or ~-prefixed path", () => {
  for (const bad of ["~/domains/dr-waleedmoussa.com/public_html", "domains/dr-waleedmoussa.com/public_html"]) {
    const { status, stderr } = run({ HOSTINGER_DOCUMENT_ROOT: bad });
    assert.notEqual(status, 0, `expected failure for: ${bad}`);
    assert.match(stderr, /must be an absolute path/);
  }
});

test("succeeds (exit 0, no output) when HOSTINGER_DOCUMENT_ROOT is a real absolute path", () => {
  const { status, stderr, stdout } = run({ HOSTINGER_DOCUMENT_ROOT: "/home/u123456789/domains/dr-waleedmoussa.com/public_html" });
  assert.equal(status, 0);
  assert.equal(stderr, "");
  assert.equal(stdout, "");
});
