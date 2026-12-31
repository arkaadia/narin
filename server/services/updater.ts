import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  InstalledVersionInfo,
  ReleaseChannel,
  ReleaseManifest,
  SystemUpdateRecord,
  UpdateStatus,
} from '../../src/types/ecommerce.ts';
import { checkPostgresHealth } from '../db/pool.ts';
import { compareSemver, getInstalledVersionInfo, isValidSemver, isVersionCompatible } from './version.ts';

const execFileAsync = promisify(execFile);

export interface UpdaterConfig {
  manifestUrl: string;
  channel: ReleaseChannel;
  trustedHosts: string[];
  allowLocalManifest: boolean;
  installRoot: string;
  releasesDir: string;
  sharedDir: string;
  backupsDir: string;
  stagingDir: string;
  currentLink: string;
  serviceName: string;
  minFreeDiskMb: number;
  helperScriptPath: string;
}

export interface UpdaterRuntimeState {
  status: UpdateStatus;
  channel: ReleaseChannel;
  lastCheckedAt: string | null;
  latestManifest: ReleaseManifest | null;
  updateAvailable: boolean;
  compatibilityOk: boolean;
  compatibilityReason: string | null;
  downloadedReleaseId: string | null;
  downloadedPackagePath: string | null;
  downloadedChecksumVerified: boolean;
  activeUpdateId: string | null;
  progressPercent: number;
  statusMessage: string;
  lastError: string | null;
}

export interface UpdaterPersistence {
  isPostgres: () => boolean;
  saveUpdateRecord: (rec: SystemUpdateRecord) => Promise<void>;
  listUpdateRecords: () => Promise<SystemUpdateRecord[]>;
  writeAuditLog: (actorId: string, actorLabel: string, action: string, entityId: string, details: string) => Promise<void>;
  getLocalHealthCheckUrl?: () => string;
}

export interface UpdateExecutionHooks {
  installDependenciesAndBuild?: (releaseDir: string, sharedDir: string) => Promise<void>;
  runDatabaseMigrations?: (releaseDir: string) => Promise<void>;
  restartService?: (releaseDir: string) => Promise<void>;
  verifyHealth?: (releaseDir: string) => Promise<{ ok: boolean; detail: string }>;
  createDatabaseBackup?: (backupDir: string, usePostgres: boolean) => Promise<{ backupId: string; backupPath: string }>;
}

const VALID_TRANSITIONS: Record<UpdateStatus, UpdateStatus[]> = {
  idle: ['checking'],
  checking: ['idle', 'update_available', 'failed'],
  update_available: ['checking', 'downloading', 'preparing_backup', 'failed'],
  downloading: ['verifying', 'failed'],
  verifying: ['update_available', 'preparing_backup', 'failed'],
  preparing_backup: ['installing', 'failed'],
  installing: ['running_migrations', 'restarting_services', 'failed', 'rolled_back'],
  running_migrations: ['restarting_services', 'failed', 'rolled_back'],
  restarting_services: ['verifying_health', 'failed', 'rolled_back'],
  verifying_health: ['completed', 'failed', 'rolled_back'],
  completed: ['checking'],
  failed: ['checking', 'downloading', 'preparing_backup'],
  rolled_back: ['checking'],
};

export function isUpdateTransitionAllowed(from: UpdateStatus, to: UpdateStatus): boolean {
  if (from === to) return true;
  return (VALID_TRANSITIONS[from] || []).includes(to);
}

export function resolveUpdaterConfig(rootOverride?: string): UpdaterConfig {
  const cwd = path.resolve(rootOverride || process.cwd());
  const configuredRoot = process.env.NARIN_INSTALL_ROOT?.trim();
  const isVersionedLayout = configuredRoot
    ? fs.existsSync(path.join(configuredRoot, 'releases'))
    : path.basename(cwd) === 'current' && fs.existsSync(path.resolve(cwd, '..', 'releases'));

  const installRoot = configuredRoot
    ? path.resolve(configuredRoot)
    : isVersionedLayout
      ? path.resolve(cwd, '..')
      : cwd;

  const releasesDir = path.resolve(process.env.NARIN_RELEASES_DIR?.trim() || path.join(installRoot, 'releases'));
  const sharedDir = path.resolve(process.env.NARIN_SHARED_DIR?.trim() || path.join(installRoot, 'shared'));
  const backupsDir = path.resolve(
    process.env.NARIN_BACKUPS_DIR?.trim() || path.join(isVersionedLayout ? sharedDir : path.join(installRoot, 'data'), 'backups'),
  );
  const stagingDir = path.resolve(
    process.env.NARIN_UPDATES_TMP_DIR?.trim() || path.join(isVersionedLayout ? sharedDir : path.join(installRoot, 'data'), 'updates-staging'),
  );
  const currentLink = path.resolve(process.env.NARIN_CURRENT_LINK?.trim() || path.join(installRoot, 'current'));

  const manifestUrl = process.env.UPDATE_MANIFEST_URL?.trim() || '';
  const channel: ReleaseChannel = process.env.UPDATE_RELEASE_CHANNEL?.trim() === 'beta' ? 'beta' : 'stable';
  const trustedHosts = (process.env.UPDATE_TRUSTED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (manifestUrl) {
    try {
      const parsed = new URL(manifestUrl);
      if (parsed.hostname && !trustedHosts.includes(parsed.hostname.toLowerCase())) {
        trustedHosts.push(parsed.hostname.toLowerCase());
      }
    } catch {
      // Malformed URL handled at validation time
    }
  }

  const installedHelper = '/usr/local/sbin/narin-update-helper';
  const helperScriptPath = fs.existsSync(installedHelper)
    ? installedHelper
    : path.resolve(cwd, 'scripts/narin-update-helper.sh');

  return {
    manifestUrl,
    channel,
    trustedHosts,
    allowLocalManifest: process.env.UPDATE_ALLOW_LOCAL_MANIFEST === 'true',
    installRoot,
    releasesDir,
    sharedDir,
    backupsDir,
    stagingDir,
    currentLink,
    serviceName: process.env.NARIN_SERVICE_NAME?.trim() || 'narin',
    minFreeDiskMb: Math.max(16, Number(process.env.UPDATE_MIN_FREE_DISK_MB) || 256),
    helperScriptPath,
  };
}

function isPrivateOrLoopbackIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === 'localhost' || clean.endsWith('.local') || clean === '::1') return true;
  if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) return true;

  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    const [a, b] = parts;
    if (a === 127) return true; // Loopback
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 169 && b === 254) return true; // Link-local / Cloud metadata
    if (a === 0) return true;
  }
  return false;
}

