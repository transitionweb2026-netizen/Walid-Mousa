import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Static checks against the committed workflow file itself — GitHub Actions
// YAML isn't runnable in a unit test, so this guards the specific regression
// the 2026-11-30 review found: the "Record deployment result" step used to
// check only the BUILD step's outcome, so a build that succeeded but whose
// Hostinger upload failed would still be logged as a successful deployment.
const workflowPath = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..", ".github", "workflows", "deploy-static.yml");
const workflow = readFileSync(workflowPath, "utf8");

test("the deploy step is a real step with its own id, not folded into the build step", () => {
  assert.match(workflow, /name:\s*Deploy to Hostinger[\s\S]*?id:\s*deploy/);
});

test("deployment success is only reported when BOTH the build and the deploy step succeeded", () => {
  const successCheck = workflow.match(/if \[.*steps\.build\.outcome.*\].*&&.*\[.*steps\.deploy\.outcome.*\]/);
  assert.ok(successCheck, "the success condition must check steps.build.outcome AND steps.deploy.outcome, not build alone");
});

test("the deploy step calls the real deploy-release.sh script, not an inline symlink block", () => {
  assert.match(workflow, /run:\s*bash scripts\/deploy-release\.sh/);
});

test("no releases/current symlink indirection remains in the workflow (the --delete check itself lives in scripts/deploy-release.test.mjs, against the actual rsync invocations)", () => {
  assert.doesNotMatch(workflow, /releases\/current/);
  assert.doesNotMatch(workflow, /ln -sfn/);
});

test("NEXT_PUBLIC_SITE_URL and HOSTINGER_DOCUMENT_ROOT both come from repo VARIABLES, never Secrets — neither is a credential", () => {
  assert.match(workflow, /NEXT_PUBLIC_SITE_URL:\s*\$\{\{\s*vars\.NEXT_PUBLIC_SITE_URL\s*\}\}/);
  assert.doesNotMatch(workflow, /NEXT_PUBLIC_SITE_URL:\s*\$\{\{\s*secrets\./, "the site URL is public — it belongs in repo Variables, not Secrets");
  assert.match(workflow, /HOSTINGER_DOCUMENT_ROOT:\s*\$\{\{\s*vars\.HOSTINGER_DOCUMENT_ROOT\s*\}\}/);
  assert.doesNotMatch(workflow, /HOSTINGER_DOCUMENT_ROOT:\s*\$\{\{\s*secrets\./, "a filesystem path is not a credential — it belongs in repo Variables, not Secrets");
});

test("deployment config (HOSTINGER_DOCUMENT_ROOT) is validated in its own step, before 'Set up SSH' ever runs", () => {
  const validateIdx = workflow.indexOf("name: Validate deployment config");
  const sshIdx = workflow.indexOf("name: Set up SSH");
  assert.ok(validateIdx > -1, "a dedicated validation step must exist");
  assert.ok(validateIdx < sshIdx, "validation must run before SSH key setup, not after");
  assert.match(workflow, /name:\s*Set up SSH[\s\S]*?if:\s*steps\.validate\.outcome == 'success'/);
  assert.match(workflow, /name:\s*Deploy to Hostinger[\s\S]*?if:\s*steps\.validate\.outcome == 'success'/);
});

test("deployment start is logged before 'Run tests' — a test failure must still be visible in the admin's Deployments panel", () => {
  const startIdx = workflow.indexOf("name: Record deployment start");
  const testsIdx = workflow.indexOf("name: Run tests");
  assert.ok(startIdx > -1 && testsIdx > -1);
  assert.ok(startIdx < testsIdx, "logging must start before tests run, not after — a failed test run would otherwise never get a deployments row at all");
});

test("the confirmed domain (dr-waleedmoussa.com) only appears in comments/docs, never as an actual hardcoded config value", () => {
  // The real config lines use vars./secrets. interpolation — assert none of
  // them degrade into a literal domain string.
  const configLines = workflow.split("\n").filter((l) => /NEXT_PUBLIC_SITE_URL:|HOSTINGER_DOCUMENT_ROOT:/.test(l) && !l.trim().startsWith("#"));
  for (const line of configLines) {
    assert.doesNotMatch(line, /dr-waleedmoussa\.com/, `config line must not hardcode the domain: ${line}`);
  }
  assert.doesNotMatch(workflow, /drwalidmo/i, "no old/misspelled domain variant may appear anywhere in the workflow");
});
