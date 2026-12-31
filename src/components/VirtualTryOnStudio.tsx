import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Box, Check, Ruler, ShieldCheck, ShoppingBag } from 'lucide-react';
import { useStore } from '../context/StoreContext.tsx';
import { formatToman, toPersianDigits } from '../lib/formatters.ts';
import { virtualFittingApi } from '../modules/virtual-fitting/services/virtualFittingApi.ts';

const Mannequin3DCanvas = lazy(() =>
  import('../modules/virtual-fitting/components/Mannequin3DCanvas.tsx').then((m) => ({
    default: m.Mannequin3DCanvas,
  })),
);
import type {
  FabricPreset,
  HydratedVirtualGarment,
  MannequinBodyType,
  VirtualAvatar,
  VirtualFittingSettings,
} from '../modules/virtual-fitting/types/index.ts';
import type { Product } from '../types/ecommerce.ts';
import { ProductImage } from './ProductImage.tsx';

const BODY_OPTIONS: Array<{
  id: MannequinBodyType;
  title: string;
  sizeHint: string;
  measurements: string;
}> = [
  {
    id: 'slim',
    title: 'اندام اسلیم (ظریف)',
    sizeHint: 'سایز S / ۷۰–۷۵',
    measurements: 'سینه ۸۰–۸۴ · کمر ۶۲–۶۶ سانتی‌متر',
  },
  {
    id: 'regular',
    title: 'اندام استاندارد',
    sizeHint: 'سایز M / ۷۵–۸۰',
    measurements: 'سینه ۸۵–۹۰ · کمر ۶۷–۷۲ سانتی‌متر',
  },
  {
    id: 'curvy',
    title: 'اندام منحنی / ساعت‌شنی',
    sizeHint: 'سایز L / ۸۰–۸۵',
    measurements: 'سینه ۹۱–۹۷ · کمر ۷۳–۷۹ سانتی‌متر',
  },
  {
    id: 'plus_size',
    title: 'اندام پلاس‌سایز',
    sizeHint: 'سایز XL / ۸۵–۹۵',
    measurements: 'سینه ۹۸–۱۰۶ · کمر ۸۰–۹۰ سانتی‌متر',
  },
];

interface VirtualTryOnStudioProps {
  initialProductId?: string;
  initialVariantId?: string;
}

