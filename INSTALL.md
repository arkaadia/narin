# Narin E-Commerce Platform — Native Linux Installation Guide

This document describes how to install, upgrade, configure, back up, and safely uninstall **Narin** natively on Ubuntu Server without Docker or external cloud databases.

---

## 1. Supported Operating Systems

- **Primary target**: Ubuntu Server **24.04 LTS (Noble Numbat)** (`x86_64` / `aarch64`)
- Works both on a clean Ubuntu Server installation and on hosts where Node.js or PostgreSQL is already installed, as well as existing `/opt/narin` installations being upgraded in-place.

---

## 2. Quick Installation & Upgrade Command

From the extracted Narin project directory:

```bash
sudo bash install.sh
```

`install.sh` automatically detects whether Narin is already installed:
- **Fresh Install**: Creates `/opt/narin/{releases/<version>,shared/{data,uploads,backups,logs}}` and links `/opt/narin/current` -> `/opt/narin/releases/<version>`.
- **In-Place Upgrade**: Reads the currently installed version (`current/version.json` or legacy `/opt/narin/version.json`), migrates any legacy flat `.env`/`data/`/`uploads/` safely into `/opt/narin/shared/` with a timestamped backup, reuses existing PostgreSQL data and `.env` secrets, builds the new release under `releases/<new-version>/`, applies Drizzle migrations, and switches `current` atomically without duplicating `narin.service`.

---

## 3. Dependency Detection & Reuse Behavior

Before modifying anything, `install.sh` inspects:
- Ubuntu release version and CPU architecture
- Free disk space (minimum 1,024 MB recommended)
- System utilities (`curl`, `ca-certificates`, `gnupg`, `openssl`, `iproute2`, `sudo`, `lsb-release`)
- **Node.js & npm**:
  - If Node.js `>= 20.x` and `npm` are already installed, they are **reused unchanged**.
  - If an older incompatible version is detected, the installer asks confirmation before upgrading to Node.js `22.x` LTS.
- **PostgreSQL 16**:
  - If PostgreSQL `>= 16` is already installed, the existing cluster, `postgresql.conf`, `pg_hba.conf`, and all unrelated databases/users are **preserved untouched**.

---

## 4. Interactive Network Binding (IP) & Port Selection

- **Upgrades**: Offers to keep the existing `HOST` and `PORT` configured in `shared/.env`.
- **Fresh Installs**:
  1. **Binding IP**: `0.0.0.0` (all interfaces) or a validated custom local IPv4 address.
  2. **Website Port**: Defaults to **`8080`**, checks active listeners with `ss`, and never terminates processes belonging to other services.

---

## 5. PostgreSQL Setup & Migrations

- Creates or reuses dedicated least-privilege PostgreSQL role (`narin_user`, `NOSUPERUSER NOCREATEDB NOCREATEROLE`) and UTF-8 database (`narin_db`).
- Stores database credentials and `SESSION_SECRET` exclusively in `/opt/narin/shared/.env` (`chmod 0600`, owned by `narin:narin`).
- Applies all versioned Drizzle schema migrations (`npm run db:migrate`).
- Offers idempotent import from `shared/data/store.json` (`npm run db:migrate-json`) or baseline seeding (`npm run db:seed`) if empty.

---

## 6. Service Management & In-App Updater Privileges

`install.sh` configures:
- `/etc/systemd/system/narin.service` running as unprivileged user `narin` with `WorkingDirectory=/opt/narin/current` and `EnvironmentFile=/opt/narin/shared/.env`.
- `/usr/local/sbin/narin-update-helper` (`chmod 0755`, owned `root:root`) and `/etc/sudoers.d/narin-updater` (`chmod 0440`, validated with `visudo`) allowing `narin` solely to run `restart` and `status` on `narin.service`.

```bash
sudo systemctl status narin
sudo systemctl restart narin
sudo systemctl stop narin
sudo journalctl -u narin -f
```

---

## 7. Accessing the Website & Firewall Considerations

- Never browse to `0.0.0.0`; use one of the reachable local IPv4 URLs printed after `install.sh` finishes (e.g. `http://192.168.1.100:8080` or `http://127.0.0.1:8080`).
- **UFW / Firewall**: Existing firewall rules are preserved untouched; `install.sh` only asks permission to add `ufw allow <PORT>/tcp` if UFW is active and blocking the port. PostgreSQL `5432` remains local-only.

---

## 8. Safe Uninstallation

```bash
sudo bash uninstall.sh
```

`uninstall.sh` removes only `narin.service`, `/usr/local/sbin/narin-update-helper`, `/etc/sudoers.d/narin-updater`, and optionally Narin's application releases—while preserving `/opt/narin/shared/` data and Narin's PostgreSQL database unless you explicitly confirm their deletion. PostgreSQL itself and unrelated databases are never touched.