export function validateTrustedSourceUrl(
  rawUrl: string,
  options: { trustedHosts: string[]; allowLocalManifest: boolean },
): { valid: boolean; url?: URL; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'آدرس منبع انتشار نامعتبر است.' };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'آدرس منبع انتشار نباید شامل نام کاربری یا رمز عبور باشد.' };
  }

  const host = parsed.hostname.toLowerCase();
  // Always block cloud link-local metadata endpoints
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    return { valid: false, reason: 'دسترسی به آدرس‌های متادیتای داخلی مسدود شده است.' };
  }

  if (options.allowLocalManifest) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, reason: 'تنها پروتکل‌های HTTPS یا HTTP محلی مجاز هستند.' };
    }
  } else {
    if (parsed.protocol !== 'https:') {
      return { valid: false, reason: 'در محیط عملیاتی، تنها منابع HTTPS معتبر مجاز هستند.' };
    }
    if (isPrivateOrLoopbackIp(host)) {
      return { valid: false, reason: 'آدرس‌های شبکه داخلی یا لوپ‌بک بدون مجوز صریح مسدود هستند.' };
    }
  }

  if (options.trustedHosts.length > 0 && !options.trustedHosts.includes(host)) {
    return { valid: false, reason: `دامنه «${host}» در فهرست میزبان‌های مورد اعتماد نیست.` };
  }

  return { valid: true, url: parsed };
}

export function validateReleaseManifest(raw: unknown): { valid: true; manifest: ReleaseManifest } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'ساختار مانیفست انتشار باید یک شیء JSON معتبر باشد.' };
  }
  const obj = raw as Record<string, unknown>;
  const appName = String(obj.appName || '').trim();
  const version = String(obj.version || '').trim();
  const releaseId = String(obj.releaseId || '').trim();
  const releaseDate = String(obj.releaseDate || '').trim();
  const channel = String(obj.channel || '').trim();
  const downloadUrl = String(obj.downloadUrl || '').trim();
  const sha256 = String(obj.sha256 || '').trim().toLowerCase();
  const releaseNotes = String(obj.releaseNotes || '').trim();
  const minCompatibleVersion = String(obj.minCompatibleVersion || '').trim();
  const requiredDbMigrationVersion = String(obj.requiredDbMigrationVersion || '').trim();

  if (appName !== 'Narin') {
    return { valid: false, error: 'فیلد appName در مانیفست با پلتفرم نارین هم‌خوانی ندارد.' };
  }
  if (!isValidSemver(version)) {
    return { valid: false, error: 'نسخه معنایی (SemVer) در مانیفست معتبر نیست.' };
  }
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(releaseId)) {
    return { valid: false, error: 'شناسه انتشار (releaseId) در مانیفست نامعتبر است.' };
  }
  if (!releaseDate || Number.isNaN(Date.parse(releaseDate))) {
    return { valid: false, error: 'تاریخ انتشار در مانیفست معتبر نیست.' };
  }
  if (channel !== 'stable' && channel !== 'beta') {
    return { valid: false, error: 'کانال انتشار باید stable یا beta باشد.' };
  }
  if (!downloadUrl) {
    return { valid: false, error: 'آدرس دانلود بسته در مانیفست موجود نیست.' };
  }
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    return { valid: false, error: 'امضای SHA-256 بسته در مانیفست نامعتبر است.' };
  }
  if (!releaseNotes) {
    return { valid: false, error: 'یادداشت انتشار (releaseNotes) در مانیفست خالی است.' };
  }
  if (!isValidSemver(minCompatibleVersion)) {
    return { valid: false, error: 'حداقل نسخه سازگار (minCompatibleVersion) معتبر نیست.' };
  }
  if (!requiredDbMigrationVersion) {
    return { valid: false, error: 'نسخه مایگریشن پایگاه‌داده (requiredDbMigrationVersion) نامشخص است.' };
  }
  if (
    typeof obj.mandatory !== 'boolean' ||
    typeof obj.backupRequired !== 'boolean' ||
    typeof obj.rollbackSupported !== 'boolean'
  ) {
    return { valid: false, error: 'فلگ‌های اجباری مانیفست (mandatory/backupRequired/rollbackSupported) نامعتبر هستند.' };
  }

  return {
    valid: true,
    manifest: {
      appName,
      version,
      releaseId,
      releaseDate,
      channel,
      downloadUrl,
      sha256,
      releaseNotes,
      minCompatibleVersion,
      requiredDbMigrationVersion,
      mandatory: obj.mandatory,
      backupRequired: obj.backupRequired,
      rollbackSupported: obj.rollbackSupported,
    },
  };
}

