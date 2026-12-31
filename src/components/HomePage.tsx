import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, ShieldCheck, Sparkles, Truck } from 'lucide-react';
import { useStore } from '../context/StoreContext.tsx';
import { api } from '../lib/api.ts';
import { ProductCard } from './ProductCard.tsx';
import { ProductImage } from './ProductImage.tsx';
import {
  HOME_FAQ_ITEMS,
  SITE_BRAND_NAME,
  buildHomeFaqJsonLd,
  getCategoryHref,
} from '../lib/seo.ts';

type ShowcaseTab = 'featured' | 'newest' | 'bestseller' | 'discounted';

export function HomePage() {
  const { categories, products, banners, navigate, showToast } = useStore();
  const [activeTab, setActiveTab] = useState<ShowcaseTab>('featured');
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [submittingNews, setSubmittingNews] = useState(false);

  const heroBanner = banners[0];

  const showcasedProducts = useMemo(() => {
    if (activeTab === 'newest') {
      return [...products].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
    }
    if (activeTab === 'bestseller') {
      return products.filter((p) => p.isBestSeller).slice(0, 6);
    }
    if (activeTab === 'discounted') {
      return products
        .filter((p) => p.discountPriceToman !== null && p.discountPriceToman < p.basePriceToman)
        .slice(0, 6);
    }
    return products.filter((p) => p.isFeatured).slice(0, 6);
  }, [activeTab, products]);

  const handleNewsletter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail.trim()) return;
    setSubmittingNews(true);
    try {
      const res = await api.subscribeNewsletter(newsletterEmail);
      showToast(res.message);
      setNewsletterEmail('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در ثبت ایمیل');
    } finally {
      setSubmittingNews(false);
    }
  };

  return (
    <main>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(buildHomeFaqJsonLd()) }}
      />

      {/* 1. Editorial Hero Showcase */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-10 sm:pb-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-0 lg:gap-8 items-stretch bg-white border border-[#E8DFD2] rounded-2xl overflow-hidden">
          <div className="lg:col-span-5 p-5 sm:p-8 lg:p-12 flex flex-col justify-between gap-6 sm:gap-8">
            <div className="space-y-4 sm:space-y-5">
              <div className="text-xs text-[#78716C] flex flex-wrap items-center gap-2">
                <span>{SITE_BRAND_NAME}</span>
                <span aria-hidden="true">·</span>
                <span>کلکسیون پاییز و زمستان</span>
              </div>
              <h1 className="text-2xl sm:text-3xl lg:text-[2.45rem] font-bold text-[#292524] leading-[1.35] text-balance">
                {heroBanner?.titleFa?.includes('لباس زیر')
                  ? heroBanner.titleFa
                  : `${SITE_BRAND_NAME}؛ لطافت ابریشم و طراحی مینیمال`}
              </h1>
              <p className="text-sm sm:text-base text-[#57534E] leading-relaxed max-w-[48ch]">
                {heroBanner?.subtitleFa ||
                  'خرید انواع مدل‌های لباس زیر زنانه شامل سوتین توری و بدون فنر، برالت، شورت لیزری و نخی، ست لباس زیر، بادی، گن فرم‌دهنده و لباس خواب ابریشمی با بسته‌بندی کاملاً محرمانه.'}
              </p>
            </div>

            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={() => navigate({ view: 'catalog' })}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-[#292524] text-[#FAF7F2] text-sm font-medium rounded-lg hover:bg-[#44403C] transition-colors cursor-pointer"
                >
                  <span>مشاهده کلکسیون</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ view: 'tryon' })}
                  className="inline-flex items-center justify-center px-5 py-3 text-sm font-medium text-[#292524] bg-[#FAF7F2] border border-[#C89B9B] rounded-lg hover:bg-[#EAD5D3]/35 transition-colors cursor-pointer"
                >
                  نمایش سه‌بعدی روی مانکن
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ view: 'cms', slug: 'size-guide' })}
                  className="inline-flex items-center justify-center px-5 py-3 text-sm font-medium text-[#292524] border border-[#E8DFD2] rounded-lg hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                >
                  راهنمای سایز دقیق
                </button>
              </div>

              <div className="pt-4 border-t border-[#F3EDE3] grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4 text-xs text-[#57534E]">
                <div className="flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#C89B9B] shrink-0" />
                  <span>بسته‌بندی بی‌نام</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#C89B9B] shrink-0" />
                  <span>الیاف طبیعی</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Truck className="w-4 h-4 text-[#C89B9B] shrink-0" />
                  <span>ارسال سراسر ایران</span>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 aspect-[4/3] lg:aspect-auto lg:min-h-[480px] bg-[#EFE8DC]">
            <ProductImage
              src={heroBanner?.imageUrl || '/src/assets/images/hero_editorial_silk_1796629120700.jpg'}
              alt="کلکسیون لباس زیر زنانه نارین، ست ابریشمی، سوتین توری و برالت"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* 2. Curated Categories Strip */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-8 sm:py-10">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-5 sm:mb-6">
          <div>
            <h2 className="text-lg sm:text-2xl font-bold text-[#292524]">مدل‌های مختلف لباس زیر زنانه</h2>
            <p className="text-xs sm:text-sm text-[#78716C] mt-1">
              انواع سوتین، برالت، شورت زنانه، ست لباس زیر، بادی، گن فرم‌دهنده و لباس خواب ابریشمی
            </p>
          </div>
          <a
            href="/?view=catalog"
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'catalog' });
            }}
            className="text-xs sm:text-sm text-[#292524] hover:text-[#9E5A5A] font-medium flex items-center gap-1 whitespace-nowrap self-start sm:self-auto"
          >
            <span>همه مدل‌ها</span>
            <ArrowLeft className="w-3.5 h-3.5" />
          </a>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-8 gap-2.5 sm:gap-3">
          {categories.map((cat) => (
            <a
              key={cat.id}
              href={getCategoryHref(cat.slug)}
              onClick={(e) => {
                e.preventDefault();
                navigate({ view: 'catalog', categorySlug: cat.slug });
              }}
              className="group block text-right bg-white border border-[#E8DFD2] rounded-xl p-2.5 sm:p-3 hover:border-[#C89B9B] transition-all cursor-pointer"
            >
              <div className="aspect-square rounded-lg overflow-hidden bg-[#F3EDE3] mb-2">
                <ProductImage
                  src={cat.imageUrl}
                  alt={`خرید ${cat.nameFa} | ${SITE_BRAND_NAME}`}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </div>
              <div className="text-xs font-semibold text-[#292524] truncate">{cat.nameFa}</div>
              <div className="text-[11px] text-[#78716C] truncate mt-0.5">{cat.nameEn}</div>
            </a>
          ))}
        </div>
      </section>

      {/* 3. Segmented Collection Showcase (Featured / New Arrivals / Best Sellers / Discounted) */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-8 sm:py-12">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 sm:mb-8">
          <div>
            <h2 className="text-lg sm:text-2xl font-bold text-[#292524]">ویترین منتخب {SITE_BRAND_NAME}</h2>
            <p className="text-xs sm:text-sm text-[#78716C] mt-1">
              موجودی دقیق هر سایز و رنگ لباس زیر به‌صورت لحظه‌ای کنترل می‌شود
            </p>
          </div>

          <div className="flex items-center p-1 bg-[#EFE8DC] rounded-lg w-full sm:w-auto overflow-x-auto max-w-full">
            {(
              [
                ['featured', 'برگزیده‌ها'],
                ['newest', 'جدیدترین'],
                ['bestseller', 'پرفروش‌ها'],
                ['discounted', 'دارای تخفیف'],
              ] as Array<[ShowcaseTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`flex-1 sm:flex-none px-2.5 sm:px-3.5 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === key
                    ? 'bg-white text-[#292524] shadow-sm'
                    : 'text-[#57534E] hover:text-[#292524]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 lg:gap-7">
          {showcasedProducts.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>

        <div className="mt-8 sm:mt-10 text-center">
          <button
            type="button"
            onClick={() => navigate({ view: 'catalog' })}
            className="w-full sm:w-auto px-6 py-2.5 text-sm font-medium text-[#292524] bg-white border border-[#E8DFD2] rounded-lg hover:border-[#292524] transition-colors cursor-pointer"
          >
            مشاهده کامل کاتالوگ و فیلتر سایز
          </button>
        </div>
      </section>

      {/* 4. Brand Story, Discreet Packaging & Verified Customer Voice */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-8 sm:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-0 lg:gap-8 items-stretch bg-[#F3EDE3] border border-[#E8DFD2] rounded-2xl overflow-hidden">
          <div className="lg:col-span-5 aspect-[4/3] lg:aspect-auto lg:min-h-[280px]">
            <ProductImage
              src="/src/assets/images/brand_story_packaging_1796629123038.jpg"
              alt="بسته‌بندی محرمانه و هدیه نارین"
              className="w-full h-full object-cover"
            />
          </div>

          <div className="lg:col-span-7 p-5 sm:p-8 lg:p-12 flex flex-col justify-between gap-6 sm:gap-8">
            <div className="space-y-4">
              <div className="text-xs text-[#78716C]">استاندارد حریم خصوصی {SITE_BRAND_NAME}</div>
              <h2 className="text-xl sm:text-3xl font-bold text-[#292524] leading-snug text-balance">
                خرید محرمانه انواع لباس زیر زنانه و پوشاک خانگی
              </h2>
              <p className="text-sm text-[#57534E] leading-relaxed">
                ما می‌دانیم خرید لباس زیر زنانه، سوتین، شورت و لباس خواب به حس امنیت و آرامش نیاز دارد. تمامی مرسوله‌های
                {SITE_BRAND_NAME} در بسته‌بندی خنثی بدون ذکر نام محتوا و با برچسب ارسال محرمانه تحویل داده می‌شوند.
              </p>

              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 text-xs text-[#292524]">
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#9E5A5A] shrink-0" />
                  <span>جعبه مقوایی ساده و بدون لوگو یا نام کالا</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#9E5A5A] shrink-0" />
                  <span>پیامک اطلاع‌رسانی بدون اشاره به نوع محصول</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#9E5A5A] shrink-0" />
                  <span>پلمپ بهداشتی اختصاصی روی هر محصول</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-[#9E5A5A] shrink-0" />
                  <span>امکان ارسال به‌عنوان هدیه با کارت یادداشت</span>
                </li>
              </ul>
            </div>

            {/* Adjacent Claim-to-Proof Testimonials */}
            <div className="pt-6 border-t border-[#E0D6C6] grid grid-cols-1 sm:grid-cols-2 gap-6">
              <blockquote className="space-y-1.5">
                <p className="text-xs text-[#292524] leading-relaxed">
                  «کیفیت دانتل مادلن و آستر نخی آن بی‌نظیر بود. بسته بدون هیچ نوشته اضافه‌ای بسیار شیک
                  تحویل داده شد.»
                </p>
                <footer className="text-[11px] text-[#78716C]">سارا محمدی · خریدار تأییدشده، تهران</footer>
              </blockquote>
              <blockquote className="space-y-1.5">
                <p className="text-xs text-[#292524] leading-relaxed">
                  «جدول راهنمای سایز دقیقاً کمک کرد اندازه مناسب را انتخاب کنم و ست ابریشم سلن فوق‌العاده
                  لطیف است.»
                </p>
                <footer className="text-[11px] text-[#78716C]">مهسا کریمی · خریدار تأییدشده، شیراز</footer>
              </blockquote>
            </div>
          </div>
        </div>
      </section>

      {/* 5. SEO Style Guide & FAQ Section */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-8 sm:py-12">
        <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 sm:p-8 lg:p-10 space-y-6 sm:space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
            <div className="lg:col-span-6 space-y-3">
              <h2 className="text-lg sm:text-2xl font-bold text-[#292524]">
                راهنمای انتخاب انواع مدل‌های لباس زیر زنانه
              </h2>
              <p className="text-sm text-[#57534E] leading-loose">
                در <strong>{SITE_BRAND_NAME}</strong> مجموعه‌ای کامل از انواع لباس زیر زنانه برای
                استفاده روزمره، مجلسی و استراحت شبانه گردآوری شده است: از <strong>سوتین توری</strong>،{' '}
                <strong>سوتین بدون فنر</strong> و <strong>برالت</strong> با آستر کتان ضدحساسیت تا{' '}
                <strong>شورت لیزری بدون درز</strong>، <strong>شورت نخی</strong>،{' '}
                <strong>ست لباس زیر</strong> دوتکه، <strong>بادی توری</strong>،{' '}
                <strong>گن فرم‌دهنده</strong> و <strong>لباس خواب ابریشمی</strong>.
              </p>
              <div className="flex flex-wrap gap-2 pt-2">
                {categories.map((cat) => (
                  <a
                    key={cat.id}
                    href={getCategoryHref(cat.slug)}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate({ view: 'catalog', categorySlug: cat.slug });
                    }}
                    className="px-3 py-2 sm:py-1.5 text-xs bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg text-[#292524] hover:border-[#C89B9B] transition-colors"
                  >
                    {cat.nameFa}
                  </a>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 space-y-2.5">
              <h3 className="text-sm font-bold text-[#292524] mb-3">
                پرسش‌های متداول خرید لباس زیر زنانه
              </h3>
              {HOME_FAQ_ITEMS.map((item) => (
                <details
                  key={item.question}
                  className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl px-4 py-3.5 group"
                >
                  <summary className="text-xs sm:text-sm font-semibold text-[#292524] cursor-pointer list-none flex items-center justify-between gap-2">
                    <span>{item.question}</span>
                    <span className="text-[#9E5A5A] text-base leading-none shrink-0 group-open:rotate-45 transition-transform">
                      +
                    </span>
                  </summary>
                  <p className="text-xs text-[#57534E] leading-relaxed mt-2.5 pt-2.5 border-t border-[#E8DFD2]">
                    {item.answer}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 6. Newsletter Band */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-8 sm:py-12">
        <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 sm:p-8 lg:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5 sm:gap-6">
          <div className="space-y-1.5 max-w-xl">
            <h2 className="text-base sm:text-xl font-bold text-[#292524]">
              خبرنامه کلکسیون‌های جدید {SITE_BRAND_NAME}
            </h2>
            <p className="text-xs sm:text-sm text-[#78716C]">
              اطلاع‌رسانی زودهنگام از کالکشن‌های جدید سوتین، ست لباس زیر، لباس خواب ابریشمی و کدهای تخفیف اعضا.
            </p>
          </div>
          <form onSubmit={handleNewsletter} className="flex flex-col sm:flex-row gap-2.5 w-full lg:w-auto">
            <input
              type="email"
              required
              dir="ltr"
              value={newsletterEmail}
              onChange={(e) => setNewsletterEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full sm:w-72 px-4 py-2.5 text-sm bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg text-[#292524] focus:outline-none focus:border-[#C89B9B]"
            />
            <button
              type="submit"
              disabled={submittingNews}
              className="w-full sm:w-auto px-6 py-2.5 bg-[#292524] text-white text-sm font-medium rounded-lg hover:bg-[#44403C] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {submittingNews ? 'در حال ثبت...' : 'عضویت در خبرنامه'}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
