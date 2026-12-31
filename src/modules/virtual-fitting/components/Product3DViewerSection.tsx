import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Box, Check, Eye, Ruler, ShieldCheck, Shirt } from 'lucide-react';
import type { Product, ProductVariant } from '../../../types/ecommerce.ts';
import type {
  FabricPreset,
  MannequinBodyType,
  Product3dViewBundle,
} from '../types/index.ts';
import { virtualFittingApi } from '../services/virtualFittingApi.ts';

const Mannequin3DCanvas = lazy(() =>
  import('./Mannequin3DCanvas.tsx').then((m) => ({ default: m.Mannequin3DCanvas })),
);

const BODY_TYPES: Array<{ id: MannequinBodyType; label: string; hint: string }> = [
  { id: 'slim', label: 'اسلیم (ظریف)', hint: 'S · ۷۰–۷۵' },
  { id: 'regular', label: 'استاندارد', hint: 'M · ۷۵–۸۰' },
  { id: 'curvy', label: 'منحنی / پر', hint: 'L · ۸۰–۸۵' },
  { id: 'plus_size', label: 'پلاس‌سایز', hint: 'XL · ۸۵–۹۵' },
];

interface Product3DViewerSectionProps {
  product: Product;
  selectedVariant?: ProductVariant;
  onSelectColor?: (colorName: string) => void;
  onSelectSize?: (size: string) => void;
}

