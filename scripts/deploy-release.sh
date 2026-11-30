#!/usr/bin/env bash
# Deploys ./out directly into the site's fixed, unchangeable document root
# over SSH/rsync. This plan does NOT use a symlink/releases directory as the
# serving mechanism — Hostinger's shared-hosting plan does not allow changing
# the document root, and replacing public_html with a symlink is explicitly
# prohibited on this account (2026-11-29/30 architecture review).
#
# The document root is pinned to exactly one approved path (see
# scripts/validate-document-root.sh, confirmed directly in hPanel on
# 2026-12-01): /home/u163741391/domains/dr-waleedmoussa.com/public_html
# HOSTINGER_DOCUMENT_ROOT must still be supplied via the repo Variable (so a
# missing value fails loudly instead of silently reusing something stale),
# but any value other than that one approved path — including another
# site's directory on the same Hostinger account — is rejected before any
# SSH connection or rsync call, by validate-document-root.sh below.
#
# Before any file transfer, this script also:
#   1. Verifies the SSH server's host key fingerprint against the one pinned
#      value in scripts/verify-host-key.sh (read directly from hPanel,
#      2026-12-01) — replaces a prior blind trust-on-first-use. A mismatch
#      or scan failure aborts before any known_hosts write or rsync call.
#   2. Resolves HOSTINGER_DOCUMENT_ROOT on the REMOTE server itself
#      (`cd` + `pwd -P`, which follows symlinks) and confirms it is actually
#      the approved path — not just that the configured string matches, but
#      that the real directory on the server is the one it claims to be.
#      Catches a misconfigured or swapped symlink that the local string
#      check alone can never see.
#
# NEVER uses --delete (or any equivalent): old, content-hashed /_next/ assets
# are left in place on every normal deploy, so a browser tab that's already
# loaded an older build keeps working. Cleanup of old hashed assets is a
# separate, deliberately NOT-yet-implemented concern (see the repo's deploy
# docs) — do not add --delete here to "clean up"; that would reintroduce the
# exact risk this design avoids.
#
# Two-phase upload, derived from the REAL `out/` tree (see the file listing
# in the 2026-11-30 review — not guessed):
#   Phase 1 — assets only: `_next/` (content-hashed, build-id-named, never
#     collides across builds) and `icon.svg`. Safe to land before anything
#     else changes, since no existing page references them differently.
#   Phase 2 — everything else except .htaccess: every `*.html`, every
#     per-route `*.txt` / `__next.*` payload file (en.html, ar/about.html,
#     en/services/__next.$d$locale/services/__PAGE__.txt, etc.), robots.txt,
#     sitemap.xml. These encode a specific build's content/structure, so they
#     only land once Phase 1's assets are already in place for them to
#     reference.
#   Phase 3 — .htaccess alone, last: it controls routing/rewrites for the
#     content Phases 1-2 just placed, so it must never be live before they
#     are.
# Phase 2 only runs if Phase 1 fully succeeds; Phase 3 only runs if Phase 2
# fully succeeds (`set -euo pipefail` below enforces this — any failure
# aborts the script immediately, before the next phase starts).
#
# This is NOT fully atomic across the whole site: each individual file
# transfer is atomic (rsync's own temp-file-then-rename), but Phase 2
# uploads several files one after another, not all at the same instant — a
# visitor could request page A (already updated) and page B (not yet
# updated) within that same short window and see one new and one old page.
# No single page is ever a mix of old+new content, and nothing is ever
# deleted, so the failure modes are "briefly inconsistent across pages,"
# never "broken" or "missing."
#
# Extracted out of .github/workflows/deploy-static.yml so this logic has a
# real automated test (scripts/deploy-release.test.mjs) instead of living
# only as inline, untestable YAML.
set -euo pipefail

: "${HOSTINGER_SSH_HOST:?set HOSTINGER_SSH_HOST}"
: "${HOSTINGER_SSH_PORT:?set HOSTINGER_SSH_PORT}"
: "${HOSTINGER_SSH_USER:?set HOSTINGER_SSH_USER}"

SCRIPT_DIR="$(dirname "${BASH_SOURCE[0]}")"

# Shared with the workflow's own early "Validate deployment config" step —
# sourced here too so this script stays safe on its own, not just when run
# through the workflow. Pins HOSTINGER_DOCUMENT_ROOT to the one approved
# path and exposes it as $APPROVED_DOCUMENT_ROOT, reused by the remote check
# below so the approved value is defined in exactly one place.
source "$SCRIPT_DIR/validate-document-root.sh"

