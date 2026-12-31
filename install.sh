#!/usr/bin/env bash
# ==============================================================================
# NARIN E-COMMERCE PLATFORM — INTERACTIVE NATIVE LINUX INSTALLER & UPGRADER
# Target OS: Ubuntu Server 24.04 LTS (Native Node.js + Express + PostgreSQL 16)
# Supports versioned /opt/narin/releases/<version>/ + current/ + shared/ layout.
# ==============================================================================

set -Eeuo pipefail

APP_NAME="Narin"
SERVICE_NAME="narin"
SERVICE_USER="narin"
DEFAULT_INSTALL_DIR="/opt/narin"
DEFAULT_DB_NAME="narin_db"
DEFAULT_DB_USER="narin_user"
DEFAULT_PORT="8080"
MIN_NODE_MAJOR=20
MIN_PG_MAJOR=16
MIN_DISK_MB=1024
HELPER_DEST="/usr/local/sbin/narin-update-helper"
SUDOERS_FILE="/etc/sudoers.d/narin-updater"

SCRIPT_SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CURRENT_STEP="Initialization"
REUSED_DEPS=()
INSTALLED_DEPS=()
INSTALL_MODE="fresh"
PREVIOUS_VERSION="none"

read_package_version() {
  local src_dir="$1"
  if [[ -f "${src_dir}/version.json" ]]; then
    grep -E '"version"' "${src_dir}/version.json" | head -n1 | sed -E 's/.*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/'
  elif [[ -f "${src_dir}/package.json" ]]; then
    grep -E '"version"' "${src_dir}/package.json" | head -n1 | sed -E 's/.*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/'
  else
    echo "1.3.2"
  fi
}

APP_VERSION="$(read_package_version "$SCRIPT_SOURCE_DIR")"

# Read interactive input even if script was piped or stdin redirected
TTY_INPUT="/dev/tty"
if [[ ! -r /dev/tty ]]; then
  TTY_INPUT="/dev/stdin"
fi

log_info() { printf "\033[1;34m[INFO]\033[0m %s\n" "$*"; }
log_ok()   { printf "\033[1;32m[OK]\033[0m   %s\n" "$*"; }
log_warn() { printf "\033[1;33m[WARN]\033[0m %s\n" "$*"; }
log_err()  { printf "\033[1;31m[ERR]\033[0m  %s\n" "$*" >&2; }

on_error() {
  local exit_code=$?
  local line_no=$1
  echo "" >&2
  log_err "Installation failed during step: '${CURRENT_STEP}' (line ${line_no}, exit code ${exit_code})."
  log_err "No success summary was recorded. Review the error output above and re-run after resolving."
  exit "$exit_code"
}
trap 'on_error $LINENO' ERR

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
  local default_answer="${2:-N}" # Y or N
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

require_root() {
  CURRENT_STEP="Root privilege verification"
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    log_err "This installer must be executed with root privileges: sudo bash install.sh"
    exit 1
  fi
  if [[ ! -t 0 && ! -r /dev/tty ]]; then
    log_err "An interactive terminal (TTY) is required to run this installer."
    exit 1
  fi
}

# ==============================================================================
# 1. SYSTEM & DEPENDENCY INSPECTION
# ==============================================================================
inspect_system() {
  CURRENT_STEP="System & OS inspection"
  echo ""
  echo "===================================="
  echo "  NARIN v${APP_VERSION} PRE-FLIGHT"
  echo "===================================="

  if [[ ! -f /etc/os-release ]]; then
    log_err "Cannot detect operating system (/etc/os-release missing)."
    exit 1
  fi
  # shellcheck disable=SC1091
  source /etc/os-release

  ARCH="$(uname -m)"
  log_info "Source package version: v${APP_VERSION}"
  log_info "Detected OS: ${PRETTY_NAME:-Unknown}"
  log_info "Detected CPU architecture: ${ARCH}"

  if [[ "${ID:-}" != "ubuntu" ]]; then
    log_warn "This installer targets Ubuntu Server 24.04 LTS (detected ID='${ID:-unknown}')."
    confirm_yes_no "Continue anyway?" "N" || exit 1
  elif [[ "${VERSION_ID:-}" != "24.04" ]]; then
    log_warn "Detected Ubuntu ${VERSION_ID:-unknown}. Target release is Ubuntu 24.04 LTS."
    confirm_yes_no "Continue with Ubuntu ${VERSION_ID:-unknown}?" "Y" || exit 1
  else
    log_ok "Ubuntu 24.04 LTS confirmed."
  fi

  case "$ARCH" in
    x86_64|aarch64) log_ok "Supported architecture: ${ARCH}." ;;
    *)
      log_warn "Architecture ${ARCH} has not been verified for all native binaries."
      confirm_yes_no "Continue anyway?" "N" || exit 1
      ;;
  esac

  local target_check_dir="/opt"
  local free_mb
  free_mb="$(df -Pm "$target_check_dir" | awk 'NR==2 {print $4}')"
  log_info "Available disk space on ${target_check_dir}: ${free_mb} MB"
  if [[ "${free_mb:-0}" -lt "$MIN_DISK_MB" ]]; then
    log_err "Insufficient disk space (${free_mb} MB available, at least ${MIN_DISK_MB} MB recommended)."
    exit 1
  fi
}

APT_UPDATED=0
apt_install_missing() {
  local packages=("$@")
  local missing=()
  for pkg in "${packages[@]}"; do
    if ! dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -q "install ok installed"; then
      missing+=("$pkg")
    fi
  done
  if [[ "${#missing[@]}" -eq 0 ]]; then
    return 0
  fi
  if [[ "$APT_UPDATED" -eq 0 ]]; then
    log_info "Updating apt package index (without upgrading existing packages)..."
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    APT_UPDATED=1
  fi
  log_info "Installing missing system packages: ${missing[*]}"
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends "${missing[@]}"
  for pkg in "${missing[@]}"; do
    INSTALLED_DEPS+=("$pkg")
  done
}

ensure_system_utilities() {
  CURRENT_STEP="System utilities check"
  local required_pkgs=(curl ca-certificates gnupg openssl iproute2 sudo lsb-release)
  local already_present=()
  for pkg in "${required_pkgs[@]}"; do
    if dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -q "install ok installed"; then
      already_present+=("$pkg")
    fi
  done
  if [[ "${#already_present[@]}" -gt 0 ]]; then
    REUSED_DEPS+=("System packages: ${already_present[*]}")
  fi
  apt_install_missing "${required_pkgs[@]}"
  log_ok "Required system utilities are available."
}

