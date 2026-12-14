import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FittingAssetKind } from '../../../../src/modules/virtual-fitting/types/index.ts';
import { assertSafeStorageKey } from '../validators/assetValidators.ts';

export function resolveBuiltin3dDir(rootDir = process.cwd()): string {
  return path.resolve(rootDir, 'storage/3d');
}

export function resolveUploads3dDir(rootDir = process.cwd()): string {
  if (process.env.NARIN_3D_UPLOADS_DIR?.trim()) {
    return path.resolve(process.env.NARIN_3D_UPLOADS_DIR.trim());
  }
  if (process.env.NARIN_SHARED_DIR?.trim()) {
    return path.resolve(process.env.NARIN_SHARED_DIR.trim(), 'uploads/3d');
  }
  return path.resolve(rootDir, 'uploads/3d');
}

export function saveUploaded3dBuffer(
  kind: FittingAssetKind,
  ext: string,
  buffer: Buffer,
): { storageKey: string; absolutePath: string } {
  const uploadsRoot = resolveUploads3dDir();
  const subFolder =
    kind === 'mannequin_glb'
      ? 'mannequins'
      : kind === 'garment_glb'
        ? 'garments'
        : 'textures';
  const targetDir = path.resolve(uploadsRoot, subFolder);
  fs.mkdirSync(targetDir, { recursive: true });

  const safeExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  const fileName = `${crypto.randomUUID()}${safeExt}`;
  const storageKey = `uploads/${subFolder}/${fileName}`;
  const absolutePath = resolve3dAssetAbsolutePath(storageKey);

  fs.writeFileSync(absolutePath, buffer, { mode: 0o644 });
  return { storageKey, absolutePath };
}

export function resolve3dAssetAbsolutePath(storageKey: string): string {
  const safeKey = assertSafeStorageKey(storageKey);
  if (safeKey.startsWith('builtin/')) {
    const rel = safeKey.slice('builtin/'.length);
    const root = resolveBuiltin3dDir();
    const resolved = path.resolve(root, rel);
    if (!resolved.startsWith(root + path.sep)) {
      throw new Error('PATH_TRAVERSAL_BLOCKED');
    }
    return resolved;
  }

  const rel = safeKey.slice('uploads/'.length);
  const root = resolveUploads3dDir();
  const resolved = path.resolve(root, rel);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error('PATH_TRAVERSAL_BLOCKED');
  }
  return resolved;
}

export function deleteUploaded3dFile(storageKey: string): void {
  const safeKey = assertSafeStorageKey(storageKey);
  // Never delete built-in seed files shipped with the application
  if (!safeKey.startsWith('uploads/')) return;
  const abs = resolve3dAssetAbsolutePath(safeKey);
  if (fs.existsSync(abs)) {
    fs.unlinkSync(abs);
  }
}
