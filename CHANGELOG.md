# Changelog — Narin E-Commerce Platform (نارین)

All notable releases, security improvements, database migrations, and operational changes for **Narin** are documented chronologically in this file.

---

## [1.3.2] - 2026-12-31 (stable)

### Release Metadata
- **Release ID**: `narin-1.3.2-20261231`
- **Database Schema Version**: `0003` (`drizzle/0003_silent_mentallo.sql`)
- **Minimum Compatible Version**: `1.0.0`

### Fixed
- **Symlinked Entry-Point Exit Loop (`server.ts`, `server/db/migrate.ts`, `server/db/seed-pg.ts`, `scripts/generate-3d-assets.ts`)**: Replaced symlink-unaware `import.meta.url` vs `process.argv[1]` checks with `fs.realpathSync` resolution. Previously, systemd's `ExecStart=/opt/narin/current/node_modules/.bin/tsx /opt/narin/current/server.ts` failed the equality check when `/opt/narin/current` was a symlink, causing `startServer()` to never execute and the process to exit immediately with `0/SUCCESS` in a restart loop.
- **Unconditional Vite Runtime Import in Production (`server.ts`)**: Moved `createViteServer` from a top-level static `import` to a dynamic `await import('vite')` inside `if (!IS_PROD)`, ensuring production startups never import `vite` or `rolldown` at runtime.
- **Graceful Shutdown & Startup Diagnostics (`server.ts`)**: Added `startServer().catch(...)` fatal exit handling, HTTP `server.on('error')` handling, `SIGTERM`/`SIGINT` graceful shutdown (`server.close()` + `closePool()`), reliable `dist/` lookup fallback, and a concise boot banner (`version`, `NODE_ENV`, `HOST`, `PORT`, `cwd`, `entryDir`).
- **Reproducible Dependency Resolution (`package.json`, `package-lock.json`)**: Moved `tsx` from `devDependencies` to `dependencies`, removed unused root `esbuild@^0.25.0` (which caused an `npm ERESOLVE` peerOptional conflict with `vite@8.4.1`), and generated/committed `package-lock.json` verified with `npm ci --include=dev --no-audit --no-fund --dry-run`.
- **PostgreSQL Privilege Check & Safe Deployment Rollback (`install.sh`, `server/services/updater.ts`)**: Replaced `has_schema_privilege(...)::text` comparison against `:t` with explicit `CASE WHEN ... THEN 'true' ELSE 'false' END` checked against `:true` (trimmed via `xargs`); moved `StartLimitIntervalSec=120` and `StartLimitBurst=5` from `[Service]` into `[Unit]` with `Restart=on-failure`, `TimeoutStopSec=20`, and `KillSignal=SIGTERM`; added side-by-side staging when re-deploying the active version, custom `.env` override preservation, `env -u NODE_ENV npm ci --include=dev` + runtime module resolution verification (`express`, `pg`, `drizzle-orm`, `dotenv`, `vite`, `rolldown`), `systemd-analyze verify` check, `MainPID` stability check, and automatic `current` symlink + unit rollback on failed health verification without touching PostgreSQL, `.env`, uploads, data, or backups. Also updated `updater.ts` to verify `/api/health` JSON (`postgresConnected === true` and `mode === 'postgresql_drizzle'`) in PostgreSQL mode.

### Changed
- **Storefront Brand Logo & Naming**: Updated the main header logo, footer branding, loading screen, breadcrumbs, and seed `storeNameFa` to **«لباس زیر زنانه نارین»**.
- **Navigation Menu & Crawlable Internal Links**: Upgraded header/mobile menus and footer links to crawlable `<a>` elements with a **«مدل‌های لباس زیر»** dropdown listing all lingerie categories, plus URL query-param history syncing (`pushState`/`popstate`) in `StoreContext.tsx`.
- **Technical & On-Page SEO for Lingerie Styles**: Added centralized `src/lib/seo.ts` for dynamic per-route `<title>`, `<meta name="description">`, `<meta name="keywords">`, OpenGraph, Twitter cards, canonical URLs, `noindex` on private routes, `ClothingStore`/`WebSite`/`FAQPage`/`BreadcrumbList`/`Product` JSON-LD schemas, an editorial style guide & FAQ section on `HomePage.tsx`, XML-escaped `/sitemap.xml` with catalog and 3D showroom routes, and enriched category/CMS/banner SEO data in `server/db/seed.ts`.
- **Mobile & Tablet Responsiveness**: Added `overflow-x: clip` and `100dvh` viewport sizing (`src/index.css`, `src/App.tsx`), refined header/mobile drawer/footer sizing for 360px phones and tablets, made hero/categories/tabs/FAQ/newsletter fluid in `HomePage.tsx`, upgraded `CatalogPage.tsx` search/filter drawer (`100dvh`, click-outside close), added a sticky bottom buy bar and scrollable tabs in `ProductDetailPage.tsx`, converted `AccountPage.tsx` and `AdminDashboard.tsx` sidebars into horizontal scrollable tab strips below `lg`, added horizontal scroll wrappers with `min-w` to data tables and the 7-day analytics chart, reordered the 3D mannequin stage above controls on mobile/tablet in `VirtualTryOnStudio.tsx`, scaled 3D canvas heights and camera control dock (`Mannequin3DCanvas.tsx`), and positioned toast notifications above mobile bottom bars.

