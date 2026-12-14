# Narin Architecture (معماری پلتفرم تجارت الکترونیک نارین)

Narin is built as a **Modular Monolith** optimized for data consistency, low operational complexity on a single Ubuntu Server 24.04 LTS host, and strict separation of persistent customer data from replaceable code releases.

---

## 1. High-Level System Architecture

```text
[ Browser (React 19 + Vite SPA, RTL fa-IR) ]
                    │
        HTTPS (Nginx/Caddy) or LAN HTTP
                    ▼
[ Express Server (server.ts via tsx, Node.js >= 20) ]
  ├── Static Frontend Bundle (dist/) in NODE_ENV=production
  ├── Auth & Session Middleware (server/services/auth.ts)
  ├── Storefront, Cart, Checkout & Payment Routes
  ├── Admin Panel & System Updates APIs (server/services/updater.ts)
  └── Restricted Restart Hook (/usr/local/sbin/narin-update-helper)
                    │
        Parameterized Drizzle ORM Queries
                    ▼
[ Self-Hosted PostgreSQL 16 (127.0.0.1:5432, narin_db) ]
```

---

## 2. Backend Module Structure

### Database & Persistence (`server/db/`, `server/repositories/`)
- **`server/db/pool.ts`**: Manages `pg.Pool` connectivity and health probing (`checkPostgresHealth()`).
- **`server/db/schema.ts`**: Defines **38 relational PostgreSQL tables** using Drizzle ORM:
  - Identity & Security: `users`, `customer_profiles`, `addresses`, `sessions`, `otp_challenges`
  - Catalog & Inventory: `categories`, `brands`, `products`, `product_images`, `product_variants`, `inventory_movements`
  - Shopping & Fulfillment: `carts`, `cart_items`, `wishlists`, `orders`, `order_items`, `payment_transactions`, `shipments`, `tracking_events`
  - Promotions & Content: `coupons`, `coupon_redemptions`, `reviews`, `cms_pages`, `seo_metadata`, `banners`, `shipping_methods`, `newsletter_subscribers`, `store_settings`
  - Self-Hosted 3D Virtual Fitting: `virtual_fitting_assets`, `virtual_avatars`, `virtual_garments`, `garment_materials`, `garment_variants`, `garment_sizes`, `virtual_fitting_settings`
  - Governance, Analytics & Operations: `audit_logs`, `system_updates`, `site_visits`
- **`server/db/migrate.ts`**: Runs versioned Drizzle SQL migrations located in `drizzle/`.
- **`server/db/seed-pg.ts`**: Idempotent database seeding and safe `data/store.json` import with timestamped backup, financial aggregate checks, and foreign-key verification.
- **`server/repositories/pgRepository.ts`**: Transactional domain queries using `SELECT ... FOR UPDATE` row locks on variants and coupons during checkout (`pgCheckoutAtomic`), atomic inventory adjustments (`pgAdjustVariantInventory`), site visit logging (`pgRecordSiteVisit`), and idempotent payment callback verification (`pgVerifyPaymentCallback`).
- **`server/db/store.ts`**: Isolated preview fallback (`legacy_json_preview`) used only in sandbox/dev environments when `ALLOW_LEGACY_JSON_PREVIEW` is not `false`. Production installations set `ALLOW_LEGACY_JSON_PREVIEW=false` and fail closed (`503`) if PostgreSQL is unreachable.

### Domain Modules & Services (`server/services/`, `server/modules/virtual-fitting/`)
- **`auth.ts`**: `scrypt` password hashing, timing-safe comparison, HMAC-SHA256 hashed server sessions, `HttpOnly` cookie `narin_session` (adaptive `Secure` flag for HTTPS reverse proxies vs direct HTTP LAN), OTP generation with 5-attempt lockout, and CSRF enforcement (`Origin` vs `Host`/`X-Forwarded-Host` + `X-Requested-With`).
- **`cart.ts`**: Cart enrichment, coupon evaluation, and transactional guest-to-user cart merging capped cleanly by available stock.
- **`analytics.ts`**: Computes site visit totals, unique visitors, checkout conversion rates, 7-day traffic/revenue series, top-viewed products, and enriched inventory ledger entries.
- **`server/modules/virtual-fitting/`**: 100% self-hosted 3D fitting backend (`virtualFittingService.ts`, `storage3d.ts`, `assetValidators.ts`, `virtualFittingController.ts`, `virtualFittingRoutes.ts`) validating binary `.glb` headers and image magic bytes, storing assets locally under `storage/3d/` and `uploads/3d/`, and serving decoders from `/3d-decoders/*` without external AI APIs.
- **`payments.ts`**: Zarinpal, SnappPay, Digipay, and COD adapters.
- **`shipping.ts`**: Carrier cost rules (`post_pishtaz`, `tipax`, `tehran_discreet`) and free-shipping thresholds.
- **`version.ts`**: Authoritative reader for `version.json`, SemVer 2.0.0 comparator (`compareSemver`), and `minCompatibleVersion` enforcement.
- **`updater.ts`**: Admin-only `NarinUpdaterService` implementing manifest validation, SSRF-safe URL validation, SHA-256 verification, path-traversal-safe tar extraction, timestamped backups, Drizzle migration invocation, atomic symlink switching, health verification, and rollback.

---

## 3. Native Production Filesystem Layout

On Ubuntu servers provisioned by `install.sh`:

```text
/opt/narin/
├── current -> /opt/narin/releases/1.2.0   # Atomic symlink to active release
├── releases/
│   ├── 1.1.0/                             # Retained previous release (for rollback)
│   └── 1.2.0/                             # Active release (dist/, server/, node_modules/)
│       ├── .env -> /opt/narin/shared/.env
│       ├── data -> /opt/narin/shared/data
│       └── uploads -> /opt/narin/shared/uploads
└── shared/                                # Persistent across all releases
    ├── .env                               # 0600 owned by narin:narin
    ├── data/                              # Persistent runtime JSON/exports
    ├── uploads/                           # Uploaded product/CMS media
    ├── backups/                           # Pre-update pg_dump & env backups
    └── logs/                              # Auxiliary updater/operational logs
```

---

## 4. Security & Privilege Boundaries

- The web server runs exclusively as unprivileged user `narin` under `narin.service` (`ProtectSystem=full`, `PrivateTmp=true`).
- Privileged service restarts during in-app updates are confined to `/usr/local/sbin/narin-update-helper` (owned `0755 root:root`) via `/etc/sudoers.d/narin-updater`, which permits only `restart` and `status` for `narin.service`.
- PostgreSQL listens locally (`127.0.0.1:5432`) and `narin_user` holds least-privilege permissions strictly on `narin_db` (`NOSUPERUSER NOCREATEDB NOCREATEROLE`).
