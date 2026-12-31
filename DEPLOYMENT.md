# Narin Production Deployment Guide (Ubuntu Server 24.04 LTS)

This guide covers hardening, reverse-proxy TLS termination, payment/SMS configuration, monitoring, and backup/restore operations for **Narin** in production.

---

## 1. Production Architecture Checklist

- Native **Ubuntu Server 24.04 LTS** (no Docker/Compose)
- Dedicated **PostgreSQL 16** running locally on `127.0.0.1:5432`
- Installed via `sudo bash install.sh` into `/opt/narin/{releases/<version>,current,shared}` with reproducible `npm ci --include=dev` from `package-lock.json`, side-by-side staging, and automatic symlink/unit rollback on health-check failure
- Running under `narin.service` (`User=narin`, `NODE_ENV=production`, `ALLOW_LEGACY_JSON_PREVIEW=false`, `StartLimitIntervalSec`/`StartLimitBurst` under `[Unit]`)

---

## 2. Production Environment Configuration (`/opt/narin/shared/.env`)

Ensure permissions remain strictly `0600` owned by `narin:narin`:

```bash
sudo ls -l /opt/narin/shared/.env
# -rw------- 1 narin narin ... /opt/narin/shared/.env
```

Key variables to configure after initial installation:
- **Public URL**: Set `APP_URL=https://shop.yourdomain.ir` when behind HTTPS reverse proxy (payment callbacks and `sitemap.xml` rely on `APP_URL`).
- **Admin Passcode (Optional Override)**: Set `ADMIN_PASSCODE` if you want an environment-level administrator login passcode, or claim the admin account once from the UI (`/admin`).
- **Payment Gateways**:
  - `ZARINPAL_MERCHANT_ID` and `ZARINPAL_SANDBOX=false` for live Zarinpal payments
  - `SNAPP_PAY_CLIENT_ID`, `SNAPP_PAY_CLIENT_SECRET`
  - `DIGIPAY_API_KEY`
- **SMS & Shipping**:
  - `KAVENEGAR_API_KEY` and `KAVENEGAR_OTP_TEMPLATE` (for live SMS OTP instead of preview sandbox)
  - `POST_API_KEY`, `TIPAX_API_KEY`
- **In-App Updates**:
  - `UPDATE_MANIFEST_URL=https://releases.yourdomain.ir/manifest.json`
  - `UPDATE_RELEASE_CHANNEL=stable` (`stable` or `beta`)
  - `UPDATE_TRUSTED_HOSTS=releases.yourdomain.ir`
  - `UPDATE_ALLOW_LOCAL_MANIFEST=false`

After modifying `.env`, restart safely:

```bash
sudo systemctl restart narin
```

---

## 3. HTTPS Reverse Proxy (Nginx Example)

For public internet production traffic, bind Narin to `127.0.0.1:8080` (or keep firewall closed on `8080`) and terminate TLS with Nginx or Caddy.

```nginx
server {
    listen 443 ssl http2;
    server_name shop.yourdomain.ir;

    # ssl_certificate /etc/letsencrypt/live/shop.yourdomain.ir/fullchain.pem;
    # ssl_certificate_key /etc/letsencrypt/live/shop.yourdomain.ir/privkey.pem;

    client_max_body_size 10M;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

Narin sets `trust proxy = 1` and automatically emits `Secure` session cookies when `X-Forwarded-Proto: https` is present, while keeping plain HTTP LAN deployments functional without cookie loss.

---

## 4. Database Backup & Restore Procedures

### Scheduled Daily Backup (`pg_dump`)

```bash
sudo -u narin bash -c '
  set -a && source /opt/narin/shared/.env &&
  pg_dump "$DATABASE_URL" --format=custom --no-owner --no-privileges \
    > /opt/narin/shared/backups/narin-pg-$(date +%F-%H%M).dump
'
```

### Restore Backup (`pg_restore`)

```bash
sudo systemctl stop narin
sudo -u narin bash -c '
  set -a && source /opt/narin/shared/.env &&
  pg_restore --dbname="$DATABASE_URL" --clean --if-exists --no-owner --no-privileges \
    /opt/narin/shared/backups/narin-pg-YYYY-MM-DD-HHMM.dump
'
sudo systemctl start narin
```

---

## 5. Health & Post-Deploy Verification

```bash
curl -fsS http://127.0.0.1:8080/api/health
curl -fsS http://127.0.0.1:8080/api/system/version
sudo systemctl status narin --no-pager
sudo journalctl -u narin -n 50 --no-pager
```

Confirm `/api/health` reports `"postgresConnected": true` and `"mode": "postgresql_drizzle"`.