export function selectManifestForChannel(
  payload: unknown,
  channel: ReleaseChannel,
): { manifest: ReleaseManifest | null; error?: string } {
  const candidates: unknown[] = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { releases?: unknown[] }).releases)
      ? (payload as { releases: unknown[] }).releases
      : [payload];

  const validList: ReleaseManifest[] = [];
  for (const item of candidates) {
    const res = validateReleaseManifest(item);
    if (!res.valid) {
      if (candidates.length === 1) {
        return { manifest: null, error: res.error };
      }
      continue;
    }
    validList.push(res.manifest);
  }

  if (validList.length === 0) {
    return { manifest: null, error: 'هیچ مانیفست انتشار معتبری در خروجی منبع یافت نشد.' };
  }

  const allowedChannels: ReleaseChannel[] = channel === 'beta' ? ['stable', 'beta'] : ['stable'];
  const eligible = validList
    .filter((m) => allowedChannels.includes(m.channel))
    .sort((a, b) => compareSemver(b.version, a.version));

  return { manifest: eligible[0] || null };
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

export async function verifyFileSha256(filePath: string, expectedSha256: string): Promise<boolean> {
  const actual = await computeFileSha256(filePath);
  const expected = expectedSha256.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(expected) || actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

export async function extractTarSafely(archivePath: string, targetDir: string): Promise<void> {
  const resolvedTarget = path.resolve(targetDir);
  const { stdout: listOut } = await execFileAsync('tar', ['-tzf', archivePath], { maxBuffer: 8 * 1024 * 1024 });
  const entries = listOut
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    throw new Error('بسته به‌روزرسانی خالی است.');
  }

  for (const entry of entries) {
    if (entry.startsWith('/') || entry.includes('\\')) {
      throw new Error(`مسیر غیرمجاز در بسته شناسایی شد: ${entry}`);
    }
    const cleanSegments = entry.split('/').filter(Boolean);
    if (cleanSegments.some((seg) => seg === '..')) {
      throw new Error(`تلاش برای خروج از مسیر هدف (Path Traversal) در بسته شناسایی شد: ${entry}`);
    }
    const resolvedEntry = path.resolve(resolvedTarget, entry);
    if (resolvedEntry !== resolvedTarget && !resolvedEntry.startsWith(resolvedTarget + path.sep)) {
      throw new Error(`مسیر نامعتبر خارج از پوشه موقت: ${entry}`);
    }
  }

  // Inspect verbose listing to block symlink/device escapes
  const { stdout: verboseOut } = await execFileAsync('tar', ['-tvzf', archivePath], { maxBuffer: 8 * 1024 * 1024 });
  for (const line of verboseOut.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const typeChar = trimmed[0];
    if (typeChar === 'b' || typeChar === 'c' || typeChar === 'p') {
      throw new Error('فایل‌های دستگاه یا پایپ در بسته به‌روزرسانی مجاز نیستند.');
    }
    if (typeChar === 'l' || typeChar === 'h') {
      const arrowIdx = trimmed.indexOf(' -> ');
      if (arrowIdx !== -1) {
        const target = trimmed.slice(arrowIdx + 4).trim();
        if (target.startsWith('/') || target.split('/').includes('..')) {
          throw new Error(`پیوند نمادین غیرمجاز به خارج از دایرکتوری انتشار: ${target}`);
        }
      }
    }
  }

  fs.mkdirSync(resolvedTarget, { recursive: true });
  await execFileAsync('tar', ['-xzf', archivePath, '-C', resolvedTarget]);
}

function checkAvailableDiskSpaceMb(targetPath: string): number {
  const probe = fs.existsSync(targetPath) ? targetPath : path.dirname(targetPath);
  const stats = fs.statfsSync(probe);
  return Math.floor((Number(stats.bavail) * Number(stats.bsize)) / (1024 * 1024));
}

function copyDirectoryRecursive(src: string, dst: string) {
  fs.cpSync(src, dst, { recursive: true, force: true });
}