export function VirtualTryOnStudio({
  initialProductId,
  initialVariantId,
}: VirtualTryOnStudioProps) {
  const { addToCart, navigate, showToast } = useStore();

  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [settings, setSettings] = useState<VirtualFittingSettings | null>(null);
  const [avatars, setAvatars] = useState<Array<VirtualAvatar & { assetUrl: string | null }>>([]);
  const [garments, setGarments] = useState<HydratedVirtualGarment[]>([]);
  const [products3d, setProducts3d] = useState<Product[]>([]);

  const [selectedProductId, setSelectedProductId] = useState<string>(initialProductId || '');
  const [selectedVariantId, setSelectedVariantId] = useState<string>(initialVariantId || '');
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>('');
  const [bodyType, setBodyType] = useState<MannequinBodyType>('regular');

  useEffect(() => {
    let active = true;
    setLoading(true);
    virtualFittingApi
      .getShowroomBundle()
      .then((res) => {
        if (!active) return;
        setEnabled(res.enabled);
        setSettings(res.settings);
        setAvatars(res.avatars);
        setGarments(res.garments);
        setProducts3d(res.products);
        setBodyType(res.settings.defaultBodyType || 'regular');

        const defaultAv = res.avatars.find((a) => a.isDefault) || res.avatars[0];
        if (defaultAv) setSelectedAvatarId(defaultAv.id);

        if (initialProductId && res.products.some((p) => p.id === initialProductId)) {
          setSelectedProductId(initialProductId);
        } else if (res.products[0]) {
          setSelectedProductId(res.products[0].id);
        }
      })
      .catch(() => {
        if (active) setEnabled(false);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialProductId]);

  const activeProduct = useMemo(
    () =>
      products3d.find((p) => p.id === selectedProductId || p.slug === selectedProductId) ||
      products3d[0],
    [products3d, selectedProductId],
  );

  const activeGarment = useMemo(
    () => (activeProduct ? garments.find((g) => g.productId === activeProduct.id) || null : null),
    [garments, activeProduct],
  );

  useEffect(() => {
    if (!activeProduct) return;
    if (initialVariantId && activeProduct.variants.some((v) => v.id === initialVariantId)) {
      setSelectedVariantId(initialVariantId);
      return;
    }
    if (!activeProduct.variants.some((v) => v.id === selectedVariantId)) {
      const firstAvail = activeProduct.variants.find((v) => v.stock > 0) || activeProduct.variants[0];
      setSelectedVariantId(firstAvail?.id || '');
    }
  }, [activeProduct, initialVariantId, selectedVariantId]);

  const activeVariant = useMemo(() => {
    if (!activeProduct) return undefined;
    return (
      activeProduct.variants.find((v) => v.id === selectedVariantId) ||
      activeProduct.variants.find((v) => v.stock > 0) ||
      activeProduct.variants[0]
    );
  }, [activeProduct, selectedVariantId]);

  const activeAvatar = useMemo(
    () =>
      avatars.find((a) => a.id === (selectedAvatarId || activeGarment?.avatarId)) || avatars[0] || null,
    [avatars, selectedAvatarId, activeGarment?.avatarId],
  );

  const activeSizeProfile = useMemo(() => {
    if (!activeGarment) return null;
    if (activeVariant?.size) {
      const exact = activeGarment.sizes.find(
        (s) => s.sizeLabel.toLowerCase() === activeVariant.size.toLowerCase(),
      );
      if (exact) return exact;
    }
    return activeGarment.sizes.find((s) => s.bodyType === bodyType) || null;
  }, [activeGarment, activeVariant?.size, bodyType]);

  const effectiveTransform = useMemo(() => {
    if (!activeGarment) {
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
      positionX: activeGarment.positionX + (activeSizeProfile?.offsetX || 0),
      positionY: activeGarment.positionY + (activeSizeProfile?.offsetY || 0),
      positionZ: activeGarment.positionZ + (activeSizeProfile?.offsetZ || 0),
      rotationX: activeGarment.rotationX,
      rotationY: activeGarment.rotationY,
      rotationZ: activeGarment.rotationZ,
      scaleX: activeGarment.scaleX * (activeSizeProfile?.scaleX || 1),
      scaleY: activeGarment.scaleY * (activeSizeProfile?.scaleY || 1),
      scaleZ: activeGarment.scaleZ * (activeSizeProfile?.scaleZ || 1),
    };
  }, [activeGarment, activeSizeProfile]);

  const effectiveAppearance = useMemo(() => {
    const primaryMat = activeGarment?.materials[0];
    const mappedColor = activeVariant
      ? activeGarment?.variants.find((gv) => gv.productVariantId === activeVariant.id)?.colorHex
      : undefined;

    return {
      colorHex: mappedColor || activeVariant?.colorHex || primaryMat?.baseColorHex || '#C89B9B',
      fabricPreset: (primaryMat?.fabricPreset || 'silk') as FabricPreset,
      roughness: primaryMat?.roughness ?? 0.35,
      metalness: primaryMat?.metalness ?? 0.03,
      sheen: primaryMat?.sheen ?? 0.8,
      sheenRoughness: primaryMat?.sheenRoughness ?? 0.35,
      opacity: primaryMat?.opacity ?? 1,
      albedoUrl: primaryMat?.albedoAssetId
        ? activeGarment?.textureUrls[primaryMat.albedoAssetId] || null
        : null,
      normalUrl: primaryMat?.normalAssetId
        ? activeGarment?.textureUrls[primaryMat.normalAssetId] || null
        : null,
      roughnessUrl: primaryMat?.roughnessAssetId
        ? activeGarment?.textureUrls[primaryMat.roughnessAssetId] || null
        : null,
      aoUrl: primaryMat?.aoAssetId
        ? activeGarment?.textureUrls[primaryMat.aoAssetId] || null
        : null,
    };
  }, [activeGarment, activeVariant]);

  const handleAddCurrentToCart = async () => {
    if (!activeProduct || !activeVariant || activeVariant.stock <= 0) {
      showToast('این تنوع در حال حاضر اتمام موجودی دارد.');
      return;
    }
    try {
      await addToCart(activeProduct.id, activeVariant.id, 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در افزودن به سبد خرید');
    }
  };

  if (loading) {
    return (
      <main className="max-w-7xl mx-auto px-4 py-16 text-center text-sm text-[#78716C]">
        در حال بارگذاری آتلیه سه‌بعدی نارین...
      </main>
    );
  }

  if (!enabled || !activeProduct || !activeGarment) {
    return (
      <main className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <Box className="w-10 h-10 text-[#C89B9B] mx-auto" />
        <h1 className="text-xl font-bold text-[#292524]">آتلیه نمایش سه‌بعدی مانکن</h1>
        <p className="text-sm text-[#78716C]">
          در حال حاضر مدل سه‌بعدی فعالی برای نمایش در آتلیه منتشر نشده است.
        </p>
        <button
          type="button"
          onClick={() => navigate({ view: 'catalog' })}
          className="px-5 py-2.5 bg-[#292524] text-white text-xs rounded-lg cursor-pointer"
        >
          مشاهده کلکسیون محصولات
        </button>
      </main>
    );
  }

  const effectivePrice =
    activeProduct.discountPriceToman && activeProduct.discountPriceToman < activeProduct.basePriceToman
      ? activeProduct.discountPriceToman
      : activeVariant?.priceOverrideToman ?? activeProduct.basePriceToman;
  const totalProductStock = activeProduct.variants.reduce((s, v) => s + v.stock, 0);
  const variantStock = activeVariant?.stock ?? 0;

  return (
    <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8 pb-16 space-y-6 sm:space-y-8">
      {/* Header */}
      <div className="pb-5 sm:pb-6 border-b border-[#E8DFD2] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs text-[#9E5A5A] font-medium">
            <Box className="w-4 h-4 shrink-0" />
            <span>موتور اختصاصی رندر سه‌بعدی نارین (Self-Hosted WebGL)</span>
          </div>
          <h1 className="text-xl sm:text-3xl font-bold text-[#292524]">
            آتلیه نمایش سه‌بعدی روی مانکن
          </h1>
          <p className="text-xs sm:text-sm text-[#57534E] max-w-2xl">
            مانکن اختصاصی نارین را به‌صورت واقعی ۳۶۰ درجه بچرخانید، فرم اندام را تغییر دهید و برش، رنگ و بافت پارچه را از تمام زوایا بررسی کنید.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate({ view: 'product', slug: activeProduct.slug })}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-white border border-[#E8DFD2] rounded-lg text-xs font-medium text-[#292524] hover:border-[#292524] transition-colors self-start sm:self-auto shrink-0 whitespace-nowrap cursor-pointer"
        >
          <ArrowRight className="w-3.5 h-3.5" />
          <span>مشاهده صفحه محصول</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
        {/* Controls Column */}
        <section className="order-2 lg:order-1 lg:col-span-5 bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 space-y-6">
          {/* 1. Garment Selector */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-[#292524]">۰۱. انتخاب لباس دارای مدل سه‌بعدی</span>
              <span className="text-[#78716C] tabular-nums">{toPersianDigits(products3d.length)} مدل آماده</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pl-1">
              {products3d.map((prod) => {
                const pStock = prod.variants.reduce((s, v) => s + v.stock, 0);
                const selected = prod.id === activeProduct.id;
                return (
                  <button
                    key={prod.id}
                    type="button"
                    onClick={() => setSelectedProductId(prod.id)}
                    className={`flex items-center gap-2.5 p-2 rounded-xl border text-right transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#292524] bg-[#FAF7F2]'
                        : 'border-[#E8DFD2] bg-white hover:border-[#C89B9B]'
                    }`}
                  >
                    <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#F3EDE3] shrink-0">
                      <ProductImage
                        src={prod.images[0]}
                        alt={prod.titleFa}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="text-xs font-semibold text-[#292524] truncate">{prod.titleFa}</div>
                      <div className="text-[11px] text-[#78716C] tabular-nums">
                        {pStock === 0 ? (
                          <span className="text-[#9E5A5A] font-medium">اتمام موجودی</span>
                        ) : (
                          formatToman(prod.discountPriceToman ?? prod.basePriceToman)
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Variant Color & Size */}
          <div className="space-y-3 pt-4 border-t border-[#F3EDE3]">
            <div className="text-xs font-bold text-[#292524]">۰۲. انتخاب رنگ و سایز تنوع</div>
            <div className="flex flex-wrap gap-2">
              {activeProduct.variants.map((v) => {
                const isSelected = activeVariant?.id === v.id;
                const isOut = v.stock <= 0;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setSelectedVariantId(v.id);
                      const mappedSize = activeGarment.sizes.find(
                        (s) => s.sizeLabel.toLowerCase() === v.size.toLowerCase(),
                      );
                      if (mappedSize) setBodyType(mappedSize.bodyType);
                    }}
                    className={`flex items-center gap-2 px-3 py-2 text-xs rounded-lg border transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#292524] bg-[#292524] text-white'
                        : 'border-[#E8DFD2] bg-white text-[#292524] hover:border-[#C89B9B]'
                    }`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border border-[#D6CFC5]"
                      style={{ backgroundColor: v.colorHex }}
                    />
                    <span>
                      {v.colorName} · {v.size}
                    </span>
                    {isOut && (
                      <span className={isSelected ? 'text-[#EAD5D3]' : 'text-[#9E5A5A]'}>
                        (اتمام موجودی)
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Mannequin Body Frame */}
          <div className="space-y-3 pt-4 border-t border-[#F3EDE3]">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-[#292524]">۰۳. تغییر آنی فرم اندام مانکن</span>
              <Ruler className="w-3.5 h-3.5 text-[#78716C]" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {BODY_OPTIONS.map((opt) => {
                const active = bodyType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setBodyType(opt.id)}
                    className={`p-3 rounded-xl border text-right space-y-1 transition-colors cursor-pointer ${
                      active
                        ? 'border-[#292524] bg-[#FAF7F2]'
                        : 'border-[#E8DFD2] bg-white hover:border-[#C89B9B]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-semibold text-[#292524]">
                      <span>{opt.title}</span>
                      {active && <Check className="w-3.5 h-3.5 text-[#292524]" />}
                    </div>
                    <div className="text-[11px] text-[#9E5A5A] font-medium tabular-nums">
                      {opt.sizeHint}
                    </div>
                    <div className="text-[11px] text-[#78716C] tabular-nums">{opt.measurements}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Privacy Guarantee */}
          <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-3.5 flex items-start gap-2.5 text-[11px] text-[#57534E]">
            <ShieldCheck className="w-4 h-4 text-[#9E5A5A] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              تمامی مدل‌های سه‌بعدی به‌صورت کاملاً داخلی روی سرور اختصاصی نارین میزبانی می‌شوند و هیچ تصویری به سرویس‌های بیرونی ارسال نمی‌گردد.
            </p>
          </div>
        </section>

        {/* Live 3D Stage & Purchase Column */}
        <section className="order-1 lg:order-2 lg:col-span-7 space-y-4 sm:space-y-5">
          <Suspense
            fallback={
              <div className="h-[380px] sm:h-[480px] lg:h-[580px] rounded-2xl border border-[#E8DFD2] bg-[#FAF7F2] flex flex-col items-center justify-center gap-2 text-xs text-[#78716C]">
                <div className="w-7 h-7 rounded-full border-2 border-[#C89B9B] border-t-[#292524] animate-spin" />
                <span>در حال راه‌اندازی صحنه سه‌بعدی مانکن...</span>
              </div>
            }
          >
            <Mannequin3DCanvas
              mannequinUrl={activeAvatar?.assetUrl || activeGarment.avatarUrl}
              garmentUrl={activeGarment.glbUrl}
              bodyType={bodyType}
              transform={effectiveTransform}
              appearance={effectiveAppearance}
              backgroundHex={settings?.backgroundHex}
              lightingPreset={settings?.studioLightingPreset}
              badgeTitle={activeProduct.titleFa}
              badgeSubtitle={`${activeGarment.fabricType || ''} · ${
                BODY_OPTIONS.find((b) => b.id === bodyType)?.title || ''
              }`}
              fallbackImageUrl={activeProduct.images[0]}
              heightClassName="h-[380px] sm:h-[480px] lg:h-[580px]"
            />
          </Suspense>

          <div className="bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-[#292524]">{activeProduct.titleFa}</h2>
                <div className="text-xs text-[#78716C] mt-0.5">
                  {activeVariant
                    ? `رنگ ${activeVariant.colorName} · سایز ${activeVariant.size}`
                    : activeProduct.shortSubtitle}{' '}
                  ·{' '}
                  <span
                    className={
                      variantStock > 0 ? 'text-[#292524] font-medium' : 'text-[#9E5A5A] font-semibold'
                    }
                  >
                    {totalProductStock === 0
                      ? 'اتمام موجودی کل محصول'
                      : variantStock === 0
                        ? 'اتمام موجودی این رنگ و سایز'
                        : `موجود در انبار (${toPersianDigits(variantStock)} عدد)`}
                  </span>
                </div>
              </div>
              <div className="text-base font-bold text-[#292524] tabular-nums">
                {formatToman(effectivePrice)}
              </div>
            </div>

            {(activeGarment.drapeNotes || activeSizeProfile?.fitNotesFa) && (
              <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-3.5 text-xs text-[#57534E] leading-relaxed space-y-1">
                <div className="font-bold text-[#292524]">جزئیات برش و ایستایی روی مانکن</div>
                {activeGarment.drapeNotes && <p>{activeGarment.drapeNotes}</p>}
                {activeSizeProfile?.fitNotesFa && <p>{activeSizeProfile.fitNotesFa}</p>}
              </div>
            )}

            <button
              type="button"
              disabled={variantStock <= 0}
              onClick={handleAddCurrentToCart}
              className="w-full flex items-center justify-center gap-2 py-3.5 px-6 bg-[#292524] text-white text-xs sm:text-sm font-medium rounded-xl hover:bg-[#44403C] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>{variantStock > 0 ? 'افزودن همین مدل به سبد خرید' : 'اتمام موجودی'}</span>
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
