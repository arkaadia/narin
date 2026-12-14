import crypto from 'node:crypto';
import path from 'node:path';
import type { FittingAssetKind } from '../../../../src/modules/virtual-fitting/types/index.ts';

export interface ValidatedGlbInfo {
  glbVersion: number;
  meshCount: number;
  triangleCount: number;
  morphTargets: string[];
  sha256: string;
}

export interface ValidatedTextureInfo {
  mimeType: string;
  ext: string;
  sha256: string;
}

const GLB_MAGIC = 0x46546c67; // 'glTF'
const JSON_CHUNK_TYPE = 0x4e4f534a; // 'JSON'
const BIN_CHUNK_TYPE = 0x004e4942; // 'BIN\0'

export function validateGlbBuffer(buffer: Buffer, maxSizeBytes: number): ValidatedGlbInfo {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) {
    throw new Error('فایل GLB معتبر نیست یا بیش از حد کوچک است.');
  }
  if (buffer.length > maxSizeBytes) {
    throw new Error(`حجم فایل GLB نباید بیشتر از ${Math.round(maxSizeBytes / (1024 * 1024))} مگابایت باشد.`);
  }

  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  const declaredLength = buffer.readUInt32LE(8);

  if (magic !== GLB_MAGIC) {
    throw new Error('هدر باینری glTF (magic) در فایل یافت نشد. فقط فایل استاندارد .glb مجاز است.');
  }
  if (version !== 2) {
    throw new Error(`نسخه glTF پشتیبانی‌نشده (${version}). تنها نسخه استاندارد glTF 2.0 پشتیبانی می‌شود.`);
  }
  if (declaredLength !== buffer.length) {
    throw new Error('ساختار طول فایل GLB آسیب‌دیده یا ناقص است.');
  }

  const chunk0Length = buffer.readUInt32LE(12);
  const chunk0Type = buffer.readUInt32LE(16);
  if (chunk0Type !== JSON_CHUNK_TYPE || chunk0Length <= 2 || 20 + chunk0Length > buffer.length) {
    throw new Error('بخش JSON استاندارد در ساختار فایل GLB یافت نشد.');
  }

  // Validate optional BIN chunk header alignment if present
  const chunk1Start = 20 + chunk0Length;
  if (chunk1Start < buffer.length) {
    if (chunk1Start + 8 > buffer.length) {
      throw new Error('هدر بخش باینری فایل GLB ناقص است.');
    }
    const chunk1Length = buffer.readUInt32LE(chunk1Start);
    const chunk1Type = buffer.readUInt32LE(chunk1Start + 4);
    if (chunk1Type !== BIN_CHUNK_TYPE || chunk1Start + 8 + chunk1Length > buffer.length) {
      throw new Error('اندازه بخش باینری فایل GLB با ساختار فایل همخوانی ندارد.');
    }
  }

  let gltfJson: Record<string, unknown>;
  try {
    const rawJson = buffer.subarray(20, 20 + chunk0Length).toString('utf-8').trim();
    gltfJson = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('ساختار متادیتای JSON داخل فایل GLB قابل خواندن نیست.');
  }

  const assetObj = gltfJson.asset as { version?: string } | undefined;
  if (!assetObj?.version || !String(assetObj.version).startsWith('2')) {
    throw new Error('فایل باید مطابق استاندارد glTF 2.0 ذخیره شده باشد.');
  }

  const meshes = Array.isArray(gltfJson.meshes)
    ? (gltfJson.meshes as Array<{
        primitives?: Array<{
          indices?: number;
          attributes?: Record<string, number>;
          targets?: unknown[];
        }>;
        extras?: { targetNames?: string[] };
      }>)
    : [];
  if (meshes.length === 0) {
    throw new Error('این فایل GLB هیچ مش هندسی (Mesh) قابل نمایشی ندارد.');
  }

  const accessors = Array.isArray(gltfJson.accessors)
    ? (gltfJson.accessors as Array<{ count?: number }>)
    : [];

  let triangleCount = 0;
  const morphTargetSet = new Set<string>();

  for (const m of meshes) {
    if (Array.isArray(m.extras?.targetNames)) {
      for (const name of m.extras.targetNames) {
        if (typeof name === 'string' && name.trim()) {
          morphTargetSet.add(name.trim());
        }
      }
    }
    const prims = Array.isArray(m.primitives) ? m.primitives : [];
    for (const prim of prims) {
      if (typeof prim.indices === 'number' && accessors[prim.indices]?.count) {
        triangleCount += Math.floor((accessors[prim.indices].count || 0) / 3);
      } else if (typeof prim.attributes?.POSITION === 'number' && accessors[prim.attributes.POSITION]?.count) {
        triangleCount += Math.floor((accessors[prim.attributes.POSITION].count || 0) / 3);
      }
      if (Array.isArray(prim.targets) && morphTargetSet.size === 0) {
        prim.targets.forEach((_, idx) => morphTargetSet.add(`Morph_${idx + 1}`));
      }
    }
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    glbVersion: version,
    meshCount: meshes.length,
    triangleCount,
    morphTargets: Array.from(morphTargetSet),
    sha256,
  };
}

export function validateTextureBuffer(
  buffer: Buffer,
  originalFilename: string,
  maxSizeBytes: number,
): ValidatedTextureInfo {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    throw new Error('فایل بافت (Texture) نامعتبر یا خالی است.');
  }
  if (buffer.length > maxSizeBytes) {
    throw new Error(`حجم فایل بافت نباید بیشتر از ${Math.round(maxSizeBytes / (1024 * 1024))} مگابایت باشد.`);
  }

  const ext = path.extname(originalFilename || '').toLowerCase();
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const isKtx2 =
    buffer[0] === 0xab &&
    buffer.subarray(1, 7).toString('ascii') === 'KTX 20';

  if (ext === '.png' && isPng) {
    return { mimeType: 'image/png', ext: '.png', sha256: crypto.createHash('sha256').update(buffer).digest('hex') };
  }
  if ((ext === '.jpg' || ext === '.jpeg') && isJpg) {
    return { mimeType: 'image/jpeg', ext: '.jpg', sha256: crypto.createHash('sha256').update(buffer).digest('hex') };
  }
  if (ext === '.webp' && isWebp) {
    return { mimeType: 'image/webp', ext: '.webp', sha256: crypto.createHash('sha256').update(buffer).digest('hex') };
  }
  if (ext === '.ktx2' && isKtx2) {
    return { mimeType: 'image/ktx2', ext: '.ktx2', sha256: crypto.createHash('sha256').update(buffer).digest('hex') };
  }

  throw new Error('فرمت یا امضای باینری فایل بافت معتبر نیست. فرمت‌های مجاز: PNG، JPG، WEBP یا KTX2.');
}

export function isGlbKind(kind: FittingAssetKind): boolean {
  return kind === 'mannequin_glb' || kind === 'garment_glb';
}

export function sanitizeOriginalFilename(name: string): string {
  const base = path.basename(String(name || 'asset.bin')).replace(/[^\w.\-\u0600-\u06FF]+/g, '_');
  return base.slice(0, 120) || 'asset.bin';
}

export function assertSafeStorageKey(storageKey: string): string {
  const trimmed = String(storageKey || '').trim();
  if (!/^(builtin|uploads)\/[a-zA-Z0-9_\-/]+\.[a-zA-Z0-9]+$/.test(trimmed) || trimmed.includes('..')) {
    throw new Error('INVALID_STORAGE_KEY');
  }
  return trimmed;
}
