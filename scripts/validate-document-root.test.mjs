import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Runs the real script (also sourced by scripts/deploy-release.sh, and run
// directly as its own early CI step) — not a reimplementation.
const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const scriptPosix = `${root.replace(/\\/g, "/")}/scripts/validate-document-root.sh`;

// The one and only path the script accepts — must stay in sync with the
// hardcoded constant inside validate-document-root.sh itself (confirmed
// directly in hPanel, 2026-12-01).
const APPROVED_DOCUMENT_ROOT = "/home/u163741391/domains/dr-waleedmoussa.com/public_html";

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
    assert.match(stderr, /does not match the approved document root/);
  }
});

test("succeeds (exit 0, no output) when HOSTINGER_DOCUMENT_ROOT is exactly the approved path", () => {
  const { status, stderr, stdout } = run({ HOSTINGER_DOCUMENT_ROOT: APPROVED_DOCUMENT_ROOT });
  assert.equal(status, 0);
  assert.equal(stderr, "");
  assert.equal(stdout, "");
});

test("rejects any other absolute path, even a very similar one", () => {
  const bad = [
    // A different site entirely on the same Hostinger account.
    "/home/u163741391/domains/some-other-site.com/public_html",
    // Same domain, wrong account id — e.g. a typo or a different account.
    "/home/u999999999/domains/dr-waleedmoussa.com/public_html",
    // Same path plus a trailing slash.
    "/home/u163741391/domains/dr-waleedmoussa.com/public_html/",
    // Same path plus an extra segment (would place files one level down).
    "/home/u163741391/domains/dr-waleedmoussa.com/public_html/extra",
    // A parent directory of the approved path.
    "/home/u163741391/domains/dr-waleedmoussa.com",
    // Path traversal appended to the approved path.
    "/home/u163741391/domains/dr-waleedmoussa.com/public_html/../other-site",
  ];
  for (const badPath of bad) {
    const { status, stderr } = run({ HOSTINGER_DOCUMENT_ROOT: badPath });
    assert.notEqual(status, 0, `expected rejection for: ${badPath}`);
    assert.match(stderr, /does not match the approved document root/, `expected the approved-path error for: ${badPath}`);
  }
});

test("the approved path is never silently derived from input — the error message states the fixed approved value", () => {
  const { stderr } = run({ HOSTINGER_DOCUMENT_ROOT: "/home/attacker/domains/evil.test/public_html" });
  assert.match(stderr, new RegExp(APPROVED_DOCUMENT_ROOT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});
