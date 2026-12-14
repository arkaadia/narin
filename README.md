# Narin (نارین) — Women's Fashion & Lingerie E-Commerce Platform

**Narin** is a full-stack, Persian-first, RTL editorial e-commerce platform built specifically for women's lingerie, sleepwear, loungewear, and discreet intimate apparel in the Iranian market.

---

## Key Business & Storefront Features

- **Persian Editorial Boutique UI**: Minimalist warm-ivory aesthetic (`#FAF7F2`, `#EAD5D3`, `#C89B9B`, `#292524`), RTL layout, Jalali date/time display, and integer Iranian Toman pricing.
- **Catalog & Variant Merchandising**: Multi-variant inventory (size, color swatches, SKU, barcode, stock levels with automatic "اتمام موجودی" state), **Self-Hosted 3D Virtual Fitting Engine** (`مشاهده روی مانکن سه‌بعدی` + `آتلیه سه‌بعدی مانکن`), specialized bra/apparel size guides, verified-purchase product reviews, and SEO metadata (`robots.txt`, `sitemap.xml`).
- **Discreet Shopping Experience**: Discreet packaging toggle, neutral sender label ("نارین"), gift note persistence, and guest-to-customer transactional cart merging.
- **Iranian Checkout & Payment Gateways**: Server-authoritative Toman pricing, shipping methods (Tehran Discreet Courier, Post Pishtaz, Tipax), coupon redemption limits, and payment adapters for **Zarinpal**, **SnappPay**, **Digipay**, and **Cash on Delivery (COD)** with idempotent payment callback verification.
- **Customer & Order Tracking**: Password + mobile OTP authentication (`HttpOnly` cookie sessions), saved addresses, wishlist, order history, and public order tracking lookup.
- **Administration Dashboard**: Site visit & conversion analytics, 7-day traffic/sales trends, variant inventory controls (`+1`/`-1`/exact set + movement ledger), **NARIN 3D STUDIO** (`.glb` + texture upload, 3D alignment, material/variant config & publishing), low-stock alerts, product/category/coupon/CMS management, order status state machine & CSV export, payment gateway settings, audit log, and **In-App System Updates (`Settings → System → Updates`)**.

---

## Technology Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, Three.js WebGL (`three`), Lucide icons, Motion
- **Backend**: Node.js (`>= 20`), Express, `tsx`, `multer` (Modular Monolith serving API + 3D assets + built `dist/` static frontend)
- **Database**: Self-hosted **PostgreSQL 16** + **Drizzle ORM** (`38` relational tables, versioned SQL migrations in `drizzle/`)
- **Target Deployment OS**: Native **Ubuntu Server 24.04 LTS** with `systemd` (`narin.service`) — no Docker or Cloud SQL required

---

## Directory Structure

```text
.
├── version.json                  # Single authoritative SemVer & release metadata
├── VERSION.md                    # Human-readable version summary
├── PROJECT_RULES.md              # Immutable engineering & security rulebook
├── AGENTS.md                     # Mandatory AI assistant pre-edit instructions
├── CHANGELOG.md                  # Chronological release history
├── README.md / ARCHITECTURE.md   # Project overview & architecture guide
├── INSTALL.md / DEPLOYMENT.md    # Ubuntu installation & production deployment guides
├── UPDATE.md                     # Update architecture, release workflow & rollback guide
├── install.sh / uninstall.sh     # Interactive native Ubuntu 24.04 installer & uninstaller
├── drizzle.config.ts             # Drizzle Kit PostgreSQL configuration
├── drizzle/                      # Versioned SQL migrations (0000_*, 0001_*, meta/)
├── scripts/
│   ├── narin-update-helper.sh    # Restricted root-owned service restart helper
│   └── prepare-release.ts        # Release packaging, SHA-256 & manifest generator
├── server.ts                     # Express monolith entrypoint & route registration
├── server/
│   ├── db/                       # pg.Pool, Drizzle schema, migrator, seeder, JSON preview store
│   ├── repositories/             # Transactional PostgreSQL repositories (pgRepository.ts)
│   └── services/                 # Auth/CSRF, cart, payments, shipping, version, updater
├── src/
│   ├── components/               # Storefront pages, AdminDashboard, AdminSystemUpdatesPanel
│   ├── context/                  # Global StoreContext state
│   ├── lib/                      # API client & Persian/Jalali/Toman formatters
│   └── types/                    # Shared TypeScript interfaces
└── tests/                        # API, concurrency, PG integration, and updater test suites
```

