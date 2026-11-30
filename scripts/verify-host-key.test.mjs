import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Runs the real script (sourced by scripts/deploy-release.sh before any
// rsync call) with ssh-keyscan/ssh-keygen swapped for tiny fakes via the
// SSH_KEYSCAN_BIN/SSH_KEYGEN_BIN overrides it supports for exactly this
// purpose — not a reimplementation of its logic in JS.
const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const scriptPosix = `${root.replace(/\\/g, "/")}/scripts/verify-host-key.sh`;

const TRUSTED_FINGERPRINT = "SHA256:cWq/FRZoyXjcrUscur9CPL5xYV0bTuk6O+ad9tFzSqU";
// A syntactically plausible but definitely-wrong fingerprint — never the
// real pinned value, so a test that forgets to override it can't pass by
// accident.
const WRONG_FINGERPRINT = "SHA256:0000000000000000000000000000000000000000A";

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function runScenario({ fingerprint = TRUSTED_FINGERPRINT, keyscanExitCode = 0, keygenExitCode = 0, emitKey = true } = {}) {
  const bash = `
    set -e
    WORK=$(mktemp -d)
    trap 'rm -rf "$WORK"' EXIT
    mkdir -p "$WORK/bin" "$WORK/home/.ssh"

    cat > "$WORK/bin/ssh-keyscan" <<EOF
#!/usr/bin/env bash
echo "KEYSCAN_CALL|\\$*" >&2
${emitKey ? "echo 'fakehost ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPLACEHOLDERKEYBODYFORTESTSONLYXXXXXXXXXXXXXXXX'" : "true"}
exit ${keyscanExitCode}
EOF
    cat > "$WORK/bin/ssh-keygen" <<EOF
#!/usr/bin/env bash
echo "KEYGEN_CALL|\\$*" >&2
cat >/dev/null
echo "256 ${fingerprint} fakehost (ED25519)"
exit ${keygenExitCode}
EOF
    chmod +x "$WORK/bin/"*

    export HOSTINGER_SSH_HOST=fakehost
    export HOSTINGER_SSH_PORT=2222
    export SSH_KEYSCAN_BIN="$WORK/bin/ssh-keyscan"
    export SSH_KEYGEN_BIN="$WORK/bin/ssh-keygen"
    export HOME="$WORK/home"
    export KNOWN_HOSTS_FILE="$WORK/home/.ssh/known_hosts"

    set +e
    bash "${scriptPosix}" 2>&1
    echo "SCRIPT_EXIT|$?"
    echo "---KNOWN_HOSTS---"
    cat "$KNOWN_HOSTS_FILE" 2>/dev/null || echo "(missing)"
  `;
  return execFileSync("bash", ["-c", bash], { encoding: "utf8" });
}

test("matching fingerprint: succeeds and writes exactly the scanned key to known_hosts", () => {
  const output = runScenario({ fingerprint: TRUSTED_FINGERPRINT });
  assert.match(output, /SCRIPT_EXIT\|0/);
  assert.match(output, /fakehost ssh-ed25519 AAAAC3NzaC1lZDI1NTE5/, "the real scanned key line must be written, not a fabricated one");
});

test("mismatching fingerprint: fails closed and writes nothing to known_hosts", () => {
  const output = runScenario({ fingerprint: WRONG_FINGERPRINT });
  assert.doesNotMatch(output, /SCRIPT_EXIT\|0/);
  assert.match(output, /HOST KEY MISMATCH/);
  assert.match(output, /\(missing\)/, "known_hosts must not be created/written on a mismatch");
});

test("mismatching fingerprint: error message never prints a fabricated known_hosts line, only the real fingerprints", () => {
  const output = runScenario({ fingerprint: WRONG_FINGERPRINT });
  assert.match(output, new RegExp(escapeRegExp(TRUSTED_FINGERPRINT)));
  assert.match(output, new RegExp(escapeRegExp(WRONG_FINGERPRINT)));
});

test("ssh-keyscan failure (no key obtained): fails closed before ever calling ssh-keygen", () => {
  const output = runScenario({ keyscanExitCode: 1, emitKey: false });
  assert.doesNotMatch(output, /SCRIPT_EXIT\|0/);
  assert.doesNotMatch(output, /KEYGEN_CALL/, "no fingerprint computation should be attempted without a scanned key");
  assert.match(output, /\(missing\)/);
});

test("ssh-keygen failure (fingerprint can't be computed): fails closed, nothing written", () => {
  const output = runScenario({ keygenExitCode: 1, fingerprint: "" });
  assert.doesNotMatch(output, /SCRIPT_EXIT\|0/);
  assert.match(output, /\(missing\)/);
});

test("requires HOSTINGER_SSH_HOST and HOSTINGER_SSH_PORT before attempting any scan", () => {
  for (const missing of ["HOSTINGER_SSH_HOST", "HOSTINGER_SSH_PORT"]) {
    const bash = `
      set -e
      WORK=$(mktemp -d)
      trap 'rm -rf "$WORK"' EXIT
      mkdir -p "$WORK/home/.ssh"
      export HOSTINGER_SSH_HOST=fakehost
      export HOSTINGER_SSH_PORT=2222
      unset ${missing}
      export HOME="$WORK/home"
      set +e
      bash "${scriptPosix}" 2>&1
      echo "SCRIPT_EXIT|$?"
    `;
    const output = execFileSync("bash", ["-c", bash], { encoding: "utf8" });
    assert.doesNotMatch(output, /SCRIPT_EXIT\|0/, `expected failure with ${missing} unset`);
  }
});
