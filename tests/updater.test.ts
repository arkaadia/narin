import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { ReleaseManifest } from '../src/types/ecommerce.ts';
import { closePool } from '../server/db/pool.ts';
import { loadStore, withTransaction } from '../server/db/store.ts';
import {
  NarinUpdaterService,
  computeFileSha256,
  extractTarSafely,
  isUpdateTransitionAllowed,
  selectManifestForChannel,
  validateReleaseManifest,
  validateTrustedSourceUrl,
  verifyFileSha256,
  type UpdateExecutionHooks,
} from '../server/services/updater.ts';
import { compareSemver, isVersionCompatible } from '../server/services/version.ts';
import { createApp } from '../server.ts';

class CookieJar {
  private cookies = new Map<string, string>();
  capture(res: Response) {
    const rawList =
      typeof (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (res.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie')!]
          : [];
    for (const raw of rawList) {
      const first = raw.split(';')[0];
      const eq = first.indexOf('=');
      if (eq > 0) {
        const k = first.slice(0, eq).trim();
        const v = first.slice(eq + 1).trim();
        if (!v) this.cookies.delete(k);
        else this.cookies.set(k, v);
      }
    }
  }
  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

async function apiReq(
  baseUrl: string,
  jar: CookieJar | null,
  method: string,
  route: string,
  body?: unknown,
) {
  const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (jar && jar.header()) headers['Cookie'] = jar.header();

  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (jar) jar.capture(res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

function buildValidTarball(outputPath: string, version: string) {
  const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), `narin-pkg-src-${version}-`));
  try {
    fs.writeFileSync(
      path.join(srcDir, 'package.json'),
      JSON.stringify({ name: 'narin-ecommerce', version }, null, 2),
    );
    fs.writeFileSync(
      path.join(srcDir, 'version.json'),
      JSON.stringify(
        {
          appName: 'Narin',
          appNameFa: 'نارین',
          version,
          releaseDate: '2026-12-15',
          releaseChannel: 'stable',
          minSupportedUpdateVersion: '1.0.0',
          releaseId: `narin-${version}-test`,
          dbSchemaVersion: '0001',
        },
        null,
        2,
      ),
    );
    execFileSync('tar', ['-czf', outputPath, '-C', srcDir, '.']);
  } finally {
    fs.rmSync(srcDir, { recursive: true, force: true });
  }
}

async function main() {
  const results: Array<{ name: string; status: 'PASS' | 'FAIL'; detail?: string }> = [];
  const record = async (name: string, fn: () => Promise<void> | void) => {
    try {
      await fn();
      results.push({ name, status: 'PASS' });
      console.log(`PASS  ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({ name, status: 'FAIL', detail: msg });
      console.error(`FAIL  ${name}: ${msg}`);
    }
  };

  // Isolate environment & temp workspace
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'narin-updater-e2e-'));
  const installRoot = path.join(workRoot, 'opt-narin');
  const releasesDir = path.join(installRoot, 'releases');
  const prevReleaseDir = path.join(releasesDir, '1.1.0');
  const sharedDir = path.join(installRoot, 'shared');
  const currentLink = path.join(installRoot, 'current');
  const tempStorePath = path.join(sharedDir, 'data', 'store.json');
  const releaseFeedDir = path.join(workRoot, 'feed');

  fs.mkdirSync(prevReleaseDir, { recursive: true });
  fs.mkdirSync(path.join(sharedDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(sharedDir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(sharedDir, 'backups'), { recursive: true });
  fs.mkdirSync(releaseFeedDir, { recursive: true });

  // Seed persistent files that must survive upgrades & rollbacks
  fs.writeFileSync(path.join(sharedDir, '.env'), 'SESSION_SECRET=persistent-secret\n', { mode: 0o600 });
  fs.writeFileSync(path.join(sharedDir, 'uploads', 'silk-photo.txt'), 'PRESERVED_UPLOAD_ASSET');
  fs.writeFileSync(
    path.join(prevReleaseDir, 'version.json'),
    fs.readFileSync(path.resolve(process.cwd(), 'version.json'), 'utf-8'),
  );
  fs.symlinkSync(prevReleaseDir, currentLink);

  process.env.NARIN_STORE_PATH = tempStorePath;
  process.env.NARIN_INSTALL_ROOT = installRoot;
  process.env.NARIN_RELEASES_DIR = releasesDir;
  process.env.NARIN_SHARED_DIR = sharedDir;
  process.env.NARIN_CURRENT_LINK = currentLink;
  process.env.NARIN_BACKUPS_DIR = path.join(sharedDir, 'backups');
  process.env.NARIN_UPDATES_TMP_DIR = path.join(workRoot, 'staging');
  process.env.UPDATE_MIN_FREE_DISK_MB = '16';

  let feedServer: http.Server | null = null;
  let appServer: http.Server | null = null;

  try {
    // Prepare valid future 9.1.0 and 9.2.0-beta.1 tarballs + checksums + feed server
    const pkg120Path = path.join(releaseFeedDir, 'narin-9.1.0.tar.gz');
    buildValidTarball(pkg120Path, '9.1.0');
    const sha120 = await computeFileSha256(pkg120Path);

    const pkg130BetaPath = path.join(releaseFeedDir, 'narin-9.2.0-beta.1.tar.gz');
    buildValidTarball(pkg130BetaPath, '9.2.0-beta.1');
    const sha130Beta = await computeFileSha256(pkg130BetaPath);

    const corruptedPkgPath = path.join(releaseFeedDir, 'narin-corrupted.tar.gz');
    fs.writeFileSync(corruptedPkgPath, 'CORRUPTED_BYTES_NOT_A_VALID_TAR');

    let manifestPayload: unknown = {};
    feedServer = http.createServer((req, res) => {
      if (req.url === '/manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(manifestPayload));
        return;
      }
      if (req.url === '/narin-9.1.0.tar.gz') {
        res.writeHead(200, { 'Content-Type': 'application/gzip' });
        fs.createReadStream(pkg120Path).pipe(res);
        return;
      }
      if (req.url === '/narin-9.2.0-beta.1.tar.gz') {
        res.writeHead(200, { 'Content-Type': 'application/gzip' });
        fs.createReadStream(pkg130BetaPath).pipe(res);
        return;
      }
      if (req.url === '/narin-corrupted.tar.gz') {
        res.writeHead(200, { 'Content-Type': 'application/gzip' });
        fs.createReadStream(corruptedPkgPath).pipe(res);
        return;
      }
      res.writeHead(404);
      res.end('Not Found');
    });

    await new Promise<void>((resolve) => feedServer!.listen(0, '127.0.0.1', resolve));
    const feedAddr = feedServer.address();
    assert.ok(feedAddr && typeof feedAddr === 'object');
    const feedBase = `http://127.0.0.1:${feedAddr.port}`;

    process.env.UPDATE_MANIFEST_URL = `${feedBase}/manifest.json`;
    process.env.UPDATE_TRUSTED_HOSTS = '127.0.0.1';
    process.env.UPDATE_ALLOW_LOCAL_MANIFEST = 'true';
    process.env.UPDATE_RELEASE_CHANNEL = 'stable';

    const validStableManifest: ReleaseManifest = {
      appName: 'Narin',
      version: '9.1.0',
      releaseId: 'narin-9.1.0-20261215',
      releaseDate: '2026-12-15',
      channel: 'stable',
      downloadUrl: `${feedBase}/narin-9.1.0.tar.gz`,
      sha256: sha120,
      releaseNotes: 'نسخه آزمایشی ارتقا ۹.۱.۰',
      minCompatibleVersion: '1.0.0',
      requiredDbMigrationVersion: '0002',
      mandatory: false,
      backupRequired: true,
      rollbackSupported: true,
    };

    const validBetaManifest: ReleaseManifest = {
      appName: 'Narin',
      version: '9.2.0-beta.1',
      releaseId: 'narin-9.2.0-beta1',
      releaseDate: '2026-12-16',
      channel: 'beta',
      downloadUrl: `${feedBase}/narin-9.2.0-beta.1.tar.gz`,
      sha256: sha130Beta,
      releaseNotes: 'پیش‌نمایش آزمایشی ۹.۲.۰',
      minCompatibleVersion: '1.0.0',
      requiredDbMigrationVersion: '0002',
      mandatory: false,
      backupRequired: true,
      rollbackSupported: true,
    };

    manifestPayload = { releases: [validStableManifest, validBetaManifest] };

    // 1. SemVer comparison & compatibility
    await record('Version comparison logic handles major, minor, patch, and prerelease correctly', () => {
      assert.equal(compareSemver('1.1.0', '1.2.0'), -1);
      assert.equal(compareSemver('1.2.0', '1.1.0'), 1);
      assert.equal(compareSemver('1.2.0', '1.2.0'), 0);
      assert.equal(compareSemver('1.3.0-beta.1', '1.3.0'), -1);
      assert.equal(compareSemver('1.3.0-beta.2', '1.3.0-beta.1'), 1);
      assert.equal(isVersionCompatible('1.1.0', '1.0.0'), true);
      assert.equal(isVersionCompatible('0.9.0', '1.0.0'), false);
    });

    // 2. Manifest validation
    await record('Release manifest validation rejects malformed version, checksum, and channel', () => {
      assert.equal(validateReleaseManifest(validStableManifest).valid, true);
      assert.equal(validateReleaseManifest({ ...validStableManifest, sha256: 'abc' }).valid, false);
      assert.equal(validateReleaseManifest({ ...validStableManifest, version: 'not-semver' }).valid, false);
      assert.equal(validateReleaseManifest({ ...validStableManifest, appName: 'Other' }).valid, false);
      assert.equal(validateReleaseManifest({ ...validStableManifest, channel: 'nightly' }).valid, false);
    });

    // 3. Channel filtering
    await record('Update channel filtering restricts stable to stable releases and allows beta when opted in', () => {
      const stablePick = selectManifestForChannel(manifestPayload, 'stable');
      assert.equal(stablePick.manifest?.version, '9.1.0');

      const betaPick = selectManifestForChannel(manifestPayload, 'beta');
      assert.equal(betaPick.manifest?.version, '9.2.0-beta.1');
    });

    // 4. URL / SSRF protection
    await record('Source URL validation enforces HTTPS and blocks private/metadata IPs when local mode is off', () => {
      assert.equal(
        validateTrustedSourceUrl('http://releases.narin-atelier.ir/manifest.json', {
          trustedHosts: ['releases.narin-atelier.ir'],
          allowLocalManifest: false,
        }).valid,
        false,
      );
      assert.equal(
        validateTrustedSourceUrl('https://169.254.169.254/latest/meta-data', {
          trustedHosts: [],
          allowLocalManifest: true,
        }).valid,
        false,
      );
      assert.equal(
        validateTrustedSourceUrl('https://127.0.0.1/manifest.json', {
          trustedHosts: [],
          allowLocalManifest: false,
        }).valid,
        false,
      );
      assert.equal(
        validateTrustedSourceUrl('https://releases.narin-atelier.ir/manifest.json', {
          trustedHosts: ['releases.narin-atelier.ir'],
          allowLocalManifest: false,
        }).valid,
        true,
      );
    });

    // 5. Path traversal blocking in tar extraction
    await record('Safe tar extraction blocks path traversal entries before extracting', async () => {
      const traversalTar = path.join(workRoot, 'traversal.tar.gz');
      const evilSrc = fs.mkdtempSync(path.join(workRoot, 'evil-tar-'));
      fs.writeFileSync(path.join(evilSrc, 'pwned.txt'), 'nope');
      // Build archive containing ../pwned.txt via python3/tar transform
      execFileSync('tar', [
        '-czf',
        traversalTar,
        '--transform',
        's|^|../|',
        '-C',
        evilSrc,
        'pwned.txt',
      ]);

      await assert.rejects(
        () => extractTarSafely(traversalTar, path.join(workRoot, 'extract-trap')),
        /Path Traversal|خارج از/,
      );
    });

    // 6. Drizzle 0001 migration SQL check
    await record('Drizzle 0001 SQL migration defines system_updates table', () => {
      const sqlFile = path.resolve(process.cwd(), 'drizzle/0001_little_ares.sql');
      assert.equal(fs.existsSync(sqlFile), true);
      const sqlContent = fs.readFileSync(sqlFile, 'utf-8');
      assert.match(sqlContent, /CREATE TABLE "system_updates"/);
    });

    // 7. Update state transitions validation
    await record('Update state machine enforces valid progression and blocks invalid jumps', () => {
      assert.equal(isUpdateTransitionAllowed('idle', 'checking'), true);
      assert.equal(isUpdateTransitionAllowed('idle', 'completed'), false);
      assert.equal(isUpdateTransitionAllowed('downloading', 'verifying'), true);
      assert.equal(isUpdateTransitionAllowed('verifying_health', 'rolled_back'), true);
    });

    // Configurable hooks for Express app E2E tests
    let failMigrationHook = false;
    let failHealthHook = false;
    let installDelayMs = 0;

    const testHooks: UpdateExecutionHooks = {
      installDependenciesAndBuild: async (releaseDir, sDir) => {
        if (installDelayMs > 0) await new Promise((r) => setTimeout(r, installDelayMs));
        // Link shared env/data/uploads just like default hook without spawning npm install in /tmp
        fs.symlinkSync(path.join(sDir, 'data'), path.join(releaseDir, 'data'));
        fs.symlinkSync(path.join(sDir, 'uploads'), path.join(releaseDir, 'uploads'));
        fs.symlinkSync(path.join(sDir, '.env'), path.join(releaseDir, '.env'));
      },
      runDatabaseMigrations: async () => {
        if (failMigrationHook) throw new Error('Simulated Drizzle migration conflict');
      },
      restartService: async () => {
        // No systemd inside container; verified via hook invocation
      },
      verifyHealth: async () => {
        if (failHealthHook) return { ok: false, detail: 'Simulated post-update HTTP 500 health check failure' };
        return { ok: true, detail: 'HTTP /api/health, storefront, and session checks passed' };
      },
    };

    const { app, updater } = await createApp({ updaterHooks: testHooks });
    appServer = http.createServer(app);
    await new Promise<void>((resolve) => appServer!.listen(0, '127.0.0.1', resolve));
    const appAddr = appServer.address();
    assert.ok(appAddr && typeof appAddr === 'object');
    const appBase = `http://127.0.0.1:${appAddr.port}`;

    // 8. Unauthorized user rejection + Admin bootstrap
    const customerJar = new CookieJar();
    const adminJar = new CookieJar();

    await record('Unauthorized and non-admin requests to system update endpoints are rejected', async () => {
      const unauth = await apiReq(appBase, null, 'GET', '/api/admin/system/updates');
      assert.equal(unauth.status, 403);

      await apiReq(appBase, customerJar, 'POST', '/api/auth/register', {
        fullName: 'مشتری تست',
        mobile: '09121112233',
        password: 'password123',
      });
      const custPost = await apiReq(appBase, customerJar, 'POST', '/api/admin/system/updates/check');
      assert.equal(custPost.status, 403);

      const boot = await apiReq(appBase, adminJar, 'POST', '/api/admin/bootstrap', {
        fullName: 'مدیر به‌روزرسانی',
        mobile: '09120000000',
        password: 'AdminPass!2026',
      });
      assert.equal(boot.status, 201);
    });

    // Seed an existing customer order so we verify zero DB record loss during updates/rollbacks
    await withTransaction((db) => {
      db.orders.unshift({
        id: 'ord-persist-1',
        orderNumber: 'NRN-1405-7777',
        userId: null,
        customerName: 'مشتری وفادار',
        customerMobile: '09129998877',
        customerEmail: '',
        shippingAddress: {
          title: 'منزل',
          recipientName: 'مشتری وفادار',
          mobile: '09129998877',
          province: 'تهران',
          city: 'تهران',
          streetAddress: 'جردن',
          postalCode: '1965811111',
        },
        items: [],
        shippingMethodId: 'ship-tehran',
        shippingMethodTitle: 'پیک ویژه',
        carrierName: 'نارین',
        shippingCostToman: 0,
        discreetPackaging: true,
        neutralSenderLabel: true,
        giftNote: '',
        subtotalToman: 2500000,
        discountToman: 0,
        couponCode: null,
        totalToman: 2500000,
        paymentMethod: 'cod',
        paymentStatus: 'cod_pending',
        status: 'processing',
        trackingCode: null,
        statusHistory: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    });

    // 9. Failed download (404) & Corrupted SHA-256 rejection
    await record('Failed download and corrupted SHA-256 package are rejected and deleted', async () => {
      manifestPayload = {
        ...validStableManifest,
        downloadUrl: `${feedBase}/missing-release.tar.gz`,
      };
      const chk1 = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/check', { channel: 'stable' });
      assert.equal(chk1.status, 200);
      const dl404 = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/download');
      assert.equal(dl404.status, 400);

      // Corrupted checksum mismatch
      manifestPayload = {
        ...validStableManifest,
        downloadUrl: `${feedBase}/narin-corrupted.tar.gz`,
      };
      const chk2 = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/check', { channel: 'stable' });
      assert.equal(chk2.status, 200);
      const dlBadHash = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/download');
      assert.equal(dlBadHash.status, 400);
      assert.equal((dlBadHash.json.error as string).includes('SHA-256'), true);
      assert.equal(updater.getRuntimeState().downloadedChecksumVerified, false);
    });

    // 10. Successful update check -> download -> verify -> backup -> install -> history -> persistent preservation
    await record('Successful update creates backup, switches current symlink, records history, and preserves data', async () => {
      manifestPayload = { releases: [validStableManifest, validBetaManifest] };
      const chk = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/check', { channel: 'stable' });
      assert.equal(chk.status, 200);
      assert.equal((chk.json.state as { updateAvailable: boolean }).updateAvailable, true);

      const dl = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/download');
      assert.equal(dl.status, 200);
      assert.equal((dl.json.result as { sha256Verified: boolean }).sha256Verified, true);

      const inst = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/install');
      assert.equal(inst.status, 200);
      const rec = inst.json.record as { status: string; targetVersion: string; backupPath: string; checksumVerified: boolean };
      assert.equal(rec.status, 'completed');
      assert.equal(rec.targetVersion, '9.1.0');
      assert.equal(rec.checksumVerified, true);
      assert.equal(fs.existsSync(path.join(rec.backupPath, 'env.backup')), true);
      assert.equal(fs.existsSync(path.join(rec.backupPath, 'store.json')), true);

      // Verify current symlink points to 9.1.0 and persistent uploads/env/orders survived untouched
      assert.equal(fs.readlinkSync(currentLink), path.join(releasesDir, '9.1.0'));
      assert.equal(fs.readFileSync(path.join(sharedDir, 'uploads', 'silk-photo.txt'), 'utf-8'), 'PRESERVED_UPLOAD_ASSET');
      assert.equal(loadStore().orders.some((o) => o.id === 'ord-persist-1'), true);

      // Verify persisted in history endpoint
      const ov = await apiReq(appBase, adminJar, 'GET', '/api/admin/system/updates');
      assert.equal(ov.status, 200);
      assert.equal((ov.json.history as unknown[]).length >= 1, true);
    });

    // 11. Failed migration handling
    await record('Failed migration aborts before switching active release and preserves working current symlink', async () => {
      // Point current back to 1.1.0 to simulate upgrading from 1.1.0 -> 1.2.0 with failing migration
      fs.unlinkSync(currentLink);
      fs.symlinkSync(prevReleaseDir, currentLink);
      failMigrationHook = true;

      await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/check', { channel: 'stable' });
      await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/download');
      const inst = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/install');
      assert.equal(inst.status, 500);
      assert.equal((inst.json.record as { status: string }).status, 'failed');
      assert.equal(fs.readlinkSync(currentLink), prevReleaseDir, 'Current symlink must remain on 1.1.0 when migration fails');
      failMigrationHook = false;
    });

    // 12. Health check failure triggers automatic rollback
    await record('Health check failure triggers automatic rollback to previous working release', async () => {
      failHealthHook = true;
      await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/check', { channel: 'stable' });
      await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/download');
      const inst = await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/install');
      assert.equal(inst.status, 500);
      const rec = inst.json.record as { status: string; healthCheckResult: string };
      assert.equal(rec.status, 'rolled_back');
      assert.match(rec.healthCheckResult, /^failed:/);
      assert.equal(fs.readlinkSync(currentLink), prevReleaseDir, 'Current symlink must roll back to 1.1.0');
      assert.equal(loadStore().orders.some((o) => o.id === 'ord-persist-1'), true);
      failHealthHook = false;
    });

    // 13. Concurrent update lock prevents parallel installs (409)
    await record('Concurrent update execution requests are rejected with 409 conflict', async () => {
      installDelayMs = 150;
      await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/check', { channel: 'stable' });
      await apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/download');

      const [r1, r2] = await Promise.all([
        apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/install'),
        new Promise<Awaited<ReturnType<typeof apiReq>>>((resolve) =>
          setTimeout(() => resolve(apiReq(appBase, adminJar, 'POST', '/api/admin/system/updates/install')), 20),
        ),
      ]);
      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 409]);
      installDelayMs = 0;
    });

    console.log('\n--- UPDATER TEST SUMMARY ---');
    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    console.log(`Passed: ${passed}, Failed: ${failed}`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (appServer) await new Promise<void>((r) => appServer!.close(() => r()));
    if (feedServer) await new Promise<void>((r) => feedServer!.close(() => r()));
    await closePool();
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
