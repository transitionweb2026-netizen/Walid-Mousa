import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// deploy-release.sh is a real bash script (runs on ubuntu-latest in CI) —
// these tests run it for real, with ssh/rsync/ssh-keyscan swapped for tiny
// fakes via the SSH_BIN/RSYNC_BIN/SSH_KEYSCAN_BIN overrides the script
// supports for exactly this purpose, instead of reimplementing its logic in
// JS (which could drift from what actually ships). The fakes only log their
// own argv — they don't move real files, so these tests verify the
// script's orchestration (order, flags, destination, failure handling),
// not rsync's own file-selection engine (rsync isn't installed on this dev
// machine to cross-check against — see the written report for what that
// means is still unverified).
const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const rootPosix = root.replace(/\\/g, "/");
const scriptPosix = `${rootPosix}/scripts/deploy-release.sh`;

// A deliberately fake, non-production path — the real value isn't known
// yet (final domain unconfirmed) and these tests must not assume one.
const FAKE_DOCUMENT_ROOT = "/home/fakeuser/domains/example-not-a-real-domain.test/public_html";

function runScenario({ failPhase = null, documentRoot = FAKE_DOCUMENT_ROOT } = {}) {
  // failPhase: null (all succeed), 1 (assets rsync fails), 2 (content rsync
  // fails), or 3 (.htaccess rsync fails) — the fake rsync inspects its own
  // argv to tell which phase it's being called for (phase 1 passes
  // --include=/_next/, phase 3 is the single .htaccess file with no filter
  // flags) and fails only that one.
  const bash = `
    set -e
    WORK=$(mktemp -d)
    trap 'rm -rf "$WORK"' EXIT
    mkdir -p "$WORK/out/_next/static" "$WORK/bin" "$WORK/home"
    echo chunk > "$WORK/out/_next/static/abc123.js"
    echo icon > "$WORK/out/icon.svg"
    echo html > "$WORK/out/en.html"
    echo htaccess > "$WORK/out/.htaccess"

    cat > "$WORK/bin/ssh" <<'EOF'
#!/usr/bin/env bash
echo "SSH_CALL|$*"
exit 0
EOF
    cat > "$WORK/bin/ssh-keyscan" <<'EOF'
#!/usr/bin/env bash
# deploy-release.sh redirects this script's stdout into known_hosts (exactly
# like the real ssh-keyscan) — log to stderr instead so the test can still
# observe the call.
echo "KEYSCAN_CALL|$*" >&2
exit 0
EOF
    cat > "$WORK/bin/rsync" <<'EOF'
#!/usr/bin/env bash
echo "RSYNC_CALL|$*"
case "$*" in
  *"--include=/_next/"*) PHASE=1 ;;
  *"--exclude=/_next/"*) PHASE=2 ;;
  *) PHASE=3 ;;
esac
echo "RSYNC_PHASE|$PHASE"
if [ "$PHASE" = "\${FAIL_PHASE:-0}" ]; then
  echo "RSYNC_FAILING|$PHASE"
  exit 9
fi
exit 0
EOF
    chmod +x "$WORK/bin/"*

    export HOSTINGER_SSH_HOST=fakehost
    export HOSTINGER_SSH_PORT=2222
    export HOSTINGER_SSH_USER=fakeuser
    ${documentRoot === null ? "" : `export HOSTINGER_DOCUMENT_ROOT="${documentRoot}"`}
    export SSH_BIN="$WORK/bin/ssh"
    export RSYNC_BIN="$WORK/bin/rsync"
    export SSH_KEYSCAN_BIN="$WORK/bin/ssh-keyscan"
    export HOME="$WORK/home"
    export FAIL_PHASE=${failPhase ?? 0}

    set +e
    bash "${scriptPosix}" "$WORK/out" 2>&1
    echo "SCRIPT_EXIT|$?"
  `;
  return execFileSync("bash", ["-c", bash], { encoding: "utf8" });
}

test("deploys to exactly the configured HOSTINGER_DOCUMENT_ROOT, not any hardcoded or releases/current path", () => {
  const output = runScenario();
  assert.match(output, /SCRIPT_EXIT\|0/);
  assert.match(output, new RegExp(`fakeuser@fakehost:${FAKE_DOCUMENT_ROOT.replace(/\//g, "\\/")}`));
  assert.doesNotMatch(output, /releases\/current/);
  assert.doesNotMatch(output, /drwalidmo/i, "must not fall back to any hardcoded domain/path");
});

test("refuses to run (before any ssh/rsync call) when HOSTINGER_DOCUMENT_ROOT is not set", () => {
  const output = runScenario({ documentRoot: null });
  assert.doesNotMatch(output, /SCRIPT_EXIT\|0/);
  assert.doesNotMatch(output, /SSH_CALL|RSYNC_CALL/, "no remote operation should have been attempted");
});

