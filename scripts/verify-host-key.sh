#!/usr/bin/env bash
# Verifies the SSH host key actually presented by HOSTINGER_SSH_HOST on
# HOSTINGER_SSH_PORT against the one pinned, pre-verified fingerprint below
# (read directly from hPanel -> Websites -> dr-waleedmoussa.com -> Advanced
# -> SSH Access on 2026-12-01), and appends the key to known_hosts ONLY when
# it matches exactly.
#
# Fingerprints identify a PUBLIC key, not a secret — hardcoding this one
# here is correct, the same way a TLS cert's fingerprint or a GPG key's
# fingerprint is normally published rather than hidden.
#
# This replaces a prior trust-on-first-use `ssh-keyscan ... >> known_hosts`
# append, which trusted whatever key the server happened to present with no
# verification at all — a DNS hijack, a MITM, or a misconfigured host would
# have been silently and permanently trusted. This fails closed instead: any
# scan failure, parse failure, or fingerprint mismatch aborts (exit 1) with
# NOTHING written to known_hosts. It never invents or reconstructs a
# known_hosts line from the fingerprint alone — a fingerprint is a one-way
# hash, so that's not even possible; the line written is always the exact
# key `ssh-keyscan` returned, after that exact key's own computed
# fingerprint matched.
#
# Sourced by scripts/deploy-release.sh, which runs this BEFORE any rsync
# call and before the separate remote-document-root check (which itself
# requires a verified connection to be trustworthy). Overridable
# SSH_KEYSCAN_BIN/SSH_KEYGEN_BIN let scripts/verify-host-key.test.mjs and
# scripts/deploy-release.test.mjs inject fakes instead of real network
# calls.
set -euo pipefail

: "${HOSTINGER_SSH_HOST:?set HOSTINGER_SSH_HOST}"
: "${HOSTINGER_SSH_PORT:?set HOSTINGER_SSH_PORT}"

# The ONLY host key fingerprint this project trusts for this server. If
# Hostinger ever genuinely rotates it, re-verify the NEW fingerprint
# yourself, directly in hPanel, before updating this constant — never update
# it just because a deploy started failing.
readonly TRUSTED_HOST_FINGERPRINT="SHA256:cWq/FRZoyXjcrUscur9CPL5xYV0bTuk6O+ad9tFzSqU"

SSH_KEYSCAN_BIN="${SSH_KEYSCAN_BIN:-ssh-keyscan}"
SSH_KEYGEN_BIN="${SSH_KEYGEN_BIN:-ssh-keygen}"
# Seconds. ssh-keyscan's OWN timeout flag (-T), distinct from ssh/rsync's
# -o ConnectTimeout used elsewhere in scripts/deploy-release.sh.
CONNECT_TIMEOUT="${CONNECT_TIMEOUT:-10}"
KNOWN_HOSTS_FILE="${KNOWN_HOSTS_FILE:-$HOME/.ssh/known_hosts}"

SCANNED_KEY="$("$SSH_KEYSCAN_BIN" -T "$CONNECT_TIMEOUT" -t ed25519 -p "$HOSTINGER_SSH_PORT" "$HOSTINGER_SSH_HOST" | grep -v '^#' | head -n1)"
if [ -z "$SCANNED_KEY" ]; then
  echo "[verify-host-key] could not obtain an ED25519 host key from $HOSTINGER_SSH_HOST:$HOSTINGER_SSH_PORT — refusing to connect." >&2
  exit 1
fi

SCANNED_FINGERPRINT="$(printf '%s\n' "$SCANNED_KEY" | "$SSH_KEYGEN_BIN" -lf - -E sha256 | awk '{print $2}')"
if [ -z "$SCANNED_FINGERPRINT" ]; then
  echo "[verify-host-key] could not compute a fingerprint for the presented host key — refusing to connect." >&2
  exit 1
fi

if [ "$SCANNED_FINGERPRINT" != "$TRUSTED_HOST_FINGERPRINT" ]; then
  echo "[verify-host-key] HOST KEY MISMATCH for $HOSTINGER_SSH_HOST:$HOSTINGER_SSH_PORT — refusing to connect." >&2
  echo "[verify-host-key]   expected: $TRUSTED_HOST_FINGERPRINT" >&2
  echo "[verify-host-key]   got:      $SCANNED_FINGERPRINT" >&2
  echo "[verify-host-key] this means the server presented a DIFFERENT key than the one verified in hPanel — it must NOT be silently accepted. If Hostinger genuinely rotated this host key, re-verify the new fingerprint yourself in hPanel before updating TRUSTED_HOST_FINGERPRINT in this file." >&2
  exit 1
fi

mkdir -p "$(dirname "$KNOWN_HOSTS_FILE")"
printf '%s\n' "$SCANNED_KEY" >> "$KNOWN_HOSTS_FILE"
echo "[verify-host-key] host key fingerprint verified ($TRUSTED_HOST_FINGERPRINT) — added to known_hosts." >&2