---

## [1.3.1] - 2026-12-14 (stable)

### Release Metadata
- **Release ID**: `narin-1.3.1-20261214`
- **Database Schema Version**: `0003` (`drizzle/0003_silent_mentallo.sql`)
- **Minimum Compatible Version**: `1.0.0`

### Fixed
- **PostgreSQL `psql` Variable Substitution in `install.sh`**: Replaced `psql -tAc "... :'db_user';"` and `psql -tAc "... :'db_name';"` (which bypassed `psql` variable interpolation under `-c` and masked errors via `|| true`) with `psql -X -v ON_ERROR_STOP=1 -v ... -tA <<'EOSQL'` heredocs, explicit ownership/privilege checks (`public` schema `CREATE`), and fail-fast exit handling.
- **PostgreSQL Seed Foreign Key Violation (`virtual_fitting_assets_uploaded_by_id_users_id_fk`)**: Changed built-in 3D asset metadata in `virtualFittingService.ts` from `uploadedById: 'system'` to `uploadedById: null` (matching the nullable `onDelete: 'set null'` schema) and hardened `server/db/seed-pg.ts` to validate and normalize all `uploadedById`, `productVariantId`, `productId`, and `avatarId` foreign keys, plus fail loudly if post-seed table or FK verification fails.
- **Installer Credential Preservation & `.env` Hygiene (`install.sh`)**: Added interactive confirmation before rotating existing `.env` DB passwords, timestamped `.env.pre-<version>-<timestamp>` backups in `${SHARED_DIR}/backups/`, and removed `NODE_ENV=production` from the generated `.env` file (while keeping `Environment=NODE_ENV=production` in `narin.service`) to eliminate Vite build warnings.
- **Vite 8 Production Bundle Warnings & Code Splitting**: Replaced `__dirname` in `vite.config.ts` with `import.meta.dirname`, configured `build.rolldownOptions.output.codeSplitting` (`react-vendor`, `ui-vendor`, `three-extras`, `three-vendor` with `maxSize: 380_000`), and lazy-loaded routes (`src/App.tsx`) plus `Mannequin3DCanvas` (`Product3DViewerSection.tsx`, `VirtualTryOnStudio.tsx`, `Narin3dStudioPanel.tsx`) via `React.lazy`/`Suspense`. Every built JS chunk is under 500 kB with zero Vite warnings.

---

## [1.3.0] - 2026-12-14 (stable)

### Release Metadata
- **Release ID**: `narin-1.3.0-20261214`
- **Database Schema Version**: `0003` (`drizzle/0003_silent_mentallo.sql`)
- **Minimum Compatible Version**: `1.0.0`

### Added
- **Self-Hosted NARIN 3D Virtual Fitting Engine (`three.js` WebGL)**: Replaced external AI virtual try-on completely with a real, browser-based 3D garment fitting engine using locally served glTF 2.0 `.glb` assets and locally hosted Three.js Draco/KTX2/Meshopt decoders (`/3d-decoders/*`) with zero external AI calls or external CDNs.
- **Parametric Female 3D Mannequin & Default 3D Garments (`scripts/generate-3d-assets.ts`)**: Built `storage/3d/mannequins/narin-female-mannequin-v1.glb` with anatomical `Slim`, `Curvy`, and `PlusSize` morph targets alongside 3 fitted starter `.glb` garments (`prod-1` Lace Bralette, `prod-2` Silk Sleepwear Set, `prod-4` Architectural Bodysuit).
- **Storefront 3D Integration (`Product3DViewerSection.tsx` & `VirtualTryOnStudio.tsx`)**: Added lazy-activated **"مشاهده روی مانکن سه‌بعدی"** 360° interactive viewer to `ProductDetailPage.tsx` and upgraded `/tryon` Showroom with orbit/zoom/camera presets, fullscreen, body-type morphing, live color/variant switching, and static photo fallback for products without 3D models.
- **NARIN 3D STUDIO (`AdminDashboard.tsx` → `Narin3dStudioPanel.tsx`)**: Added full admin studio for uploading/replacing/deleting `.glb` models and PBR textures (binary magic-byte validated), editing 3D position/rotation/scale and fabric shaders with live preview, configuring variant colors and size profiles, and publishing.

