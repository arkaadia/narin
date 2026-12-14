#!/usr/bin/env bash
# ==============================================================================
# NARIN E-COMMERCE PLATFORM — SAFE NATIVE UNINSTALLER
# Stops and removes only Narin artifacts; preserves PostgreSQL & unrelated data.
# Supports both versioned (/opt/narin/releases + shared) and legacy layouts.
# ==============================================================================

set -Eeuo pipefail

SERVICE_NAME="narin"
DEFAULT_SERVICE_USER="narin"
DEFAULT_INSTALL_DIR="/opt/narin"
UNIT_FILE="/etc/systemd/system/${SERVICE_NAME}.service"
HELPER_DEST="/usr/local/sbin/narin-update-helper"
SUDOERS_FILE="/etc/sudoers.d/narin-updater"

TTY_INPUT="/dev/tty"
if [[ ! -r /dev/tty ]]; then
  TTY_INPUT="/dev/stdin"
fi

log_info() { printf "\033[1;34m[INFO]\033[0m %s\n" "$*"; }
log_ok()   { printf "\033[1;32m[OK]\033[0m   %s\n" "$*"; }
log_warn() { printf "\033[1;33m[WARN]\033[0m %s\n" "$*"; }
log_err()  { printf "\033[1;31m[ERR]\033[0m  %s\n" "$*" >&2; }

prompt_read() {
  local prompt_text="$1"
  local default_val="${2:-}"
  local reply=""
  printf "%s" "$prompt_text" > /dev/tty 2>/dev/null || printf "%s" "$prompt_text"
  IFS= read -r reply < "$TTY_INPUT" || true
  if [[ -z "$reply" && -n "$default_val" ]]; then
    reply="$default_val"
  fi
  printf "%s" "$reply"
}

confirm_yes_no() {
  local prompt_text="$1"
  local default_answer="${2:-N}"
  local suffix="[y/N]"
  if [[ "$default_answer" == "Y" ]]; then
    suffix="[Y/n]"
  fi
  while true; do
    local ans
    ans="$(prompt_read "${prompt_text} ${suffix}: " "$default_answer")"
    case "${ans,,}" in
      y|yes) return 0 ;;
      n|no)  return 1 ;;
      *)     log_warn "Please enter y or n." ;;
    esac
  done
}

read_env_value() {
  local file="$1"
  local key="$2"
  if [[ -f "$file" ]]; then
    grep -E "^${key}=" "$file" | head -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'
  fi
}

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
  log_err "Run as root: sudo bash uninstall.sh"
  exit 1
fi

INSTALL_DIR="$DEFAULT_INSTALL_DIR"
if [[ -f "$UNIT_FILE" ]]; then
  detected_wd="$(grep -E '^WorkingDirectory=' "$UNIT_FILE" | head -n1 | cut -d= -f2- || true)"
  if [[ -n "$detected_wd" ]]; then
    if [[ "$(basename "$detected_wd")" == "current" ]]; then
      INSTALL_DIR="$(dirname "$detected_wd")"
    else
      INSTALL_DIR="$detected_wd"
    fi
  fi
fi

input_dir="$(prompt_read "Narin installation root directory to inspect [${INSTALL_DIR}]: " "${INSTALL_DIR}")"
INSTALL_DIR="${input_dir%/}"

ENV_FILE="${INSTALL_DIR}/shared/.env"
if [[ ! -f "$ENV_FILE" && -f "${INSTALL_DIR}/.env" ]]; then
  ENV_FILE="${INSTALL_DIR}/.env"
fi

DB_NAME="$(read_env_value "$ENV_FILE" "PGDATABASE" || true)"
DB_USER="$(read_env_value "$ENV_FILE" "PGUSER" || true)"
DB_NAME="${DB_NAME:-narin_db}"
DB_USER="${DB_USER:-narin_user}"

echo ""
echo "===================================="
echo "      NARIN UNINSTALLATION PLAN"
echo "===================================="
echo "This script will ONLY affect Narin components:"
echo "  1) Stop, disable, and remove systemd unit: ${UNIT_FILE}"
echo "  2) Remove updater helper & sudoers policy (${HELPER_DEST}, ${SUDOERS_FILE})"
echo "  3) Optionally remove application releases/current under: ${INSTALL_DIR}"
echo "  4) Preserve PostgreSQL server & all unrelated databases/users untouched"
echo "  5) Preserve shared/data & backups unless you separately confirm deletion"
echo "===================================="
echo ""

