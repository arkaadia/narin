#!/usr/bin/env bash
# ==============================================================================
# NARIN RESTRICTED PRIVILEGED UPDATE HELPER
# Executed via strict sudoers rule ONLY for narin.service lifecycle verification
# and controlled restart during admin-initiated updates. Never executes arbitrary
# commands or accepts raw paths from manifests/APIs.
# ==============================================================================
set -Eeuo pipefail

SERVICE_NAME="narin.service"
ACTION="${1:-}"

case "$ACTION" in
  restart)
    systemctl restart "$SERVICE_NAME"
    ;;
  status)
    systemctl is-active --quiet "$SERVICE_NAME"
    ;;
  *)
    echo "Usage: $0 {restart|status}" >&2
    exit 64
    ;;
esac
