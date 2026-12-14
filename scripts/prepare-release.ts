import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ReleaseChannel, ReleaseManifest, VersionMetadata } from '../src/types/ecommerce.ts';
import { compareSemver, isValidSemver } from '../server/services/version.ts';

function parseArgs(argv: string[]) {
  const args: Record<string, string | boolean> = {};
  for (const raw of argv) {
    if (!raw.startsWith('--')) continue;
    const eq = raw.indexOf('=');
    if (eq === -1) {
      args[raw.slice(2)] = true;
    } else {
      args[raw.slice(2, eq)] = raw.slice(eq + 1);
    }
  }
  return args;
}

function runCmd(cmd: string, cmdArgs: string[], cwd: string) {
  execFileSync(cmd, cmdArgs, { cwd, stdio: 'inherit' });
}

function main() {
  const rootDir = process.cwd();
  const args = parseArgs(process.argv.slice(2));
  const targetVersion = String(args.version || '').trim();
  const channel: ReleaseChannel = args.channel === 'beta' ? 'beta' : 'stable';
  const baseUrl = String(args['base-url'] || 'https://releases.narin-atelier.ir').replace(/\/$/, '');
  const notes = String(args.notes || 'انتشار نگهداری و بهبود عملکرد پلتفرم نارین').trim();
  const skipTests = Boolean(args['skip-tests']);
  const allowDirty = Boolean(args['allow-dirty']);
  const dryRun = Boolean(args['dry-run']);

  // 1. Verify PROJECT_RULES.md exists
  const rulesPath = path.join(rootDir, 'PROJECT_RULES.md');
  if (!fs.existsSync(rulesPath)) {
    throw new Error('PROJECT_RULES.md is missing. Cannot prepare a compliant Narin release.');
  }

  // 2. Verify authoritative current version
  const versionJsonPath = path.join(rootDir, 'version.json');
  const pkgJsonPath = path.join(rootDir, 'package.json');
  const currentMeta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf-8')) as VersionMetadata;

  if (!targetVersion || !isValidSemver(targetVersion)) {
    throw new Error('Provide a valid SemVer --version=X.Y.Z argument.');
  }
  if (compareSemver(targetVersion, currentMeta.version) < 0) {
    throw new Error(`Target version ${targetVersion} cannot be older than current ${currentMeta.version}.`);
  }

  // 3. Check git working tree if git exists
  if (!allowDirty && fs.existsSync(path.join(rootDir, '.git'))) {
    const statusOut = execFileSync('git', ['status', '--porcelain'], { cwd: rootDir, encoding: 'utf-8' }).trim();
    if (statusOut.length > 0) {
      throw new Error('Working tree has uncommitted changes. Commit or stash before preparing a release (or pass --allow-dirty).');
    }
  }

  // 4. Determine latest Drizzle migration index
  const journalPath = path.join(rootDir, 'drizzle/meta/_journal.json');
  let dbSchemaVersion = currentMeta.dbSchemaVersion;
  if (fs.existsSync(journalPath)) {
    const j = JSON.parse(fs.readFileSync(journalPath, 'utf-8')) as { entries?: Array<{ idx?: number }> };
    if (Array.isArray(j.entries) && j.entries.length > 0) {
      const lastIdx = j.entries[j.entries.length - 1]?.idx ?? j.entries.length - 1;
      dbSchemaVersion = String(lastIdx).padStart(4, '0');
    }
  }

  // 5. Run verification gates
  if (!skipTests) {
    console.log('[release:prepare] Running TypeScript lint & production build...');
    runCmd('npm', ['run', 'lint'], rootDir);
    runCmd('npm', ['run', 'build'], rootDir);
    console.log('[release:prepare] Running automated test suites...');
    runCmd('npm', ['test'], rootDir);
    runCmd('npm', ['run', 'test:updates'], rootDir);
  }

  const today = new Date().toISOString().slice(0, 10);
  const releaseId = `narin-${targetVersion}-${today.replace(/-/g, '')}`;
  const updatedMeta: VersionMetadata = {
    ...currentMeta,
    version: targetVersion,
    releaseDate: today,
    releaseChannel: channel,
    releaseId,
    dbSchemaVersion,
  };

  if (dryRun) {
    console.log('[release:prepare] Dry run complete. Proposed metadata:', updatedMeta);
    return;
  }

  // 6. Update version.json, package.json, VERSION.md, and CHANGELOG.md
  fs.writeFileSync(versionJsonPath, `${JSON.stringify(updatedMeta, null, 2)}\n`, 'utf-8');

  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8')) as Record<string, unknown>;
  pkg.version = targetVersion;
  fs.writeFileSync(pkgJsonPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf-8');

  const versionMd = `# Narin Version & Release Metadata

- **Application**: ${updatedMeta.appName} (${updatedMeta.appNameFa})
- **Current Version**: \`${updatedMeta.version}\`
- **Release ID**: \`${updatedMeta.releaseId}\`
- **Release Date**: \`${updatedMeta.releaseDate}\`
- **Release Channel**: \`${updatedMeta.releaseChannel}\`
- **Minimum Supported Update Version**: \`${updatedMeta.minSupportedUpdateVersion}\`
- **Database Schema Version (Drizzle)**: \`${updatedMeta.dbSchemaVersion}\`

> Authoritative machine-readable version metadata lives in \`version.json\` and is synchronized with \`package.json\`, backend APIs, installer scripts, and \`CHANGELOG.md\`.
`;
  fs.writeFileSync(path.join(rootDir, 'VERSION.md'), versionMd, 'utf-8');

  const changelogPath = path.join(rootDir, 'CHANGELOG.md');
  const existingChangelog = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf-8')
    : '# Changelog\n\nAll notable changes to Narin are documented in this file.\n';

  if (!existingChangelog.includes(`## [${targetVersion}]`)) {
    const newEntry = `## [${targetVersion}] - ${today} (${channel})

### Release Metadata
- Release ID: \`${releaseId}\`
- Database Schema Version: \`${dbSchemaVersion}\`
- Minimum Compatible Version: \`${updatedMeta.minSupportedUpdateVersion}\`

### Added / Improvements
- ${notes}

### Known Limitations
- Review \`UPDATE.md\` before applying migrations on production hosts.

`;
    const marker = '\n## [';
    const idx = existingChangelog.indexOf(marker);
    const updatedChangelog =
      idx === -1
        ? `${existingChangelog.trimEnd()}\n\n${newEntry}`
        : `${existingChangelog.slice(0, idx)}\n\n${newEntry.trimEnd()}${existingChangelog.slice(idx)}`;
    fs.writeFileSync(changelogPath, updatedChangelog, 'utf-8');
  }

  // 7. Create tarball, SHA-256 checksum, and release manifest locally (no auto-publish)
  const outDir = path.join(rootDir, 'dist-releases');
  fs.mkdirSync(outDir, { recursive: true });
  const archiveName = `narin-${targetVersion}.tar.gz`;
  const archivePath = path.join(outDir, archiveName);

  runCmd(
    'tar',
    [
      '--exclude=./node_modules',
      '--exclude=./.git',
      '--exclude=./data',
      '--exclude=./uploads',
      '--exclude=./dist-releases',
      '--exclude=./.env*',
      '-czf',
      archivePath,
      '.',
    ],
    rootDir,
  );

  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex').toLowerCase();
  fs.writeFileSync(path.join(outDir, `${archiveName}.sha256`), `${sha256}  ${archiveName}\n`, 'utf-8');

  const manifest: ReleaseManifest = {
    appName: 'Narin',
    version: targetVersion,
    releaseId,
    releaseDate: today,
    channel,
    downloadUrl: `${baseUrl}/${archiveName}`,
    sha256,
    releaseNotes: notes,
    minCompatibleVersion: updatedMeta.minSupportedUpdateVersion,
    requiredDbMigrationVersion: dbSchemaVersion,
    mandatory: false,
    backupRequired: true,
    rollbackSupported: true,
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');

  console.log(`[release:prepare] Release package created locally (not published): ${archivePath}`);
  console.log(`[release:prepare] SHA-256: ${sha256}`);
  console.log(`[release:prepare] Manifest: ${path.join(outDir, 'manifest.json')}`);
}

main();
