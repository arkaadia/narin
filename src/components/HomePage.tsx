import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, ShieldCheck, Sparkles, Truck } from 'lucide-react';
import { useStore } from '../context/StoreContext.tsx';
import { api } from '../lib/api.ts';
import { ProductCard } from './ProductCard.tsx';
import { ProductImage } from './ProductImage.tsx';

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
      {/* 1. Editorial Hero Showcase */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch bg-white border border-[#E8DFD2] rounded-2xl overflow-hidden">
          <div className="lg:col-span-5 p-8 sm:p-12 flex flex-col justify-between gap-8">
            <div className="space-y-5">
              <div className="text-xs text-[#78716C] flex items-center gap-2">
                <span>خانه مد نارین</span>
                <span aria-hidden="true">·</span>
                <span>کلکسیون پاییز و زمستان</span>
              </div>
              <h1 className="text-3xl sm:text-4xl lg:text-[2.6rem] font-bold text-[#292524] leading-[1.3] text-balance">
                {heroBanner?.titleFa || 'لطافت ابریشم و آرامش در انتخاب‌های خصوصی شما'}
              </h1>
              <p className="text-sm sm:text-base text-[#57534E] leading-relaxed max-w-[48ch]">
                {heroBanner?.subtitleFa ||
                  'طراحی مینیمال، الیاف طبیعی ضدحساسیت و برش‌های مهندسی‌شده متناسب با آناتومی بانوان؛ همراه با بسته‌بندی کاملاً محرمانه.'}
              </p>
            </div>

            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate({ view: 'catalog' })}
                  className="inline-flex items-center gap-2 px-6 py-3 bg-[#292524] text-[#FAF7F2] text-sm font-medium rounded-lg hover:bg-[#44403C] transition-colors cursor-pointer"
                >
                  <span>مشاهده کلکسیون</span>
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ view: 'tryon' })}
                  className="px-5 py-3 text-sm font-medium text-[#292524] bg-[#FAF7F2] border border-[#C89B9B] rounded-lg hover:bg-[#EAD5D3]/35 transition-colors cursor-pointer"
                >
                  نمایش سه‌بعدی روی مانکن
                </button>
                <button
                  type="button"
                  onClick={() => navigate({ view: 'cms', slug: 'size-guide' })}
                  className="px-5 py-3 text-sm font-medium text-[#292524] border border-[#E8DFD2] rounded-lg hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                >
                  راهنمای سایز دقیق
                </button>
              </div>

              <div className="pt-4 border-t border-[#F3EDE3] grid grid-cols-3 gap-4 text-xs text-[#57534E]">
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

          <div className="lg:col-span-7 min-h-[300px] lg:min-h-[480px] bg-[#EFE8DC]">
            <ProductImage
              src={heroBanner?.imageUrl || '/src/assets/images/hero_editorial_silk_1796629120700.jpg'}
              alt="کلکسیون ابریشم و دانتل نارین"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
      </section>

      {/* 2. Curated Categories Strip */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="flex items-end justify-between mb-6">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#292524]">دسته‌بندی‌های تخصصی</h2>
            <p className="text-xs sm:text-sm text-[#78716C] mt-1">
              انتخاب بر اساس نیاز روزمره، لباس شب و پوشاک خانگی
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate({ view: 'catalog' })}
            className="text-xs sm:text-sm text-[#292524] hover:text-[#9E5A5A] font-medium flex items-center gap-1 whitespace-nowrap"
          >
            <span>همه محصولات</span>
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => navigate({ view: 'catalog', categorySlug: cat.slug })}
              className="group text-right bg-white border border-[#E8DFD2] rounded-xl p-3 hover:border-[#C89B9B] transition-all cursor-pointer"
            >
              <div className="aspect-square rounded-lg overflow-hidden bg-[#F3EDE3] mb-2.5">
                <ProductImage
                  src={cat.imageUrl}
                  alt={cat.nameFa}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              </div>
              <div className="text-xs font-semibold text-[#292524] truncate">{cat.nameFa}</div>
              <div className="text-[11px] text-[#78716C] truncate mt-0.5">{cat.nameEn}</div>
            </button>
          ))}
        </div>
      </section>

      {/* 3. Segmented Collection Showcase (Featured / New Arrivals / Best Sellers / Discounted) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#292524]">ویترین منتخب نارین</h2>
            <p className="text-xs sm:text-sm text-[#78716C] mt-1">
              موجودی دقیق هر سایز و رنگ به‌صورت لحظه‌ای کنترل می‌شود
            </p>
          </div>

          <div className="inline-flex items-center p-1 bg-[#EFE8DC] rounded-lg self-start">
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
                className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-7">
          {showcasedProducts.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>

        <div className="mt-10 text-center">
          <button
            type="button"
            onClick={() => navigate({ view: 'catalog' })}
            className="px-6 py-2.5 text-sm font-medium text-[#292524] bg-white border border-[#E8DFD2] rounded-lg hover:border-[#292524] transition-colors cursor-pointer"
          >
            مشاهده کامل کاتالوگ و فیلتر سایز
          </button>
        </div>
      </section>

      {/* 4. Brand Story, Discreet Packaging & Verified Customer Voice */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch bg-[#F3EDE3] border border-[#E8DFD2] rounded-2xl overflow-hidden">
          <div className="lg:col-span-5 min-h-[280px]">
            <ProductImage
              src="/src/assets/images/brand_story_packaging_1796629123038.jpg"
              alt="بسته‌بندی محرمانه و هدیه نارین"
              className="w-full h-full object-cover"
            />
          </div>

          <div className="lg:col-span-7 p-8 sm:p-12 flex flex-col justify-between gap-8">
            <div className="space-y-4">
              <div className="text-xs text-[#78716C]">استاندارد حریم خصوصی نارین</div>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#292524] leading-snug text-balance">
                تجربه خریدی آرام، محترمانه و کاملاً محرمانه
              </h2>
              <p className="text-sm text-[#57534E] leading-relaxed">
                ما می‌دانیم خرید پوشاک زیر و لباس خواب به حس امنیت و آرامش نیاز دارد. تمامی مرسوله‌های
                نارین در بسته‌بندی خنثی بدون ذکر نام محتوا و با برچسب ارسال محرمانه تحویل داده می‌شوند.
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

      {/* 5. Newsletter Band */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="bg-white border border-[#E8DFD2] rounded-2xl p-8 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-xl">
            <h2 className="text-lg sm:text-xl font-bold text-[#292524]">
              خبرنامه کلکسیون‌های فصلی نارین
            </h2>
            <p className="text-xs sm:text-sm text-[#78716C]">
              اطلاع‌رسانی زودهنگام از کالکشن‌های محدود ابریشمی و کدهای تخفیف ویژه اعضا بدون ارسال پیام‌های مزاحم.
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
              className="sm:w-72 px-4 py-2.5 text-sm bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg text-[#292524] focus:outline-none focus:border-[#C89B9B]"
            />
            <button
              type="submit"
              disabled={submittingNews}
              className="px-6 py-2.5 bg-[#292524] text-white text-sm font-medium rounded-lg hover:bg-[#44403C] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {submittingNews ? 'در حال ثبت...' : 'عضویت در خبرنامه'}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
