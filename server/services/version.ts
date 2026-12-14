import fs from 'node:fs';
import path from 'node:path';
import type { InstalledVersionInfo, ReleaseChannel, VersionMetadata } from '../../src/types/ecommerce.ts';

const DEFAULT_VERSION_METADATA: VersionMetadata = {
  appName: 'Narin',
  appNameFa: 'نارین',
  version: '1.3.1',
  releaseDate: '2026-12-14',
  releaseChannel: 'stable',
  minSupportedUpdateVersion: '1.0.0',
  releaseId: 'narin-1.3.1-20261214',
  dbSchemaVersion: '0003',
};

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const prerelease = match[4] ? match[4].split('.').filter(Boolean) : [];
  return { major, minor, patch, prerelease };
}

export function isValidSemver(raw: string): boolean {
  return parseSemver(raw) !== null;
}

/**
 * Compares two SemVer 2.0.0 version strings.
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new Error(`Invalid semantic version comparison: "${a}" vs "${b}"`);
  }

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  // Release without prerelease has higher precedence than one with prerelease
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    if (idA === idB) continue;

    const numA = /^\d+$/.test(idA) ? Number(idA) : null;
    const numB = /^\d+$/.test(idB) ? Number(idB) : null;
    if (numA !== null && numB !== null) {
      return numA < numB ? -1 : 1;
    }
    // Numeric identifiers always have lower precedence than non-numeric
    if (numA !== null && numB === null) return -1;
    if (numA === null && numB !== null) return 1;
    return idA < idB ? -1 : 1;
  }
  return 0;
}

export function isVersionCompatible(installedVersion: string, minCompatibleVersion: string): boolean {
  if (!isValidSemver(installedVersion) || !isValidSemver(minCompatibleVersion)) {
    return false;
  }
  return compareSemver(installedVersion, minCompatibleVersion) >= 0;
}

export function resolveVersionFilePath(rootDir = process.cwd()): string {
  return path.resolve(rootDir, 'version.json');
}

export function getInstalledVersionInfo(rootDir = process.cwd()): InstalledVersionInfo {
  const versionPath = resolveVersionFilePath(rootDir);
  let metadata: VersionMetadata = { ...DEFAULT_VERSION_METADATA };

  if (fs.existsSync(versionPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(versionPath, 'utf-8')) as Partial<VersionMetadata>;
      const channel: ReleaseChannel = raw.releaseChannel === 'beta' ? 'beta' : 'stable';
      metadata = {
        appName: String(raw.appName || DEFAULT_VERSION_METADATA.appName),
        appNameFa: String(raw.appNameFa || DEFAULT_VERSION_METADATA.appNameFa),
        version: isValidSemver(String(raw.version || ''))
          ? String(raw.version)
          : DEFAULT_VERSION_METADATA.version,
        releaseDate: String(raw.releaseDate || DEFAULT_VERSION_METADATA.releaseDate),
        releaseChannel: channel,
        minSupportedUpdateVersion: isValidSemver(String(raw.minSupportedUpdateVersion || ''))
          ? String(raw.minSupportedUpdateVersion)
          : DEFAULT_VERSION_METADATA.minSupportedUpdateVersion,
        releaseId: String(raw.releaseId || DEFAULT_VERSION_METADATA.releaseId),
        dbSchemaVersion: String(raw.dbSchemaVersion || DEFAULT_VERSION_METADATA.dbSchemaVersion),
      };
    } catch {
      // Fall back safely to default metadata if version.json is malformed
    }
  }

  let appliedMigrations = 0;
  const journalPath = path.resolve(rootDir, 'drizzle/meta/_journal.json');
  if (fs.existsSync(journalPath)) {
    try {
      const j = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as { entries?: unknown[] };
      if (Array.isArray(j.entries)) {
        appliedMigrations = j.entries.length;
      }
    } catch {
      // Ignore parse errors
    }
  }

  return {
    ...metadata,
    migrationCount: appliedMigrations,
    nodeVersion: process.version,
  };
}