ensure_nodejs() {
  CURRENT_STEP="Node.js & npm detection"
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    local node_ver node_major npm_ver
    node_ver="$(node -v)"
    node_major="${node_ver#v}"
    node_major="${node_major%%.*}"
    npm_ver="$(npm -v)"

    if [[ "$node_major" -ge "$MIN_NODE_MAJOR" ]]; then
      log_ok "Reusing existing Node.js ${node_ver} and npm v${npm_ver} (compatible: >= v${MIN_NODE_MAJOR})."
      REUSED_DEPS+=("Node.js ${node_ver} + npm v${npm_ver}")
      return 0
    fi

    log_warn "Incompatible Node.js version detected: ${node_ver} (Narin requires Node.js >= v${MIN_NODE_MAJOR})."
    log_warn "Changing Node.js will replace the system-wide Node.js binary."
    if ! confirm_yes_no "Install Node.js 22.x LTS from NodeSource now?" "N"; then
      log_err "Cannot proceed without Node.js >= v${MIN_NODE_MAJOR}."
      exit 1
    fi
  else
    log_info "Node.js / npm not found. Installing Node.js 22.x LTS..."
  fi

  mkdir -p /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  APT_UPDATED=1
  DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends nodejs
  INSTALLED_DEPS+=("Node.js $(node -v) + npm v$(npm -v)")
  log_ok "Installed Node.js $(node -v) and npm v$(npm -v)."
}

ensure_postgresql() {
  CURRENT_STEP="PostgreSQL 16 detection & status check"
  local pg_client_ok=0
  local pg_server_ok=0
  local pg_major=""

  if command -v psql >/dev/null 2>&1; then
    pg_client_ok=1
    pg_major="$(psql -V | sed -nE 's/.* ([0-9]+)\..*/\1/p' | head -n1)"
  fi
  if command -v pg_lsclusters >/dev/null 2>&1 || dpkg-query -W -f='${Status}' postgresql 2>/dev/null | grep -q "install ok installed"; then
    pg_server_ok=1
    if [[ -z "$pg_major" ]] && command -v pg_lsclusters >/dev/null 2>&1; then
      pg_major="$(pg_lsclusters -h | awk 'NR==1 {print $1}')"
    fi
  fi

  if [[ "$pg_client_ok" -eq 1 && "$pg_server_ok" -eq 1 && -n "$pg_major" ]]; then
    if [[ "$pg_major" -ge "$MIN_PG_MAJOR" ]]; then
      log_ok "Reusing existing PostgreSQL ${pg_major} server and client (cluster config preserved untouched)."
      REUSED_DEPS+=("PostgreSQL ${pg_major} server & client")

      if command -v pg_lsclusters >/dev/null 2>&1; then
        log_info "Existing PostgreSQL cluster status:"
        pg_lsclusters
      fi

      if ! systemctl is-active --quiet postgresql; then
        log_warn "PostgreSQL service is currently inactive."
        confirm_yes_no "Start postgresql.service now?" "Y" || exit 1
        systemctl enable --now postgresql
      fi

      (cd /tmp && sudo -u postgres psql -tAc "SELECT version();" >/dev/null)
      log_ok "PostgreSQL ${pg_major} cluster is active and accepting local connections."
      return 0
    fi

    log_warn "PostgreSQL ${pg_major} detected, which is older than required PostgreSQL ${MIN_PG_MAJOR}."
    if ! confirm_yes_no "Add official PostgreSQL APT repository and install postgresql-16 alongside?" "N"; then
      log_err "PostgreSQL >= ${MIN_PG_MAJOR} is required."
      exit 1
    fi
    apt_install_missing curl ca-certificates gnupg lsb-release
    install -d /usr/share/postgresql-common/pgdg
    curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
    local codename
    codename="$(lsb_release -cs)"
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt ${codename}-pgdg main" > /etc/apt/sources.list.d/pgdg.list
    DEBIAN_FRONTEND=noninteractive apt-get update -qq
    APT_UPDATED=1
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends postgresql-16 postgresql-client-16
    INSTALLED_DEPS+=("postgresql-16 postgresql-client-16")
  else
    log_info "PostgreSQL is not installed. Installing PostgreSQL server & client from Ubuntu repositories..."
    apt_install_missing postgresql postgresql-client
  fi

  systemctl enable --now postgresql
  if ! (cd /tmp && sudo -u postgres psql -tAc "SELECT 1;" >/dev/null 2>&1); then
    log_err "PostgreSQL service started, but initial local cluster check failed."
    exit 1
  fi
  local final_pg_ver
  final_pg_ver="$(cd /tmp && sudo -u postgres psql -tAc 'SHOW server_version;' | xargs)"
  log_ok "PostgreSQL (${final_pg_ver}) is active and ready."
}

# ==============================================================================
# 2. EXISTING INSTALLATION DETECTION & INTERACTIVE NETWORK SETTINGS
# ==============================================================================
read_env_value() {
  local file="$1"
  local key="$2"
  if [[ -f "$file" ]]; then
    grep -E "^${key}=" "$file" | head -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'
  fi
}

detect_existing_installation() {
  CURRENT_STEP="Existing installation detection"
  echo ""
  local input_dir
  input_dir="$(prompt_read "Installation root directory [${DEFAULT_INSTALL_DIR}]: " "${DEFAULT_INSTALL_DIR}")"
  INSTALL_DIR="${input_dir%/}"
  if [[ -z "$INSTALL_DIR" || "$INSTALL_DIR" == "/" ]]; then
    log_err "Invalid installation directory."
    exit 1
  fi

  RELEASES_DIR="${INSTALL_DIR}/releases"
  SHARED_DIR="${INSTALL_DIR}/shared"
  CURRENT_LINK="${INSTALL_DIR}/current"
  RELEASE_DIR="${RELEASES_DIR}/${APP_VERSION}"

  if [[ -f "${CURRENT_LINK}/version.json" || -f "${CURRENT_LINK}/package.json" ]]; then
    INSTALL_MODE="upgrade"
    PREVIOUS_VERSION="$(read_package_version "$CURRENT_LINK")"
  elif [[ -f "${INSTALL_DIR}/version.json" || -f "${INSTALL_DIR}/package.json" ]]; then
    INSTALL_MODE="upgrade_legacy_layout"
    PREVIOUS_VERSION="$(read_package_version "$INSTALL_DIR")"
  elif [[ -f "/etc/systemd/system/${SERVICE_NAME}.service" ]]; then
    INSTALL_MODE="upgrade"
    PREVIOUS_VERSION="unknown"
  fi

  if [[ "$INSTALL_MODE" != "fresh" ]]; then
    echo ""
    log_info "Existing Narin installation detected at ${INSTALL_DIR} (installed version: v${PREVIOUS_VERSION}, mode: ${INSTALL_MODE})."
    log_info "Upgrade will deploy v${APP_VERSION} into ${RELEASE_DIR} while preserving .env, PostgreSQL database, uploads, and data/."
    confirm_yes_no "Proceed with non-destructive upgrade to Narin v${APP_VERSION}?" "Y" || exit 0
  fi
}

detect_local_ipv4s() {
  ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | awk '!seen[$0]++'
}

