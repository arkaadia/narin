import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Heart,
  Minus,
  Plus,
  Ruler,
  ShieldCheck,
  Shirt,
  ShoppingBag,
  Star,
  ZoomIn,
  X,
} from 'lucide-react';
import type { Brand, Category, Product, Review } from '../types/ecommerce.ts';
import { useStore } from '../context/StoreContext.tsx';
import { api } from '../lib/api.ts';
import {
  calculateDiscountPercent,
  formatJalaliDate,
  formatToman,
  toPersianDigits,
} from '../lib/formatters.ts';
import { ProductCard } from './ProductCard.tsx';
import { ProductImage } from './ProductImage.tsx';
import { Product3DViewerSection } from '../modules/virtual-fitting/components/Product3DViewerSection.tsx';
import {
  SITE_BRAND_NAME,
  applyPageSeo,
  buildBreadcrumbJsonLd,
  getCategoryHref,
  getProductHref,
} from '../lib/seo.ts';

export function ProductDetailPage({ slug }: { slug: string }) {
  const { navigate, addToCart, wishlistIds, toggleWishlist, showToast, user } = useStore();

  const [product, setProduct] = useState<Product | null>(null);
  const [category, setCategory] = useState<Category | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [related, setRelated] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [selectedColor, setSelectedColor] = useState<string>('');
  const [selectedSize, setSelectedSize] = useState<string>('');
  const [quantity, setQuantity] = useState(1);
  const [activeTab, setActiveTab] = useState<'details' | 'size' | 'reviews'>('details');

  // Review form
  const [revRating, setRevRating] = useState(5);
  const [revTitle, setRevTitle] = useState('');
  const [revComment, setRevComment] = useState('');
  const [revName, setRevName] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getProductDetail(slug)
      .then((res) => {
        if (!active) return;
        setProduct(res.product);
        setCategory(res.category);
        setBrand(res.brand);
        setReviews(res.reviews);
        setRelated(res.related);
        setActiveImageIdx(0);
        setQuantity(1);
        const firstInStock = res.product.variants.find((v) => v.stock > 0) || res.product.variants[0];
        if (firstInStock) {
          setSelectedColor(firstInStock.colorName);
          setSelectedSize(firstInStock.size);
        }
        applyPageSeo({
          title: res.product.seo?.title || `خرید ${res.product.titleFa} | ${SITE_BRAND_NAME}`,
          description:
            res.product.seo?.description ||
            `${res.product.titleFa} — ${res.product.shortSubtitle}. خرید آنلاین با بسته‌بندی محرمانه از ${SITE_BRAND_NAME}.`,
          keywords: res.product.seo?.keywords?.length
            ? [...res.product.seo.keywords, 'لباس زیر زنانه', SITE_BRAND_NAME]
            : [res.product.titleFa, res.category?.nameFa || 'لباس زیر زنانه', SITE_BRAND_NAME],
          canonicalPath: getProductHref(res.product.slug),
          ogType: 'product',
          ogImage: res.product.images[0],
        });
        api
          .recordVisit({
            route: 'product',
            productId: res.product.id,
            productSlug: res.product.slug,
            categorySlug: res.category?.slug,
            referrer: typeof document !== 'undefined' ? document.referrer : '',
          })
          .catch(() => undefined);
      })
      .catch(() => {
        if (active) setProduct(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const colors = useMemo(() => {
    if (!product) return [];
    const map = new Map<string, string>();
    product.variants.forEach((v) => map.set(v.colorName, v.colorHex));
    return Array.from(map.entries());
  }, [product]);

  const sizesForColor = useMemo(() => {
    if (!product) return [];
    const filtered = product.variants.filter((v) => !selectedColor || v.colorName === selectedColor);
    return filtered.length ? filtered : product.variants;
  }, [product, selectedColor]);

  const selectedVariant = useMemo(() => {
    if (!product) return undefined;
    return (
      product.variants.find((v) => v.colorName === selectedColor && v.size === selectedSize) ||
      product.variants.find((v) => v.colorName === selectedColor) ||
      product.variants[0]
    );
  }, [product, selectedColor, selectedSize]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 text-center text-sm text-[#78716C]">
        در حال بارگذاری مشخصات محصول...
      </div>
    );
  }

  if (!product) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <p className="text-lg font-medium">محصول مورد نظر یافت نشد.</p>
        <button
          type="button"
          onClick={() => navigate({ view: 'catalog' })}
          className="px-5 py-2.5 bg-[#292524] text-white text-xs rounded-lg"
        >
          بازگشت به فروشگاه
        </button>
      </div>
    );
  }

  const effectivePrice =
    product.discountPriceToman && product.discountPriceToman < product.basePriceToman
      ? product.discountPriceToman
      : selectedVariant?.priceOverrideToman ?? product.basePriceToman;
  const originalPrice = selectedVariant?.priceOverrideToman ?? product.basePriceToman;
  const discountPct = calculateDiscountPercent(originalPrice, product.discountPriceToman);
  const maxStock = selectedVariant?.stock ?? 0;
  const totalProductStock = product.variants.reduce((sum, v) => sum + v.stock, 0);
  const inWishlist = wishlistIds.includes(product.id);

  // Schema.org Product + BreadcrumbList JSON-LD
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://narin-atelier.ir';
  const productUrl = `${origin}${getProductHref(product.slug)}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.titleFa,
    sku: selectedVariant?.sku || product.sku,
    description: product.description,
    category: category?.nameFa || 'لباس زیر زنانه',
    image: product.images.map((img) => (img.startsWith('http') ? img : `${origin}${img}`)),
    url: productUrl,
    brand: { '@type': 'Brand', name: brand?.nameFa || SITE_BRAND_NAME },
    offers: {
      '@type': 'Offer',
      url: productUrl,
      priceCurrency: 'IRR',
      price: effectivePrice * 10,
      availability: maxStock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    },
    ...(product.reviewCount > 0
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: product.ratingAvg,
            reviewCount: product.reviewCount,
          },
        }
      : {}),
  };

  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: SITE_BRAND_NAME, path: '/' },
    ...(category ? [{ name: category.nameFa, path: getCategoryHref(category.slug) }] : []),
    { name: product.titleFa, path: getProductHref(product.slug) },
  ]);

  const handleAddToCart = async () => {
    if (!selectedVariant || maxStock <= 0) {
      showToast('این سایز و رنگ در حال حاضر ناموجود است.');
      return;
    }
    try {
      await addToCart(product.id, selectedVariant.id, quantity);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در افزودن به سبد');
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingReview(true);
    try {
      const { review } = await api.addReview(product.id, {
        rating: revRating,
        title: revTitle,
        comment: revComment,
        userName: user?.fullName || revName,
      });
      setReviews((prev) => [review, ...prev]);
      setRevTitle('');
      setRevComment('');
      showToast('دیدگاه ارزشمند شما با موفقیت ثبت شد.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در ثبت دیدگاه');
    } finally {
      setSubmittingReview(false);
    }
  };

  return (
    <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 lg:pb-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />

      {/* Breadcrumbs */}
      <nav className="text-xs text-[#78716C] mb-6 flex flex-wrap items-center gap-1.5" aria-label="مسیر">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate({ view: 'home' });
          }}
          className="hover:text-[#292524]"
        >
          {SITE_BRAND_NAME}
        </a>
        <span>/</span>
        {category && (
          <>
            <a
              href={getCategoryHref(category.slug)}
              onClick={(e) => {
                e.preventDefault();
                navigate({ view: 'catalog', categorySlug: category.slug });
              }}
              className="hover:text-[#292524]"
            >
              {category.nameFa}
            </a>
            <span>/</span>
          </>
        )}
        <span className="text-[#292524] font-medium">{product.titleFa}</span>
      </nav>

      {/* Main Contiguous Product Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-10 items-start">
        {/* Left/Right Gallery */}
        <div className="lg:col-span-6 space-y-3 lg:sticky lg:top-24">
          <div className="relative aspect-[4/3] bg-[#F3EDE3] border border-[#E8DFD2] rounded-2xl overflow-hidden group">
            <ProductImage
              src={product.images[activeImageIdx] || product.images[0]}
              alt={product.titleFa}
              className="w-full h-full object-cover"
            />
            <button
              type="button"
              onClick={() => setZoomOpen(true)}
              aria-label="بزرگنمایی تصویر"
              className="absolute bottom-4 left-4 flex items-center gap-1.5 px-3 py-1.5 bg-white/90 backdrop-blur-sm text-xs text-[#292524] rounded-lg border border-[#E8DFD2] hover:bg-white transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>بزرگنمایی</span>
            </button>
          </div>

          {product.images.length > 1 && (
            <div className="grid grid-cols-4 gap-3">
              {product.images.map((img, idx) => (
                <button
                  key={`${img}-${idx}`}
                  type="button"
                  onClick={() => setActiveImageIdx(idx)}
                  className={`aspect-[4/3] rounded-xl overflow-hidden border transition-all ${
                    activeImageIdx === idx
                      ? 'border-[#292524] ring-1 ring-[#292524]'
                      : 'border-[#E8DFD2] opacity-75 hover:opacity-100'
                  }`}
                >
                  <ProductImage src={img} alt={`${product.titleFa} - نما ${idx + 1}`} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Contiguous Purchase Module */}
        <div className="lg:col-span-6 bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 lg:p-8 space-y-5 sm:space-y-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#78716C]">
              <span>{brand?.nameFa || 'نارین'}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">کد: {selectedVariant?.sku || product.sku}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[#292524] tabular-nums">
                <Star className="w-3.5 h-3.5 fill-[#C89B9B] text-[#C89B9B]" />
                {toPersianDigits(product.ratingAvg)} ({toPersianDigits(reviews.length)} دیدگاه)
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold text-[#292524] leading-snug">
              {product.titleFa}
            </h1>
            <p className="text-sm text-[#57534E]">{product.shortSubtitle}</p>
          </div>

          {/* Pricing */}
          <div className="py-4 border-y border-[#F3EDE3] flex items-baseline justify-between gap-4">
            <div className="flex items-baseline gap-3">
              <span className="text-2xl font-bold text-[#292524] tabular-nums">
                {formatToman(effectivePrice)}
              </span>
              {discountPct > 0 && (
                <span className="text-sm text-[#A8A29E] line-through tabular-nums">
                  {formatToman(originalPrice)}
                </span>
              )}
            </div>
            {discountPct > 0 && (
              <span className="text-xs font-semibold text-[#9E5A5A] tabular-nums">
                {toPersianDigits(discountPct)}٪ صرفه‌جویی
              </span>
            )}
          </div>

          {/* Color Selector */}
          <div className="space-y-2.5">
            <div className="text-xs font-medium text-[#292524]">
              رنگ انتخابی: <span className="text-[#57534E]">{selectedColor}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {colors.map(([colorName, colorHex]) => (
                <button
                  key={colorName}
                  type="button"
                  onClick={() => {
                    setSelectedColor(colorName);
                    const matching = product.variants.find(
                      (v) => v.colorName === colorName && v.stock > 0,
                    );
                    if (matching) setSelectedSize(matching.size);
                    setQuantity(1);
                  }}
                  className={`flex items-center gap-2 px-3 py-2 text-xs rounded-lg border transition-colors ${
                    selectedColor === colorName
                      ? 'border-[#292524] bg-[#FAF7F2] font-medium'
                      : 'border-[#E8DFD2] bg-white hover:border-[#C89B9B]'
                  }`}
                >
                  <span
                    className="w-4 h-4 rounded-full border border-[#D6CFC5]"
                    style={{ backgroundColor: colorHex }}
                  />
                  <span>{colorName}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Size Selector with Variant-Specific Stock */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#292524]">انتخاب سایز</span>
              <button
                type="button"
                onClick={() => setActiveTab('size')}
                className="text-xs text-[#78716C] hover:text-[#292524] inline-flex items-center gap-1"
              >
                <Ruler className="w-3.5 h-3.5" />
                <span>جدول راهنمای سایز</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {sizesForColor.map((variant) => {
                const isSelected = selectedVariant?.id === variant.id;
                const out = variant.stock <= 0;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    disabled={out}
                    onClick={() => {
                      setSelectedSize(variant.size);
                      setQuantity(1);
                    }}
                    className={`min-w-[3.5rem] px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors ${
                      out
                        ? 'bg-[#F5F5F4] text-[#A8A29E] border-[#E7E5E4] line-through cursor-not-allowed'
                        : isSelected
                          ? 'bg-[#292524] text-white border-[#292524]'
                          : 'bg-white text-[#292524] border-[#E8DFD2] hover:border-[#292524]'
                    }`}
                  >
                    {variant.size}
                  </button>
                );
              })}
            </div>

            <div className="text-xs">
              {totalProductStock === 0 ? (
                <span className="text-[#8B3A3A] font-semibold">اتمام موجودی — تمامی رنگ‌ها و سایزهای این کالا فعلاً تمام شده است</span>
              ) : maxStock > 0 ? (
                <span className="text-[#57534E] tabular-nums">
                  {maxStock <= 3
                    ? `تنها ${toPersianDigits(maxStock)} عدد از این سایز و رنگ در انبار باقی مانده است`
                    : `موجود در انبار (${toPersianDigits(maxStock)} عدد)`}
                </span>
              ) : (
                <span className="text-[#9E5A5A] font-medium">اتمام موجودی برای این رنگ و سایز</span>
              )}
            </div>
          </div>

          {/* Quantity & Buy Controls */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 sm:gap-3 pt-2">
            <div className="flex items-center border border-[#E8DFD2] rounded-lg bg-[#FAF7F2] shrink-0">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="p-3 text-[#292524] hover:bg-[#EFE8DC] rounded-r-lg"
                aria-label="کاهش تعداد"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-10 text-center text-sm font-medium tabular-nums">
                {toPersianDigits(quantity)}
              </span>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(Math.max(1, maxStock), q + 1))}
                className="p-3 text-[#292524] hover:bg-[#EFE8DC] rounded-l-lg"
                aria-label="افزایش تعداد"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              disabled={maxStock <= 0}
              onClick={handleAddToCart}
              className="flex-1 min-w-[150px] flex items-center justify-center gap-2 py-3 px-4 sm:px-6 bg-[#292524] text-white text-xs sm:text-sm font-medium rounded-lg hover:bg-[#44403C] disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span>{maxStock > 0 ? 'افزودن به سبد خرید' : 'اتمام موجودی'}</span>
            </button>

            <button
              type="button"
              onClick={() => toggleWishlist(product.id)}
              aria-label="افزودن به علاقه‌مندی‌ها"
              className="p-3 border border-[#E8DFD2] rounded-lg hover:border-[#C89B9B] transition-colors shrink-0"
            >
              <Heart className={`w-5 h-5 ${inWishlist ? 'fill-[#C89B9B] text-[#C89B9B]' : 'text-[#57534E]'}`} />
            </button>
          </div>

          {/* 3D Mannequin Viewer Jump / Showroom */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                const el = document.getElementById('narin-3d-mannequin-section');
                el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="py-3 px-4 bg-[#FAF7F2] hover:bg-[#EFE8DC] text-[#292524] border border-[#E8DFD2] hover:border-[#C89B9B] rounded-xl text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Shirt className="w-4 h-4 text-[#9E5A5A]" />
              <span>مشاهده روی مانکن سه‌بعدی</span>
            </button>
            <button
              type="button"
              onClick={() =>
                navigate({
                  view: 'tryon',
                  productId: product.id,
                  variantId: selectedVariant?.id,
                })
              }
              className="py-3 px-4 bg-white hover:bg-[#FAF7F2] text-[#57534E] hover:text-[#292524] border border-[#E8DFD2] rounded-xl text-xs font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <span>باز کردن در آتلیه تمام‌صفحه ۳D</span>
            </button>
          </div>

          {/* Discreet Privacy Guarantee */}
          <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-4 flex items-start gap-3 text-xs text-[#57534E]">
            <ShieldCheck className="w-5 h-5 text-[#9E5A5A] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold text-[#292524]">ارسال کاملاً محرمانه و پلمپ بهداشتی</div>
              <p className="leading-relaxed">
                بسته بدون نام محتوا و در جعبه ساده با برچسب خنثی ارسال می‌شود. امکان انتخاب بسته‌بندی
                هدیه در سبد خرید فعال است.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Self-Hosted 3D Mannequin Viewer Section */}
      <Product3DViewerSection
        product={product}
        selectedVariant={selectedVariant}
        onSelectColor={(colorName) => {
          setSelectedColor(colorName);
          const matching = product.variants.find((v) => v.colorName === colorName && v.stock > 0);
          if (matching) setSelectedSize(matching.size);
        }}
        onSelectSize={(sizeLabel) => {
          const matching = product.variants.find((v) => v.size === sizeLabel);
          if (matching) {
            setSelectedColor(matching.colorName);
            setSelectedSize(matching.size);
          }
        }}
      />

      {/* Product Details, Size Guide & Reviews Tabs */}
      <section className="mt-10 sm:mt-14 bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 lg:p-8">
        <div className="flex items-center gap-2 border-b border-[#E8DFD2] pb-3.5 sm:pb-4 mb-6 overflow-x-auto">
          {(
            [
              ['details', 'مشخصات و مراقبت از پارچه'],
              ['size', 'راهنمای سایز دقیق'],
              ['reviews', `دیدگاه خریداران (${toPersianDigits(reviews.length)})`],
            ] as Array<[typeof activeTab, string]>
          ).map(([tabKey, label]) => (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              className={`px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tabKey
                  ? 'bg-[#292524] text-white'
                  : 'text-[#57534E] hover:bg-[#FAF7F2]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTab === 'details' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 text-sm">
            <div className="space-y-3">
              <h3 className="font-semibold text-[#292524]">توضیحات طراحی و تن‌خور</h3>
              <p className="text-[#57534E] leading-relaxed">{product.description}</p>
            </div>
            <div className="space-y-4">
              <div>
                <h4 className="font-semibold text-[#292524] mb-1">جنس و الیاف</h4>
                <p className="text-[#57534E] leading-relaxed">{product.materialInfo}</p>
              </div>
              <div>
                <h4 className="font-semibold text-[#292524] mb-1">دستورالعمل شست‌وشو و نگهداری</h4>
                <p className="text-[#57534E] leading-relaxed">{product.careInstructions}</p>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'size' && (
          <div className="space-y-4">
            <p className="text-xs text-[#57534E]">
              تمامی اندازه‌ها بر حسب سانتی‌متر است. در صورت قرار گرفتن بین دو سایز، سایز بزرگ‌تر را برای
              راحتی بیشتر انتخاب کنید.
            </p>
            {product.sizeGuide.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[440px] text-xs sm:text-sm text-right border-collapse">
                  <thead>
                    <tr className="border-b border-[#E8DFD2] text-[#78716C]">
                      <th className="py-3 px-4 font-medium">سایز</th>
                      <th className="py-3 px-4 font-medium">دور سینه (cm)</th>
                      <th className="py-3 px-4 font-medium">دور زیر سینه (cm)</th>
                      <th className="py-3 px-4 font-medium">دور کمر (cm)</th>
                      <th className="py-3 px-4 font-medium">دور باسن (cm)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3EDE3] tabular-nums">
                    {product.sizeGuide.map((row) => (
                      <tr key={row.size} className="hover:bg-[#FAF7F2]">
                        <td className="py-3 px-4 font-semibold text-[#292524]">{row.size}</td>
                        <td className="py-3 px-4">{row.bustCm}</td>
                        <td className="py-3 px-4">{row.underbustCm}</td>
                        <td className="py-3 px-4">{row.waistCm}</td>
                        <td className="py-3 px-4">{row.hipCm}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-[#57534E]">این محصول به‌صورت تک‌سایز استاندارد عرضه می‌شود.</p>
            )}
          </div>
        )}

        {activeTab === 'reviews' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-7 space-y-4">
              {reviews.length === 0 ? (
                <p className="text-sm text-[#78716C]">هنوز دیدگاهی برای این محصول ثبت نشده است.</p>
              ) : (
                reviews.map((rev) => (
                  <div key={rev.id} className="border-b border-[#F3EDE3] pb-4 space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-[#78716C]">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#292524]">{rev.userName}</span>
                        {rev.isVerifiedPurchase && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[#9E5A5A]">
                              <Check className="w-3 h-3" /> خریدار تأییدشده
                            </span>
                          </>
                        )}
                      </div>
                      <span className="tabular-nums">{formatJalaliDate(rev.createdAt)}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: 5 }, (_, i) => (
                        <Star
                          key={i}
                          className={`w-3.5 h-3.5 ${
                            i < rev.rating ? 'fill-[#C89B9B] text-[#C89B9B]' : 'text-[#E8DFD2]'
                          }`}
                        />
                      ))}
                      <span className="text-xs font-medium text-[#292524] mr-2">{rev.title}</span>
                    </div>
                    <p className="text-sm text-[#57534E] leading-relaxed">{rev.comment}</p>
                  </div>
                ))
              )}
            </div>

            <form
              onSubmit={handleSubmitReview}
              className="lg:col-span-5 bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-5 space-y-3 self-start"
            >
              <h3 className="text-sm font-semibold text-[#292524]">ثبت دیدگاه جدید</h3>
              {!user && (
                <input
                  type="text"
                  value={revName}
                  onChange={(e) => setRevName(e.target.value)}
                  placeholder="نام نمایشی شما (مثلاً: مریم ن.)"
                  className="w-full bg-white border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                />
              )}
              <div className="flex items-center gap-2 text-xs">
                <span>امتیاز:</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setRevRating(n)}
                    className="p-1"
                    aria-label={`امتیاز ${n}`}
                  >
                    <Star
                      className={`w-4 h-4 ${
                        n <= revRating ? 'fill-[#C89B9B] text-[#C89B9B]' : 'text-[#D6CFC5]'
                      }`}
                    />
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={revTitle}
                onChange={(e) => setRevTitle(e.target.value)}
                placeholder="عنوان کوتاه دیدگاه"
                className="w-full bg-white border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
              />
              <textarea
                rows={3}
                required
                value={revComment}
                onChange={(e) => setRevComment(e.target.value)}
                placeholder="تجربه خود درباره کیفیت پارچه، سایز و بسته‌بندی را بنویسید..."
                className="w-full bg-white border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={submittingReview}
                className="w-full py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg hover:bg-[#44403C]"
              >
                {submittingReview ? 'در حال ارسال...' : 'ثبت دیدگاه'}
              </button>
            </form>
          </div>
        )}
      </section>

      {/* Related Products */}
      {related.length > 0 && (
        <section className="mt-10 sm:mt-14 space-y-5 sm:space-y-6">
          <h2 className="text-lg sm:text-xl font-bold text-[#292524]">محصولات مشابه</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {related.slice(0, 3).map((item) => (
              <ProductCard key={item.id} product={item} />
            ))}
          </div>
        </section>
      )}

      {/* Mobile & Tablet Sticky Bottom Buy Bar */}
      <div className="lg:hidden fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#E8DFD2] px-3 sm:px-6 py-2.5 flex items-center justify-between gap-3 shadow-[0_-4px_16px_rgba(41,37,36,0.06)]">
        <div className="min-w-0">
          <div className="text-[11px] text-[#78716C] truncate">
            {selectedVariant ? `${selectedColor} · سایز ${selectedSize}` : product.titleFa}
          </div>
          <div className="text-sm font-bold text-[#292524] tabular-nums">
            {formatToman(effectivePrice)}
          </div>
        </div>
        <button
          type="button"
          disabled={maxStock <= 0}
          onClick={handleAddToCart}
          className="inline-flex items-center justify-center gap-1.5 px-4 sm:px-6 py-2.5 bg-[#292524] text-white text-xs sm:text-sm font-medium rounded-lg hover:bg-[#44403C] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ShoppingBag className="w-4 h-4 shrink-0" />
          <span>{maxStock > 0 ? 'افزودن به سبد' : 'اتمام موجودی'}</span>
        </button>
      </div>

      {/* Image Zoom Lightbox */}
      {zoomOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-4"
          onClick={() => setZoomOpen(false)}
        >
          <button
            type="button"
            onClick={() => setZoomOpen(false)}
            className="absolute top-4 left-4 p-2.5 bg-white rounded-full text-[#292524]"
            aria-label="بستن بزرگنمایی"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={product.images[activeImageIdx] || product.images[0]}
            alt={product.titleFa}
            referrerPolicy="no-referrer"
            className="max-h-[85dvh] max-w-[94vw] object-contain rounded-xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </main>
  );
}