if ! confirm_yes_no "Proceed with stopping and removing ${SERVICE_NAME}.service?" "N"; then
  log_info "Uninstallation cancelled. Nothing was modified."
  exit 0
fi

if systemctl list-unit-files | grep -q "^${SERVICE_NAME}\.service"; then
  systemctl stop "${SERVICE_NAME}.service" 2>/dev/null || true
  systemctl disable "${SERVICE_NAME}.service" 2>/dev/null || true
  log_ok "Stopped and disabled ${SERVICE_NAME}.service."
fi

if [[ -f "$UNIT_FILE" ]]; then
  rm -f "$UNIT_FILE"
  systemctl daemon-reload
  systemctl reset-failed 2>/dev/null || true
  log_ok "Removed ${UNIT_FILE}."
fi

rm -f "$SUDOERS_FILE" "$HELPER_DEST"
log_ok "Removed Narin updater helper and sudoers rule (if present)."

if [[ -d "$INSTALL_DIR" ]]; then
  if confirm_yes_no "Remove Narin releases, symlink, and code inside ${INSTALL_DIR} (preserving shared/data & backups)?" "N"; then
    rm -rf -- "${INSTALL_DIR}/releases" "${INSTALL_DIR}/current"
    find "$INSTALL_DIR" -mindepth 1 -maxdepth 1 ! -name 'shared' ! -name 'data' -exec rm -rf -- {} +
    log_ok "Removed Narin releases and runtime code in ${INSTALL_DIR} (shared/data preserved)."
  else
    log_info "Preserved all files in ${INSTALL_DIR}."
  fi

  local_data_dir=""
  if [[ -d "${INSTALL_DIR}/shared" ]]; then
    local_data_dir="${INSTALL_DIR}/shared"
  elif [[ -d "${INSTALL_DIR}/data" ]]; then
    local_data_dir="${INSTALL_DIR}/data"
  fi

  if [[ -n "$local_data_dir" ]]; then
    echo ""
    log_warn "Persistent data directory exists: ${local_data_dir}"
    if confirm_yes_no "Permanently DELETE ${local_data_dir} (.env, store.json, uploads, and all backups)?" "N"; then
      rm -rf -- "$local_data_dir"
      log_ok "Removed ${local_data_dir}."
      if [[ -z "$(ls -A "$INSTALL_DIR" 2>/dev/null)" ]]; then
        rmdir "$INSTALL_DIR"
        log_ok "Removed empty directory ${INSTALL_DIR}."
      fi
    else
      log_ok "Preserved ${local_data_dir}."
    fi
  fi
fi

# Never remove PostgreSQL itself; offer separate explicit removal of ONLY Narin's DB/user
if command -v psql >/dev/null 2>&1 && systemctl is-active --quiet postgresql 2>/dev/null; then
  if [[ "$DB_NAME" =~ ^[a-z][a-z0-9_]{1,31}$ && "$DB_USER" =~ ^[a-z][a-z0-9_]{1,31}$ ]] && \
     [[ "$DB_NAME" != "postgres" && "$DB_NAME" != "template0" && "$DB_NAME" != "template1" ]] && \
     [[ "$DB_USER" != "postgres" && "$DB_USER" != "root" ]]; then
    echo ""
    log_warn "PostgreSQL server and unrelated databases will NEVER be removed."
    if confirm_yes_no "Drop ONLY Narin PostgreSQL database '${DB_NAME}' and role '${DB_USER}'?" "N"; then
      (cd /tmp && sudo -u postgres psql -v ON_ERROR_STOP=1 -v db_name="$DB_NAME" -v db_user="$DB_USER" >/dev/null <<'EOSQL'
SELECT format('DROP DATABASE IF EXISTS %I', :'db_name') \gexec
SELECT format('DROP ROLE IF EXISTS %I', :'db_user') \gexec
EOSQL
)
      log_ok "Dropped database '${DB_NAME}' and role '${DB_USER}'. PostgreSQL server remains running."
    else
      log_ok "Preserved PostgreSQL database '${DB_NAME}' and role '${DB_USER}'."
    fi
  fi
fi

if id -u "$DEFAULT_SERVICE_USER" >/dev/null 2>&1; then
  if confirm_yes_no "Remove Linux service account '${DEFAULT_SERVICE_USER}'?" "N"; then
    userdel "$DEFAULT_SERVICE_USER" 2>/dev/null || log_warn "Could not remove '${DEFAULT_SERVICE_USER}'."
  else
    log_info "Preserved Linux user '${DEFAULT_SERVICE_USER}'."
  fi
fi

echo ""
log_ok "Narin uninstallation finished cleanly."