function resolveExtractedAppRoot(stagingExtractDir: string): string {
  const directPkg = path.join(stagingExtractDir, 'package.json');
  if (fs.existsSync(directPkg)) return stagingExtractDir;

  const entries = fs.readdirSync(stagingExtractDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  if (entries.length === 1) {
    const nested = path.join(stagingExtractDir, entries[0].name);
    if (fs.existsSync(path.join(nested, 'package.json'))) {
      return nested;
    }
  }
  throw new Error('فایل package.json در ریشه بسته استخراج‌شده یافت نشد.');
}

function ensureSharedRuntimeSymlinks(releaseDir: string, sharedDir: string) {
  fs.mkdirSync(sharedDir, { recursive: true });
  fs.mkdirSync(path.join(sharedDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(sharedDir, 'uploads'), { recursive: true });
  fs.mkdirSync(path.join(sharedDir, 'backups'), { recursive: true });
  fs.mkdirSync(path.join(sharedDir, 'logs'), { recursive: true });

  const linkTargets: Array<{ rel: string; sharedSub: string; isFile?: boolean }> = [
    { rel: 'data', sharedSub: 'data' },
    { rel: 'uploads', sharedSub: 'uploads' },
    { rel: '.env', sharedSub: '.env', isFile: true },
  ];

  for (const item of linkTargets) {
    const releaseTarget = path.join(releaseDir, item.rel);
    const sharedSource = path.join(sharedDir, item.sharedSub);
    if (item.isFile && !fs.existsSync(sharedSource)) {
      continue;
    }
    if (fs.existsSync(releaseTarget)) {
      const stat = fs.lstatSync(releaseTarget);
      if (stat.isSymbolicLink() || stat.isFile()) {
        fs.unlinkSync(releaseTarget);
      } else if (stat.isDirectory()) {
        fs.rmSync(releaseTarget, { recursive: true, force: true });
      }
    }
    fs.symlinkSync(sharedSource, releaseTarget);
  }
}

export function atomicSwitchSymlink(linkPath: string, targetDir: string) {
  const parent = path.dirname(linkPath);
  fs.mkdirSync(parent, { recursive: true });
  const tmpLink = path.join(parent, `.current-tmp-${Date.now()}-${process.pid}`);
  if (fs.existsSync(tmpLink)) {
    fs.unlinkSync(tmpLink);
  }
  fs.symlinkSync(targetDir, tmpLink);
  fs.renameSync(tmpLink, linkPath);
}

export class NarinUpdaterService {
  private state: UpdaterRuntimeState;
  private activeOperationLock = false;
  private readonly rootDir: string;
  private readonly persistence: UpdaterPersistence;
  private readonly hooks: UpdateExecutionHooks;

  constructor(persistence: UpdaterPersistence, options?: { rootDir?: string; hooks?: UpdateExecutionHooks }) {
    this.rootDir = path.resolve(options?.rootDir || process.cwd());
    this.persistence = persistence;
    this.hooks = options?.hooks || {};
    const cfg = resolveUpdaterConfig(this.rootDir);

    this.state = {
      status: 'idle',
      channel: cfg.channel,
      lastCheckedAt: null,
      latestManifest: null,
      updateAvailable: false,
      compatibilityOk: true,
      compatibilityReason: null,
      downloadedReleaseId: null,
      downloadedPackagePath: null,
      downloadedChecksumVerified: false,
      activeUpdateId: null,
      progressPercent: 0,
      statusMessage: 'آماده بررسی وضعیت به‌روزرسانی',
      lastError: null,
    };
  }

  getConfig(): UpdaterConfig {
    return resolveUpdaterConfig(this.rootDir);
  }

  getInstalledVersion(): InstalledVersionInfo {
    return getInstalledVersionInfo(this.rootDir);
  }

  getRuntimeState(): UpdaterRuntimeState {
    return { ...this.state };
  }

  setChannel(channel: ReleaseChannel): UpdaterRuntimeState {
    if (this.activeOperationLock) {
      throw new Error('UPDATE_IN_PROGRESS');
    }
    this.state.channel = channel;
    this.state.latestManifest = null;
    this.state.updateAvailable = false;
    this.state.downloadedReleaseId = null;
    this.state.downloadedPackagePath = null;
    this.state.downloadedChecksumVerified = false;
    this.state.status = 'idle';
    this.state.statusMessage = `کانال انتشار به «${channel === 'stable' ? 'پایدار (Stable)' : 'آزمایشی (Beta)'}» تغییر یافت.`;
    return this.getRuntimeState();
  }

  private transition(next: UpdateStatus, message: string, progressPercent: number) {
    if (!isUpdateTransitionAllowed(this.state.status, next)) {
      throw new Error(`Invalid update status transition: ${this.state.status} -> ${next}`);
    }
    this.state.status = next;
    this.state.statusMessage = message;
    this.state.progressPercent = progressPercent;
  }

  async getSystemOverview() {
    const installed = this.getInstalledVersion();
    const cfg = this.getConfig();
    const pgHealth = await checkPostgresHealth();
    const diskFreeMb = checkAvailableDiskSpaceMb(cfg.installRoot);
    const history = await this.persistence.listUpdateRecords();

    return {
      installedVersion: installed,
      state: this.getRuntimeState(),
      config: {
        channel: this.state.channel,
        manifestConfigured: Boolean(cfg.manifestUrl),
        manifestHost: cfg.manifestUrl ? new URL(cfg.manifestUrl).host : null,
        trustedHosts: cfg.trustedHosts,
        versionedLayoutDetected: fs.existsSync(cfg.releasesDir),
        serviceName: cfg.serviceName,
      },
      health: {
        databaseMode: this.persistence.isPostgres() ? 'postgresql_drizzle' : 'legacy_json_preview',
        postgresConnected: pgHealth.connected,
        diskFreeMb,
        minDiskRequiredMb: cfg.minFreeDiskMb,
        healthy: diskFreeMb >= cfg.minFreeDiskMb && (!pgHealth.configured || pgHealth.connected),
      },
      history,
    };
  }

  async checkForUpdates(requestedChannel?: ReleaseChannel): Promise<UpdaterRuntimeState> {
    if (this.activeOperationLock) {
      throw new Error('UPDATE_IN_PROGRESS');
    }
    this.activeOperationLock = true;
    try {
      const cfg = this.getConfig();
      const targetChannel = requestedChannel || this.state.channel;
      this.state.channel = targetChannel;
      this.state.lastError = null;
      this.transition('checking', 'در حال دریافت و اعتبارسنجی مانیفست انتشار...', 15);

      if (!cfg.manifestUrl) {
        this.transition('idle', 'آدرس منبع انتشار (UPDATE_MANIFEST_URL) پیکربندی نشده است.', 0);
        this.state.lastCheckedAt = new Date().toISOString();
        this.state.latestManifest = null;
        this.state.updateAvailable = false;
        return this.getRuntimeState();
      }

      const urlCheck = validateTrustedSourceUrl(cfg.manifestUrl, {
        trustedHosts: cfg.trustedHosts,
        allowLocalManifest: cfg.allowLocalManifest,
      });
      if (!urlCheck.valid || !urlCheck.url) {
        throw new Error(urlCheck.reason || 'آدرس منبع انتشار نامعتبر است.');
      }

      const resp = await fetch(urlCheck.url.toString(), {
        headers: { Accept: 'application/json', 'User-Agent': `Narin-Updater/${this.getInstalledVersion().version}` },
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) {
        throw new Error(`دریافت مانیفست ناموفق بود (کد HTTP ${resp.status}).`);
      }

      const rawJson = (await resp.json()) as unknown;
      const selected = selectManifestForChannel(rawJson, targetChannel);
      if (selected.error) {
        throw new Error(selected.error);
      }

      this.state.lastCheckedAt = new Date().toISOString();
      const manifest = selected.manifest;
      if (!manifest) {
        this.state.latestManifest = null;
        this.state.updateAvailable = false;
        this.state.compatibilityOk = true;
        this.state.compatibilityReason = null;
        this.transition('idle', 'در حال حاضر نسخه جدیدی برای کانال انتخاب‌شده موجود نیست.', 0);
        return this.getRuntimeState();
      }

      // Validate download URL early so untrusted URLs never look installable
      const pkgUrlCheck = validateTrustedSourceUrl(manifest.downloadUrl, {
        trustedHosts: cfg.trustedHosts,
        allowLocalManifest: cfg.allowLocalManifest,
      });
      if (!pkgUrlCheck.valid) {
        throw new Error(pkgUrlCheck.reason || 'آدرس بسته دانلودی در مانیفست معتبر نیست.');
      }

      const installed = this.getInstalledVersion();
      const newer = compareSemver(manifest.version, installed.version) > 0;
      const compatible = isVersionCompatible(installed.version, manifest.minCompatibleVersion);

      this.state.latestManifest = manifest;
      this.state.updateAvailable = newer;
      this.state.compatibilityOk = compatible;
      this.state.compatibilityReason = compatible
        ? null
        : `نیازمند حداقل نسخه ${manifest.minCompatibleVersion} هستید (نسخه فعلی: ${installed.version}).`;

      if (newer) {
        this.transition(
          'update_available',
          `نسخه جدید ${manifest.version} (${manifest.channel}) آماده بررسی و دانلود است.`,
          25,
        );
      } else {
        this.transition('idle', `سامانه به‌روز است (نسخه نصب‌شده: ${installed.version}).`, 100);
      }

      return this.getRuntimeState();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای نامشخص هنگام بررسی به‌روزرسانی';
      this.state.lastError = msg;
      this.state.status = 'failed';
      this.state.statusMessage = msg;
      this.state.progressPercent = 0;
      throw err;
    } finally {
      this.activeOperationLock = false;
    }
  }

  async downloadVerifiedPackage(actorId: string, actorLabel: string): Promise<{ releaseId: string; version: string; sha256Verified: boolean }> {
    if (this.activeOperationLock) {
      throw new Error('UPDATE_IN_PROGRESS');
    }
    this.activeOperationLock = true;
    try {
      if (!this.state.latestManifest || !this.state.updateAvailable) {
        throw new Error('ابتدا بررسی به‌روزرسانی را انجام دهید تا نسخه جدید شناسایی شود.');
      }
      if (!this.state.compatibilityOk) {
        throw new Error(this.state.compatibilityReason || 'نسخه فعلی با بسته جدید سازگار نیست.');
      }

      const manifest = this.state.latestManifest;
      const cfg = this.getConfig();
      const urlCheck = validateTrustedSourceUrl(manifest.downloadUrl, {
        trustedHosts: cfg.trustedHosts,
        allowLocalManifest: cfg.allowLocalManifest,
      });
      if (!urlCheck.valid || !urlCheck.url) {
        throw new Error(urlCheck.reason || 'آدرس دانلود نامعتبر است.');
      }

      this.state.lastError = null;
      this.transition('downloading', `در حال دانلود بسته نسخه ${manifest.version}...`, 40);

      fs.mkdirSync(cfg.stagingDir, { recursive: true });
      const pkgFileName = `narin-${manifest.version}-${manifest.releaseId}.tar.gz`;
      const destPath = path.join(cfg.stagingDir, pkgFileName);

      const resp = await fetch(urlCheck.url.toString(), {
        headers: { 'User-Agent': `Narin-Updater/${this.getInstalledVersion().version}` },
        signal: AbortSignal.timeout(60000),
      });
      if (!resp.ok) {
        throw new Error(`دانلود بسته با خطا مواجه شد (کد HTTP ${resp.status}).`);
      }

      const buffer = Buffer.from(await resp.arrayBuffer());
      fs.writeFileSync(destPath, buffer);

      this.transition('verifying', 'در حال راستی‌آزمایی امضای SHA-256 بسته...', 60);
      const verified = await verifyFileSha256(destPath, manifest.sha256);
      if (!verified) {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
        this.state.downloadedReleaseId = null;
        this.state.downloadedPackagePath = null;
        this.state.downloadedChecksumVerified = false;
        throw new Error('بررسی امضای SHA-256 ناموفق بود؛ فایل دانلودی مخدوش یا نامعتبر است و حذف شد.');
      }

      this.state.downloadedReleaseId = manifest.releaseId;
      this.state.downloadedPackagePath = destPath;
      this.state.downloadedChecksumVerified = true;
      this.transition('update_available', `بسته نسخه ${manifest.version} دانلود و امضای SHA-256 تأیید شد.`, 65);

      await this.persistence.writeAuditLog(
        actorId,
        actorLabel,
        'SYSTEM_UPDATE_DOWNLOADED',
        manifest.releaseId,
        `دانلود و تأیید امضای SHA-256 نسخه ${manifest.version}`,
      );

      return { releaseId: manifest.releaseId, version: manifest.version, sha256Verified: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطا در دانلود یا تأیید بسته به‌روزرسانی';
      this.state.lastError = msg;
      this.state.status = 'failed';
      this.state.statusMessage = msg;
      this.state.progressPercent = 0;
      throw err;
    } finally {
      this.activeOperationLock = false;
    }
  }

  private async defaultCreateBackup(backupDir: string, usePostgres: boolean): Promise<{ backupId: string; backupPath: string }> {
    fs.mkdirSync(backupDir, { recursive: true });
    const cfg = this.getConfig();
    const envCandidate = fs.existsSync(path.join(cfg.sharedDir, '.env'))
      ? path.join(cfg.sharedDir, '.env')
      : path.join(this.rootDir, '.env');
    if (fs.existsSync(envCandidate)) {
      fs.copyFileSync(envCandidate, path.join(backupDir, 'env.backup'));
      fs.chmodSync(path.join(backupDir, 'env.backup'), 0o600);
    }

    const verPath = path.join(this.rootDir, 'version.json');
    if (fs.existsSync(verPath)) {
      fs.copyFileSync(verPath, path.join(backupDir, 'version.json'));
    }

    if (usePostgres) {
      const dumpFile = path.join(backupDir, 'database.dump');
      const dbUrl = process.env.DATABASE_URL?.trim();
      if (!dbUrl) {
        throw new Error('متغیر DATABASE_URL برای تهیه نسخه پشتیبان پایگاه‌داده تنظیم نشده است.');
      }
      await execFileAsync('pg_dump', [dbUrl, '--format=custom', '--no-owner', '--no-privileges', '-f', dumpFile]);
    } else {
      const storePath = process.env.NARIN_STORE_PATH
        ? path.resolve(process.env.NARIN_STORE_PATH)
        : path.join(this.rootDir, 'data/store.json');
      if (fs.existsSync(storePath)) {
        fs.copyFileSync(storePath, path.join(backupDir, 'store.json'));
      }
    }

    return {
      backupId: path.basename(backupDir),
      backupPath: backupDir,
    };
  }

  private async defaultInstallDepsAndBuild(releaseDir: string, sharedDir: string): Promise<void> {
    ensureSharedRuntimeSymlinks(releaseDir, sharedDir);
    const buildEnv: NodeJS.ProcessEnv = { ...process.env };
    delete buildEnv.NODE_ENV;

    const hasLock = fs.existsSync(path.join(releaseDir, 'package-lock.json'));
    if (hasLock) {
      await execFileAsync('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], {
        cwd: releaseDir,
        env: buildEnv,
        maxBuffer: 16 * 1024 * 1024,
      });
    } else if (fs.existsSync(path.join(releaseDir, 'bun.lock'))) {
      try {
        await execFileAsync('bun', ['install', '--frozen-lockfile'], {
          cwd: releaseDir,
          env: buildEnv,
          maxBuffer: 16 * 1024 * 1024,
        });
      } catch {
        await execFileAsync('npm', ['install', '--include=dev', '--no-audit', '--no-fund'], {
          cwd: releaseDir,
          env: buildEnv,
          maxBuffer: 16 * 1024 * 1024,
        });
      }
    } else {
      await execFileAsync('npm', ['install', '--include=dev', '--no-audit', '--no-fund'], {
        cwd: releaseDir,
        env: buildEnv,
        maxBuffer: 16 * 1024 * 1024,
      });
    }

    const tsxBin = path.join(releaseDir, 'node_modules', '.bin', 'tsx');
    if (!fs.existsSync(tsxBin)) {
      throw new Error('باینری اجرایی tsx پس از نصب وابستگی‌ها یافت نشد.');
    }

    await execFileAsync('npm', ['run', 'build'], {
      cwd: releaseDir,
      env: buildEnv,
      maxBuffer: 16 * 1024 * 1024,
    });

    if (!fs.existsSync(path.join(releaseDir, 'dist', 'index.html'))) {
      throw new Error('خروجی ساخت فرانت‌اند (dist/index.html) پس از npm run build ایجاد نشد.');
    }
  }

  private async defaultRunMigrations(releaseDir: string): Promise<void> {
    if (!this.persistence.isPostgres()) {
      return;
    }
    await execFileAsync('npm', ['run', 'db:migrate'], { cwd: releaseDir, maxBuffer: 8 * 1024 * 1024 });
  }

  private async defaultRestartService(_releaseDir: string): Promise<void> {
    const cfg = this.getConfig();
    if (!fs.existsSync(cfg.helperScriptPath)) {
      throw new Error('اسکریپت کمکی راه‌اندازی مجدد سرویس یافت نشد.');
    }
    await execFileAsync('sudo', ['-n', cfg.helperScriptPath, 'restart']);
  }

  private async defaultVerifyHealth(_releaseDir: string): Promise<{ ok: boolean; detail: string }> {
    const baseUrl = this.persistence.getLocalHealthCheckUrl?.() || `http://127.0.0.1:${Number(process.env.PORT) || 3000}`;
    const healthResp = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(8000) });
    if (!healthResp.ok) {
      return { ok: false, detail: `بررسی سلامت HTTP ${healthResp.status} برگرداند.` };
    }
    let healthJson: { postgresConnected?: boolean; mode?: string; postgresError?: string | null } = {};
    try {
      healthJson = (await healthResp.json()) as typeof healthJson;
    } catch {
      return { ok: false, detail: 'پاسخ مسیر /api/health JSON معتبر نیست.' };
    }
    if (this.persistence.isPostgres()) {
      if (healthJson.postgresConnected !== true || healthJson.mode !== 'postgresql_drizzle') {
        return {
          ok: false,
          detail: `اتصال PostgreSQL در بررسی سلامت تأیید نشد (mode=${String(healthJson.mode)}, connected=${String(healthJson.postgresConnected)}, error=${String(healthJson.postgresError || '')}).`,
        };
      }
    }
    const homeResp = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(8000) });
    if (!homeResp.ok) {
      return { ok: false, detail: `صفحه اصلی فروشگاه وضعیت ${homeResp.status} برگرداند.` };
    }
    const sessionResp = await fetch(`${baseUrl}/api/auth/session`, { signal: AbortSignal.timeout(8000) });
    if (!sessionResp.ok) {
      return { ok: false, detail: `مسیر احراز هویت وضعیت ${sessionResp.status} برگرداند.` };
    }
    return { ok: true, detail: 'تمام بررسی‌های سلامت سرویس، رابط کاربری، احراز هویت و پایگاه‌داده موفق بود.' };
  }

  async installDownloadedUpdate(actorId: string, actorLabel: string): Promise<SystemUpdateRecord> {
    if (this.activeOperationLock) {
      throw new Error('UPDATE_IN_PROGRESS');
    }
    this.activeOperationLock = true;

    const cfg = this.getConfig();
    const installed = this.getInstalledVersion();
    const manifest = this.state.latestManifest;
    if (!manifest || !this.state.updateAvailable) {
      this.activeOperationLock = false;
      throw new Error('نسخه جدیدی برای نصب انتخاب نشده است.');
    }
    if (!this.state.compatibilityOk) {
      this.activeOperationLock = false;
      throw new Error(this.state.compatibilityReason || 'نسخه فعلی با این بسته سازگار نیست.');
    }
    if (!this.state.downloadedPackagePath || this.state.downloadedReleaseId !== manifest.releaseId || !this.state.downloadedChecksumVerified) {
      this.activeOperationLock = false;
      throw new Error('ابتدا بسته به‌روزرسانی را دانلود و امضای آن را تأیید کنید.');
    }

    const updateId = `upd-${crypto.randomUUID().slice(0, 8)}`;
    const logs: string[] = [];
    const pushLog = (msg: string) => {
      logs.push(`[${new Date().toISOString()}] ${msg}`);
    };

    const record: SystemUpdateRecord = {
      id: updateId,
      previousVersion: installed.version,
      targetVersion: manifest.version,
      releaseId: manifest.releaseId,
      channel: manifest.channel,
      status: 'preparing_backup',
      initiatedById: actorId,
      initiatedByLabel: actorLabel,
      checksumVerified: false,
      backupId: null,
      backupPath: null,
      migrationResult: 'pending',
      healthCheckResult: 'pending',
      errorDetails: null,
      logs,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };

    this.state.activeUpdateId = updateId;
    this.state.lastError = null;

    let previousSymlinkTarget: string | null = null;
    if (fs.existsSync(cfg.currentLink) && fs.lstatSync(cfg.currentLink).isSymbolicLink()) {
      previousSymlinkTarget = fs.readlinkSync(cfg.currentLink);
    }
    const targetReleaseDir = path.join(cfg.releasesDir, manifest.version);
    const stagingExtractDir = path.join(cfg.stagingDir, `extract-${manifest.releaseId}-${Date.now()}`);
    let switchedSymlink = false;

    try {
      // Pre-flight checks: Disk & DB
      const freeMb = checkAvailableDiskSpaceMb(cfg.installRoot);
      if (freeMb < cfg.minFreeDiskMb) {
        throw new Error(`فضای دیسک کافی نیست (${freeMb} مگابایت موجود، حداقل ${cfg.minFreeDiskMb} مگابایت لازم است).`);
      }
      pushLog(`فضای دیسک بررسی شد: ${freeMb} MB آزاد.`);

      // Re-verify SHA-256 strictly before touching system state
      const checksumOk = await verifyFileSha256(this.state.downloadedPackagePath, manifest.sha256);
      if (!checksumOk) {
        throw new Error('تأیید مجدد امضای SHA-256 پیش از نصب ناموفق بود.');
      }
      record.checksumVerified = true;
      pushLog(`امضای SHA-256 بسته (${manifest.sha256.slice(0, 12)}...) تأیید شد.`);

      // Step: Backup
      this.transition('preparing_backup', 'در حال تهیه نسخه پشتیبان پیش از به‌روزرسانی...', 68);
      record.status = 'preparing_backup';
      await this.persistence.saveUpdateRecord({ ...record, logs: [...logs] });

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backupDir = path.join(cfg.backupsDir, `pre-update-${installed.version}-to-${manifest.version}-${stamp}`);
      const backupFn = this.hooks.createDatabaseBackup || ((dir, usePg) => this.defaultCreateBackup(dir, usePg));
      const backupRes = await backupFn(backupDir, this.persistence.isPostgres());
      record.backupId = backupRes.backupId;
      record.backupPath = backupRes.backupPath;
      pushLog(`نسخه پشتیبان در ${backupRes.backupId} ذخیره شد.`);

      // Step: Extract & stage release
      this.transition('installing', `در حال استخراج و آماده‌سازی نسخه ${manifest.version}...`, 76);
      record.status = 'installing';
      await this.persistence.saveUpdateRecord({ ...record, logs: [...logs] });

      await extractTarSafely(this.state.downloadedPackagePath, stagingExtractDir);
      const extractedRoot = resolveExtractedAppRoot(stagingExtractDir);

      fs.mkdirSync(cfg.releasesDir, { recursive: true });
      if (fs.existsSync(targetReleaseDir)) {
        fs.rmSync(targetReleaseDir, { recursive: true, force: true });
      }
      copyDirectoryRecursive(extractedRoot, targetReleaseDir);

      const installFn =
        this.hooks.installDependenciesAndBuild ||
        ((relDir, shDir) => this.defaultInstallDepsAndBuild(relDir, shDir));
      await installFn(targetReleaseDir, cfg.sharedDir);
      pushLog(`وابستگی‌ها نصب و فایل‌های تولیدی در ${targetReleaseDir} ساخته شدند.`);

      // Step: Migrations (runs before final completion and guards live data)
      this.transition('running_migrations', 'در حال اجرای مایگریشن‌های نسخه‌بندی‌شده Drizzle...', 84);
      record.status = 'running_migrations';
      await this.persistence.saveUpdateRecord({ ...record, logs: [...logs] });

      const migrateFn = this.hooks.runDatabaseMigrations || ((relDir) => this.defaultRunMigrations(relDir));
      await migrateFn(targetReleaseDir);
      record.migrationResult = this.persistence.isPostgres() ? 'applied' : 'skipped_preview_mode';
      pushLog(`وضعیت مایگریشن پایگاه‌داده: ${record.migrationResult}.`);

      // Switch active release symlink atomically
      atomicSwitchSymlink(cfg.currentLink, targetReleaseDir);
      switchedSymlink = true;
      pushLog(`لینک فعال current به نسخه ${manifest.version} تغییر یافت.`);

      // Step: Restart service
      this.transition('restarting_services', 'در حال راه‌اندازی مجدد سرویس نارین...', 90);
      record.status = 'restarting_services';
      await this.persistence.saveUpdateRecord({ ...record, logs: [...logs] });

      const restartFn = this.hooks.restartService || ((relDir) => this.defaultRestartService(relDir));
      await restartFn(targetReleaseDir);
      pushLog('سرویس با موفقیت مجدداً راه‌اندازی شد.');

      // Step: Verify post-update health
      this.transition('verifying_health', 'در حال بررسی سلامت سرویس، پایگاه‌داده و مسیرهای کلیدی...', 95);
      record.status = 'verifying_health';
      await this.persistence.saveUpdateRecord({ ...record, logs: [...logs] });

      const healthFn = this.hooks.verifyHealth || ((relDir) => this.defaultVerifyHealth(relDir));
      const health = await healthFn(targetReleaseDir);
      if (!health.ok) {
        record.healthCheckResult = `failed: ${health.detail}`;
        throw new Error(`بررسی سلامت پس از به‌روزرسانی ناموفق بود: ${health.detail}`);
      }
      record.healthCheckResult = `passed: ${health.detail}`;
      pushLog(health.detail);

      // Mark Completed ONLY after every check succeeds
      this.transition('completed', `به‌روزرسانی به نسخه ${manifest.version} با موفقیت کامل انجام شد.`, 100);
      record.status = 'completed';
      record.finishedAt = new Date().toISOString();
      this.state.updateAvailable = false;
      await this.persistence.saveUpdateRecord({ ...record, logs: [...logs] });
      await this.persistence.writeAuditLog(
        actorId,
        actorLabel,
        'SYSTEM_UPDATE_COMPLETED',
        manifest.releaseId,
        `ارتقای موفق از ${installed.version} به ${manifest.version}`,
      );

      return record;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'خطای غیرمنتظره هنگام نصب به‌روزرسانی';
      record.errorDetails = msg;
      pushLog(`خطا: ${msg}`);

      // Perform safe rollback if release switch or migration occurred and rollback target exists
      if (switchedSymlink && previousSymlinkTarget && fs.existsSync(previousSymlinkTarget)) {
        try {
          atomicSwitchSymlink(cfg.currentLink, previousSymlinkTarget);
          pushLog(`بازگشت اضطراری (Rollback) لینک current به نسخه قبلی (${previousSymlinkTarget}) انجام شد.`);
          const restartFn = this.hooks.restartService || ((relDir) => this.defaultRestartService(relDir));
          await restartFn(previousSymlinkTarget);
          pushLog('سرویس نسخه قبلی مجدداً راه‌اندازی شد (داده‌های مشتریان و سفارش‌ها دست‌نخورده باقی ماندند).');

          record.status = 'rolled_back';
          this.state.status = 'rolled_back';
          this.state.statusMessage = `به‌روزرسانی ناموفق بود و سیستم به نسخه قبلی بازگردانده شد: ${msg}`;
        } catch (rbErr) {
          const rbMsg = rbErr instanceof Error ? rbErr.message : String(rbErr);
          pushLog(`خطای بازگشت اضطراری: ${rbMsg}`);
          record.status = 'failed';
          this.state.status = 'failed';
          this.state.statusMessage = `نصب و بازگشت اضطراری ناموفق بود: ${msg}`;
        }
      } else {
        record.status = 'failed';
        this.state.status = 'failed';
        this.state.statusMessage = msg;
      }

      this.state.lastError = msg;
      this.state.progressPercent = 0;
      record.finishedAt = new Date().toISOString();
      await this.persistence.saveUpdateRecord({ ...record, logs: [...logs] });
      await this.persistence.writeAuditLog(
        actorId,
        actorLabel,
        record.status === 'rolled_back' ? 'SYSTEM_UPDATE_ROLLED_BACK' : 'SYSTEM_UPDATE_FAILED',
        manifest.releaseId,
        `${record.status}: ${msg}`,
      );

      return record;
    } finally {
      if (fs.existsSync(stagingExtractDir)) {
        fs.rmSync(stagingExtractDir, { recursive: true, force: true });
      }
      this.state.activeUpdateId = null;
      this.activeOperationLock = false;
    }
  }
}
