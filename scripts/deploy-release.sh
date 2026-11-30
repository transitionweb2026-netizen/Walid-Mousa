#!/usr/bin/env bash
# Deploys ./out directly into the site's fixed, unchangeable document root
# over SSH/rsync. This plan does NOT use a symlink/releases directory as the
# serving mechanism — Hostinger's shared-hosting plan does not allow changing
# the document root, and replacing public_html with a symlink is explicitly
# prohibited on this account (2026-11-29/30 architecture review).
#
# The document root itself is NOT hardcoded here — the production domain is
# now confirmed (https://dr-waleedmoussa.com, non-www canonical), but the
# Hostinger account's home directory path is still unverified (the site
# hasn't been created there yet). It must be supplied as
# HOSTINGER_DOCUMENT_ROOT, an ABSOLUTE path, e.g.
#   /home/u123456789/domains/dr-waleedmoussa.com/public_html
# Find the exact value once the Hostinger site exists via hPanel -> Websites
# -> dr-waleedmoussa.com -> Advanced -> SSH Access (shows the account's home
# directory), or `pwd` after SSH-ing in and `cd`-ing to the document root. A
# relative (`~/...`) or missing value is refused below rather than guessed.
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

# Shared with the workflow's own early "Validate deployment config" step
# (scripts/validate-document-root.sh) — sourced here too so this script
# stays safe on its own, not just when run through the workflow.
source "$(dirname "${BASH_SOURCE[0]}")/validate-document-root.sh"

OUT_DIR="${1:-out}"

# Overridable so scripts/deploy-release.test.mjs can inject fakes instead of
# real ssh/rsync/ssh-keyscan — real runs use the defaults.
SSH_BIN="${SSH_BIN:-ssh}"
RSYNC_BIN="${RSYNC_BIN:-rsync}"
SSH_KEYSCAN_BIN="${SSH_KEYSCAN_BIN:-ssh-keyscan}"
# Seconds. Keeps a currently-unreliable/overloaded account from hanging the
# whole CI job — fails fast instead. -T is ssh-keyscan's OWN timeout flag,
# distinct from ssh's -o ConnectTimeout used for the real ssh/rsync calls.
CONNECT_TIMEOUT="${CONNECT_TIMEOUT:-10}"

RSYNC_SSH="$SSH_BIN -p $HOSTINGER_SSH_PORT -o ConnectTimeout=$CONNECT_TIMEOUT -o BatchMode=yes"
DEST="$HOSTINGER_SSH_USER@$HOSTINGER_SSH_HOST:$HOSTINGER_DOCUMENT_ROOT"

mkdir -p "$HOME/.ssh"
"$SSH_KEYSCAN_BIN" -T "$CONNECT_TIMEOUT" -p "$HOSTINGER_SSH_PORT" "$HOSTINGER_SSH_HOST" >> "$HOME/.ssh/known_hosts"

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
