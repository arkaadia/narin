import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  CheckCircle2,
  Eye,
  Plus,
  RefreshCw,
  Save,
  Sliders,
  Trash2,
  Upload,
} from 'lucide-react';
import { toPersianDigits } from '../../../lib/formatters.ts';
import type { Product } from '../../../types/ecommerce.ts';

const Mannequin3DCanvas = lazy(() =>
  import('../components/Mannequin3DCanvas.tsx').then((m) => ({
    default: m.Mannequin3DCanvas,
  })),
);
import {
  type Admin3dOverviewResponse,
  type UpsertGarmentPayload,
  virtualFittingApi,
} from '../services/virtualFittingApi.ts';
import type {
  FabricPreset,
  FittingAssetKind,
  GarmentPreparationStatus,
  MannequinBodyType,
} from '../types/index.ts';

const STATUS_LABELS: Record<GarmentPreparationStatus, { label: string; badge: string }> = {
  no_3d_model: { label: 'بدون مدل سه‌بعدی', badge: 'bg-[#F5F5F4] text-[#78716C] border-[#E7E5E4]' },
  pending_preparation: {
    label: 'در انتظار آماده‌سازی',
    badge: 'bg-[#FAF5E8] text-[#8B6B2E] border-[#E7D8B5]',
  },
  ready_for_review: {
    label: 'آماده بازبینی',
    badge: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  },
  approved: { label: 'تاییدشده', badge: 'bg-[#F0FDF4] text-[#166534] border-[#BBF7D0]' },
  published: { label: 'منتشرشده در فروشگاه', badge: 'bg-[#292524] text-white border-[#292524]' },
  error: { label: 'خطا / نیاز به اصلاح', badge: 'bg-[#FDF2F2] text-[#8B3A3A] border-[#E5B8B8]' },
};

const FABRIC_PRESETS: Array<{
  id: FabricPreset;
  label: string;
  roughness: number;
  sheen: number;
  sheenRoughness: number;
  metalness: number;
  opacity: number;
}> = [
  { id: 'silk', label: 'ابریشم توت ۲۲ موم', roughness: 0.28, sheen: 0.92, sheenRoughness: 0.26, metalness: 0.04, opacity: 1 },
  { id: 'satin', label: 'ساتن براق', roughness: 0.32, sheen: 0.85, sheenRoughness: 0.3, metalness: 0.05, opacity: 0.98 },
  { id: 'lace', label: 'دانتل و توری فرانسوی', roughness: 0.62, sheen: 0.55, sheenRoughness: 0.65, metalness: 0.01, opacity: 0.94 },
  { id: 'modal', label: 'مودال نرم و لطیف', roughness: 0.55, sheen: 0.45, sheenRoughness: 0.6, metalness: 0, opacity: 1 },
  { id: 'cotton', label: 'پنبه ارگانیک مات', roughness: 0.78, sheen: 0.35, sheenRoughness: 0.72, metalness: 0, opacity: 1 },
  { id: 'mesh', label: 'میکروتور شفاف', roughness: 0.48, sheen: 0.65, sheenRoughness: 0.45, metalness: 0.02, opacity: 0.9 },
];

const BODY_TYPES: Array<{ id: MannequinBodyType; label: string }> = [
  { id: 'slim', label: 'اسلیم' },
  { id: 'regular', label: 'استاندارد' },
  { id: 'curvy', label: 'منحنی / پر' },
  { id: 'plus_size', label: 'پلاس‌سایز' },
];

interface Narin3dStudioPanelProps {
  products: Product[];
  showToast: (msg: string) => void;
}