### Removed
- Removed `server/services/tryon.ts`, `POST /api/tryon/mannequin`, and `@google/genai` usage from the virtual fitting pipeline.

### Fixed
- **Watertight Bifurcated Mannequin Lower Body & Garment Refit (`scripts/generate-3d-assets.ts`)**: Reconstructed `MannequinBody` as a closed, watertight 2-manifold mesh (`8,888` vertices, `17,772` triangles, `0` boundary/non-manifold edges) connecting waist, iliac crest, bilobed glutes, inguinal/gluteal folds, perineal saddle, symmetric thighs, calves, ankles, and feet resting flush on `AtelierPlinth`, with 16-pass Taubin pelvic smoothing synced across `Slim`, `Curvy`, and `PlusSize` morphs. Refit `architectural-bodysuit-noir.glb`, `silk-sleepwear-set.glb` bifurcated shorts, and `lace-bralette-madeline.glb` straps onto the smoothed surface with `0` penetrating vertices across all submeshes and morphs.
- **Full-Body 3D Camera Framing & Built-In Hash Sync (`Narin3dEngine.ts`, `virtualFittingService.ts`)**: Adjusted full-body camera target (`y=0.86m`), aspect-adaptive distance (`>= 3.42m`), and all 6 presets (`front`, `back`, `left`, `right`, `three_quarter`, `reset`) so feet, legs, pelvis, torso, and head render cleanly without lower-frame clipping; synced `builtin/*` GLB checksums automatically on load.

### Database Migrations
- `0003_silent_mentallo.sql`: Creates `virtual_fitting_assets`, `virtual_avatars`, `virtual_garments`, `garment_materials`, `garment_variants`, `garment_sizes`, and `virtual_fitting_settings` tables (38 PostgreSQL tables total).

---

## [1.2.0] - 2026-12-11 (stable)

### Release Metadata
- **Release ID**: `narin-1.2.0-20261211`
- **Database Schema Version**: `0002` (`drizzle/0002_opposite_jigsaw.sql`)
- **Minimum Compatible Version**: `1.0.0`

### Added
- **Virtual Mannequin Try-On Room (`پرو مجازی روی مانکن`)**: Added `VirtualTryOnStudio.tsx` (`/api/tryon/mannequin`, `server/services/tryon.ts`) powered server-side by `@google/genai` (`gemini-3.1-flash-lite-image`) with body frame presets (`petite`, `standard`, `curvy`, `plus`), studio mannequin finishes, variant color/size selection, fit drape guidance, and direct add-to-cart.
- **Site Visit & Conversion Analytics**: Added persistent `site_visits` PostgreSQL table (`drizzle/0002_opposite_jigsaw.sql`), `POST /api/analytics/visit`, `server/services/analytics.ts`, and admin overview dashboards showing total/today/unique visits, conversion rates, 7-day traffic vs. orders series, and most-viewed products.
- **Full Admin Inventory Controls & Movement Ledger**: Added transactional `POST /api/admin/inventory/adjust` (`pgAdjustVariantInventory` using `SELECT ... FOR UPDATE` row locks with negative-stock protection), an admin `مدیریت انبار و موجودی` tab with instant `-1 / +1 / +5` controls, exact stock setter, availability filters, and full `inventory_movements` ledger tracking both manual edits and order reservations/restorations.

### Improvements
- **Real-Time Storefront Out-of-Stock Enforcement**: Updated `ProductCard.tsx`, `ProductDetailPage.tsx`, and `VirtualTryOnStudio.tsx` to dynamically reflect variant/product stock levels and display **"اتمام موجودی"** with disabled checkout/cart actions whenever stock reaches zero.

### Database Migrations
- `0002_opposite_jigsaw.sql`: Creates `site_visits` table with `site_visits_created_idx`, `site_visits_visitor_idx`, and `site_visits_product_idx`.

---

## [1.1.0] - 2026-12-07 (stable)

### Release Metadata
- **Release ID**: `narin-1.1.0-20261207`
- **Database Schema Version**: `0001` (`drizzle/0001_little_ares.sql`)
- **Minimum Compatible Version**: `1.0.0`

