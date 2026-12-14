# PROJECT_RULES.md — Immutable Development & Engineering Rulebook for Narin

> **MANDATORY PRE-WORK DIRECTIVE:**  
> Before any code modification, refactoring, feature implementation, database migration, installer modification, or deployment preparation, the AI assistant or developer **MUST read `PROJECT_RULES.md` completely and obey all rules without exception.**

---

## 1. Non-Negotiable Architecture & Database Rules

1. **Preserve Core Stack:** Preserve the existing **React 19 + Vite** frontend, **Node.js + Express (`tsx`)** backend, **PostgreSQL 16**, and **Drizzle ORM** architecture.
2. **Preserve Modular Monolith:** Preserve the single Modular Monolith architecture. Never split into microservices or add external message queues unless explicitly approved.
3. **No Docker / Docker Compose:** Never introduce Docker, `Dockerfile`, or Docker Compose workflows into the installer, deployment workflow, or runtime requirements. Use native Linux services (`systemd`) and native PostgreSQL 16.
4. **PostgreSQL Is Exclusive Production Store:** Never replace PostgreSQL with SQLite, Firebase, Firestore, JSON files, or an in-memory production database. (`data/store.json` is strictly an isolated preview fallback when `ALLOW_LEGACY_JSON_PREVIEW` is not `false`).
5. **No Second Production Database:** Never introduce a second production database engine (no Redis, MongoDB, SQLite, or Cloud SQL alongside PostgreSQL).
6. **Respect Working Code:** Never rebuild working modules unnecessarily.
7. **No Unapproved Feature Removal:** Never remove existing customer, checkout, payment, admin, or installer features without explicit approval.

---

## 2. Security & Integrity Rules

8. **Server-Side Pricing & Inventory Authority:** Never trust client-submitted product prices, discounts, shipping costs, coupon calculations, or totals. All monetary totals (integer Iranian Toman) and inventory checks (`SELECT ... FOR UPDATE`) must execute authoritatively on the server inside database transactions.
9. **Secrets Hygiene:** Never hardcode credentials, API keys, database passwords, gateway tokens, or `SESSION_SECRET`. Store runtime secrets only in protected `.env` (`chmod 0600`) loaded server-side (`process.env`), never prefixed with `VITE_`, and never logged or committed to Git.
10. **Strict Authentication & CSRF:** Keep customer and admin authentication backed by `HttpOnly` cookie sessions (`narin_session`) stored server-side in PostgreSQL `sessions`, `scrypt` password hashing, OTP attempt lockouts, strict RBAC (`requireAuth`, `requireAdmin`), and CSRF validation on mutating routes.
11. **Zero Arbitrary Remote Execution:** The in-app updater and backend APIs must **never** accept or execute raw shell commands from manifests, query strings, or request payloads.
12. **Verify Update Packages Before Extraction:** All update downloads must verify source URLs against trusted hosts/protocols (blocking private/metadata SSRF targets), verify full **SHA-256** checksums via `crypto.timingSafeEqual`, and inspect archive entries to prevent path traversal (`..`, absolute paths, escaping symlinks) before staging.
13. **Least Privilege:** Run `narin.service` under a dedicated non-root system account (`narin`). Any service restart privilege required by the in-app updater must be isolated to the root-owned helper (`/usr/local/sbin/narin-update-helper`) scoped exclusively via `/etc/sudoers.d/narin-updater`.

---

## 3. Infrastructure, Data Safety & Installer Rules

14. **Preserve Host State:** Never damage, stop, overwrite, or modify unrelated databases, system packages, firewall chains, or applications on the host server.
15. **Smart Dependency Reuse:** In `install.sh`, always detect existing compatible dependencies (Node.js `>= 20`, PostgreSQL `>= 16`, system tools) and reuse them unchanged. Never downgrade installed dependencies.
16. **Atomic Release Layout:** Maintain the production release directory architecture:
    - `/opt/narin/releases/<version>/`
    - `/opt/narin/current` -> active release symlink
    - `/opt/narin/shared/` (`.env`, `data/`, `uploads/`, `backups/`, `logs/`)
17. **Zero Data Loss During Upgrades:** Never delete or overwrite customer accounts, orders, products, payment transactions, `.env` secrets, or uploaded files (`shared/data/`, `shared/uploads/`) during updates or installer upgrades.
18. **Versioned Drizzle Migrations Only:** Every PostgreSQL schema change must be accompanied by a versioned Drizzle migration generated via `npm run db:generate` in `drizzle/`. Never apply ad-hoc manual DDL in production.
19. **Backup Before Mutation:** Every in-app update must create a timestamped backup of `.env`, `version.json`, and PostgreSQL (`pg_dump`) before switching releases or running migrations.
20. **Honest Health & Rollback:** Never report an update as `completed` unless `db:migrate`, service restart, `/api/health`, frontend rendering, and auth endpoint verification all succeed. On failure, roll back the `current` symlink to the previous working release without blindly overwriting newer customer database transactions.

---

## 4. Localization, Versioning & Documentation Rules

21. **Iranian Market Fidelity:** Maintain full Persian (`fa-IR`) localization, RTL layout (`dir="rtl"`), Jalali calendar formatting, and integer Toman currency formatting across storefront and admin UI.
22. **Single Authoritative Version Source:** `version.json` is the single source of truth for Narin's semantic version (`MAJOR.MINOR.PATCH`) and release metadata, kept synchronized with `package.json`, `VERSION.md`, `CHANGELOG.md`, `server/services/version.ts`, `install.sh`, and update manifests.
23. **Synchronized Documentation:** Every significant change, feature addition, schema change, or version bump must update `CHANGELOG.md`, `VERSION.md`, and affected guides (`README.md`, `ARCHITECTURE.md`, `INSTALL.md`, `DEPLOYMENT.md`, `UPDATE.md`) cleanly without erasing historical entries.
24. **Honest Reporting:** Never fabricate test passes, PostgreSQL connection confirmations, or production deployments that did not actually execute. Clearly report any environment limitations (such as missing local PostgreSQL or systemd in an isolated container).
