import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { desc, eq } from 'drizzle-orm';
import { ensureDefault3dAssets } from '../../../../scripts/generate-3d-assets.ts';
import type {
  FabricPreset,
  FittingAssetKind,
  GarmentMaterialRecord,
  GarmentPreparationStatus,
  GarmentSizeProfile,
  GarmentVariantMapping,
  HydratedVirtualGarment,
  MannequinBodyType,
  Product3dViewBundle,
  VirtualAvatar,
  VirtualFittingAsset,
  VirtualFittingSettings,
  VirtualGarment,
} from '../../../../src/modules/virtual-fitting/types/index.ts';
import type { DatabaseSchema, Product } from '../../../../src/types/ecommerce.ts';
import { getDb } from '../../../db/pool.ts';
import * as schema from '../../../db/schema.ts';
import { loadStore, withTransaction } from '../../../db/store.ts';
import { pgGetHomeData, pgInsertAuditLog } from '../../../repositories/pgRepository.ts';
import {
  deleteUploaded3dFile,
  resolve3dAssetAbsolutePath,
  resolveBuiltin3dDir,
  saveUploaded3dBuffer,
} from './storage3d.ts';
import {
  isGlbKind,
  sanitizeOriginalFilename,
  validateGlbBuffer,
  validateTextureBuffer,
} from '../validators/assetValidators.ts';

export class VirtualFittingError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface VirtualFittingDatasetSlice {
  virtualAvatars: VirtualAvatar[];
  virtualFittingAssets: VirtualFittingAsset[];
  virtualGarments: VirtualGarment[];
  garmentMaterials: GarmentMaterialRecord[];
  garmentVariants: GarmentVariantMapping[];
  garmentSizes: GarmentSizeProfile[];
  virtualFittingSettings: VirtualFittingSettings;
}

const DEFAULT_SETTINGS: VirtualFittingSettings = {
  id: 'global',
  enable3dStorefront: true,
  defaultAvatarId: 'avatar-female-narin',
  defaultBodyType: 'regular',
  studioLightingPreset: 'atelier_warm',
  backgroundHex: '#F5EFE6',
  maxGlbSizeMb: 50,
  allowMobile3d: true,
  updatedAt: new Date().toISOString(),
};