### Added
- **Authoritative Version Management**: Added `version.json`, `VERSION.md`, `server/services/version.ts` (SemVer 2.0.0 parsing, comparison, and compatibility checking), and public `GET /api/system/version`.
- **In-App System Updates Module**: Added `server/services/updater.ts` supporting configurable `stable` / `beta` release channels, manifest validation, trusted source URL enforcement, SHA-256 package verification, path-traversal-safe tar extraction, timestamped `.env` + `pg_dump` backups, atomic release symlink switching, health verification, and safe rollback.
- **Admin Panel Update Interface (`Settings → System → Updates`)**: Added `AdminSystemUpdatesPanel.tsx` with installed/latest version comparison, channel switcher, release notes viewer, step-by-step progress & 12 status states, and persistent update history table.
- **Persistent Update Audit History**: Added `system_updates` PostgreSQL table (`pgUpsertSystemUpdate`, `pgListSystemUpdates`) and `audit_logs` integration.
- **Release Preparation Tooling**: Added `scripts/prepare-release.ts` (`npm run release:prepare`) for local release validation, version synchronization, `.tar.gz` packaging, `.sha256` generation, and `manifest.json` creation.
- **Mandatory Project Documentation & Rulebook**: Added `PROJECT_RULES.md`, `AGENTS.md`, `README.md`, `DEPLOYMENT.md`, `UPDATE.md`, `CHANGELOG.md`, and `VERSION.md`.
- **Restricted Privilege Helper**: Added `scripts/narin-update-helper.sh` installed to `/usr/local/sbin/narin-update-helper` with strict `/etc/sudoers.d/narin-updater` rules (`restart` and `status` only).

### Improvements
- **Installer Upgrade & Versioned Layout Support**: Extended `install.sh` and `uninstall.sh` to detect existing Narin installations/versions, migrate legacy `/opt/narin` directories safely into `/opt/narin/releases/<version>/` + `/opt/narin/current` symlink + `/opt/narin/shared/` (`.env`, `data/`, `uploads/`, `backups/`, `logs/`), preserve existing secrets and PostgreSQL data, and configure restricted updater privileges.
- **`/api/health` Metadata**: Exposed installed `version` and `releaseChannel` cleanly alongside database connection status.

### Bug Fixes
- Preserved `systemUpdates` fallback array automatically when loading pre-existing `data/store.json` files without mutating disk state on read.

### Security Fixes
- Enforced strict URL/protocol/private-IP validation on update manifest and package URLs (`UPDATE_TRUSTED_HOSTS`, blocking metadata endpoints).
- Enforced `tar -tzf` / `tar -tvzf` pre-extraction validation blocking absolute paths, `..` traversal, and escaping symlinks/devices.
- Separated service runtime privileges (`narin` user) from `systemctl restart narin.service` via root-owned `/usr/local/sbin/narin-update-helper` (`0755 root:root`).

### Database Migrations
- `0001_little_ares.sql`: Creates `system_updates` table with `system_updates_started_idx` and `system_updates_status_idx`.

### Breaking Changes
- Production systemd installs created or upgraded by `install.sh` v1.1.0+ use `/opt/narin/current` as `WorkingDirectory` and `/opt/narin/shared/.env` as `EnvironmentFile` (existing legacy installations are migrated non-destructively).

### Known Limitations
- Live PostgreSQL migration execution and `systemd` unit restarts require a Linux host with PostgreSQL 16 and `systemd` (verified structurally and via temp-directory + local HTTP manifest tests inside isolated containers).

---

## [1.0.0] - 2026-12-06 (stable)

### Release Metadata
- **Release ID**: `narin-1.0.0-20261206`
- **Database Schema Version**: `0000` (`drizzle/0000_cynical_blazing_skull.sql`)

### Added
- **Storefront & Editorial Boutique UI**: Persian RTL boutique storefront (`src/App.tsx`, `StorefrontHome`, `CatalogPage`, `ProductDetailPage`, `CheckoutPage`, `AccountPage`, `OrderTrackingPage`, `AdminDashboard`) with Jalali dates and integer Toman formatting.
- **PostgreSQL 16 + Drizzle ORM Layer**: 29 relational tables covering users, profiles, addresses, server sessions, OTP challenges, catalog, inventory movements ledger, carts, wishlists, orders, order items, payment transactions, shipments, tracking events, coupons, coupon redemptions, reviews, CMS pages, SEO metadata, banners, settings, and audit logs.
- **Atomic Checkout & Payment Idempotency**: `FOR UPDATE` variant stock locking preventing concurrent overselling, `isOrderTransitionAllowed` state machine, and idempotent payment callback verification (`pgVerifyPaymentCallback`).
- **Authentication & Guest Cart Merge**: `HttpOnly` cookie sessions (`narin_session`), session rotation on login, `scrypt` password hashing, 5-attempt OTP lockout, CSRF checks, and transactional guest-to-user cart merging across register, login, and OTP verify.
- **Native Ubuntu Server 24.04 LTS Installer**: Initial interactive `install.sh`, `uninstall.sh`, and `INSTALL.md` with dependency reuse, custom IP/port selection, dedicated `narin_user` database role, and `narin.service`.
