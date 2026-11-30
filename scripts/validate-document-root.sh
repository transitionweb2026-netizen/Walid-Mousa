#!/usr/bin/env bash
# Validates HOSTINGER_DOCUMENT_ROOT (present, absolute) without performing
# any SSH or network operation. Used two ways:
#   1. As its own, early CI step (.github/workflows/deploy-static.yml),
#      *before* the "Set up SSH" step even loads a key into the agent.
#   2. Sourced by scripts/deploy-release.sh itself, so the script stays safe
#      even if someone invokes it directly, outside the workflow.
# Kept as one file so the two call sites can never drift out of sync.
set -euo pipefail

: "${HOSTINGER_DOCUMENT_ROOT:?set HOSTINGER_DOCUMENT_ROOT to an absolute document root path, e.g. /home/u123456789/domains/dr-waleedmoussa.com/public_html}"

case "$HOSTINGER_DOCUMENT_ROOT" in
  /*) ;;
  *)
    echo "[deploy] HOSTINGER_DOCUMENT_ROOT must be an absolute path (starting with /), got: $HOSTINGER_DOCUMENT_ROOT" >&2
    echo "[deploy] refusing to guess — see scripts/deploy-release.sh's header for how to find the real value." >&2
    exit 1
    ;;
esac