function inspectBuiltinAsset(
  id: string,
  assetKind: FittingAssetKind,
  originalFilename: string,
  storageKey: string,
): VirtualFittingAsset {
  const rel = storageKey.replace(/^builtin\//, '');
  const fullPath = path.resolve(resolveBuiltin3dDir(), rel);
  if (!fs.existsSync(fullPath)) {
    ensureDefault3dAssets(process.cwd());
  }
  const buf = fs.readFileSync(fullPath);
  const info = validateGlbBuffer(buf, 100 * 1024 * 1024);
  return {
    id,
    assetKind,
    originalFilename,
    storageKey,
    mimeType: 'model/gltf-binary',
    fileSizeBytes: buf.length,
    sha256: info.sha256,
    glbVersion: info.glbVersion,
    meshCount: info.meshCount,
    triangleCount: info.triangleCount,
    morphTargets: info.morphTargets,
    uploadedById: null,
    createdAt: new Date().toISOString(),
  };
}

export function buildInitialVirtualFittingSeed(): VirtualFittingDatasetSlice {
  ensureDefault3dAssets(process.cwd());
  const now = new Date().toISOString();

  const mannequinAsset = inspectBuiltinAsset(
    'asset-mannequin-female-v1',
    'mannequin_glb',
    'narin-female-mannequin-v1.glb',
    'builtin/mannequins/narin-female-mannequin-v1.glb',
  );
  const silkSetAsset = inspectBuiltinAsset(
    'asset-garment-silk-set',
    'garment_glb',
    'silk-sleepwear-set.glb',
    'builtin/garments/silk-sleepwear-set.glb',
  );
  const laceBraletteAsset = inspectBuiltinAsset(
    'asset-garment-lace-bralette',
    'garment_glb',
    'lace-bralette-madeline.glb',
    'builtin/garments/lace-bralette-madeline.glb',
  );
  const bodysuitAsset = inspectBuiltinAsset(
    'asset-garment-bodysuit',
    'garment_glb',
    'architectural-bodysuit-noir.glb',
    'builtin/garments/architectural-bodysuit-noir.glb',
  );

  const avatars: VirtualAvatar[] = [
    {
      id: 'avatar-female-narin',
      slug: 'narin-atelier-female',
      nameFa: 'مانکن استودیویی استاندارد نارین',
      nameEn: 'Narin Atelier Anatomical Female Mannequin',
      description:
        'مانکن آناتومیک اختصاصی فروشگاه نارین با پشتیبانی از ۴ فرم اندام (اسلیم، استاندارد، منحنی و پلاس‌سایز) و نورپردازی فیزیکی آتلیه.',
      defaultBodyType: 'regular',
      supportedBodyTypes: ['slim', 'regular', 'curvy', 'plus_size'],
      morphTargetNames: {
        slim: 'Slim',
        regular: 'Regular',
        curvy: 'Curvy',
        plus_size: 'PlusSize',
      },
      baseAssetId: mannequinAsset.id,
      defaultSkinHex: '#EAD4C3',
      heightCm: 170,
      isDefault: true,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const virtualGarments: VirtualGarment[] = [
    {
      id: 'vg-prod-2',
      productId: 'prod-2',
      avatarId: 'avatar-female-narin',
      glbAssetId: silkSetAsset.id,
      titleFa: 'ست کیمونو و لباس خواب ابریشم سلن (مدل سه‌بعدی)',
      preparationStatus: 'published',
      is3dEnabled: true,
      positionX: 0,
      positionY: 0,
      positionZ: 0,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      fabricType: 'ابریشم توت ۲۲ موم (Mulberry Silk)',
      drapeNotes: 'ریزش نرم و براق روی شانه و کمر با یقه V کلاسیک و شلوارک راحت.',
      sourceWorkflow: 'Narin Parametric Apparel GLB Studio',
      validationError: null,
      assetVersion: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'vg-prod-1',
      productId: 'prod-1',
      avatarId: 'avatar-female-narin',
      glbAssetId: laceBraletteAsset.id,
      titleFa: 'برالت توری رز کلاسیک مادلن (مدل سه‌بعدی)',
      preparationStatus: 'published',
      is3dEnabled: true,
      positionX: 0,
      positionY: 0,
      positionZ: 0,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      fabricType: 'دانتل فرانسوی و نوار ساتن',
      drapeNotes: 'فرم‌دهی طبیعی کاپ مثلثی با نوار دانتل دور زیرسینه و قزن فلزی رزگلد.',
      sourceWorkflow: 'Narin Parametric Apparel GLB Studio',
      validationError: null,
      assetVersion: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'vg-prod-4',
      productId: 'prod-4',
      avatarId: 'avatar-female-narin',
      glbAssetId: bodysuitAsset.id,
      titleFa: 'بادی تور و ساتن معماری نوآر (مدل سه‌بعدی)',
      preparationStatus: 'published',
      is3dEnabled: true,
      positionX: 0,
      positionY: 0,
      positionZ: 0,
      rotationX: 0,
      rotationY: 0,
      rotationZ: 0,
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      fabricType: 'میکروتور ایتالیایی و ساتن ابریشمی',
      drapeNotes: 'برش معمارانه کمر با بندهای متقارن و نواربندی ساتن فرم‌دهنده.',
      sourceWorkflow: 'Narin Parametric Apparel GLB Studio',
      validationError: null,
      assetVersion: 1,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const garmentMaterials: GarmentMaterialRecord[] = [
    {
      id: 'mat-vg-prod-2',
      garmentId: 'vg-prod-2',
      nameFa: 'ابریشم ۲۲ موم براق',
      fabricPreset: 'silk',
      baseColorHex: '#EFE6D8',
      roughness: 0.28,
      metalness: 0.04,
      sheen: 0.92,
      sheenRoughness: 0.26,
      opacity: 1,
      albedoAssetId: null,
      normalAssetId: null,
      roughnessAssetId: null,
      aoAssetId: null,
      createdAt: now,
    },
    {
      id: 'mat-vg-prod-1',
      garmentId: 'vg-prod-1',
      nameFa: 'دانتل ظریف رز خاکی',
      fabricPreset: 'lace',
      baseColorHex: '#C89B9B',
      roughness: 0.62,
      metalness: 0.01,
      sheen: 0.55,
      sheenRoughness: 0.65,
      opacity: 0.96,
      albedoAssetId: null,
      normalAssetId: null,
      roughnessAssetId: null,
      aoAssetId: null,
      createdAt: now,
    },
    {
      id: 'mat-vg-prod-4',
      garmentId: 'vg-prod-4',
      nameFa: 'میکروتور و ساتن نوآر',
      fabricPreset: 'satin',
      baseColorHex: '#2C2422',
      roughness: 0.34,
      metalness: 0.05,
      sheen: 0.85,
      sheenRoughness: 0.32,
      opacity: 0.98,
      albedoAssetId: null,
      normalAssetId: null,
      roughnessAssetId: null,
      aoAssetId: null,
      createdAt: now,
    },
  ];

  const garmentVariants: GarmentVariantMapping[] = [
    {
      id: 'gvar-2-ch',
      garmentId: 'vg-prod-2',
      productVariantId: 'var-2-1',
      colorName: 'شامپاینی عاجی',
      colorHex: '#EFE6D8',
      materialId: 'mat-vg-prod-2',
      meshTargetName: 'GarmentMain',
      isDefault: true,
      isActive: true,
    },
    {
      id: 'gvar-2-rs',
      garmentId: 'vg-prod-2',
      productVariantId: 'var-2-4',
      colorName: 'رز ملایم',
      colorHex: '#D8B4B4',
      materialId: 'mat-vg-prod-2',
      meshTargetName: 'GarmentMain',
      isDefault: false,
      isActive: true,
    },
    {
      id: 'gvar-1-rs',
      garmentId: 'vg-prod-1',
      productVariantId: 'var-1-1',
      colorName: 'رز خاکی',
      colorHex: '#C89B9B',
      materialId: 'mat-vg-prod-1',
      meshTargetName: 'GarmentMain',
      isDefault: true,
      isActive: true,
    },
    {
      id: 'gvar-1-iv',
      garmentId: 'vg-prod-1',
      productVariantId: 'var-1-4',
      colorName: 'عاجی شامپاینی',
      colorHex: '#EAE0D2',
      materialId: 'mat-vg-prod-1',
      meshTargetName: 'GarmentMain',
      isDefault: false,
      isActive: true,
    },
    {
      id: 'gvar-1-bk',
      garmentId: 'vg-prod-1',
      productVariantId: 'var-1-5',
      colorName: 'ذغالی',
      colorHex: '#292524',
      materialId: 'mat-vg-prod-1',
      meshTargetName: 'GarmentMain',
      isDefault: false,
      isActive: true,
    },
    {
      id: 'gvar-4-es',
      garmentId: 'vg-prod-4',
      productVariantId: 'var-4-2',
      colorName: 'اسپرسو تیره',
      colorHex: '#2C2422',
      materialId: 'mat-vg-prod-4',
      meshTargetName: 'GarmentMain',
      isDefault: true,
      isActive: true,
    },
  ];

  const garmentSizes: GarmentSizeProfile[] = [
    {
      id: 'gsz-2-s',
      garmentId: 'vg-prod-2',
      sizeLabel: 'S',
      bodyType: 'slim',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'تن‌خور آزاد و لطیف روی اندام ظریف (سایز S)',
    },
    {
      id: 'gsz-2-m',
      garmentId: 'vg-prod-2',
      sizeLabel: 'M',
      bodyType: 'regular',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'فیت استاندارد روی مانکن آتلیه نارین (سایز M)',
    },
    {
      id: 'gsz-2-l',
      garmentId: 'vg-prod-2',
      sizeLabel: 'L',
      bodyType: 'curvy',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'تناسب کامل سرشانه و کمر برای اندام ساعت‌شنی (سایز L)',
    },
    {
      id: 'gsz-1-75b',
      garmentId: 'vg-prod-1',
      sizeLabel: '75B',
      bodyType: 'slim',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'کاپ دقیق روی دور زیرسینه ۷۳–۷۷ سانتی‌متر',
    },
    {
      id: 'gsz-1-75c',
      garmentId: 'vg-prod-1',
      sizeLabel: '75C',
      bodyType: 'regular',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'فیت استاندارد با پوشش کامل کاپ مثلثی',
    },
    {
      id: 'gsz-1-80b',
      garmentId: 'vg-prod-1',
      sizeLabel: '80B',
      bodyType: 'curvy',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'کشسانی ملایم نوار زیرسینه برای اندام پر',
    },
    {
      id: 'gsz-1-85c',
      garmentId: 'vg-prod-1',
      sizeLabel: '85C',
      bodyType: 'plus_size',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'پشتیبانی کامل با بندهای ساتن قابل تنظیم',
    },
    {
      id: 'gsz-4-s',
      garmentId: 'vg-prod-4',
      sizeLabel: 'S',
      bodyType: 'slim',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'خطوط کشیده ساتن متناسب با فرم ظریف',
    },
    {
      id: 'gsz-4-m',
      garmentId: 'vg-prod-4',
      sizeLabel: 'M',
      bodyType: 'regular',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'فیت استاندارد و دقیق روی انحنای کمر',
    },
    {
      id: 'gsz-4-l',
      garmentId: 'vg-prod-4',
      sizeLabel: 'L',
      bodyType: 'curvy',
      scaleX: 1,
      scaleY: 1,
      scaleZ: 1,
      offsetX: 0,
      offsetY: 0,
      offsetZ: 0,
      fitNotesFa: 'تور کشی ایتالیایی با تطبیق‌پذیری بالا روی باسن و سینه',
    },
  ];

  return {
    virtualAvatars: avatars,
    virtualFittingAssets: [mannequinAsset, silkSetAsset, laceBraletteAsset, bodysuitAsset],
    virtualGarments,
    garmentMaterials,
    garmentVariants,
    garmentSizes,
    virtualFittingSettings: { ...DEFAULT_SETTINGS, updatedAt: now },
  };
}

let builtinAssetsSynced = false;
let pgBuiltinAssetsSynced = false;

export function ensureVirtualFittingInMemoryStore(db: DatabaseSchema): VirtualFittingDatasetSlice {
  const needsInit =
    !Array.isArray(db.virtualAvatars) ||
    db.virtualAvatars.length === 0 ||
    !Array.isArray(db.virtualFittingAssets) ||
    db.virtualFittingAssets.length === 0 ||
    !db.virtualFittingSettings;

  if (needsInit || !builtinAssetsSynced) {
    const seed = buildInitialVirtualFittingSeed();
    builtinAssetsSynced = true;

    if (!Array.isArray(db.virtualAvatars) || db.virtualAvatars.length === 0) {
      db.virtualAvatars = seed.virtualAvatars;
    }
    if (!Array.isArray(db.virtualFittingAssets) || db.virtualFittingAssets.length === 0) {
      db.virtualFittingAssets = seed.virtualFittingAssets;
    } else {
      const seedAssetById = new Map(seed.virtualFittingAssets.map((a) => [a.id, a]));
      for (const existing of db.virtualFittingAssets) {
        if (existing.storageKey.startsWith('builtin/')) {
          const fresh = seedAssetById.get(existing.id);
          if (fresh && fresh.sha256 !== existing.sha256) {
            existing.fileSizeBytes = fresh.fileSizeBytes;
            existing.sha256 = fresh.sha256;
            existing.glbVersion = fresh.glbVersion;
            existing.meshCount = fresh.meshCount;
            existing.triangleCount = fresh.triangleCount;
            existing.morphTargets = fresh.morphTargets;
          }
        }
      }
    }
    if (!Array.isArray(db.virtualGarments)) {
      db.virtualGarments = seed.virtualGarments;
    }
    if (!Array.isArray(db.garmentMaterials)) {
      db.garmentMaterials = seed.garmentMaterials;
    }
    if (!Array.isArray(db.garmentVariants)) {
      db.garmentVariants = seed.garmentVariants;
    }
    if (!Array.isArray(db.garmentSizes)) {
      db.garmentSizes = seed.garmentSizes;
    }
    if (!db.virtualFittingSettings) {
      db.virtualFittingSettings = seed.virtualFittingSettings;
    }
  }

  return {
    virtualAvatars: db.virtualAvatars!,
    virtualFittingAssets: db.virtualFittingAssets!,
    virtualGarments: db.virtualGarments || [],
    garmentMaterials: db.garmentMaterials || [],
    garmentVariants: db.garmentVariants || [],
    garmentSizes: db.garmentSizes || [],
    virtualFittingSettings: db.virtualFittingSettings!,
  };
}

function assetPublicUrl(asset: VirtualFittingAsset | null | undefined): string | null {
  if (!asset) return null;
  return `/api/3d/assets/${encodeURIComponent(asset.id)}/file?v=${asset.sha256.slice(0, 8)}`;
}

function hydrateGarments(
  slice: VirtualFittingDatasetSlice,
): HydratedVirtualGarment[] {
  const assetById = new Map(slice.virtualFittingAssets.map((a) => [a.id, a]));
  const avatarById = new Map(slice.virtualAvatars.map((a) => [a.id, a]));

  return slice.virtualGarments.map((g) => {
    const glbAsset = g.glbAssetId ? assetById.get(g.glbAssetId) || null : null;
    const avatar = avatarById.get(g.avatarId) || null;
    const avatarAsset = avatar?.baseAssetId ? assetById.get(avatar.baseAssetId) || null : null;
    const materials = slice.garmentMaterials.filter((m) => m.garmentId === g.id);
    const textureUrls: Record<string, string> = {};
    for (const m of materials) {
      const textureIds = [m.albedoAssetId, m.normalAssetId, m.roughnessAssetId, m.aoAssetId];
      for (const tid of textureIds) {
        if (tid) {
          const asset = assetById.get(tid);
          const url = assetPublicUrl(asset);
          if (asset && url) textureUrls[asset.id] = url;
        }
      }
    }
    const variants = slice.garmentVariants.filter((v) => v.garmentId === g.id);
    const sizes = slice.garmentSizes.filter((s) => s.garmentId === g.id);

    return {
      ...g,
      glbAsset,
      glbUrl: assetPublicUrl(glbAsset),
      avatar,
      avatarUrl: assetPublicUrl(avatarAsset),
      materials,
      textureUrls,
      variants,
      sizes,
    };
  });
}

async function readPostgresVirtualFittingSlice(): Promise<VirtualFittingDatasetSlice> {
  const db = getDb();
  const [
    rawAssets,
    rawAvatars,
    rawGarments,
    rawMaterials,
    rawVariants,
    rawSizes,
    rawSettings,
  ] = await Promise.all([
    db.select().from(schema.virtualFittingAssets).orderBy(desc(schema.virtualFittingAssets.createdAt)),
    db.select().from(schema.virtualAvatars),
    db.select().from(schema.virtualGarments).orderBy(desc(schema.virtualGarments.updatedAt)),
    db.select().from(schema.garmentMaterials),
    db.select().from(schema.garmentVariants),
    db.select().from(schema.garmentSizes),
    db.select().from(schema.virtualFittingSettings).where(eq(schema.virtualFittingSettings.id, 'global')),
  ]);

  if (rawAvatars.length === 0 && rawAssets.length === 0) {
    // Auto-seed built-in mannequin & default garments if DB has migrated schema but empty 3D tables
    const seed = buildInitialVirtualFittingSeed();
    const [existingProducts, existingVariants] = await Promise.all([
      db.select({ id: schema.products.id }).from(schema.products),
      db.select({ id: schema.productVariants.id }).from(schema.productVariants),
    ]);
    const validProductIds = new Set(existingProducts.map((p) => p.id));
    const validVariantIds = new Set(existingVariants.map((v) => v.id));
    const seededGarmentIds = new Set<string>();

    await db.transaction(async (tx) => {
      for (const a of seed.virtualFittingAssets) {
        await tx
          .insert(schema.virtualFittingAssets)
          .values({
            ...a,
            uploadedById: null,
            createdAt: new Date(a.createdAt),
          })
          .onConflictDoNothing();
      }
      for (const av of seed.virtualAvatars) {
        await tx
          .insert(schema.virtualAvatars)
          .values({
            ...av,
            createdAt: new Date(av.createdAt),
            updatedAt: new Date(av.updatedAt),
          })
          .onConflictDoNothing();
      }
      for (const g of seed.virtualGarments) {
        if (!validProductIds.has(g.productId)) continue;
        seededGarmentIds.add(g.id);
        await tx
          .insert(schema.virtualGarments)
          .values({
            ...g,
            createdAt: new Date(g.createdAt),
            updatedAt: new Date(g.updatedAt),
          })
          .onConflictDoNothing();
      }
      for (const m of seed.garmentMaterials) {
        if (!seededGarmentIds.has(m.garmentId)) continue;
        await tx
          .insert(schema.garmentMaterials)
          .values({
            ...m,
            createdAt: new Date(m.createdAt),
          })
          .onConflictDoNothing();
      }
      for (const v of seed.garmentVariants) {
        if (!seededGarmentIds.has(v.garmentId)) continue;
        await tx
          .insert(schema.garmentVariants)
          .values({
            ...v,
            productVariantId:
              v.productVariantId && validVariantIds.has(v.productVariantId)
                ? v.productVariantId
                : null,
          })
          .onConflictDoNothing();
      }
      for (const s of seed.garmentSizes) {
        if (!seededGarmentIds.has(s.garmentId)) continue;
        await tx.insert(schema.garmentSizes).values(s).onConflictDoNothing();
      }
      await tx
        .insert(schema.virtualFittingSettings)
        .values({
          ...seed.virtualFittingSettings,
          updatedAt: new Date(seed.virtualFittingSettings.updatedAt),
        })
        .onConflictDoNothing();
    });
    return {
      ...seed,
      virtualGarments: seed.virtualGarments.filter((g) => seededGarmentIds.has(g.id)),
      garmentMaterials: seed.garmentMaterials.filter((m) => seededGarmentIds.has(m.garmentId)),
      garmentVariants: seed.garmentVariants.filter((v) => seededGarmentIds.has(v.garmentId)),
      garmentSizes: seed.garmentSizes.filter((s) => seededGarmentIds.has(s.garmentId)),
    };
  }

  if (!pgBuiltinAssetsSynced) {
    pgBuiltinAssetsSynced = true;
    const seed = buildInitialVirtualFittingSeed();
    const seedById = new Map(seed.virtualFittingAssets.map((a) => [a.id, a]));
    for (const existing of rawAssets) {
      if (existing.storageKey.startsWith('builtin/')) {
        const fresh = seedById.get(existing.id);
        if (fresh && fresh.sha256 !== existing.sha256) {
          await db
            .update(schema.virtualFittingAssets)
            .set({
              fileSizeBytes: fresh.fileSizeBytes,
              sha256: fresh.sha256,
              glbVersion: fresh.glbVersion,
              meshCount: fresh.meshCount,
              triangleCount: fresh.triangleCount,
              morphTargets: fresh.morphTargets,
            })
            .where(eq(schema.virtualFittingAssets.id, existing.id));
          existing.fileSizeBytes = fresh.fileSizeBytes;
          existing.sha256 = fresh.sha256;
          existing.glbVersion = fresh.glbVersion;
          existing.meshCount = fresh.meshCount;
          existing.triangleCount = fresh.triangleCount;
          existing.morphTargets = fresh.morphTargets;
        }
      }
    }
  }

  return {
    virtualFittingAssets: rawAssets.map((a) => ({
      ...a,
      createdAt: a.createdAt.toISOString(),
    })),
    virtualAvatars: rawAvatars.map((av) => ({
      ...av,
      createdAt: av.createdAt.toISOString(),
      updatedAt: av.updatedAt.toISOString(),
    })),
    virtualGarments: rawGarments.map((g) => ({
      ...g,
      createdAt: g.createdAt.toISOString(),
      updatedAt: g.updatedAt.toISOString(),
    })),
    garmentMaterials: rawMaterials.map((m) => ({
      ...m,
      createdAt: m.createdAt.toISOString(),
    })),
    garmentVariants: rawVariants,
    garmentSizes: rawSizes,
    virtualFittingSettings: rawSettings[0]
      ? {
          ...rawSettings[0],
          updatedAt: rawSettings[0].updatedAt.toISOString(),
        }
      : DEFAULT_SETTINGS,
  };
}

async function getSliceAndProducts(usePostgres: boolean): Promise<{
  slice: VirtualFittingDatasetSlice;
  products: Product[];
}> {
  if (usePostgres) {
    const [slice, home] = await Promise.all([readPostgresVirtualFittingSlice(), pgGetHomeData()]);
    return { slice, products: home.products };
  }
  const db = loadStore();
  const slice = ensureVirtualFittingInMemoryStore(db);
  return { slice, products: db.products };
}

export async function getStorefrontProduct3dBundle(
  usePostgres: boolean,
  productIdOrSlug: string,
): Promise<Product3dViewBundle> {
  const { slice, products } = await getSliceAndProducts(usePostgres);
  const product = products.find(
    (p) => p.isPublished && (p.id === productIdOrSlug || p.slug === productIdOrSlug),
  );
  const assetById = new Map(slice.virtualFittingAssets.map((a) => [a.id, a]));
  const avatars = slice.virtualAvatars
    .filter((a) => a.isActive)
    .map((av) => ({
      ...av,
      assetUrl: assetPublicUrl(av.baseAssetId ? assetById.get(av.baseAssetId) : null),
    }));

  if (!slice.virtualFittingSettings.enable3dStorefront || !product) {
    return {
      enabled: slice.virtualFittingSettings.enable3dStorefront,
      settings: slice.virtualFittingSettings,
      avatars,
      garment: null,
    };
  }

  const hydrated = hydrateGarments(slice);
  const garment =
    hydrated.find(
      (g) =>
        g.productId === product.id &&
        g.is3dEnabled &&
        g.preparationStatus === 'published' &&
        Boolean(g.glbUrl),
    ) || null;

  return {
    enabled: slice.virtualFittingSettings.enable3dStorefront,
    settings: slice.virtualFittingSettings,
    avatars,
    garment,
  };
}

export async function listPublicShowroom3dBundle(usePostgres: boolean): Promise<{
  enabled: boolean;
  settings: VirtualFittingSettings;
  avatars: Array<VirtualAvatar & { assetUrl: string | null }>;
  garments: HydratedVirtualGarment[];
  products: Product[];
}> {
  const { slice, products } = await getSliceAndProducts(usePostgres);
  const assetById = new Map(slice.virtualFittingAssets.map((a) => [a.id, a]));
  const avatars = slice.virtualAvatars
    .filter((a) => a.isActive)
    .map((av) => ({
      ...av,
      assetUrl: assetPublicUrl(av.baseAssetId ? assetById.get(av.baseAssetId) : null),
    }));

  const publishedProductsById = new Map(products.filter((p) => p.isPublished).map((p) => [p.id, p]));
  const garments = slice.virtualFittingSettings.enable3dStorefront
    ? hydrateGarments(slice).filter(
        (g) =>
          publishedProductsById.has(g.productId) &&
          g.is3dEnabled &&
          g.preparationStatus === 'published' &&
          Boolean(g.glbUrl),
      )
    : [];

  return {
    enabled: slice.virtualFittingSettings.enable3dStorefront,
    settings: slice.virtualFittingSettings,
    avatars,
    garments,
    products: garments
      .map((g) => publishedProductsById.get(g.productId))
      .filter((p): p is Product => Boolean(p)),
  };
}

export async function getAdmin3dStudioOverview(usePostgres: boolean): Promise<{
  avatars: Array<VirtualAvatar & { assetUrl: string | null }>;
  garments: HydratedVirtualGarment[];
  assets: Array<VirtualFittingAsset & { url: string }>;
  settings: VirtualFittingSettings;
}> {
  const { slice } = await getSliceAndProducts(usePostgres);
  const assetById = new Map(slice.virtualFittingAssets.map((a) => [a.id, a]));

  return {
    avatars: slice.virtualAvatars.map((av) => ({
      ...av,
      assetUrl: assetPublicUrl(av.baseAssetId ? assetById.get(av.baseAssetId) : null),
    })),
    garments: hydrateGarments(slice),
    assets: slice.virtualFittingAssets.map((a) => ({
      ...a,
      url: assetPublicUrl(a) || '',
    })),
    settings: slice.virtualFittingSettings,
  };
}

export async function getVirtualAssetFileForDelivery(
  usePostgres: boolean,
  assetId: string,
): Promise<{ asset: VirtualFittingAsset; absolutePath: string } | null> {
  const { slice } = await getSliceAndProducts(usePostgres);
  const asset = slice.virtualFittingAssets.find((a) => a.id === assetId);
  if (!asset) return null;

  let absolutePath: string;
  try {
    absolutePath = resolve3dAssetAbsolutePath(asset.storageKey);
  } catch {
    return null;
  }

  if (!fs.existsSync(absolutePath)) {
    // Re-generate built-in assets seamlessly if needed
    if (asset.storageKey.startsWith('builtin/')) {
      ensureDefault3dAssets(process.cwd());
    }
    if (!fs.existsSync(absolutePath)) {
      return null;
    }
  }

  return { asset, absolutePath };
}

export async function saveUploaded3dAsset(params: {
  usePostgres: boolean;
  assetKind: FittingAssetKind;
  originalFilename: string;
  buffer: Buffer;
  actorId: string;
  actorLabel: string;
}): Promise<VirtualFittingAsset & { url: string }> {
  const { usePostgres, assetKind, originalFilename, buffer, actorId, actorLabel } = params;
  const { slice } = await getSliceAndProducts(usePostgres);
  const maxBytes = Math.min(100, Math.max(1, slice.virtualFittingSettings.maxGlbSizeMb || 50)) * 1024 * 1024;
  const cleanName = sanitizeOriginalFilename(originalFilename);

  let sha256: string;
  let mimeType: string;
  let ext: string;
  let glbVersion: number | null = null;
  let meshCount = 0;
  let triangleCount = 0;
  let morphTargets: string[] = [];

  if (isGlbKind(assetKind)) {
    if (!cleanName.toLowerCase().endsWith('.glb')) {
      throw new VirtualFittingError('فقط فایل باینری استاندارد با پسوند .glb قابل آپلود است.', 400);
    }
    try {
      const info = validateGlbBuffer(buffer, maxBytes);
      sha256 = info.sha256;
      mimeType = 'model/gltf-binary';
      ext = '.glb';
      glbVersion = info.glbVersion;
      meshCount = info.meshCount;
      triangleCount = info.triangleCount;
      morphTargets = info.morphTargets;
    } catch (err) {
      throw new VirtualFittingError(
        err instanceof Error ? err.message : 'فایل GLB معتبر نیست.',
        400,
      );
    }
  } else {
    try {
      const texInfo = validateTextureBuffer(buffer, cleanName, maxBytes);
      sha256 = texInfo.sha256;
      mimeType = texInfo.mimeType;
      ext = texInfo.ext;
    } catch (err) {
      throw new VirtualFittingError(
        err instanceof Error ? err.message : 'فایل بافت (Texture) معتبر نیست.',
        400,
      );
    }
  }

  const savedFile = saveUploaded3dBuffer(assetKind, ext, buffer);
  const assetRecord: VirtualFittingAsset = {
    id: `ast3d-${crypto.randomUUID().slice(0, 10)}`,
    assetKind,
    originalFilename: cleanName,
    storageKey: savedFile.storageKey,
    mimeType,
    fileSizeBytes: buffer.length,
    sha256,
    glbVersion,
    meshCount,
    triangleCount,
    morphTargets,
    uploadedById: actorId,
    createdAt: new Date().toISOString(),
  };

  try {
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb.insert(schema.virtualFittingAssets).values({
        ...assetRecord,
        createdAt: new Date(assetRecord.createdAt),
      });
      await pgInsertAuditLog({
        actorId,
        actorLabel,
        action: '3D_ASSET_UPLOADED',
        entityType: 'virtual_fitting_asset',
        entityId: assetRecord.id,
        details: `آپلود فایل سه‌بعدی «${cleanName}» (${assetKind})`,
      });
    } else {
      await withTransaction((db) => {
        const s = ensureVirtualFittingInMemoryStore(db);
        s.virtualFittingAssets.unshift(assetRecord);
        db.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId,
          actorLabel,
          action: '3D_ASSET_UPLOADED',
          entityType: 'virtual_fitting_asset',
          entityId: assetRecord.id,
          details: `آپلود فایل سه‌بعدی «${cleanName}» (${assetKind})`,
          createdAt: assetRecord.createdAt,
        });
      });
    }
  } catch (err) {
    deleteUploaded3dFile(savedFile.storageKey);
    throw err;
  }

  return {
    ...assetRecord,
    url: assetPublicUrl(assetRecord) || '',
  };
}

export interface UpsertVirtualGarmentInput {
  productId: string;
  avatarId: string;
  glbAssetId: string | null;
  titleFa: string;
  preparationStatus: GarmentPreparationStatus;
  is3dEnabled: boolean;
  positionX: number;
  positionY: number;
  positionZ: number;
  rotationX: number;
  rotationY: number;
  rotationZ: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  fabricType: string;
  drapeNotes: string;
  sourceWorkflow?: string;
  material?: {
    id?: string;
    nameFa: string;
    fabricPreset: FabricPreset;
    baseColorHex: string;
    roughness: number;
    metalness: number;
    sheen: number;
    sheenRoughness: number;
    opacity: number;
    albedoAssetId: string | null;
    normalAssetId: string | null;
    roughnessAssetId: string | null;
    aoAssetId: string | null;
  };
  variants?: Array<{
    id?: string;
    productVariantId: string | null;
    colorName: string;
    colorHex: string;
    meshTargetName?: string | null;
    isDefault: boolean;
    isActive: boolean;
  }>;
  sizes?: Array<{
    id?: string;
    sizeLabel: string;
    bodyType: MannequinBodyType;
    scaleX: number;
    scaleY: number;
    scaleZ: number;
    offsetX: number;
    offsetY: number;
    offsetZ: number;
    fitNotesFa: string;
  }>;
}

const VALID_STATUSES: GarmentPreparationStatus[] = [
  'no_3d_model',
  'pending_preparation',
  'ready_for_review',
  'approved',
  'published',
  'error',
];

function clampFinite(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export async function upsertAdminVirtualGarment(params: {
  usePostgres: boolean;
  input: UpsertVirtualGarmentInput;
  actorId: string;
  actorLabel: string;
}): Promise<HydratedVirtualGarment> {
  const { usePostgres, input, actorId, actorLabel } = params;
  if (!input.productId?.trim()) {
    throw new VirtualFittingError('انتخاب محصول فروشگاه برای اتصال مدل سه‌بعدی الزامی است.', 400);
  }
  const prepStatus: GarmentPreparationStatus = VALID_STATUSES.includes(input.preparationStatus)
    ? input.preparationStatus
    : 'pending_preparation';

  const glbAssetId = input.glbAssetId?.trim() || null;
  if ((prepStatus === 'published' || input.is3dEnabled) && !glbAssetId) {
    throw new VirtualFittingError(
      'برای انتشار یا فعال‌سازی نمایش سه‌بعدی، ابتدا یک فایل معتبر .glb به محصول متصل کنید.',
      400,
    );
  }

  const { slice, products } = await getSliceAndProducts(usePostgres);
  const product = products.find((p) => p.id === input.productId);
  if (!product) {
    throw new VirtualFittingError('محصول انتخاب‌شده در فروشگاه یافت نشد.', 404);
  }

  const avatar =
    slice.virtualAvatars.find((a) => a.id === input.avatarId) ||
    slice.virtualAvatars.find((a) => a.isDefault) ||
    slice.virtualAvatars[0];
  if (!avatar) {
    throw new VirtualFittingError('مانکن پایه سه‌بعدی یافت نشد.', 404);
  }

  if (glbAssetId) {
    const glbAsset = slice.virtualFittingAssets.find((a) => a.id === glbAssetId);
    if (!glbAsset || !isGlbKind(glbAsset.assetKind)) {
      throw new VirtualFittingError('فایل GLB انتخاب‌شده معتبر نیست.', 400);
    }
  }

  const now = new Date().toISOString();

  if (usePostgres) {
    const pgDb = getDb();
    const garmentId = await pgDb.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(schema.virtualGarments)
        .where(eq(schema.virtualGarments.productId, product.id));

      const gId = existing?.id || `vg-${product.id}`;
      const nextVersion = existing ? existing.assetVersion + 1 : 1;

      if (existing) {
        await tx
          .update(schema.virtualGarments)
          .set({
            avatarId: avatar.id,
            glbAssetId,
            titleFa: input.titleFa?.trim() || product.titleFa,
            preparationStatus: prepStatus,
            is3dEnabled: Boolean(input.is3dEnabled),
            positionX: clampFinite(input.positionX, 0, -2, 2),
            positionY: clampFinite(input.positionY, 0, -2, 2),
            positionZ: clampFinite(input.positionZ, 0, -2, 2),
            rotationX: clampFinite(input.rotationX, 0, -180, 180),
            rotationY: clampFinite(input.rotationY, 0, -180, 180),
            rotationZ: clampFinite(input.rotationZ, 0, -180, 180),
            scaleX: clampFinite(input.scaleX, 1, 0.2, 3),
            scaleY: clampFinite(input.scaleY, 1, 0.2, 3),
            scaleZ: clampFinite(input.scaleZ, 1, 0.2, 3),
            fabricType: String(input.fabricType || '').trim(),
            drapeNotes: String(input.drapeNotes || '').trim(),
            sourceWorkflow: String(input.sourceWorkflow || existing.sourceWorkflow).trim(),
            validationError: prepStatus === 'error' ? 'نیاز به بررسی دستی هم‌راستایی مش' : null,
            assetVersion: nextVersion,
            updatedAt: new Date(now),
          })
          .where(eq(schema.virtualGarments.id, gId));
      } else {
        await tx.insert(schema.virtualGarments).values({
          id: gId,
          productId: product.id,
          avatarId: avatar.id,
          glbAssetId,
          titleFa: input.titleFa?.trim() || product.titleFa,
          preparationStatus: prepStatus,
          is3dEnabled: Boolean(input.is3dEnabled),
          positionX: clampFinite(input.positionX, 0, -2, 2),
          positionY: clampFinite(input.positionY, 0, -2, 2),
          positionZ: clampFinite(input.positionZ, 0, -2, 2),
          rotationX: clampFinite(input.rotationX, 0, -180, 180),
          rotationY: clampFinite(input.rotationY, 0, -180, 180),
          rotationZ: clampFinite(input.rotationZ, 0, -180, 180),
          scaleX: clampFinite(input.scaleX, 1, 0.2, 3),
          scaleY: clampFinite(input.scaleY, 1, 0.2, 3),
          scaleZ: clampFinite(input.scaleZ, 1, 0.2, 3),
          fabricType: String(input.fabricType || '').trim(),
          drapeNotes: String(input.drapeNotes || '').trim(),
          sourceWorkflow: String(input.sourceWorkflow || 'Blender / Marvelous Designer GLB').trim(),
          validationError: null,
          assetVersion: 1,
          createdAt: new Date(now),
          updatedAt: new Date(now),
        });
      }

      let primaryMatId = input.material?.id || `mat-${gId}`;
      if (input.material) {
        await tx.delete(schema.garmentMaterials).where(eq(schema.garmentMaterials.garmentId, gId));
        await tx.insert(schema.garmentMaterials).values({
          id: primaryMatId,
          garmentId: gId,
          nameFa: input.material.nameFa?.trim() || 'جنس اصلی لباس',
          fabricPreset: input.material.fabricPreset || 'silk',
          baseColorHex: input.material.baseColorHex || '#C89B9B',
          roughness: clampFinite(input.material.roughness, 0.35, 0.05, 1),
          metalness: clampFinite(input.material.metalness, 0.02, 0, 1),
          sheen: clampFinite(input.material.sheen, 0.75, 0, 1),
          sheenRoughness: clampFinite(input.material.sheenRoughness, 0.4, 0.05, 1),
          opacity: clampFinite(input.material.opacity, 1, 0.2, 1),
          albedoAssetId: input.material.albedoAssetId || null,
          normalAssetId: input.material.normalAssetId || null,
          roughnessAssetId: input.material.roughnessAssetId || null,
          aoAssetId: input.material.aoAssetId || null,
        });
      } else {
        const mats = await tx
          .select()
          .from(schema.garmentMaterials)
          .where(eq(schema.garmentMaterials.garmentId, gId));
        if (mats[0]) primaryMatId = mats[0].id;
      }

      if (Array.isArray(input.variants)) {
        await tx.delete(schema.garmentVariants).where(eq(schema.garmentVariants.garmentId, gId));
        for (let idx = 0; idx < input.variants.length; idx++) {
          const v = input.variants[idx];
          await tx.insert(schema.garmentVariants).values({
            id: v.id || `gvar-${gId}-${idx + 1}`,
            garmentId: gId,
            productVariantId: v.productVariantId || null,
            colorName: v.colorName.trim(),
            colorHex: v.colorHex.trim() || '#C89B9B',
            materialId: primaryMatId,
            meshTargetName: v.meshTargetName || 'GarmentMain',
            isDefault: Boolean(v.isDefault),
            isActive: Boolean(v.isActive ?? true),
          });
        }
      }

      if (Array.isArray(input.sizes)) {
        await tx.delete(schema.garmentSizes).where(eq(schema.garmentSizes.garmentId, gId));
        for (let idx = 0; idx < input.sizes.length; idx++) {
          const s = input.sizes[idx];
          await tx.insert(schema.garmentSizes).values({
            id: s.id || `gsz-${gId}-${idx + 1}`,
            garmentId: gId,
            sizeLabel: s.sizeLabel.trim(),
            bodyType: s.bodyType || 'regular',
            scaleX: clampFinite(s.scaleX, 1, 0.5, 2),
            scaleY: clampFinite(s.scaleY, 1, 0.5, 2),
            scaleZ: clampFinite(s.scaleZ, 1, 0.5, 2),
            offsetX: clampFinite(s.offsetX, 0, -1, 1),
            offsetY: clampFinite(s.offsetY, 0, -1, 1),
            offsetZ: clampFinite(s.offsetZ, 0, -1, 1),
            fitNotesFa: String(s.fitNotesFa || '').trim(),
          });
        }
      }

      return gId;
    });

    await pgInsertAuditLog({
      actorId,
      actorLabel,
      action: '3D_GARMENT_SAVED',
      entityType: 'virtual_garment',
      entityId: garmentId,
      details: `به‌روزرسانی تنظیمات سه‌بعدی محصول «${product.titleFa}» (${prepStatus})`,
    });

    const refreshed = await getAdmin3dStudioOverview(true);
    const saved = refreshed.garments.find((g) => g.id === garmentId);
    if (!saved) throw new VirtualFittingError('خطا در بازیابی مدل سه‌بعدی ذخیره‌شده.', 500);
    return saved;
  }

  const savedId = await withTransaction((db) => {
    const s = ensureVirtualFittingInMemoryStore(db);
    const existing = s.virtualGarments.find((g) => g.productId === product.id);
    const gId = existing?.id || `vg-${product.id}`;

    const record: VirtualGarment = {
      id: gId,
      productId: product.id,
      avatarId: avatar.id,
      glbAssetId,
      titleFa: input.titleFa?.trim() || product.titleFa,
      preparationStatus: prepStatus,
      is3dEnabled: Boolean(input.is3dEnabled),
      positionX: clampFinite(input.positionX, 0, -2, 2),
      positionY: clampFinite(input.positionY, 0, -2, 2),
      positionZ: clampFinite(input.positionZ, 0, -2, 2),
      rotationX: clampFinite(input.rotationX, 0, -180, 180),
      rotationY: clampFinite(input.rotationY, 0, -180, 180),
      rotationZ: clampFinite(input.rotationZ, 0, -180, 180),
      scaleX: clampFinite(input.scaleX, 1, 0.2, 3),
      scaleY: clampFinite(input.scaleY, 1, 0.2, 3),
      scaleZ: clampFinite(input.scaleZ, 1, 0.2, 3),
      fabricType: String(input.fabricType || '').trim(),
      drapeNotes: String(input.drapeNotes || '').trim(),
      sourceWorkflow: String(
        input.sourceWorkflow || existing?.sourceWorkflow || 'Blender / Marvelous Designer GLB',
      ).trim(),
      validationError: prepStatus === 'error' ? 'نیاز به بررسی دستی هم‌راستایی مش' : null,
      assetVersion: existing ? existing.assetVersion + 1 : 1,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    if (existing) {
      Object.assign(existing, record);
    } else {
      s.virtualGarments.unshift(record);
    }

    let primaryMatId = input.material?.id || `mat-${gId}`;
    if (input.material) {
      db.garmentMaterials = s.garmentMaterials.filter((m) => m.garmentId !== gId);
      db.garmentMaterials.push({
        id: primaryMatId,
        garmentId: gId,
        nameFa: input.material.nameFa?.trim() || 'جنس اصلی لباس',
        fabricPreset: input.material.fabricPreset || 'silk',
        baseColorHex: input.material.baseColorHex || '#C89B9B',
        roughness: clampFinite(input.material.roughness, 0.35, 0.05, 1),
        metalness: clampFinite(input.material.metalness, 0.02, 0, 1),
        sheen: clampFinite(input.material.sheen, 0.75, 0, 1),
        sheenRoughness: clampFinite(input.material.sheenRoughness, 0.4, 0.05, 1),
        opacity: clampFinite(input.material.opacity, 1, 0.2, 1),
        albedoAssetId: input.material.albedoAssetId || null,
        normalAssetId: input.material.normalAssetId || null,
        roughnessAssetId: input.material.roughnessAssetId || null,
        aoAssetId: input.material.aoAssetId || null,
        createdAt: now,
      });
    } else {
      const existingMat = s.garmentMaterials.find((m) => m.garmentId === gId);
      if (existingMat) primaryMatId = existingMat.id;
    }

    if (Array.isArray(input.variants)) {
      db.garmentVariants = s.garmentVariants.filter((v) => v.garmentId !== gId);
      input.variants.forEach((v, idx) => {
        db.garmentVariants!.push({
          id: v.id || `gvar-${gId}-${idx + 1}`,
          garmentId: gId,
          productVariantId: v.productVariantId || null,
          colorName: v.colorName.trim(),
          colorHex: v.colorHex.trim() || '#C89B9B',
          materialId: primaryMatId,
          meshTargetName: v.meshTargetName || 'GarmentMain',
          isDefault: Boolean(v.isDefault),
          isActive: Boolean(v.isActive ?? true),
        });
      });
    }

    if (Array.isArray(input.sizes)) {
      db.garmentSizes = s.garmentSizes.filter((sz) => sz.garmentId !== gId);
      input.sizes.forEach((sz, idx) => {
        db.garmentSizes!.push({
          id: sz.id || `gsz-${gId}-${idx + 1}`,
          garmentId: gId,
          sizeLabel: sz.sizeLabel.trim(),
          bodyType: sz.bodyType || 'regular',
          scaleX: clampFinite(sz.scaleX, 1, 0.5, 2),
          scaleY: clampFinite(sz.scaleY, 1, 0.5, 2),
          scaleZ: clampFinite(sz.scaleZ, 1, 0.5, 2),
          offsetX: clampFinite(sz.offsetX, 0, -1, 1),
          offsetY: clampFinite(sz.offsetY, 0, -1, 1),
          offsetZ: clampFinite(sz.offsetZ, 0, -1, 1),
          fitNotesFa: String(sz.fitNotesFa || '').trim(),
        });
      });
    }

    db.auditLogs.unshift({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      actorId,
      actorLabel,
      action: '3D_GARMENT_SAVED',
      entityType: 'virtual_garment',
      entityId: gId,
      details: `به‌روزرسانی تنظیمات سه‌بعدی محصول «${product.titleFa}» (${prepStatus})`,
      createdAt: now,
    });

    return gId;
  });

  const refreshed = await getAdmin3dStudioOverview(false);
  const saved = refreshed.garments.find((g) => g.id === savedId);
  if (!saved) throw new VirtualFittingError('خطا در بازیابی مدل سه‌بعدی ذخیره‌شده.', 500);
  return saved;
}

export async function deleteAdminVirtualGarment(params: {
  usePostgres: boolean;
  garmentId: string;
  actorId: string;
  actorLabel: string;
}): Promise<void> {
  const { usePostgres, garmentId, actorId, actorLabel } = params;
  if (usePostgres) {
    const pgDb = getDb();
    const [existing] = await pgDb
      .select()
      .from(schema.virtualGarments)
      .where(eq(schema.virtualGarments.id, garmentId));
    if (!existing) throw new VirtualFittingError('تنظیمات مدل سه‌بعدی مورد نظر یافت نشد.', 404);
    await pgDb.delete(schema.virtualGarments).where(eq(schema.virtualGarments.id, garmentId));
    await pgInsertAuditLog({
      actorId,
      actorLabel,
      action: '3D_GARMENT_DELETED',
      entityType: 'virtual_garment',
      entityId: garmentId,
      details: `حذف اتصال سه‌بعدی «${existing.titleFa}»`,
    });
    return;
  }

  await withTransaction((db) => {
    const s = ensureVirtualFittingInMemoryStore(db);
    const existing = s.virtualGarments.find((g) => g.id === garmentId);
    if (!existing) throw new VirtualFittingError('تنظیمات مدل سه‌بعدی مورد نظر یافت نشد.', 404);
    db.virtualGarments = s.virtualGarments.filter((g) => g.id !== garmentId);
    db.garmentMaterials = s.garmentMaterials.filter((m) => m.garmentId !== garmentId);
    db.garmentVariants = s.garmentVariants.filter((v) => v.garmentId !== garmentId);
    db.garmentSizes = s.garmentSizes.filter((sz) => sz.garmentId !== garmentId);
    db.auditLogs.unshift({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      actorId,
      actorLabel,
      action: '3D_GARMENT_DELETED',
      entityType: 'virtual_garment',
      entityId: garmentId,
      details: `حذف اتصال سه‌بعدی «${existing.titleFa}»`,
      createdAt: new Date().toISOString(),
    });
  });
}

export async function deleteAdmin3dAsset(params: {
  usePostgres: boolean;
  assetId: string;
  actorId: string;
  actorLabel: string;
}): Promise<void> {
  const { usePostgres, assetId, actorId, actorLabel } = params;
  const { slice } = await getSliceAndProducts(usePostgres);
  const asset = slice.virtualFittingAssets.find((a) => a.id === assetId);
  if (!asset) {
    throw new VirtualFittingError('فایل سه‌بعدی مورد نظر یافت نشد.', 404);
  }
  if (asset.storageKey.startsWith('builtin/')) {
    throw new VirtualFittingError('فایل‌های پایه استودیوی نارین قابل حذف نیستند.', 400);
  }

  const inUse =
    slice.virtualAvatars.some((av) => av.baseAssetId === assetId) ||
    slice.virtualGarments.some((g) => g.glbAssetId === assetId) ||
    slice.garmentMaterials.some(
      (m) =>
        m.albedoAssetId === assetId ||
        m.normalAssetId === assetId ||
        m.roughnessAssetId === assetId ||
        m.aoAssetId === assetId,
    );

  if (inUse) {
    throw new VirtualFittingError(
      'این فایل هم‌اکنون به یک محصول یا مانکن متصل است و ابتدا باید جایگزین یا قطع اتصال شود.',
      409,
    );
  }

  if (usePostgres) {
    const pgDb = getDb();
    await pgDb.delete(schema.virtualFittingAssets).where(eq(schema.virtualFittingAssets.id, assetId));
    await pgInsertAuditLog({
      actorId,
      actorLabel,
      action: '3D_ASSET_DELETED',
      entityType: 'virtual_fitting_asset',
      entityId: assetId,
      details: `حذف فایل سه‌بعدی «${asset.originalFilename}»`,
    });
  } else {
    await withTransaction((db) => {
      const s = ensureVirtualFittingInMemoryStore(db);
      db.virtualFittingAssets = s.virtualFittingAssets.filter((a) => a.id !== assetId);
      db.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId,
        actorLabel,
        action: '3D_ASSET_DELETED',
        entityType: 'virtual_fitting_asset',
        entityId: assetId,
        details: `حذف فایل سه‌بعدی «${asset.originalFilename}»`,
        createdAt: new Date().toISOString(),
      });
    });
  }

  deleteUploaded3dFile(asset.storageKey);
}