is_valid_ipv4() {
  local ip="$1"
  [[ "$ip" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
  local IFS='.'
  read -r o1 o2 o3 o4 <<< "$ip"
  for o in "$o1" "$o2" "$o3" "$o4"; do
    [[ "$o" -ge 0 && "$o" -le 255 ]] || return 1
  done
  return 0
}

is_local_assigned_ipv4() {
  local target_ip="$1"
  ip -4 -o addr show 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | grep -Fxq "$target_ip"
}

select_bind_ip_and_port() {
  CURRENT_STEP="Network IP binding & port configuration"
  local existing_env=""
  if [[ -f "${SHARED_DIR}/.env" ]]; then
    existing_env="${SHARED_DIR}/.env"
  elif [[ -f "${INSTALL_DIR}/.env" ]]; then
    existing_env="${INSTALL_DIR}/.env"
  fi

  if [[ -n "$existing_env" && "$INSTALL_MODE" != "fresh" ]]; then
    local prev_host prev_port
    prev_host="$(read_env_value "$existing_env" "HOST")"
    prev_port="$(read_env_value "$existing_env" "PORT")"
    if [[ -n "$prev_host" && -n "$prev_port" ]]; then
      log_info "Existing network configuration: HOST=${prev_host}, PORT=${prev_port}"
      if confirm_yes_no "Keep existing binding IP and port (${prev_host}:${prev_port})?" "Y"; then
        BIND_IP="$prev_host"
        APP_PORT="$prev_port"
        return 0
      fi
    fi
  fi

  select_bind_ip
  select_port
}

select_bind_ip() {
  CURRENT_STEP="Network IP binding configuration"
  local detected_ips=()
  mapfile -t detected_ips < <(detect_local_ipv4s)

  echo ""
  echo "===================================="
  echo "       NARIN NETWORK SETUP"
  echo "===================================="
  echo ""
  echo "Available local IPv4 addresses detected on this host:"
  if [[ "${#detected_ips[@]}" -gt 0 ]]; then
    for ip_addr in "${detected_ips[@]}"; do
      echo "  - ${ip_addr}"
    done
  else
    echo "  - (none external detected; loopback 127.0.0.1 available)"
  fi
  echo "  - 127.0.0.1 (loopback)"
  echo ""
  echo "Select the network binding address:"
  echo "1) Default (0.0.0.0 - Listen on all network interfaces)"
  echo "2) Custom IP address"
  echo ""

  while true; do
    local choice
    choice="$(prompt_read "Choose [1/2]: " "1")"
    case "$choice" in
      1)
        BIND_IP="0.0.0.0"
        log_ok "Selected network binding address: 0.0.0.0 (all interfaces)."
        return 0
        ;;
      2)
        while true; do
          local custom_ip
          custom_ip="$(prompt_read "Enter custom local IPv4 address: ")"
          if ! is_valid_ipv4 "$custom_ip"; then
            log_warn "'${custom_ip}' is not a valid IPv4 address. Please retry."
            continue
          fi
          if [[ "$custom_ip" == "0.0.0.0" ]]; then
            log_warn "Use option 1 if you want to bind 0.0.0.0, or enter a specific local interface IP."
            continue
          fi
          if ! is_local_assigned_ipv4 "$custom_ip"; then
            log_warn "IP '${custom_ip}' is not assigned to any local network interface on this server."
            ip -4 -o addr show | awk '{print "  " $2 ": " $4}'
            continue
          fi
          BIND_IP="$custom_ip"
          log_ok "Selected custom binding address: ${BIND_IP}"
          return 0
        done
        ;;
      *)
        log_warn "Invalid selection. Enter 1 or 2."
        ;;
    esac
  done
}

select_port() {
  CURRENT_STEP="Website port selection"
  echo ""
  echo "Select the website port (Default: ${DEFAULT_PORT}):"

  while true; do
    local port_input
    port_input="$(prompt_read "Enter port [${DEFAULT_PORT}]: " "${DEFAULT_PORT}")"
    if ! [[ "$port_input" =~ ^[0-9]+$ ]] || [[ "$port_input" -lt 1 || "$port_input" -gt 65535 ]]; then
      log_warn "Port must be an integer between 1 and 65535."
      continue
    fi

    local listeners
    listeners="$(ss -H -ltnp "sport = :${port_input}" 2>/dev/null || true)"
    if [[ -n "$listeners" ]]; then
      local narin_pid=""
      if systemctl is-active --quiet "${SERVICE_NAME}" 2>/dev/null; then
        narin_pid="$(systemctl show -p MainPID --value "${SERVICE_NAME}" 2>/dev/null || true)"
      fi
      if [[ -n "$narin_pid" && "$narin_pid" != "0" ]] && echo "$listeners" | grep -q "pid=${narin_pid}," && [[ "$(echo "$listeners" | wc -l)" -eq 1 ]]; then
        log_info "Port ${port_input} is currently held by existing ${SERVICE_NAME}.service (PID ${narin_pid}), which will be restarted cleanly."
        APP_PORT="$port_input"
        return 0
      fi

      log_warn "Port ${port_input} is already occupied by another process/service:"
      echo "$listeners"
      log_warn "The installer will never terminate another process. Please choose an unoccupied port."
      continue
    fi

    APP_PORT="$port_input"
    log_ok "Selected unoccupied port: ${APP_PORT}"
    return 0
  done
}

# ==============================================================================
# 3. DEDICATED POSTGRESQL DATABASE & USER SETUP
# ==============================================================================
validate_pg_ident() {
  local val="$1"
  [[ "$val" =~ ^[a-z][a-z0-9_]{1,31}$ ]] || return 1
  case "$val" in
    postgres|template0|template1|root|admin) return 1 ;;
  esac
  return 0
}

