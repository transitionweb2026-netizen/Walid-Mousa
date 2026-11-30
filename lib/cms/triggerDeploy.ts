import "server-only";

const OWNER = "transitionweb2026-netizen";
const REPO = "Walid-Mousa";
const WORKFLOW_FILE = "deploy-static.yml";

function ghHeaders(token: string) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

/**
 * Called alongside `revalidatePath(...)` from every admin mutation that
 * changes public content — dispatches the static-export rebuild+redeploy
 * workflow (.github/workflows/deploy-static.yml) so the Hostinger copy picks
 * up the change, same as the Vercel copy already does via revalidatePath.
 *
 * Never throws: a GitHub API hiccup must not fail the admin's save. Skips
 * quietly if GITHUB_DEPLOY_TOKEN isn't set (e.g. local dev).
 *
 * Debounced against GitHub's own run list (not a Supabase row) — a queued or
 * in-progress run already covers whatever was just saved, since the workflow
 * always builds from the latest published content.
 */
export async function triggerDeploy(): Promise<void> {
  const token = process.env.GITHUB_DEPLOY_TOKEN;
  if (!token) return;

  try {
    const runsRes = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5`,
      { headers: ghHeaders(token) }
    );
    if (runsRes.ok) {
      const { workflow_runs } = (await runsRes.json()) as { workflow_runs?: { status: string }[] };
      const alreadyInFlight = (workflow_runs ?? []).some((r) => r.status === "queued" || r.status === "in_progress");
      if (alreadyInFlight) return;
    }

    const dispatchRes = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
      { method: "POST", headers: ghHeaders(token), body: JSON.stringify({ ref: "main" }) }
    );
    if (!dispatchRes.ok) {
      console.error("[deploy] workflow_dispatch failed:", dispatchRes.status, await dispatchRes.text());
    }
  } catch (error) {
    console.error("[deploy] triggerDeploy failed:", error);
  }
}