export async function updateVirtualFittingSettings(params: {
  usePostgres: boolean;
  patch: Partial<VirtualFittingSettings>;
  actorId: string;
  actorLabel: string;
}): Promise<VirtualFittingSettings> {
  const { usePostgres, patch, actorId, actorLabel } = params;
  const now = new Date().toISOString();
  const { slice } = await getSliceAndProducts(usePostgres);
  const current = slice.virtualFittingSettings;

  const updated: VirtualFittingSettings = {
    ...current,
    ...(typeof patch.enable3dStorefront === 'boolean'
      ? { enable3dStorefront: patch.enable3dStorefront }
      : {}),
    ...(patch.defaultBodyType &&
    ['slim', 'regular', 'curvy', 'plus_size'].includes(patch.defaultBodyType)
      ? { defaultBodyType: patch.defaultBodyType }
      : {}),
    ...(patch.studioLightingPreset &&
    ['atelier_warm', 'daylight_soft', 'editorial_contrast'].includes(patch.studioLightingPreset)
      ? { studioLightingPreset: patch.studioLightingPreset }
      : {}),
    ...(typeof patch.backgroundHex === 'string' && /^#[0-9a-fA-F]{6}$/.test(patch.backgroundHex)
      ? { backgroundHex: patch.backgroundHex }
      : {}),
    ...(patch.maxGlbSizeMb !== undefined
      ? { maxGlbSizeMb: Math.round(clampFinite(patch.maxGlbSizeMb, 50, 5, 100)) }
      : {}),
    ...(typeof patch.allowMobile3d === 'boolean' ? { allowMobile3d: patch.allowMobile3d } : {}),
    updatedAt: now,
  };

  if (usePostgres) {
    const pgDb = getDb();
    await pgDb
      .update(schema.virtualFittingSettings)
      .set({
        enable3dStorefront: updated.enable3dStorefront,
        defaultBodyType: updated.defaultBodyType,
        studioLightingPreset: updated.studioLightingPreset,
        backgroundHex: updated.backgroundHex,
        maxGlbSizeMb: updated.maxGlbSizeMb,
        allowMobile3d: updated.allowMobile3d,
        updatedAt: new Date(now),
      })
      .where(eq(schema.virtualFittingSettings.id, 'global'));
    await pgInsertAuditLog({
      actorId,
      actorLabel,
      action: '3D_SETTINGS_UPDATED',
      entityType: 'virtual_fitting_settings',
      entityId: 'global',
      details: 'به‌روزرسانی تنظیمات نمایشگر سه‌بعدی نارین',
    });
    return updated;
  }

  await withTransaction((db) => {
    const s = ensureVirtualFittingInMemoryStore(db);
    db.virtualFittingSettings = updated;
    if (!s.virtualFittingSettings) db.virtualFittingSettings = updated;
    db.auditLogs.unshift({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      actorId,
      actorLabel,
      action: '3D_SETTINGS_UPDATED',
      entityType: 'virtual_fitting_settings',
      entityId: 'global',
      details: 'به‌روزرسانی تنظیمات نمایشگر سه‌بعدی نارین',
      createdAt: now,
    });
  });
  return updated;
}