setup_postgresql_database() {
  CURRENT_STEP="Dedicated PostgreSQL database & role creation"
  echo ""
  log_info "Configuring dedicated PostgreSQL database and least-privilege role for Narin..."

  local existing_env=""
  if [[ -f "${SHARED_DIR}/.env" ]]; then
    existing_env="${SHARED_DIR}/.env"
  elif [[ -f "${INSTALL_DIR}/.env" ]]; then
    existing_env="${INSTALL_DIR}/.env"
  fi

  local def_db="$DEFAULT_DB_NAME"
  local def_user="$DEFAULT_DB_USER"
  if [[ -n "$existing_env" ]]; then
    local prev_db prev_user
    prev_db="$(read_env_value "$existing_env" "PGDATABASE")"
    prev_user="$(read_env_value "$existing_env" "PGUSER")"
    def_db="${prev_db:-$def_db}"
    def_user="${prev_user:-$def_user}"
  fi

  while true; do
    DB_NAME="$(prompt_read "PostgreSQL database name [${def_db}]: " "${def_db}")"
    if validate_pg_ident "$DB_NAME"; then break; fi
    log_warn "Invalid or reserved database name. Use lowercase letters/numbers/underscores (e.g. narin_db)."
  done

  while true; do
    DB_USER="$(prompt_read "PostgreSQL database user [${def_user}]: " "${def_user}")"
    if validate_pg_ident "$DB_USER"; then break; fi
    log_warn "Invalid or reserved username. Use lowercase letters/numbers/underscores (e.g. narin_user)."
  done

  local reuse_pw=""
  if [[ -n "$existing_env" ]]; then
    local prev_user prev_db prev_pw
    prev_user="$(read_env_value "$existing_env" "PGUSER")"
    prev_db="$(read_env_value "$existing_env" "PGDATABASE")"
    prev_pw="$(read_env_value "$existing_env" "PGPASSWORD")"
    if [[ "$prev_user" == "$DB_USER" && "$prev_db" == "$DB_NAME" && -n "$prev_pw" ]]; then
      if PGPASSWORD="$prev_pw" psql -X -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT 1;" >/dev/null 2>&1; then
        reuse_pw="$prev_pw"
        log_ok "Reusing verified existing database credentials from ${existing_env}."
      elif [[ "$INSTALL_MODE" != "fresh" ]]; then
        log_warn "Existing credentials in ${existing_env} for '${DB_USER}@${DB_NAME}' could not connect over 127.0.0.1."
        if ! confirm_yes_no "Rotate password for PostgreSQL role '${DB_USER}' and update ${existing_env}?" "N"; then
          log_err "Preserving existing ${existing_env} untouched. Fix PostgreSQL authentication or credentials before retrying."
          exit 1
        fi
      fi
    fi
  fi

  if [[ -n "$reuse_pw" ]]; then
    DB_PASSWORD="$reuse_pw"
  else
    DB_PASSWORD="$(openssl rand -base64 32 | tr -dc 'A-Za-z0-9' | head -c 28)"
  fi

  local role_exists
  role_exists="$(cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -v db_user="$DB_USER" -tA <<'EOSQL'
SELECT 1 FROM pg_roles WHERE rolname = :'db_user';
EOSQL
)"
  if [[ "$role_exists" != "1" && -n "$role_exists" ]]; then
    log_err "Unexpected PostgreSQL role check response: '${role_exists}'."
    exit 1
  fi

  if [[ "$role_exists" == "1" ]]; then
    log_info "Database role '${DB_USER}' already exists; preserving least-privilege attributes."
    if [[ -z "$reuse_pw" ]]; then
      (cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -v db_user="$DB_USER" -v db_pass="$DB_PASSWORD" >/dev/null <<'EOSQL'
SELECT format('ALTER ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'db_user', :'db_pass') \gexec
EOSQL
)
      log_ok "Updated password and preserved least-privilege attributes for role '${DB_USER}'."
    fi
  else
    (cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -v db_user="$DB_USER" -v db_pass="$DB_PASSWORD" >/dev/null <<'EOSQL'
SELECT format('CREATE ROLE %I WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L', :'db_user', :'db_pass') \gexec
EOSQL
)
    log_ok "Created dedicated least-privilege PostgreSQL role '${DB_USER}'."
  fi

  local db_exists
  db_exists="$(cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -v db_name="$DB_NAME" -tA <<'EOSQL'
SELECT 1 FROM pg_database WHERE datname = :'db_name';
EOSQL
)"
  if [[ "$db_exists" != "1" && -n "$db_exists" ]]; then
    log_err "Unexpected PostgreSQL database check response: '${db_exists}'."
    exit 1
  fi

  if [[ "$db_exists" == "1" ]]; then
    log_info "PostgreSQL database '${DB_NAME}' already exists; reusing without destructive changes."
  else
    (cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -v db_name="$DB_NAME" -v db_user="$DB_USER" >/dev/null <<'EOSQL'
SELECT format('CREATE DATABASE %I OWNER %I ENCODING ''UTF8''', :'db_name', :'db_user') \gexec
EOSQL
)
    log_ok "Created PostgreSQL database '${DB_NAME}' owned by '${DB_USER}'."
  fi

  local db_owner
  db_owner="$(cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -v db_name="$DB_NAME" -tA <<'EOSQL'
SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = :'db_name';
EOSQL
)"
  if [[ "$db_owner" != "$DB_USER" ]]; then
    log_warn "Database '${DB_NAME}' is currently owned by '${db_owner}' instead of '${DB_USER}'."
    if confirm_yes_no "Transfer ownership of '${DB_NAME}' and schema public to '${DB_USER}'?" "Y"; then
      (cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d "$DB_NAME" -v db_name="$DB_NAME" -v db_user="$DB_USER" >/dev/null <<'EOSQL'
SELECT format('ALTER DATABASE %I OWNER TO %I', :'db_name', :'db_user') \gexec
SELECT format('ALTER SCHEMA public OWNER TO %I', :'db_user') \gexec
EOSQL
)
      log_ok "Updated database and public schema ownership to '${DB_USER}'."
    else
      log_err "Role '${DB_USER}' requires ownership or CREATE privileges on '${DB_NAME}' to run Drizzle migrations."
      exit 1
    fi
  fi

  (cd /tmp && sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d "$DB_NAME" -v db_name="$DB_NAME" -v db_user="$DB_USER" >/dev/null <<'EOSQL'
SELECT format('GRANT CONNECT, TEMP ON DATABASE %I TO %I', :'db_name', :'db_user') \gexec
SELECT format('GRANT USAGE, CREATE ON SCHEMA public TO %I', :'db_user') \gexec
SELECT format('GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO %I', :'db_user') \gexec
SELECT format('GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO %I', :'db_user') \gexec
SELECT format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO %I', :'db_user') \gexec
SELECT format('ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO %I', :'db_user') \gexec
EOSQL
)

  local verified_conn
  verified_conn="$(PGPASSWORD="$DB_PASSWORD" psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT current_database() || ':' || current_user || ':' || CASE WHEN has_schema_privilege(current_user, 'public', 'CREATE') THEN 'true' ELSE 'false' END;" | xargs)"
  if [[ "$verified_conn" != "${DB_NAME}:${DB_USER}:true" ]]; then
    log_err "Database connectivity/permission verification failed for '${DB_USER}@${DB_NAME}' (got '${verified_conn}', expected '${DB_NAME}:${DB_USER}:true')."
    exit 1
  fi
  log_ok "Verified local PostgreSQL connection, ownership, and schema permissions for '${DB_NAME}' as '${DB_USER}'."
}