---

## Installation Prerequisites (Production Ubuntu 24.04 LTS)

- Ubuntu Server 24.04 LTS (`x86_64` or `aarch64`), minimum 1 GB free disk space
- Root / `sudo` access for initial installation (`install.sh` reuses compatible Node.js `>= 20` and PostgreSQL `>= 16`, or installs them automatically without altering unrelated host apps or databases)

---

## Quick Installation (Native Ubuntu)

```bash
sudo bash install.sh
```

See [INSTALL.md](./INSTALL.md) for interactive prompts, versioned directory layout (`/opt/narin/releases/<version>/`, `/opt/narin/current`, `/opt/narin/shared/`), and safe upgrades.

---

## Development Instructions

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and configure `DATABASE_URL` and `SESSION_SECRET`:
   ```bash
   cp .env.example .env
   ```
3. Run PostgreSQL Drizzle migrations and initial seed:
   ```bash
   npm run db:migrate
   npm run db:seed
   ```
4. Start the development server on port `3000`:
   ```bash
   npm run dev
   ```
5. Run type-check, build, and automated tests:
   ```bash
   npm run lint
   npm run build
   npm test
   npm run test:updates
   # With live PostgreSQL 16 configured in .env:
   npm run test:pg
   ```

---

## Production Deployment

Run `npm run build` and start via `systemd` (`narin.service` created by `install.sh`) or `npm start`. See [DEPLOYMENT.md](./DEPLOYMENT.md) for reverse-proxy HTTPS setup (Nginx/Caddy), firewall hardening, and production environment checks.

---

## Database, Backups & Updates

- **Primary Database**: Dedicated PostgreSQL 16 database (`narin_db` owned by least-privilege role `narin_user`), managed strictly through versioned Drizzle migrations (`npm run db:generate` -> `npm run db:migrate`).
- **Backup & Restore**: Automated `pg_dump` backups occur before every in-app update (`shared/backups/`). Manual `pg_dump` / `pg_restore` instructions live in [DEPLOYMENT.md](./DEPLOYMENT.md).
- **Version & Update System**: Controlled exclusively by administrators under **Admin Dashboard → تنظیمات → سیستم ← به‌روزرسانی‌ها**. See [UPDATE.md](./UPDATE.md).

---

## Security Considerations

- Passwords hashed with `scrypt` + per-user random salt; sessions stored server-side as HMAC-SHA256 digests backed by `HttpOnly` cookies.
- CSRF verification (`Origin` + `X-Requested-With`) enforced on state-changing routes.
- Production `.env` locked at `0600` under `narin:narin`; PostgreSQL bound locally (`127.0.0.1:5432`, never exposed in UFW).
- Update packages validated by trusted URL allowlists, SHA-256 verification, and path-traversal-safe tar inspection.

---

## Troubleshooting

- **Check health**: `curl -s http://127.0.0.1:8080/api/health`
- **Inspect service logs**: `sudo journalctl -u narin -n 100 --no-pager`
- **Verify DB connectivity**: `sudo -u narin bash -c 'set -a && source /opt/narin/shared/.env && psql "$DATABASE_URL" -c "SELECT 1;"'`
- **Preview vs Production mode**: If `ALLOW_LEGACY_JSON_PREVIEW=false` and PostgreSQL is unreachable, `/api/*` fails closed with HTTP `503` (excluding `/api/health`).
