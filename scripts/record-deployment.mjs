// Writes/updates a row in the `deployments` table so the admin dashboard
// (app/admin/(dashboard)/deployments) can show this pipeline's outcome.
// Used only by .github/workflows/deploy-static.yml, with the service-role
// key (RLS has no write policy for anyone else — see
// supabase/migrations/0018_deployments.sql).
//
// Usage:
//   node scripts/record-deployment.mjs start
//   node scripts/record-deployment.mjs finish <id> <success|failed> [error message]
import { appendFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const [, , mode, ...rest] = process.argv;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceKey) {
  console.error("[record-deployment] NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — skipping.");
  process.exit(0); // never block the deploy over a missing logging credential
}

const supabase = createClient(url, serviceKey);

if (mode === "start") {
  const { data, error } = await supabase
    .from("deployments")
    .insert({
      status: "running",
      git_sha: process.env.GITHUB_SHA ?? null,
      run_url: process.env.RUN_URL ?? null,
      triggered_by: process.env.TRIGGERED_BY ?? null,
    })
    .select("id")
    .single();
  if (error) {
    console.error("[record-deployment] insert failed:", error);
    process.exit(0); // logging failure must not fail the deploy
  }
  console.log(`[record-deployment] started, id=${data.id}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `id=${data.id}\n`, "utf8");
  }
} else if (mode === "finish") {
  const [id, status, ...errorParts] = rest;
  if (!id || id === "undefined") {
    console.error("[record-deployment] no deployment id — 'start' step must have failed too. Skipping.");
    process.exit(0);
  }
  const { error } = await supabase
    .from("deployments")
    .update({ status, error: errorParts.join(" ") || null })
    .eq("id", id);
  if (error) console.error("[record-deployment] update failed:", error);
  else console.log(`[record-deployment] ${id} -> ${status}`);
} else {
  console.error("usage: record-deployment.mjs start | finish <id> <success|failed> [error]");
  process.exit(0);
}