# ==============================================================================
# 4. VERSIONED RELEASE STAGING, SHARED DATA, BUILD & DRIZZLE MIGRATION
# ==============================================================================
prepare_versioned_layout_and_stage() {
  CURRENT_STEP="Versioned directory & release staging"
  echo ""

  if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
    useradd --system --create-home --home-dir "$INSTALL_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
    log_ok "Created dedicated non-root system user '${SERVICE_USER}'."
  else
    log_ok "Reusing existing non-root system user '${SERVICE_USER}'."
  fi

  mkdir -p "$RELEASES_DIR" "$SHARED_DIR" \
    "${SHARED_DIR}/data" "${SHARED_DIR}/uploads" "${SHARED_DIR}/backups" "${SHARED_DIR}/logs"

  # Migrate legacy flat installation data/.env safely into shared/ without data loss
  if [[ "$INSTALL_MODE" == "upgrade_legacy_layout" ]]; then
    local stamp
    stamp="$(date +%Y%m%d-%H%M%S)"
    local legacy_backup="${SHARED_DIR}/backups/legacy-pre-versioned-${stamp}"
    mkdir -p "$legacy_backup"
    if [[ -f "${INSTALL_DIR}/.env" && ! -L "${INSTALL_DIR}/.env" ]]; then
      cp -a "${INSTALL_DIR}/.env" "${legacy_backup}/.env.bak"
      if [[ ! -f "${SHARED_DIR}/.env" ]]; then
        mv "${INSTALL_DIR}/.env" "${SHARED_DIR}/.env"
      fi
    fi
    if [[ -d "${INSTALL_DIR}/data" && ! -L "${INSTALL_DIR}/data" ]]; then
      cp -a "${INSTALL_DIR}/data/." "${legacy_backup}/data/" 2>/dev/null || true
      cp -an "${INSTALL_DIR}/data/." "${SHARED_DIR}/data/" 2>/dev/null || true
    fi
    if [[ -d "${INSTALL_DIR}/uploads" && ! -L "${INSTALL_DIR}/uploads" ]]; then
      cp -an "${INSTALL_DIR}/uploads/." "${SHARED_DIR}/uploads/" 2>/dev/null || true
    fi
    log_ok "Migrated legacy configuration and data safely into ${SHARED_DIR} (backup at ${legacy_backup})."
  fi

  # Never delete the currently active release directory while current symlink points to it.
  local active_target=""
  if [[ -L "$CURRENT_LINK" ]]; then
    active_target="$(readlink -f "$CURRENT_LINK" 2>/dev/null || true)"
  fi
  local desired_release_real=""
  desired_release_real="$(readlink -m "$RELEASE_DIR" 2>/dev/null || echo "$RELEASE_DIR")"

  if [[ -n "$active_target" && "$active_target" == "$desired_release_real" ]]; then
    local stage_suffix
    stage_suffix="$(date +%Y%m%d-%H%M%S)"
    RELEASE_DIR="${RELEASES_DIR}/${APP_VERSION}-${stage_suffix}"
    log_info "Active symlink currently points to v${APP_VERSION}; staging side-by-side at ${RELEASE_DIR} to preserve rollback target."
  elif [[ -d "$RELEASE_DIR" ]]; then
    log_info "Refreshing inactive release directory ${RELEASE_DIR}..."
    rm -rf "$RELEASE_DIR"
  fi
  mkdir -p "$RELEASE_DIR"

  local tar_excludes=(
    --exclude='./node_modules'
    --exclude='./.git'
    --exclude='./dist'
    --exclude='./.env'
    --exclude='./data'
    --exclude='./uploads'
  )
  tar -C "$SCRIPT_SOURCE_DIR" "${tar_excludes[@]}" -cf - . | tar -C "$RELEASE_DIR" -xf -

  # Wire persistent shared directories/files into release
  ln -sfn "${SHARED_DIR}/data" "${RELEASE_DIR}/data"
  ln -sfn "${SHARED_DIR}/uploads" "${RELEASE_DIR}/uploads"

  chown -R "${SERVICE_USER}:${SERVICE_USER}" "$INSTALL_DIR"
  chmod 750 "$INSTALL_DIR" "$SHARED_DIR"
  log_ok "Release v${APP_VERSION} staged at ${RELEASE_DIR}."
}

write_protected_env_file() {
  CURRENT_STEP="Writing protected production environment file"
  local env_file="${SHARED_DIR}/.env"
  local primary_url_ip="127.0.0.1"
  if [[ "$BIND_IP" != "0.0.0.0" ]]; then
    primary_url_ip="$BIND_IP"
  else
    local first_lan
    first_lan="$(detect_local_ipv4s | head -n1 || true)"
    if [[ -n "$first_lan" ]]; then
      primary_url_ip="$first_lan"
    fi
  fi

  # Preserve existing secrets if present
  local session_secret admin_passcode zarinpal_id zarinpal_sandbox snapp_id snapp_sec digipay_key \
        kavenegar_key kavenegar_tpl post_key tipax_key cookie_secure \
        update_manifest_url update_channel update_hosts update_allow_local

  session_secret="$(read_env_value "$env_file" "SESSION_SECRET")"
  if [[ -z "$session_secret" ]]; then
    session_secret="$(openssl rand -hex 32)"
  fi
  admin_passcode="$(read_env_value "$env_file" "ADMIN_PASSCODE")"
  zarinpal_id="$(read_env_value "$env_file" "ZARINPAL_MERCHANT_ID")"
  zarinpal_sandbox="$(read_env_value "$env_file" "ZARINPAL_SANDBOX")"
  zarinpal_sandbox="${zarinpal_sandbox:-true}"
  snapp_id="$(read_env_value "$env_file" "SNAPP_PAY_CLIENT_ID")"
  snapp_sec="$(read_env_value "$env_file" "SNAPP_PAY_CLIENT_SECRET")"
  digipay_key="$(read_env_value "$env_file" "DIGIPAY_API_KEY")"
  kavenegar_key="$(read_env_value "$env_file" "KAVENEGAR_API_KEY")"
  kavenegar_tpl="$(read_env_value "$env_file" "KAVENEGAR_OTP_TEMPLATE")"
  kavenegar_tpl="${kavenegar_tpl:-narin-otp}"
  post_key="$(read_env_value "$env_file" "POST_API_KEY")"
  tipax_key="$(read_env_value "$env_file" "TIPAX_API_KEY")"
  cookie_secure="$(read_env_value "$env_file" "COOKIE_SECURE")"
  update_manifest_url="$(read_env_value "$env_file" "UPDATE_MANIFEST_URL")"
  update_channel="$(read_env_value "$env_file" "UPDATE_RELEASE_CHANNEL")"
  update_channel="${update_channel:-stable}"
  update_hosts="$(read_env_value "$env_file" "UPDATE_TRUSTED_HOSTS")"
  update_allow_local="$(read_env_value "$env_file" "UPDATE_ALLOW_LOCAL_MANIFEST")"
  update_allow_local="${update_allow_local:-false}"

  if [[ -f "$env_file" ]]; then
    local env_backup="${SHARED_DIR}/backups/.env.pre-${APP_VERSION}-$(date +%Y%m%d-%H%M%S)"
    umask 077
    cp -a "$env_file" "$env_backup"
    chown "${SERVICE_USER}:${SERVICE_USER}" "$env_backup"
    chmod 0600 "$env_backup"
    log_info "Backed up existing ${env_file} to ${env_backup}."
  fi

  local db_url="postgresql://${DB_USER}:${DB_PASSWORD}@127.0.0.1:5432/${DB_NAME}"

  umask 077
  cat > "${env_file}.tmp" <<EOF
# ==============================================================================
# NARIN E-COMMERCE — PRODUCTION ENVIRONMENT CONFIGURATION (AUTO-GENERATED)
# Permissions must remain 0600 owned by ${SERVICE_USER}:${SERVICE_USER}
# Note: NODE_ENV=production is supplied via systemd unit (Environment=) so Vite
# builds do not emit .env NODE_ENV warnings.
# ==============================================================================
HOST=${BIND_IP}
PORT=${APP_PORT}
APP_URL=http://${primary_url_ip}:${APP_PORT}
COOKIE_SECURE=${cookie_secure}
NARIN_INSTALL_ROOT=${INSTALL_DIR}
NARIN_SERVICE_NAME=${SERVICE_NAME}

# Dedicated Self-Hosted PostgreSQL 16 Connection
DATABASE_URL=${db_url}
PGHOST=127.0.0.1
PGPORT=5432
PGUSER=${DB_USER}
PGPASSWORD=${DB_PASSWORD}
PGDATABASE=${DB_NAME}
PGSSL=false
ALLOW_LEGACY_JSON_PREVIEW=false

# Security & Authentication
SESSION_SECRET=${session_secret}
ADMIN_PASSCODE=${admin_passcode}

# Payment Gateways
ZARINPAL_MERCHANT_ID=${zarinpal_id}
ZARINPAL_SANDBOX=${zarinpal_sandbox}
SNAPP_PAY_CLIENT_ID=${snapp_id}
SNAPP_PAY_CLIENT_SECRET=${snapp_sec}
DIGIPAY_API_KEY=${digipay_key}

# SMS & Shipping APIs
KAVENEGAR_API_KEY=${kavenegar_key}
KAVENEGAR_OTP_TEMPLATE=${kavenegar_tpl}
POST_API_KEY=${post_key}
TIPAX_API_KEY=${tipax_key}

# In-App Update System
UPDATE_MANIFEST_URL=${update_manifest_url}
UPDATE_RELEASE_CHANNEL=${update_channel}
UPDATE_TRUSTED_HOSTS=${update_hosts}
UPDATE_ALLOW_LOCAL_MANIFEST=${update_allow_local}
EOF
  if [[ -f "$env_file" ]]; then
    local extra_env_lines=""
    extra_env_lines="$(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$env_file" \
      | grep -Ev '^(NODE_ENV|HOST|PORT|APP_URL|COOKIE_SECURE|NARIN_INSTALL_ROOT|NARIN_SERVICE_NAME|DATABASE_URL|PGHOST|PGPORT|PGUSER|PGPASSWORD|PGDATABASE|PGSSL|ALLOW_LEGACY_JSON_PREVIEW|SESSION_SECRET|ADMIN_PASSCODE|ZARINPAL_MERCHANT_ID|ZARINPAL_SANDBOX|SNAPP_PAY_CLIENT_ID|SNAPP_PAY_CLIENT_SECRET|DIGIPAY_API_KEY|KAVENEGAR_API_KEY|KAVENEGAR_OTP_TEMPLATE|POST_API_KEY|TIPAX_API_KEY|UPDATE_MANIFEST_URL|UPDATE_RELEASE_CHANNEL|UPDATE_TRUSTED_HOSTS|UPDATE_ALLOW_LOCAL_MANIFEST)=' || true)"
    if [[ -n "$extra_env_lines" ]]; then
      {
        echo ""
        echo "# Preserved custom environment overrides"
        printf "%s\n" "$extra_env_lines"
      } >> "${env_file}.tmp"
    fi
  fi

  mv "${env_file}.tmp" "$env_file"
  chown "${SERVICE_USER}:${SERVICE_USER}" "$env_file"
  chmod 0600 "$env_file"
  ln -sfn "$env_file" "${RELEASE_DIR}/.env"
  log_ok "Protected production configuration saved to ${env_file} (mode 0600, credentials masked)."
}