OUT_DIR="${1:-out}"

# Overridable so scripts/deploy-release.test.mjs can inject fakes instead of
# real ssh/rsync/ssh-keyscan/ssh-keygen — real runs use the defaults.
SSH_BIN="${SSH_BIN:-ssh}"
RSYNC_BIN="${RSYNC_BIN:-rsync}"
SSH_KEYSCAN_BIN="${SSH_KEYSCAN_BIN:-ssh-keyscan}"
SSH_KEYGEN_BIN="${SSH_KEYGEN_BIN:-ssh-keygen}"
export SSH_KEYSCAN_BIN SSH_KEYGEN_BIN
# Seconds. Keeps a currently-unreliable/overloaded account from hanging the
# whole CI job — fails fast instead. -T is ssh-keyscan's OWN timeout flag,
# distinct from ssh's -o ConnectTimeout used for the real ssh/rsync calls.
CONNECT_TIMEOUT="${CONNECT_TIMEOUT:-10}"
export CONNECT_TIMEOUT

# StrictHostKeyChecking=yes on every ssh/rsync call below: known_hosts is
# only ever populated by verify-host-key.sh, below, after a fingerprint
# match — so "strict" here means "must be the one host we already verified,"
# never "prompt," since BatchMode=yes forbids prompting anyway.
RSYNC_SSH="$SSH_BIN -p $HOSTINGER_SSH_PORT -o ConnectTimeout=$CONNECT_TIMEOUT -o BatchMode=yes -o StrictHostKeyChecking=yes"
DEST="$HOSTINGER_SSH_USER@$HOSTINGER_SSH_HOST:$HOSTINGER_DOCUMENT_ROOT"

echo "[deploy] verifying SSH host key fingerprint before connecting"
source "$SCRIPT_DIR/verify-host-key.sh"

echo "[deploy] verifying the remote document root resolves to the approved path"
REMOTE_RESOLVED="$("$SSH_BIN" -p "$HOSTINGER_SSH_PORT" -o ConnectTimeout="$CONNECT_TIMEOUT" -o BatchMode=yes -o StrictHostKeyChecking=yes \
  "$HOSTINGER_SSH_USER@$HOSTINGER_SSH_HOST" \
  "cd -- '$HOSTINGER_DOCUMENT_ROOT' && pwd -P" || true)"
if [ -z "$REMOTE_RESOLVED" ]; then
  echo "[deploy] could not resolve $HOSTINGER_DOCUMENT_ROOT on $HOSTINGER_SSH_HOST (missing, not a directory, or unreachable) — refusing to deploy." >&2
  exit 1
fi
if [ "$REMOTE_RESOLVED" != "$APPROVED_DOCUMENT_ROOT" ]; then
  echo "[deploy] REMOTE DOCUMENT ROOT MISMATCH — refusing to deploy." >&2
  echo "[deploy]   configured:  $HOSTINGER_DOCUMENT_ROOT" >&2
  echo "[deploy]   resolves to: $REMOTE_RESOLVED" >&2
  echo "[deploy]   approved:    $APPROVED_DOCUMENT_ROOT" >&2
  echo "[deploy] the configured path may be a symlink pointing somewhere else on the server. Investigate before retrying — this script will not write through it." >&2
  exit 1
fi
echo "[deploy] remote document root verified."

echo "[deploy] phase 1/3: assets (_next/, icon.svg)"
"$RSYNC_BIN" -az -e "$RSYNC_SSH" \
  --include='/_next/' --include='/_next/**' \
  --include='/icon.svg' \
  --exclude='*' \
  "$OUT_DIR/" "$DEST/"

echo "[deploy] phase 2/3: content (html + per-route payload files, robots.txt, sitemap.xml)"
"$RSYNC_BIN" -az -e "$RSYNC_SSH" \
  --exclude='/_next/' --exclude='/_next/**' \
  --exclude='/.htaccess' \
  "$OUT_DIR/" "$DEST/"

echo "[deploy] phase 3/3: .htaccess"
"$RSYNC_BIN" -az -e "$RSYNC_SSH" \
  "$OUT_DIR/.htaccess" "$DEST/.htaccess"

echo "[deploy] done — all three phases succeeded."