export function Product3DViewerSection({
  product,
  selectedVariant,
  onSelectColor,
  onSelectSize,
}: Product3DViewerSectionProps) {
  const [bundle, setBundle] = useState<Product3dViewBundle | null>(null);
  const [checkedBundle, setCheckedBundle] = useState(false);
  const [viewerActivated, setViewerActivated] = useState(false);
  const [bodyType, setBodyType] = useState<MannequinBodyType>('regular');
  const [selected3dColorHex, setSelected3dColorHex] = useState<string>('');

  useEffect(() => {
    let active = true;
    setCheckedBundle(false);
    setViewerActivated(false);
    virtualFittingApi
      .getProductBundle(product.id)
      .then((res) => {
        if (!active) return;
        setBundle(res);
        setBodyType(res.settings.defaultBodyType || 'regular');
        setCheckedBundle(true);
      })
      .catch(() => {
        if (active) {
          setBundle(null);
          setCheckedBundle(true);
        }
      });
    return () => {
      active = false;
    };
  }, [product.id]);

  // Sync color from PDP variant selection
  useEffect(() => {
    if (selectedVariant?.colorHex) {
      setSelected3dColorHex(selectedVariant.colorHex);
    }
  }, [selectedVariant?.colorHex]);

  // Sync size recommendation -> mannequin body morph automatically
  useEffect(() => {
    if (!bundle?.garment || !selectedVariant?.size) return;
    const matchSize = bundle.garment.sizes.find(
      (s) => s.sizeLabel.toLowerCase() === selectedVariant.size.toLowerCase(),
    );
    if (matchSize) {
      setBodyType(matchSize.bodyType);
    }
  }, [bundle?.garment, selectedVariant?.size]);

  const garment = bundle?.garment || null;
  const primaryMaterial = garment?.materials[0] || null;

  const activeVariantMapping = useMemo(() => {
    if (!garment) return null;
    if (selectedVariant) {
      const byProductVar = garment.variants.find(
        (v) => v.productVariantId === selectedVariant.id,
      );
      if (byProductVar) return byProductVar;
    }
    if (selected3dColorHex) {
      const byHex = garment.variants.find(
        (v) => v.colorHex.toLowerCase() === selected3dColorHex.toLowerCase(),
      );
      if (byHex) return byHex;
    }
    return garment.variants.find((v) => v.isDefault) || garment.variants[0] || null;
  }, [garment, selectedVariant, selected3dColorHex]);

  const activeSizeProfile = useMemo(() => {
    if (!garment) return null;
    if (selectedVariant?.size) {
      const exact = garment.sizes.find(
        (s) => s.sizeLabel.toLowerCase() === selectedVariant.size.toLowerCase(),
      );
      if (exact) return exact;
    }
    return garment.sizes.find((s) => s.bodyType === bodyType) || null;
  }, [garment, selectedVariant?.size, bodyType]);

  const effectiveTransform = useMemo(() => {
    if (!garment) {
      return {
        positionX: 0,
        positionY: 0,
        positionZ: 0,
        rotationX: 0,
        rotationY: 0,
        rotationZ: 0,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
      };
    }
    return {
      positionX: garment.positionX + (activeSizeProfile?.offsetX || 0),
      positionY: garment.positionY + (activeSizeProfile?.offsetY || 0),
      positionZ: garment.positionZ + (activeSizeProfile?.offsetZ || 0),
      rotationX: garment.rotationX,
      rotationY: garment.rotationY,
      rotationZ: garment.rotationZ,
      scaleX: garment.scaleX * (activeSizeProfile?.scaleX || 1),
      scaleY: garment.scaleY * (activeSizeProfile?.scaleY || 1),
      scaleZ: garment.scaleZ * (activeSizeProfile?.scaleZ || 1),
    };
  }, [garment, activeSizeProfile]);

  const effectiveAppearance = useMemo(() => {
    const colorHex =
      selected3dColorHex ||
      activeVariantMapping?.colorHex ||
      selectedVariant?.colorHex ||
      primaryMaterial?.baseColorHex ||
      '#C89B9B';

    return {
      colorHex,
      fabricPreset: (primaryMaterial?.fabricPreset || 'silk') as FabricPreset,
      roughness: primaryMaterial?.roughness ?? 0.35,
      metalness: primaryMaterial?.metalness ?? 0.03,
      sheen: primaryMaterial?.sheen ?? 0.8,
      sheenRoughness: primaryMaterial?.sheenRoughness ?? 0.35,
      opacity: primaryMaterial?.opacity ?? 1,
      albedoUrl: primaryMaterial?.albedoAssetId
        ? garment?.textureUrls[primaryMaterial.albedoAssetId] || null
        : null,
      normalUrl: primaryMaterial?.normalAssetId
        ? garment?.textureUrls[primaryMaterial.normalAssetId] || null
        : null,
      roughnessUrl: primaryMaterial?.roughnessAssetId
        ? garment?.textureUrls[primaryMaterial.roughnessAssetId] || null
        : null,
      aoUrl: primaryMaterial?.aoAssetId
        ? garment?.textureUrls[primaryMaterial.aoAssetId] || null
        : null,
    };
  }, [
    selected3dColorHex,
    activeVariantMapping,
    selectedVariant?.colorHex,
    primaryMaterial,
    garment?.textureUrls,
  ]);

  if (!checkedBundle) {
    return null;
  }

  // Graceful fallback when product has no published 3D model
  if (!bundle?.enabled || !garment || !garment.glbUrl || !garment.avatarUrl) {
    return (
      <section
        id="narin-3d-mannequin-section"
        className="mt-10 bg-white border border-[#E8DFD2] rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#E8DFD2] flex items-center justify-center shrink-0">
            <Shirt className="w-5 h-5 text-[#9E5A5A]" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-[#292524]">نمایش سه‌بعدی روی مانکن</h2>
            <p className="text-xs text-[#78716C] leading-relaxed">
              مدل سه‌بعدی اختصاصی برای این محصول هنوز منتشر نشده است. می‌توانید از گالری تصاویر باکیفیت و جدول راهنمای سایز دقیق در بالا استفاده کنید.
            </p>
          </div>
        </div>
        <span className="text-[11px] font-medium text-[#78716C] bg-[#FAF7F2] border border-[#E8DFD2] px-3 py-1.5 rounded-lg self-start sm:self-auto whitespace-nowrap">
          فقط گالری تصویر
        </span>
      </section>
    );
  }

  // Collect all swatch options combining product variants & garment color mappings
  const colorSwatches = Array.from(
    new Map<string, { colorName: string; colorHex: string }>([
      ...product.variants.map(
        (v): [string, { colorName: string; colorHex: string }] => [
          v.colorHex.toLowerCase(),
          { colorName: v.colorName, colorHex: v.colorHex },
        ],
      ),
      ...garment.variants.map(
        (v): [string, { colorName: string; colorHex: string }] => [
          v.colorHex.toLowerCase(),
          { colorName: v.colorName, colorHex: v.colorHex },
        ],
      ),
    ]).values(),
  );

  return (
    <section
      id="narin-3d-mannequin-section"
      className="mt-10 sm:mt-12 bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 lg:p-8 space-y-5 sm:space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#F3EDE3]">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9E5A5A]">
            <Box className="w-4 h-4" />
            <span>موتور رندر سه‌بعدی اختصاصی نارین</span>
          </div>
          <h2 className="text-xl font-bold text-[#292524]">
            مشاهده روی مانکن سه‌بعدی (نمای ۳۶۰ درجه واقعی)
          </h2>
          <p className="text-xs text-[#57534E]">
            تن‌خور لباس را روی مانکن آناتومیک از تمام زوایا بررسی کنید و فرم اندام و رنگ را به‌صورت زنده تغییر دهید.
          </p>
        </div>

        {!viewerActivated && (
          <button
            type="button"
            onClick={() => setViewerActivated(true)}
            className="inline-flex items-center gap-2 px-5 py-3 bg-[#292524] text-white text-xs sm:text-sm font-medium rounded-xl hover:bg-[#44403C] transition-colors shrink-0 cursor-pointer"
          >
            <Eye className="w-4 h-4" />
            <span>فعال‌سازی نمایش سه‌بعدی</span>
          </button>
        )}
      </div>

      {!viewerActivated ? (
        <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-2xl p-6 sm:p-8 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="space-y-3 max-w-xl">
            <div className="text-sm font-bold text-[#292524]">
              آماده نمایش تعاملی روی {garment.avatar?.nameFa || 'مانکن استودیویی نارین'}
            </div>
            <p className="text-xs text-[#57534E] leading-relaxed">
              فایل سه‌بعدی این لباس ({garment.fabricType || primaryMaterial?.nameFa || 'پارچه آتلیه'}) به‌صورت بهینه و مستقیم از سرور امن نارین بارگذاری می‌شود. پس از فعال‌سازی می‌توانید مانکن را بچرخانید، زوم کنید و فرم اندام را تغییر دهید.
            </p>
            <div className="flex flex-wrap gap-4 text-[11px] text-[#78716C] pt-1">
              <span className="inline-flex items-center gap-1">
                <Check className="w-3.5 h-3.5 text-[#9E5A5A]" /> چرخش ۳۶۰ درجه با ماوس و لمس
              </span>
              <span className="inline-flex items-center gap-1">
                <Check className="w-3.5 h-3.5 text-[#9E5A5A]" /> ۴ فرم اندام استاندارد تا پلاس‌سایز
              </span>
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-[#9E5A5A]" /> پردازش داخلی بدون ارسال تصویر
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setViewerActivated(true)}
            className="px-6 py-3.5 bg-[#292524] text-white text-xs sm:text-sm font-medium rounded-xl hover:bg-[#44403C] transition-colors whitespace-nowrap cursor-pointer"
          >
            مشاهده روی مانکن سه‌بعدی
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* 3D Canvas */}
          <div className="lg:col-span-8">
            <Suspense
              fallback={
                <div className="h-[360px] sm:h-[460px] lg:h-[560px] rounded-2xl border border-[#E8DFD2] bg-[#FAF7F2] flex flex-col items-center justify-center gap-2 text-xs text-[#78716C]">
                  <div className="w-7 h-7 rounded-full border-2 border-[#C89B9B] border-t-[#292524] animate-spin" />
                  <span>در حال بارگذاری موتور نمایش سه‌بعدی...</span>
                </div>
              }
            >
              <Mannequin3DCanvas
                mannequinUrl={garment.avatarUrl}
                garmentUrl={garment.glbUrl}
                bodyType={bodyType}
                transform={effectiveTransform}
                appearance={effectiveAppearance}
                backgroundHex={bundle.settings.backgroundHex}
                lightingPreset={bundle.settings.studioLightingPreset}
                badgeTitle={product.titleFa}
                badgeSubtitle={`${garment.fabricType || primaryMaterial?.nameFa || ''} · ${
                  BODY_TYPES.find((b) => b.id === bodyType)?.label || ''
                }`}
                fallbackImageUrl={product.images[0]}
                heightClassName="h-[360px] sm:h-[460px] lg:h-[560px]"
              />
            </Suspense>
          </div>

          {/* Interactive Fit & Appearance Controls */}
          <div className="lg:col-span-4 space-y-5 bg-[#FAF7F2] border border-[#E8DFD2] rounded-2xl p-4 sm:p-5">
            {/* Body Profile Selector */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs font-bold text-[#292524]">
                <span className="inline-flex items-center gap-1.5">
                  <Ruler className="w-3.5 h-3.5 text-[#9E5A5A]" />
                  <span>فرم اندام مانکن</span>
                </span>
                <span className="text-[11px] font-normal text-[#78716C]">تغییر آنی ابعاد</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {BODY_TYPES.map((bt) => {
                  const active = bodyType === bt.id;
                  return (
                    <button
                      key={bt.id}
                      type="button"
                      onClick={() => setBodyType(bt.id)}
                      className={`p-2.5 rounded-xl border text-right transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#292524] text-white border-[#292524]'
                          : 'bg-white text-[#292524] border-[#E8DFD2] hover:border-[#C89B9B]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{bt.label}</div>
                      <div
                        className={`text-[10px] mt-0.5 tabular-nums ${
                          active ? 'text-[#EAD5D3]' : 'text-[#78716C]'
                        }`}
                      >
                        {bt.hint}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Color Sync Selector */}
            {colorSwatches.length > 0 && (
              <div className="space-y-2.5 pt-4 border-t border-[#E8DFD2]">
                <div className="text-xs font-bold text-[#292524]">تغییر زنده رنگ پارچه</div>
                <div className="flex flex-wrap gap-2">
                  {colorSwatches.map((sw) => {
                    const isSelected =
                      effectiveAppearance.colorHex.toLowerCase() === sw.colorHex.toLowerCase();
                    return (
                      <button
                        key={`${sw.colorName}-${sw.colorHex}`}
                        type="button"
                        onClick={() => {
                          setSelected3dColorHex(sw.colorHex);
                          onSelectColor?.(sw.colorName);
                        }}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-[#292524] bg-white font-semibold'
                            : 'border-[#E8DFD2] bg-white/70 hover:border-[#C89B9B]'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-[#D6CFC5]"
                          style={{ backgroundColor: sw.colorHex }}
                        />
                        <span>{sw.colorName}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Mapped Size Fit Presets */}
            {garment.sizes.length > 0 && (
              <div className="space-y-2.5 pt-4 border-t border-[#E8DFD2]">
                <div className="text-xs font-bold text-[#292524]">پیش‌نمایش سایز دوخت</div>
                <div className="flex flex-wrap gap-1.5">
                  {garment.sizes.map((sz) => {
                    const active =
                      (selectedVariant?.size || '').toLowerCase() === sz.sizeLabel.toLowerCase() ||
                      (!selectedVariant?.size && bodyType === sz.bodyType);
                    return (
                      <button
                        key={sz.id}
                        type="button"
                        onClick={() => {
                          setBodyType(sz.bodyType);
                          onSelectSize?.(sz.sizeLabel);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#292524] text-white border-[#292524]'
                            : 'bg-white text-[#292524] border-[#E8DFD2] hover:border-[#292524]'
                        }`}
                      >
                        {sz.sizeLabel}
                      </button>
                    );
                  })}
                </div>
                {activeSizeProfile?.fitNotesFa && (
                  <p className="text-[11px] text-[#57534E] leading-relaxed bg-white border border-[#E8DFD2] rounded-lg p-2.5">
                    {activeSizeProfile.fitNotesFa}
                  </p>
                )}
              </div>
            )}

            {/* Textile & Drape Details */}
            {(garment.fabricType || garment.drapeNotes) && (
              <div className="space-y-1.5 pt-4 border-t border-[#E8DFD2] text-xs">
                <div className="font-bold text-[#292524]">مشخصات پارچه و ریزش</div>
                {garment.fabricType && (
                  <div className="text-[#57534E] font-medium">{garment.fabricType}</div>
                )}
                {garment.drapeNotes && (
                  <p className="text-[11px] text-[#78716C] leading-relaxed">{garment.drapeNotes}</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