install_dependencies_and_build() {
  CURRENT_STEP="Node.js dependency installation & production frontend build"
  cd "$RELEASE_DIR"

  if [[ -f "${RELEASE_DIR}/package-lock.json" ]]; then
    log_info "Installing dependencies reproducibly using package-lock.json (npm ci --include=dev)..."
    sudo -u "$SERVICE_USER" -H env -u NODE_ENV npm ci --include=dev --no-audit --no-fund
  elif [[ -f "${RELEASE_DIR}/bun.lock" ]] && command -v bun >/dev/null 2>&1; then
    log_info "Installing dependencies using bun.lock (bun install --frozen-lockfile)..."
    sudo -u "$SERVICE_USER" -H env -u NODE_ENV bun install --frozen-lockfile
  else
    log_warn "No package-lock.json found; falling back to npm install --include=dev."
    sudo -u "$SERVICE_USER" -H env -u NODE_ENV npm install --include=dev --no-audit --no-fund
  fi

  if [[ ! -x "${RELEASE_DIR}/node_modules/.bin/tsx" ]]; then
    log_err "Required runtime binary (${RELEASE_DIR}/node_modules/.bin/tsx) missing after install."
    exit 1
  fi

  log_info "Verifying critical runtime and build packages as '${SERVICE_USER}'..."
  sudo -u "$SERVICE_USER" -H node --input-type=module -e "
    for (const pkg of ['express', 'pg', 'drizzle-orm', 'dotenv', 'vite', 'rolldown']) {
      await import(pkg);
    }
  "

  log_info "Building production frontend (npm run build)..."
  sudo -u "$SERVICE_USER" -H env -u NODE_ENV npm run build

  if [[ ! -f "${RELEASE_DIR}/dist/index.html" ]]; then
    log_err "Frontend build completed without producing ${RELEASE_DIR}/dist/index.html."
    exit 1
  fi
  log_ok "Dependencies verified and production frontend built at ${RELEASE_DIR}/dist."
}

run_drizzle_migrations_and_import() {
  CURRENT_STEP="Drizzle PostgreSQL migrations & safe data import"
  cd "$RELEASE_DIR"

  local verified_target
  verified_target="$(PGPASSWORD="$DB_PASSWORD" psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT current_database() || ':' || current_user;" | xargs)"
  if [[ "$verified_target" != "${DB_NAME}:${DB_USER}" ]]; then
    log_err "Target PostgreSQL database verification mismatch (got '${verified_target}', expected '${DB_NAME}:${DB_USER}')."
    exit 1
  fi
  log_ok "Target database verified: ${verified_target}"

  log_info "Applying Drizzle PostgreSQL migrations (npm run db:migrate)..."
  sudo -u "$SERVICE_USER" -H npm run db:migrate
  log_ok "Drizzle PostgreSQL migrations applied."

  local existing_cat_count
  existing_cat_count="$(PGPASSWORD="$DB_PASSWORD" psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT COUNT(*) FROM categories;" | xargs)"

  local seeded_or_imported=0
  if [[ -f "${SHARED_DIR}/data/store.json" ]]; then
    echo ""
    log_info "Found existing store data file: ${SHARED_DIR}/data/store.json"
    log_info "PostgreSQL currently has ${existing_cat_count} categories."
    if confirm_yes_no "Create a timestamped backup of data/store.json and import records idempotently into PostgreSQL?" "Y"; then
      sudo -u "$SERVICE_USER" -H npm run db:migrate-json
      seeded_or_imported=1
      log_ok "Timestamped backup created and data/store.json imported & verified in PostgreSQL."
    else
      log_warn "Skipped importing data/store.json."
      if [[ "$existing_cat_count" -eq 0 ]] && confirm_yes_no "Database catalog is empty. Run initial baseline seed (npm run db:seed)?" "Y"; then
        sudo -u "$SERVICE_USER" -H npm run db:seed
        seeded_or_imported=1
        log_ok "Initial baseline seed completed."
      fi
    fi
  elif [[ "$existing_cat_count" -eq 0 ]]; then
    if confirm_yes_no "No data/store.json found and database is empty. Seed initial storefront catalog (npm run db:seed)?" "Y"; then
      sudo -u "$SERVICE_USER" -H npm run db:seed
      seeded_or_imported=1
      log_ok "Initial baseline seed completed."
    fi
  else
    log_info "Database already contains catalog records (${existing_cat_count} categories); preserving existing data."
  fi

  if [[ "$seeded_or_imported" -eq 1 ]]; then
    local post_seed_summary
    post_seed_summary="$(PGPASSWORD="$DB_PASSWORD" psql -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT (SELECT COUNT(*) FROM categories) || ':' || (SELECT COUNT(*) FROM products) || ':' || (SELECT COUNT(*) FROM virtual_fitting_assets) || ':' || (SELECT COUNT(*) FROM virtual_avatars);" | xargs)"
    local c_cnt p_cnt vfa_cnt vfav_cnt
    IFS=':' read -r c_cnt p_cnt vfa_cnt vfav_cnt <<< "$post_seed_summary"
    if [[ "${c_cnt:-0}" -lt 1 || "${p_cnt:-0}" -lt 1 || "${vfa_cnt:-0}" -lt 1 || "${vfav_cnt:-0}" -lt 1 ]]; then
      log_err "Post-seed verification failed (categories=${c_cnt:-0}, products=${p_cnt:-0}, 3d_assets=${vfa_cnt:-0}, avatars=${vfav_cnt:-0})."
      exit 1
    fi
    log_ok "Verified PostgreSQL catalog & 3D assets (categories=${c_cnt}, products=${p_cnt}, 3d_assets=${vfa_cnt}, avatars=${vfav_cnt})."
  fi
}