test("refuses to run (before any ssh/rsync call) when HOSTINGER_DOCUMENT_ROOT is not an absolute path", () => {
  for (const bad of ["~/domains/example.test/public_html", "domains/example.test/public_html", "relative/path"]) {
    const output = runScenario({ documentRoot: bad });
    assert.doesNotMatch(output, /SCRIPT_EXIT\|0/, `expected failure for non-absolute path: ${bad}`);
    assert.doesNotMatch(output, /RSYNC_CALL/, `no upload should have been attempted for: ${bad}`);
  }
});

test("never passes --delete (or an equivalent deletion flag) to rsync", () => {
  const output = runScenario();
  const rsyncCalls = output.split("\n").filter((l) => l.startsWith("RSYNC_CALL|"));
  assert.equal(rsyncCalls.length, 3, "expected exactly 3 rsync invocations (assets, content, .htaccess)");
  for (const call of rsyncCalls) {
    assert.doesNotMatch(call, /--delete/);
  }
});

test("uploads assets (phase 1, _next/) before content (phase 2, html) before .htaccess (phase 3)", () => {
  const output = runScenario();
  const phases = output
    .split("\n")
    .filter((l) => l.startsWith("RSYNC_PHASE|"))
    .map((l) => l.split("|")[1]);
  assert.deepEqual(phases, ["1", "2", "3"], "phases must run in this exact order");
});

test("content (phase 2) never runs if the assets phase (phase 1) fails", () => {
  const output = runScenario({ failPhase: 1 });
  assert.doesNotMatch(output, /SCRIPT_EXIT\|0/);
  const phases = output
    .split("\n")
    .filter((l) => l.startsWith("RSYNC_PHASE|"))
    .map((l) => l.split("|")[1]);
  assert.deepEqual(phases, ["1"], "only phase 1 should have been attempted");
});

test(".htaccess (phase 3) never runs if the content phase (phase 2) fails", () => {
  const output = runScenario({ failPhase: 2 });
  assert.doesNotMatch(output, /SCRIPT_EXIT\|0/);
  const phases = output
    .split("\n")
    .filter((l) => l.startsWith("RSYNC_PHASE|"))
    .map((l) => l.split("|")[1]);
  assert.deepEqual(phases, ["1", "2"], "phase 3 must not run after phase 2 fails");
});

test("an SSH keyscan/connection failure stops the deployment before any upload", () => {
  const bash = `
    set -e
    WORK=$(mktemp -d)
    trap 'rm -rf "$WORK"' EXIT
    mkdir -p "$WORK/out" "$WORK/bin" "$WORK/home"
    echo html > "$WORK/out/en.html"

    cat > "$WORK/bin/ssh-keyscan" <<'EOF'
#!/usr/bin/env bash
echo "KEYSCAN_CALL|$*"
exit 1
EOF
    cat > "$WORK/bin/rsync" <<'EOF'
#!/usr/bin/env bash
echo "RSYNC_CALL|$*"
exit 0
EOF
    cat > "$WORK/bin/ssh" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
    chmod +x "$WORK/bin/"*

    export HOSTINGER_SSH_HOST=fakehost
    export HOSTINGER_SSH_PORT=2222
    export HOSTINGER_SSH_USER=fakeuser
    export HOSTINGER_DOCUMENT_ROOT="${FAKE_DOCUMENT_ROOT}"
    export SSH_BIN="$WORK/bin/ssh"
    export RSYNC_BIN="$WORK/bin/rsync"
    export SSH_KEYSCAN_BIN="$WORK/bin/ssh-keyscan"
    export HOME="$WORK/home"

    set +e
    bash "${scriptPosix}" "$WORK/out" 2>&1
    echo "SCRIPT_EXIT|$?"
  `;
  const output = execFileSync("bash", ["-c", bash], { encoding: "utf8" });
  assert.doesNotMatch(output, /SCRIPT_EXIT\|0/, "a keyscan/connection failure must abort the script");
  assert.doesNotMatch(output, /RSYNC_CALL/, "no upload should have been attempted");
});

test("ssh-keyscan is called with its own -T timeout flag, not ssh's -o ConnectTimeout", () => {
  const output = runScenario();
  const keyscanCall = output.split("\n").find((l) => l.startsWith("KEYSCAN_CALL|"));
  assert.ok(keyscanCall, "ssh-keyscan should have been called");
  assert.match(keyscanCall, /-T \d+/);
  assert.doesNotMatch(keyscanCall, /ConnectTimeout/);
});

test("rsync's ssh transport uses -o ConnectTimeout", () => {
  const output = runScenario();
  const rsyncCalls = output.split("\n").filter((l) => l.startsWith("RSYNC_CALL|"));
  for (const call of rsyncCalls) {
    assert.match(call, /ConnectTimeout=\d+/);
  }
});
