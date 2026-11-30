#!/usr/bin/env bash
# Validates HOSTINGER_DOCUMENT_ROOT against the one exact, approved document
# root for this site — not merely "is it an absolute path" — without
# performing any SSH or network operation. Used three ways:
#   1. As its own, early CI step (.github/workflows/deploy-static.yml),
#      *before* the "Set up SSH" step even loads a key into the agent.
#   2. Sourced by scripts/deploy-release.sh itself, so the script stays safe
#      even if someone invokes it directly, outside the workflow. That
#      script also reuses $APPROVED_DOCUMENT_ROOT (exported below) to check
#      the REAL remote directory against this same value — see its header.
#   3. Sourced directly by scripts/validate-document-root.test.mjs.
# Kept as one file so all call sites can never drift out of sync.
#
# This is an allowlist of exactly one path, not a pattern/prefix check — a
# prefix or glob match can be fooled by a lookalike path (e.g. a sibling
# directory on the same account, or this same path with an extra segment
# appended). Exact string equality has no such failure mode. The approved
# value is intentionally hardcoded (confirmed 2026-12-01 directly against the
# real Hostinger account, via hPanel) rather than trusted purely from the
# caller's env, specifically so a misconfigured or compromised
# HOSTINGER_DOCUMENT_ROOT repo Variable can never point this deploy at any
# other site or directory on the same shared-hosting account.
set -euo pipefail

# The ONLY document root this project will ever deploy to. Any other value —
# including another website's directory on the same Hostinger account, or
# this same path with extra/missing/trailing segments — is rejected below.
# If this site's document root ever legitimately changes, update this one
# constant (re-confirm the new value directly in hPanel first).
readonly APPROVED_DOCUMENT_ROOT="/home/u163741391/domains/dr-waleedmoussa.com/public_html"

: "${HOSTINGER_DOCUMENT_ROOT:?set HOSTINGER_DOCUMENT_ROOT to the approved document root: $APPROVED_DOCUMENT_ROOT}"

if [ "$HOSTINGER_DOCUMENT_ROOT" != "$APPROVED_DOCUMENT_ROOT" ]; then
  echo "[deploy] HOSTINGER_DOCUMENT_ROOT does not match the approved document root — refusing to deploy." >&2
  echo "[deploy]   got:      $HOSTINGER_DOCUMENT_ROOT" >&2
  echo "[deploy]   approved: $APPROVED_DOCUMENT_ROOT" >&2
  echo "[deploy] this could mean the repo Variable was fat-fingered, or points at a different site on this account. Fix the HOSTINGER_DOCUMENT_ROOT repo Variable — this script will not guess or fall back." >&2
  exit 1
fi