install_updater_privileges() {
  CURRENT_STEP="Installing restricted updater helper & sudoers policy"
  if [[ -f "${RELEASE_DIR}/scripts/narin-update-helper.sh" ]]; then
    install -m 0755 -o root -g root "${RELEASE_DIR}/scripts/narin-update-helper.sh" "$HELPER_DEST"
    cat > "${SUDOERS_FILE}.tmp" <<EOF
# Restricted least-privilege rule for Narin in-app updater (restart/status only)
${SERVICE_USER} ALL=(root) NOPASSWD: ${HELPER_DEST} restart, ${HELPER_DEST} status
EOF
    chmod 0440 "${SUDOERS_FILE}.tmp"
    if command -v visudo >/dev/null 2>&1 && ! visudo -cf "${SUDOERS_FILE}.tmp" >/dev/null 2>&1; then
      rm -f "${SUDOERS_FILE}.tmp"
      log_err "Generated sudoers file failed visudo syntax validation."
      exit 1
    fi
    mv "${SUDOERS_FILE}.tmp" "$SUDOERS_FILE"
    log_ok "Installed root-owned update helper at ${HELPER_DEST} and scoped sudoers rule."
  fi
}

# ==============================================================================
# 5. ATOMIC SYMLINK SWITCH, SYSTEMD SERVICE & LIVE HEALTH VERIFICATION
# ==============================================================================
install_systemd_service() {
  CURRENT_STEP="Atomic release switch & systemd service (${SERVICE_NAME}.service)"
  local previous_target=""
  if [[ -L "$CURRENT_LINK" ]]; then
    previous_target="$(readlink -f "$CURRENT_LINK" 2>/dev/null || true)"
  fi

  local unit_file="/etc/systemd/system/${SERVICE_NAME}.service"
  local unit_backup=""
  if [[ -f "$unit_file" ]]; then
    unit_backup="${SHARED_DIR}/backups/${SERVICE_NAME}.service.pre-${APP_VERSION}-$(date +%Y%m%d-%H%M%S)"
    cp -a "$unit_file" "$unit_backup"
  fi

  local tmp_link="${INSTALL_DIR}/.current-tmp-$$"
  ln -sfn "$RELEASE_DIR" "$tmp_link"
  mv -Tf "$tmp_link" "$CURRENT_LINK"
  chown -h "${SERVICE_USER}:${SERVICE_USER}" "$CURRENT_LINK"
  log_ok "Switched active release symlink ${CURRENT_LINK} -> ${RELEASE_DIR}."

  local node_bin_dir
  node_bin_dir="$(dirname "$(command -v node)")"

  cat > "${unit_file}.tmp" <<EOF
[Unit]
Description=Narin E-Commerce Boutique Server (Node.js + Express + PostgreSQL 16)
After=network-online.target postgresql.service
Wants=network-online.target
Requires=postgresql.service
StartLimitIntervalSec=120
StartLimitBurst=5

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${CURRENT_LINK}
EnvironmentFile=${SHARED_DIR}/.env
Environment=NODE_ENV=production
Environment=PATH=${node_bin_dir}:/usr/local/bin:/usr/bin:/bin
ExecStart=${CURRENT_LINK}/node_modules/.bin/tsx ${CURRENT_LINK}/server.ts
Restart=on-failure
RestartSec=5
TimeoutStopSec=20
KillSignal=SIGTERM
StandardOutput=journal
StandardError=journal
SyslogIdentifier=${SERVICE_NAME}
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=${INSTALL_DIR}

[Install]
WantedBy=multi-user.target
EOF

  chmod 0644 "${unit_file}.tmp"
  mv "${unit_file}.tmp" "$unit_file"

  if command -v systemd-analyze >/dev/null 2>&1; then
    local sa_output
    sa_output="$(systemd-analyze verify "$unit_file" 2>&1 || true)"
    if echo "$sa_output" | grep -qiE "Unknown key name|Invalid value|Failed to parse"; then
      log_err "systemd unit verification flagged directive error:"
      printf "%s\n" "$sa_output" >&2
      if [[ -n "$unit_backup" && -f "$unit_backup" ]]; then
        cp -a "$unit_backup" "$unit_file"
      fi
      if [[ -n "$previous_target" && -d "$previous_target" ]]; then
        local rb_link="${INSTALL_DIR}/.current-rb-$$"
        ln -sfn "$previous_target" "$rb_link"
        mv -Tf "$rb_link" "$CURRENT_LINK"
        chown -h "${SERVICE_USER}:${SERVICE_USER}" "$CURRENT_LINK"
      fi
      exit 1
    fi
    log_ok "Validated systemd unit syntax with systemd-analyze verify."
  fi

  systemctl daemon-reload
  systemctl enable "${SERVICE_NAME}.service"
  systemctl restart "${SERVICE_NAME}.service"

  local health_host="$BIND_IP"
  if [[ "$BIND_IP" == "0.0.0.0" ]]; then
    health_host="127.0.0.1"
  fi

  log_info "Waiting for ${SERVICE_NAME}.service health check at http://${health_host}:${APP_PORT}/api/health ..."
  local ok=0
  local health_json=""
  local initial_pid=""
  local stable_pid=""
  for _ in $(seq 1 30); do
    if systemctl is-active --quiet "${SERVICE_NAME}.service"; then
      initial_pid="$(systemctl show -p MainPID --value "${SERVICE_NAME}.service" 2>/dev/null | xargs || true)"
      health_json="$(curl -fsS --max-time 2 "http://${health_host}:${APP_PORT}/api/health" 2>/dev/null || true)"
      if echo "$health_json" | grep -q '"postgresConnected":true' && echo "$health_json" | grep -q '"mode":"postgresql_drizzle"'; then
        if curl -fsS --max-time 2 "http://${health_host}:${APP_PORT}/" >/dev/null 2>&1 \
          && curl -fsS --max-time 2 "http://${health_host}:${APP_PORT}/api/auth/session" >/dev/null 2>&1; then
          sleep 2
          if systemctl is-active --quiet "${SERVICE_NAME}.service"; then
            stable_pid="$(systemctl show -p MainPID --value "${SERVICE_NAME}.service" 2>/dev/null | xargs || true)"
            if [[ -n "$initial_pid" && "$initial_pid" != "0" && "$initial_pid" == "$stable_pid" ]]; then
              ok=1
              break
            fi
          fi
        fi
      fi
    fi
    sleep 1
  done

  if [[ "$ok" -ne 1 ]]; then
    log_err "${SERVICE_NAME}.service failed health or process stability verification!"
    echo "--- systemctl status ${SERVICE_NAME} ---" >&2
    systemctl status "${SERVICE_NAME}" --no-pager >&2 || true
    echo "--- journalctl -u ${SERVICE_NAME} (last 60 lines) ---" >&2
    journalctl -u "${SERVICE_NAME}" -n 60 --no-pager >&2 || true

    if [[ -n "$previous_target" && -d "$previous_target" && "$previous_target" != "$RELEASE_DIR" ]]; then
      log_warn "Rolling back active symlink ${CURRENT_LINK} -> ${previous_target} (database, .env, uploads, and backups untouched)..."
      local rb_link="${INSTALL_DIR}/.current-rb-$$"
      ln -sfn "$previous_target" "$rb_link"
      mv -Tf "$rb_link" "$CURRENT_LINK"
      chown -h "${SERVICE_USER}:${SERVICE_USER}" "$CURRENT_LINK"
      if [[ -n "$unit_backup" && -f "$unit_backup" ]]; then
        cp -a "$unit_backup" "$unit_file"
      fi
      systemctl daemon-reload || true
      systemctl restart "${SERVICE_NAME}.service" || true
      if systemctl is-active --quiet "${SERVICE_NAME}.service"; then
        log_warn "Rollback completed: ${SERVICE_NAME}.service restarted on previous release ${previous_target}."
      else
        log_err "Rollback restarted ${SERVICE_NAME}.service, but it is still not active. Check journalctl above."
      fi
    fi
    exit 1
  fi

  log_ok "${SERVICE_NAME}.service (v${APP_VERSION}, MainPID=${stable_pid}) is active, stable, and verified with PostgreSQL 16."
}

