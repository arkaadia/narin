# Narin Update Architecture, Release Publishing & Safe Upgrade Guide

This document describes Narin's end-to-end versioning, release packaging, admin-initiated in-app updates (`Settings → System → Updates`), security safeguards, and rollback mechanics.

---

## 1. Architecture Overview

- **Authoritative Version Source**: `version.json` holds `version` (SemVer 2.0.0), `releaseId`, `releaseDate`, `releaseChannel` (`stable` | `beta`), `minSupportedUpdateVersion`, and `dbSchemaVersion`.
- **Update Feed Independence**: Narin reads a structured JSON release manifest from `UPDATE_MANIFEST_URL` (single `ReleaseManifest` object or `{ releases: ReleaseManifest[] }` / array). It is independent of any single vendor (works with static HTTPS object storage, private release servers, or local verified test mirrors).
- **Persistent vs Replaceable Data**:
  - **Replaced per release**: `/opt/narin/releases/<version>/` (application source, `dist/`, `node_modules/`).
  - **Preserved permanently**: PostgreSQL database (`narin_db`), `/opt/narin/shared/.env`, `/opt/narin/shared/data/`, `/opt/narin/shared/uploads/`, `/opt/narin/shared/backups/`.

---

## 2. Release Manifest Format

```json
{
  "appName": "Narin",
  "version": "1.2.0",
  "releaseId": "narin-1.2.0-20261215",
  "releaseDate": "2026-12-15",
  "channel": "stable",
  "downloadUrl": "https://releases.narin-atelier.ir/narin-1.2.0.tar.gz",
  "sha256": "<64-hex-lowercase-sha256>",
  "releaseNotes": "بهبود گزارش‌های پنل مدیریت و بهینه‌سازی سرعت سبد خرید",
  "minCompatibleVersion": "1.0.0",
  "requiredDbMigrationVersion": "0001",
  "mandatory": false,
  "backupRequired": true,
  "rollbackSupported": true
}
```

---

## 3. Preparing a Release Locally (`npm run release:prepare`)

Use `scripts/prepare-release.ts` to prepare release artifacts locally without auto-publishing or altering production:

```bash
npm run release:prepare -- \
  --version=1.2.0 \
  --channel=stable \
  --base-url=https://releases.yourdomain.ir \
  --notes="توضیحات فارسی نسخه جدید"
```

What `prepare-release.ts` performs:
1. Confirms `PROJECT_RULES.md` exists and validates clean Git working tree (unless `--allow-dirty` is explicitly passed).
2. Validates SemVer monotonic bump against `version.json`.
3. Runs `npm run lint`, `npm run build`, `npm test`, and `npm run test:updates`.
4. Synchronizes `version.json`, `package.json`, `VERSION.md`, and prepends a structured section to `CHANGELOG.md`.
5. Builds `dist-releases/narin-<version>.tar.gz`, `dist-releases/narin-<version>.tar.gz.sha256`, and `dist-releases/manifest.json` locally for manual upload/publishing to your release server.

---

## 4. In-App Update Workflow (Admin Panel)

Navigate to **پنل مدیریت → تنظیمات → سیستم ← به‌روزرسانی‌ها** (`Settings → System → Updates`):

1. **Check (`checking` → `update_available`)**: Fetches `UPDATE_MANIFEST_URL`, validates manifest schema, filters by selected channel (`stable` or `beta`), checks `minCompatibleVersion` and SemVer ordering.
2. **Review**: Displays target version, release date, channel, SHA-256 prefix, compatibility status, and release notes.
3. **Download & Verify (`downloading` → `verifying`)**: Downloads the `.tar.gz` archive to `stagingDir` and verifies full **SHA-256** digest via `crypto.timingSafeEqual`. Corrupted or mismatched archives are deleted immediately.
4. **Install (`preparing_backup` → `installing` → `running_migrations` → `restarting_services` → `verifying_health` → `completed`)**:
   - Checks free disk space and re-verifies SHA-256.
   - Creates a timestamped backup directory containing `env.backup`, `version.json`, and `pg_dump` (`database.dump`).
   - Validates every tar archive entry (`tar -tzf` and `tar -tvzf`) against path traversal (`..`, absolute paths, escaping symlinks, device files) before extracting.
   - Stages into `/opt/narin/releases/<targetVersion>/`, symlinks `shared/data`, `shared/uploads`, and `shared/.env`, installs dependencies from lockfile, builds frontend (`npm run build`), and runs `npm run db:migrate`.
   - Atomically swaps `/opt/narin/current` symlink.
   - Restarts `narin.service` via `/usr/local/sbin/narin-update-helper restart`.
   - Verifies `/api/health`, `/`, and `/api/auth/session` before marking `completed`.

---

## 5. Security Controls & Safe Rollback

- **Admin & CSRF Enforcement**: Every update endpoint requires an authenticated `admin` cookie session + CSRF header verification.
- **No Remote Shell Execution**: Manifest fields are strictly parsed as typed data; no command strings or shell interpolation (`shell: true`) are ever executed.
- **SSRF Protection**: `validateTrustedSourceUrl` requires `https:` in production, blocks loopback/private/cloud-metadata IPs unless `UPDATE_ALLOW_LOCAL_MANIFEST=true` is explicitly set for local testing, and enforces `UPDATE_TRUSTED_HOSTS`.
- **Concurrency Lock**: Concurrent update check/download/install requests are rejected cleanly with HTTP `409`.
- **Safe Rollback (`rolled_back`)**: If migration, restart, or post-update health verification fails after switching `current`, Narin automatically points `/opt/narin/current` back to the previous working release and restarts `narin.service`. **Customer transactions recorded after migration are never blindly overwritten**; inspect the pre-update `pg_dump` in `/opt/narin/shared/backups/` before performing any manual database restore.

---

## 6. Persistent Update History & Audit

Every installation attempt, backup path, checksum status, migration result, health check result, initiator, and sanitized log is persisted in PostgreSQL table `system_updates` and mirrored in `audit_logs`.