export function Narin3dStudioPanel({ products, showToast }: Narin3dStudioPanelProps) {
  const [studio, setStudio] = useState<Admin3dOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<FittingAssetKind | null>(null);

  const [selectedProductId, setSelectedProductId] = useState<string>(products[0]?.id || '');
  const [previewBodyType, setPreviewBodyType] = useState<MannequinBodyType>('regular');
  const [previewColorHex, setPreviewColorHex] = useState<string>('#C89B9B');

  // Editable draft for selected product's 3D garment
  const [draft, setDraft] = useState<UpsertGarmentPayload | null>(null);

  const loadStudio = useCallback(async () => {
    setLoading(true);
    try {
      const data = await virtualFittingApi.getAdminOverview();
      setStudio(data);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در بارگذاری استودیو سه‌بعدی');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadStudio();
  }, [loadStudio]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || products[0] || null,
    [products, selectedProductId],
  );

  const existingGarment = useMemo(
    () =>
      selectedProduct && studio
        ? studio.garments.find((g) => g.productId === selectedProduct.id) || null
        : null,
    [studio, selectedProduct],
  );

  // Build form draft whenever selected product or overview changes
  useEffect(() => {
    if (!selectedProduct || !studio) return;
    const g = studio.garments.find((item) => item.productId === selectedProduct.id);
    const defaultAvatarId =
      g?.avatarId || studio.avatars.find((a) => a.isDefault)?.id || studio.avatars[0]?.id || '';
    const mat = g?.materials[0];
    const firstVar = selectedProduct.variants[0];

    const initialVariants =
      g && g.variants.length > 0
        ? g.variants.map((v) => ({
            id: v.id,
            productVariantId: v.productVariantId,
            colorName: v.colorName,
            colorHex: v.colorHex,
            meshTargetName: v.meshTargetName,
            isDefault: v.isDefault,
            isActive: v.isActive,
          }))
        : Array.from(
            new Map(
              selectedProduct.variants.map((pv, idx) => [
                pv.colorHex.toLowerCase(),
                {
                  productVariantId: pv.id,
                  colorName: pv.colorName,
                  colorHex: pv.colorHex,
                  meshTargetName: 'GarmentMain',
                  isDefault: idx === 0,
                  isActive: true,
                },
              ]),
            ).values(),
          );

    const initialSizes =
      g && g.sizes.length > 0
        ? g.sizes.map((s) => ({
            id: s.id,
            sizeLabel: s.sizeLabel,
            bodyType: s.bodyType,
            scaleX: s.scaleX,
            scaleY: s.scaleY,
            scaleZ: s.scaleZ,
            offsetX: s.offsetX,
            offsetY: s.offsetY,
            offsetZ: s.offsetZ,
            fitNotesFa: s.fitNotesFa,
          }))
        : Array.from(new Set(selectedProduct.variants.map((v) => v.size))).map((sz, idx) => ({
            sizeLabel: sz,
            bodyType: (['slim', 'regular', 'curvy', 'plus_size'][idx % 4] ||
              'regular') as MannequinBodyType,
            scaleX: 1,
            scaleY: 1,
            scaleZ: 1,
            offsetX: 0,
            offsetY: 0,
            offsetZ: 0,
            fitNotesFa: `تن‌خور سایز ${sz}`,
          }));

    const baseColor = mat?.baseColorHex || firstVar?.colorHex || '#C89B9B';
    setPreviewColorHex(initialVariants[0]?.colorHex || baseColor);

    setDraft({
      productId: selectedProduct.id,
      avatarId: defaultAvatarId,
      glbAssetId: g?.glbAssetId || null,
      titleFa: g?.titleFa || `${selectedProduct.titleFa} (مدل سه‌بعدی)`,
      preparationStatus: g?.preparationStatus || 'no_3d_model',
      is3dEnabled: g?.is3dEnabled ?? false,
      positionX: g?.positionX ?? 0,
      positionY: g?.positionY ?? 0,
      positionZ: g?.positionZ ?? 0,
      rotationX: g?.rotationX ?? 0,
      rotationY: g?.rotationY ?? 0,
      rotationZ: g?.rotationZ ?? 0,
      scaleX: g?.scaleX ?? 1,
      scaleY: g?.scaleY ?? 1,
      scaleZ: g?.scaleZ ?? 1,
      fabricType: g?.fabricType || selectedProduct.materialInfo.slice(0, 80),
      drapeNotes: g?.drapeNotes || '',
      sourceWorkflow: g?.sourceWorkflow || 'Blender / Marvelous Designer GLB',
      material: {
        id: mat?.id,
        nameFa: mat?.nameFa || 'پارچه اصلی لباس',
        fabricPreset: mat?.fabricPreset || 'silk',
        baseColorHex: baseColor,
        roughness: mat?.roughness ?? 0.35,
        metalness: mat?.metalness ?? 0.03,
        sheen: mat?.sheen ?? 0.8,
        sheenRoughness: mat?.sheenRoughness ?? 0.35,
        opacity: mat?.opacity ?? 1,
        albedoAssetId: mat?.albedoAssetId || null,
        normalAssetId: mat?.normalAssetId || null,
        roughnessAssetId: mat?.roughnessAssetId || null,
        aoAssetId: mat?.aoAssetId || null,
      },
      variants: initialVariants,
      sizes: initialSizes,
    });
  }, [selectedProduct, studio]);

  const assetUrlMap = useMemo(() => {
    const map = new Map<string, string>();
    studio?.assets.forEach((a) => map.set(a.id, a.url));
    return map;
  }, [studio]);

  const handleUploadAsset = async (kind: FittingAssetKind, file: File | undefined) => {
    if (!file || !draft) return;
    setUploadingKind(kind);
    try {
      const res = await virtualFittingApi.uploadAsset(file, kind);
      await loadStudio();
      if (kind === 'garment_glb') {
        setDraft((prev) =>
          prev
            ? {
                ...prev,
                glbAssetId: res.asset.id,
                preparationStatus:
                  prev.preparationStatus === 'no_3d_model'
                    ? 'ready_for_review'
                    : prev.preparationStatus,
              }
            : prev,
        );
      } else if (kind === 'texture_albedo') {
        setDraft((prev) =>
          prev && prev.material
            ? { ...prev, material: { ...prev.material, albedoAssetId: res.asset.id } }
            : prev,
        );
      } else if (kind === 'texture_normal') {
        setDraft((prev) =>
          prev && prev.material
            ? { ...prev, material: { ...prev.material, normalAssetId: res.asset.id } }
            : prev,
        );
      } else if (kind === 'texture_roughness') {
        setDraft((prev) =>
          prev && prev.material
            ? { ...prev, material: { ...prev.material, roughnessAssetId: res.asset.id } }
            : prev,
        );
      } else if (kind === 'texture_ao') {
        setDraft((prev) =>
          prev && prev.material
            ? { ...prev, material: { ...prev.material, aoAssetId: res.asset.id } }
            : prev,
        );
      }
      showToast(`فایل «${res.asset.originalFilename}» با موفقیت آپلود و بررسی شد.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'آپلود فایل ناموفق بود.');
    } finally {
      setUploadingKind(null);
    }
  };

  const handleSaveGarment = async (publishNow = false) => {
    if (!draft) return;
    const payload: UpsertGarmentPayload = publishNow
      ? { ...draft, preparationStatus: 'published', is3dEnabled: true }
      : draft;

    setSaving(true);
    try {
      await virtualFittingApi.saveGarment(payload);
      await loadStudio();
      showToast(
        publishNow
          ? 'مدل سه‌بعدی با موفقیت ذخیره و در صفحه محصول منتشر شد.'
          : 'تنظیمات مدل سه‌بعدی با موفقیت ذخیره شد.',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در ذخیره مدل سه‌بعدی');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGarment = async () => {
    if (!existingGarment) return;
    setSaving(true);
    try {
      await virtualFittingApi.deleteGarment(existingGarment.id);
      await loadStudio();
      showToast('اتصال مدل سه‌بعدی از این محصول حذف شد.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در حذف مدل سه‌بعدی');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !studio || !draft || !selectedProduct) {
    return (
      <div className="bg-white border border-[#E8DFD2] rounded-xl p-8 text-center text-xs text-[#78716C]">
        در حال راه‌اندازی استودیو سه‌بعدی نارین (NARIN 3D STUDIO)...
      </div>
    );
  }

  const activeAvatar =
    studio.avatars.find((a) => a.id === draft.avatarId) || studio.avatars[0] || null;
  const activeGlbAsset = draft.glbAssetId
    ? studio.assets.find((a) => a.id === draft.glbAssetId) || null
    : null;

  const garmentAssets = studio.assets.filter((a) => a.assetKind === 'garment_glb');
  const textureAssets = studio.assets.filter((a) => a.assetKind.startsWith('texture_'));

  return (
    <div className="space-y-6">
      {/* Studio Header & Global Engine Settings */}
      <div className="bg-white border border-[#E8DFD2] rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#F3EDE3] pb-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9E5A5A]">
              <Box className="w-4 h-4" />
              <span>NARIN 3D STUDIO · موتور بومی مدیریت لباس سه‌بعدی</span>
            </div>
            <h2 className="text-lg font-bold text-[#292524]">
              آماده‌سازی، ترازبندی و انتشار مدل‌های سه‌بعدی محصولات
            </h2>
            <p className="text-xs text-[#78716C]">
              فایل‌های GLB و بافت پارچه را آپلود کنید، روی مانکن تراز کنید و بدون وابستگی به هوش مصنوعی در صفحه محصول منتشر نمایید.
            </p>
          </div>
          <button
            type="button"
            onClick={loadStudio}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg text-xs hover:border-[#292524] self-start"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>بروزرسانی داده‌ها</span>
          </button>
        </div>

        {/* Global Storefront 3D Engine Settings */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs items-end">
          <label className="flex items-center gap-2 bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl px-3.5 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={studio.settings.enable3dStorefront}
              onChange={async (e) => {
                await virtualFittingApi.updateSettings({ enable3dStorefront: e.target.checked });
                await loadStudio();
                showToast('وضعیت نمایش سه‌بعدی در فروشگاه به‌روزرسانی شد.');
              }}
              className="accent-[#292524]"
            />
            <span className="font-medium text-[#292524]">فعال در فروشگاه مشتریان</span>
          </label>

          <label className="flex items-center gap-2 bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl px-3.5 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={studio.settings.allowMobile3d}
              onChange={async (e) => {
                await virtualFittingApi.updateSettings({ allowMobile3d: e.target.checked });
                await loadStudio();
              }}
              className="accent-[#292524]"
            />
            <span className="font-medium text-[#292524]">اجازه نمایش سه‌بعدی در موبایل</span>
          </label>

          <div className="space-y-1">
            <label className="text-[11px] text-[#78716C]">نورپردازی استودیو</label>
            <select
              value={studio.settings.studioLightingPreset}
              onChange={async (e) => {
                await virtualFittingApi.updateSettings({
                  studioLightingPreset: e.target.value as
                    | 'atelier_warm'
                    | 'daylight_soft'
                    | 'editorial_contrast',
                });
                await loadStudio();
              }}
              className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
            >
              <option value="atelier_warm">نور گرم آتلیه نارین</option>
              <option value="daylight_soft">نور روز ملایم</option>
              <option value="editorial_contrast">کنتراست ادیتوریال</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-[#78716C]">سقف حجم آپلود GLB (MB)</label>
            <input
              type="number"
              min={5}
              max={100}
              value={studio.settings.maxGlbSizeMb}
              onChange={async (e) => {
                const val = Number(e.target.value);
                if (val >= 5 && val <= 100) {
                  await virtualFittingApi.updateSettings({ maxGlbSizeMb: val });
                  await loadStudio();
                }
              }}
              className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs tabular-nums"
            />
          </div>
        </div>
      </div>

      {/* Product Selector Strip */}
      <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between text-xs font-bold text-[#292524]">
          <span>۰۱. انتخاب محصول برای مدیریت مدل سه‌بعدی</span>
          <span className="text-[11px] font-normal text-[#78716C] tabular-nums">
            {toPersianDigits(studio.garments.filter((g) => g.preparationStatus === 'published').length)}{' '}
            از {toPersianDigits(products.length)} محصول منتشرشده در ۳D
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {products.map((prod) => {
            const g = studio.garments.find((item) => item.productId === prod.id);
            const status: GarmentPreparationStatus = g?.preparationStatus || 'no_3d_model';
            const badge = STATUS_LABELS[status];
            const selected = prod.id === selectedProduct.id;
            return (
              <button
                key={prod.id}
                type="button"
                onClick={() => setSelectedProductId(prod.id)}
                className={`p-3 rounded-xl border text-right space-y-1.5 transition-colors cursor-pointer ${
                  selected
                    ? 'border-[#292524] bg-[#FAF7F2]'
                    : 'border-[#E8DFD2] bg-white hover:border-[#C89B9B]'
                }`}
              >
                <div className="text-xs font-bold text-[#292524] truncate">{prod.titleFa}</div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-[#78716C] font-mono">{prod.sku}</span>
                  <span className={`text-[10px] px-2 py-0.5 rounded-md border ${badge.badge}`}>
                    {badge.label}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Studio Workspace Split: Live 3D Stage + Inspector Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Live Interactive Preview Stage */}
        <div className="xl:col-span-6 space-y-4">
          <div className="bg-white border border-[#E8DFD2] rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-[#292524] flex items-center gap-1.5">
                <Eye className="w-4 h-4 text-[#9E5A5A]" />
                <span>پیش‌نمایش زنده روی مانکن</span>
              </div>

              <div className="flex items-center gap-1.5">
                {BODY_TYPES.map((bt) => (
                  <button
                    key={bt.id}
                    type="button"
                    onClick={() => setPreviewBodyType(bt.id)}
                    className={`px-2.5 py-1 text-[11px] rounded-lg border cursor-pointer ${
                      previewBodyType === bt.id
                        ? 'bg-[#292524] text-white border-[#292524]'
                        : 'bg-[#FAF7F2] text-[#57534E] border-[#E8DFD2]'
                    }`}
                  >
                    {bt.label}
                  </button>
                ))}
              </div>
            </div>

            <Suspense
              fallback={
                <div className="h-[460px] rounded-2xl border border-[#E8DFD2] bg-[#FAF7F2] flex flex-col items-center justify-center gap-2 text-xs text-[#78716C]">
                  <div className="w-7 h-7 rounded-full border-2 border-[#C89B9B] border-t-[#292524] animate-spin" />
                  <span>در حال بارگذاری پیش‌نمایش سه‌بعدی...</span>
                </div>
              }
            >
              <Mannequin3DCanvas
                mannequinUrl={activeAvatar?.assetUrl || null}
                garmentUrl={activeGlbAsset?.url || null}
                bodyType={previewBodyType}
                transform={{
                  positionX: draft.positionX,
                  positionY: draft.positionY,
                  positionZ: draft.positionZ,
                  rotationX: draft.rotationX,
                  rotationY: draft.rotationY,
                  rotationZ: draft.rotationZ,
                  scaleX: draft.scaleX,
                  scaleY: draft.scaleY,
                  scaleZ: draft.scaleZ,
                }}
                appearance={
                  draft.material
                    ? {
                        colorHex: previewColorHex || draft.material.baseColorHex,
                        fabricPreset: draft.material.fabricPreset,
                        roughness: draft.material.roughness,
                        metalness: draft.material.metalness,
                        sheen: draft.material.sheen,
                        sheenRoughness: draft.material.sheenRoughness,
                        opacity: draft.material.opacity,
                        albedoUrl: draft.material.albedoAssetId
                          ? assetUrlMap.get(draft.material.albedoAssetId) || null
                          : null,
                        normalUrl: draft.material.normalAssetId
                          ? assetUrlMap.get(draft.material.normalAssetId) || null
                          : null,
                        roughnessUrl: draft.material.roughnessAssetId
                          ? assetUrlMap.get(draft.material.roughnessAssetId) || null
                          : null,
                        aoUrl: draft.material.aoAssetId
                          ? assetUrlMap.get(draft.material.aoAssetId) || null
                          : null,
                      }
                    : null
                }
                backgroundHex={studio.settings.backgroundHex}
                lightingPreset={studio.settings.studioLightingPreset}
                badgeTitle={selectedProduct.titleFa}
                badgeSubtitle={activeGlbAsset ? activeGlbAsset.originalFilename : 'بدون فایل لباس .glb'}
                fallbackImageUrl={selectedProduct.images[0]}
                heightClassName="h-[460px]"
              />
            </Suspense>

            {activeGlbAsset && (
              <div className="grid grid-cols-3 gap-2 text-[11px] bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-3 tabular-nums">
                <div>
                  <span className="text-[#78716C]">تعداد مش / مثلث: </span>
                  <strong className="text-[#292524]">
                    {toPersianDigits(activeGlbAsset.meshCount)} /{' '}
                    {toPersianDigits(activeGlbAsset.triangleCount)}
                  </strong>
                </div>
                <div>
                  <span className="text-[#78716C]">حجم فایل: </span>
                  <strong className="text-[#292524]">
                    {toPersianDigits(Math.round(activeGlbAsset.fileSizeBytes / 1024))} KB
                  </strong>
                </div>
                <div>
                  <span className="text-[#78716C]">Morph Targets: </span>
                  <strong className="text-[#292524]">
                    {activeGlbAsset.morphTargets.length > 0
                      ? activeGlbAsset.morphTargets.join('، ')
                      : 'مقیاس خودکار'}
                  </strong>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Studio Configuration Controls */}
        <div className="xl:col-span-6 space-y-5">
          {/* Asset Upload & Selection */}
          <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#292524]">۰۲. فایل مدل سه‌بعدی (GLB) و بافت‌ها</h3>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#292524] text-white text-[11px] font-medium rounded-lg cursor-pointer hover:bg-[#44403C]">
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {uploadingKind === 'garment_glb' ? 'در حال آپلود...' : 'آپلود / جایگزینی .glb لباس'}
                </span>
                <input
                  type="file"
                  accept=".glb"
                  className="hidden"
                  onChange={(e) => {
                    handleUploadAsset('garment_glb', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="text-[11px] text-[#78716C]">انتخاب فایل GLB لباس متصل‌شده</label>
                <select
                  value={draft.glbAssetId || ''}
                  onChange={(e) =>
                    setDraft((prev) =>
                      prev ? { ...prev, glbAssetId: e.target.value || null } : prev,
                    )
                  }
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                >
                  <option value="">-- بدون فایل GLB --</option>
                  {garmentAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.originalFilename} ({Math.round(a.fileSizeBytes / 1024)} KB)
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] text-[#78716C]">مانکن پایه نمایش</label>
                <select
                  value={draft.avatarId}
                  onChange={(e) =>
                    setDraft((prev) => (prev ? { ...prev, avatarId: e.target.value } : prev))
                  }
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                >
                  {studio.avatars.map((av) => (
                    <option key={av.id} value={av.id}>
                      {av.nameFa} ({toPersianDigits(av.heightCm)} cm)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Optional PBR Textures Upload */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-[#F3EDE3]">
              {(
                [
                  ['texture_albedo', 'بافت رنگ (Albedo)', 'albedoAssetId'],
                  ['texture_normal', 'نقشه برجستگی (Normal)', 'normalAssetId'],
                  ['texture_roughness', 'زبری (Roughness)', 'roughnessAssetId'],
                  ['texture_ao', 'سایه (AO)', 'aoAssetId'],
                ] as const
              ).map(([kind, label, field]) => {
                const currentId = draft.material?.[field] || null;
                return (
                  <div key={kind} className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-2.5 space-y-1.5">
                    <div className="text-[10px] font-semibold text-[#292524] truncate">{label}</div>
                    <div className="flex items-center justify-between gap-1">
                      <label className="text-[10px] px-2 py-1 bg-white border border-[#E8DFD2] rounded cursor-pointer hover:border-[#292524]">
                        {uploadingKind === kind ? '...' : currentId ? 'جایگزینی' : 'آپلود'}
                        <input
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp,.ktx2"
                          className="hidden"
                          onChange={(e) => {
                            handleUploadAsset(kind, e.target.files?.[0]);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {currentId && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraft((prev) =>
                              prev && prev.material
                                ? { ...prev, material: { ...prev.material, [field]: null } }
                                : prev,
                            )
                          }
                          className="text-[10px] text-[#9E5A5A] hover:underline cursor-pointer"
                        >
                          حذف
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3D Alignment (Position, Rotation, Scale) */}
          <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#292524] flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-[#9E5A5A]" />
                <span>۰۳. ترازبندی دقیق مکان، چرخش و مقیاس روی مانکن</span>
              </h3>
              <button
                type="button"
                onClick={() =>
                  setDraft((prev) =>
                    prev
                      ? {
                          ...prev,
                          positionX: 0,
                          positionY: 0,
                          positionZ: 0,
                          rotationX: 0,
                          rotationY: 0,
                          rotationZ: 0,
                          scaleX: 1,
                          scaleY: 1,
                          scaleZ: 1,
                        }
                      : prev,
                  )
                }
                className="text-[11px] text-[#78716C] hover:text-[#292524] cursor-pointer"
              >
                بازنشانی تراز
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11px]">
              {(
                [
                  ['positionX', 'موقعیت X', -0.4, 0.4, 0.005],
                  ['positionY', 'موقعیت Y', -0.4, 0.4, 0.005],
                  ['positionZ', 'موقعیت Z', -0.4, 0.4, 0.005],
                  ['rotationY', 'چرخش افقی Y°', -180, 180, 1],
                  ['scaleX', 'مقیاس عرض X', 0.6, 1.5, 0.01],
                  ['scaleY', 'مقیاس ارتفاع Y', 0.6, 1.5, 0.01],
                  ['scaleZ', 'مقیاس عمق Z', 0.6, 1.5, 0.01],
                ] as const
              ).map(([key, label, min, max, step]) => (
                <div key={key} className="space-y-1 bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[#57534E]">{label}</span>
                    <span className="font-mono font-semibold text-[#292524]" dir="ltr">
                      {Number(draft[key]).toFixed(key === 'rotationY' ? 0 : 2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={min}
                    max={max}
                    step={step}
                    value={draft[key]}
                    onChange={(e) =>
                      setDraft((prev) =>
                        prev ? { ...prev, [key]: Number(e.target.value) } : prev,
                      )
                    }
                    className="w-full accent-[#292524]"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Fabric & Color Variants */}
          {draft.material && (
            <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 space-y-4">
              <h3 className="text-xs font-bold text-[#292524]">۰۴. جنس پارچه، رنگ‌ها و سایزبندی ۳D</h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#78716C]">الگوی فیزیکی پارچه</label>
                  <select
                    value={draft.material.fabricPreset}
                    onChange={(e) => {
                      const preset = FABRIC_PRESETS.find((f) => f.id === e.target.value);
                      if (!preset) return;
                      setDraft((prev) =>
                        prev && prev.material
                          ? {
                              ...prev,
                              fabricType: preset.label,
                              material: {
                                ...prev.material,
                                fabricPreset: preset.id,
                                nameFa: preset.label,
                                roughness: preset.roughness,
                                sheen: preset.sheen,
                                sheenRoughness: preset.sheenRoughness,
                                metalness: preset.metalness,
                                opacity: preset.opacity,
                              },
                            }
                          : prev,
                      );
                    }}
                    className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-2.5 py-2 text-xs"
                  >
                    {FABRIC_PRESETS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#78716C]">زبری (Roughness)</label>
                  <input
                    type="range"
                    min={0.05}
                    max={1}
                    step={0.01}
                    value={draft.material.roughness}
                    onChange={(e) =>
                      setDraft((prev) =>
                        prev && prev.material
                          ? {
                              ...prev,
                              material: { ...prev.material, roughness: Number(e.target.value) },
                            }
                          : prev,
                      )
                    }
                    className="w-full accent-[#292524] mt-2"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-[#78716C]">درخشش ابریشم (Sheen)</label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={draft.material.sheen}
                    onChange={(e) =>
                      setDraft((prev) =>
                        prev && prev.material
                          ? { ...prev, material: { ...prev.material, sheen: Number(e.target.value) } }
                          : prev,
                      )
                    }
                    className="w-full accent-[#292524] mt-2"
                  />
                </div>
              </div>

              {/* Variants Color Swatches */}
              <div className="space-y-2 pt-2 border-t border-[#F3EDE3]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#292524]">رنگ‌های قابل نمایش در مدل ۳D</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              variants: [
                                ...(prev.variants || []),
                                {
                                  productVariantId: null,
                                  colorName: 'رنگ جدید',
                                  colorHex: '#C89B9B',
                                  meshTargetName: 'GarmentMain',
                                  isDefault: (prev.variants?.length || 0) === 0,
                                  isActive: true,
                                },
                              ],
                            }
                          : prev,
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] text-[#292524] hover:underline cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>افزودن رنگ</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {(draft.variants || []).map((v, idx) => (
                    <div
                      key={`${v.colorName}-${idx}`}
                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                        previewColorHex.toLowerCase() === v.colorHex.toLowerCase()
                          ? 'border-[#292524] bg-[#FAF7F2]'
                          : 'border-[#E8DFD2] bg-white'
                      }`}
                    >
                      <input
                        type="color"
                        value={v.colorHex}
                        onChange={(e) => {
                          const hex = e.target.value;
                          setPreviewColorHex(hex);
                          setDraft((prev) => {
                            if (!prev) return prev;
                            const nextVars = [...(prev.variants || [])];
                            nextVars[idx] = { ...nextVars[idx], colorHex: hex };
                            return { ...prev, variants: nextVars };
                          });
                        }}
                        className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent p-0"
                      />
                      <input
                        type="text"
                        value={v.colorName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDraft((prev) => {
                            if (!prev) return prev;
                            const nextVars = [...(prev.variants || [])];
                            nextVars[idx] = { ...nextVars[idx], colorName: val };
                            return { ...prev, variants: nextVars };
                          });
                        }}
                        onClick={() => setPreviewColorHex(v.colorHex)}
                        className="w-24 bg-transparent text-xs focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Drape Notes */}
              <div className="space-y-1">
                <label className="text-[11px] text-[#78716C]">توضیحات ریزش و ایستایی پارچه روی مانکن</label>
                <input
                  type="text"
                  value={draft.drapeNotes}
                  onChange={(e) =>
                    setDraft((prev) => (prev ? { ...prev, drapeNotes: e.target.value } : prev))
                  }
                  placeholder="مثلاً: ریزش نرم روی سرشانه با قزن برنجی ظریف"
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                />
              </div>
            </div>
          )}

          {/* Status Workflow & Publish Bar */}
          <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 space-y-4">
            <h3 className="text-xs font-bold text-[#292524]">۰۵. وضعیت آماده‌سازی و انتشار</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs items-center">
              <div className="space-y-1">
                <label className="text-[11px] text-[#78716C]">مرحله فعلی آماده‌سازی</label>
                <select
                  value={draft.preparationStatus}
                  onChange={(e) =>
                    setDraft((prev) =>
                      prev
                        ? {
                            ...prev,
                            preparationStatus: e.target.value as GarmentPreparationStatus,
                          }
                        : prev,
                    )
                  }
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                >
                  {(Object.keys(STATUS_LABELS) as GarmentPreparationStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {STATUS_LABELS[st].label}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-2 bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl px-3.5 py-2.5 mt-4 sm:mt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.is3dEnabled}
                  onChange={(e) =>
                    setDraft((prev) =>
                      prev ? { ...prev, is3dEnabled: e.target.checked } : prev,
                    )
                  }
                  className="accent-[#292524]"
                />
                <span className="font-medium text-[#292524]">فعال‌سازی نمایش ۳D برای این محصول</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => handleSaveGarment(false)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-white border border-[#292524] text-[#292524] text-xs font-medium rounded-xl hover:bg-[#FAF7F2] disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>ذخیره پیش‌نویس</span>
              </button>

              <button
                type="button"
                disabled={saving || !draft.glbAssetId}
                onClick={() => handleSaveGarment(true)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 bg-[#292524] text-white text-xs font-medium rounded-xl hover:bg-[#44403C] disabled:opacity-40 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>انتشار روی محصول</span>
              </button>

              {existingGarment && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDeleteGarment}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs text-[#8B3A3A] hover:bg-[#FDF2F2] rounded-xl mr-auto cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف مدل ۳D محصول</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Asset Library (Uploaded & Built-in GLBs / Textures) */}
      <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-[#292524]">کتابخانه فایل‌های سه‌بعدی و بافت‌ها</span>
          <span className="text-[#78716C] tabular-nums">
            {toPersianDigits(studio.assets.length)} فایل روی سرور محلی
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E8DFD2] text-[#78716C]">
                <th className="py-2 px-3">نام فایل</th>
                <th className="py-2 px-3">نوع</th>
                <th className="py-2 px-3">مثلث‌ها / مش</th>
                <th className="py-2 px-3">حجم</th>
                <th className="py-2 px-3">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3EDE3] tabular-nums">
              {studio.assets.map((ast) => {
                const isBuiltin = ast.storageKey.startsWith('builtin/');
                return (
                  <tr key={ast.id}>
                    <td className="py-2 px-3 font-mono text-[11px]" dir="ltr">
                      {ast.originalFilename}
                    </td>
                    <td className="py-2 px-3">{ast.assetKind}</td>
                    <td className="py-2 px-3">
                      {ast.meshCount > 0
                        ? `${toPersianDigits(ast.triangleCount)} / ${toPersianDigits(ast.meshCount)}`
                        : '—'}
                    </td>
                    <td className="py-2 px-3">{toPersianDigits(Math.round(ast.fileSizeBytes / 1024))} KB</td>
                    <td className="py-2 px-3">
                      {isBuiltin ? (
                        <span className="text-[11px] text-[#78716C]">فایل پایه نارین</span>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await virtualFittingApi.deleteAsset(ast.id);
                              await loadStudio();
                              showToast('فایل با موفقیت حذف شد.');
                            } catch (err) {
                              showToast(
                                err instanceof Error ? err.message : 'امکان حذف فایل وجود ندارد.',
                              );
                            }
                          }}
                          className="text-[#9E5A5A] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>حذف</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