# ==============================================================================
# 6. FIREWALL INSPECTION (SAFE, NON-DESTRUCTIVE)
# ==============================================================================
inspect_firewall() {
  CURRENT_STEP="Firewall inspection"
  echo ""
  log_info "Inspecting active firewall configuration (no rules will be flushed or disabled)..."

  if command -v ufw >/dev/null 2>&1; then
    local ufw_state
    ufw_state="$(ufw status 2>/dev/null || true)"
    if echo "$ufw_state" | grep -qi "^Status: active"; then
      log_info "UFW is active."
      if echo "$ufw_state" | grep -E -q "^${APP_PORT}(/tcp)?[[:space:]]+ALLOW"; then
        log_ok "Port ${APP_PORT}/tcp is already allowed in UFW."
      else
        log_warn "UFW is active and port ${APP_PORT}/tcp does not appear to have an explicit ALLOW rule."
        log_info "Recommended command for LAN/external access: sudo ufw allow ${APP_PORT}/tcp comment 'Narin web service'"
        if confirm_yes_no "Permit port ${APP_PORT}/tcp in UFW now?" "N"; then
          ufw allow "${APP_PORT}/tcp" comment "Narin web service"
          log_ok "Added UFW rule allowing ${APP_PORT}/tcp."
        fi
      fi

      if echo "$ufw_state" | grep -E -q "^5432(/tcp)?[[:space:]]+ALLOW"; then
        log_warn "Note: PostgreSQL port 5432 is currently allowed in UFW. Keeping 5432 local-only is strongly recommended."
      else
        log_ok "PostgreSQL port 5432 is NOT exposed in UFW."
      fi
    else
      log_info "UFW is installed but inactive."
    fi
  elif command -v nft >/dev/null 2>&1 && nft list ruleset 2>/dev/null | grep -q "chain "; then
    log_info "nftables ruleset detected. Ensure TCP port ${APP_PORT} is permitted if remote LAN access is needed (keep 5432 local-only)."
  elif command -v iptables >/dev/null 2>&1 && iptables -S INPUT 2>/dev/null | grep -qE "DROP|REJECT"; then
    log_info "iptables filtering rules detected. Ensure TCP port ${APP_PORT} is permitted if remote LAN access is needed (keep 5432 local-only)."
  else
    log_info "No blocking host firewall rules detected."
  fi
}

# ==============================================================================
# 7. SUMMARY OUTPUT
# ==============================================================================
print_summary() {
  local urls=()
  if [[ "$BIND_IP" == "0.0.0.0" ]]; then
    while IFS= read -r ip_addr; do
      [[ -n "$ip_addr" ]] && urls+=("http://${ip_addr}:${APP_PORT}")
    done < <(detect_local_ipv4s)
    urls+=("http://127.0.0.1:${APP_PORT}")
  else
    urls+=("http://${BIND_IP}:${APP_PORT}")
  fi

  echo ""
  echo "===================================="
  echo "     NARIN INSTALLATION COMPLETE"
  echo "===================================="
  echo ""
  echo "Application: ${APP_NAME} v${APP_VERSION}"
  echo "Install Mode: ${INSTALL_MODE} (Previous: ${PREVIOUS_VERSION})"
  echo "Status: RUNNING"
  echo ""
  echo "Binding IP: ${BIND_IP}"
  echo "Port: ${APP_PORT}"
  echo ""
  echo "Website URLs:"
  for u in "${urls[@]}"; do
    echo "  ${u}"
  done
  echo ""
  echo "Service: ${SERVICE_NAME}.service"
  echo "Database: PostgreSQL (${DB_NAME} @ 127.0.0.1:5432, role: ${DB_USER})"
  echo "Active Release: ${CURRENT_LINK} -> ${RELEASE_DIR}"
  echo "Shared Data & Env: ${SHARED_DIR} (.env mode 0600)"
  echo ""
  echo "Useful commands:"
  echo "  sudo systemctl status ${SERVICE_NAME}"
  echo "  sudo systemctl restart ${SERVICE_NAME}"
  echo "  sudo journalctl -u ${SERVICE_NAME} -f"
  if [[ "${#REUSED_DEPS[@]}" -gt 0 ]]; then
    echo ""
    echo "Reused system dependencies:"
    for d in "${REUSED_DEPS[@]}"; do echo "  - ${d}"; done
  fi
  if [[ "${#INSTALLED_DEPS[@]}" -gt 0 ]]; then
    echo ""
    echo "Newly installed dependencies:"
    for d in "${INSTALLED_DEPS[@]}"; do echo "  - ${d}"; done
  fi
  echo "===================================="
}

main() {
  require_root
  inspect_system
  ensure_system_utilities
  ensure_nodejs
  ensure_postgresql
  detect_existing_installation
  select_bind_ip_and_port
  setup_postgresql_database
  prepare_versioned_layout_and_stage
  write_protected_env_file
  install_dependencies_and_build
  run_drizzle_migrations_and_import
  install_updater_privileges
  install_systemd_service
  inspect_firewall
  print_summary
}

main "$@"
