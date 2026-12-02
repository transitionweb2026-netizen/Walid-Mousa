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

test("the deploy job has a timeout-minutes ceiling (confirmed necessary 2026-12-02: a real run spent 27 minutes in Build static export alone)", () => {
  const jobsIdx = workflow.indexOf("\njobs:");
  const stepsIdx = workflow.indexOf("\n    steps:");
  assert.ok(jobsIdx > -1 && stepsIdx > -1);
  const jobHeader = workflow.slice(jobsIdx, stepsIdx);
  assert.match(jobHeader, /timeout-minutes:\s*\d+/, "the deploy job must cap its own runtime");
});

test("the image-optimization cache is restored/saved before Build static export runs, keyed for actions/cache's per-run-save + prefix-restore pattern", () => {
  const cacheIdx = workflow.indexOf("uses: actions/cache@");
  const buildIdx = workflow.indexOf("name: Build static export");
  assert.ok(cacheIdx > -1, "expected an actions/cache step for the image-optimization cache");
  assert.ok(cacheIdx < buildIdx, "the cache must be restored before the step that reads it");
  const cacheBlockEnd = workflow.indexOf("\n      - name:", cacheIdx);
  const cacheBlock = workflow.slice(cacheIdx, cacheBlockEnd === -1 ? workflow.length : cacheBlockEnd);
  assert.match(cacheBlock, /path:\s*\.image-cache/);
  assert.match(cacheBlock, /key:\s*image-cache-\$\{\{\s*github\.run_id\s*\}\}/, "the save key must be unique per run so the post-job save always fires");
  assert.match(cacheBlock, /restore-keys:\s*\|?\s*\n\s*image-cache-/, "restore-keys must prefix-match the most recent prior cache, not require an exact key");
});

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

test("SUPABASE_SERVICE_ROLE_KEY is not in the job-level env block (it must not reach npm ci, npm test, or unrelated steps)", () => {
  const jobsIdx = workflow.indexOf("\njobs:");
  const stepsIdx = workflow.indexOf("\n    steps:");
  assert.ok(jobsIdx > -1 && stepsIdx > -1, "expected to find both the jobs: block and the steps: list");
  const jobLevelEnv = workflow.slice(jobsIdx, stepsIdx);
  // Matches the actual YAML assignment shape, not just the bare name — a
  // comment in this same block explains WHY it's absent, and mentions the
  // name in prose, which must not itself trip this assertion.
  assert.doesNotMatch(
    jobLevelEnv,
    /SUPABASE_SERVICE_ROLE_KEY:\s*\$\{\{/,
    "the service-role key must only be set on the specific steps that need it, not job-wide"
  );
});

test("SUPABASE_SERVICE_ROLE_KEY is set on exactly the three steps that read it, and no others", () => {
  const stepNames = ["Record deployment start", "Build static export", "Record deployment result"];
  for (const name of stepNames) {
    const stepStart = workflow.indexOf(`name: ${name}`);
    assert.ok(stepStart > -1, `expected to find a step named "${name}"`);
    const nextStep = workflow.indexOf("\n      - ", stepStart);
    const stepBlock = workflow.slice(stepStart, nextStep === -1 ? workflow.length : nextStep);
    assert.match(
      stepBlock,
      /SUPABASE_SERVICE_ROLE_KEY:\s*\$\{\{\s*secrets\.SUPABASE_SERVICE_ROLE_KEY\s*\}\}/,
      `"${name}" must set SUPABASE_SERVICE_ROLE_KEY in its own env block`
    );
  }

  for (const name of ["npm ci", "Run tests", "Validate deployment config", "Set up SSH", "Deploy to Hostinger"]) {
    const marker = name === "npm ci" ? "run: npm ci" : `name: ${name}`;
    const stepStart = workflow.indexOf(marker);
    assert.ok(stepStart > -1, `expected to find a step for "${name}"`);
    const nextStep = workflow.indexOf("\n      - ", stepStart);
    const stepBlock = workflow.slice(stepStart, nextStep === -1 ? workflow.length : nextStep);
    assert.doesNotMatch(stepBlock, /SUPABASE_SERVICE_ROLE_KEY:\s*\$\{\{/, `"${name}" must not have its own SUPABASE_SERVICE_ROLE_KEY`);
  }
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
