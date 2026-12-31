import { useStore } from '../context/StoreContext.tsx';
import { SITE_BRAND_NAME, getCategoryHref, getCmsHref, getTrackingHref } from '../lib/seo.ts';

export function Footer() {
  const { categories, cmsPages, settings, navigate } = useStore();

  return (
    <footer className="bg-[#292524] text-[#FAF7F2] mt-12 sm:mt-16 border-t border-[#3F3A38]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
        <div className="space-y-3">
          <div className="text-lg sm:text-xl font-bold tracking-tight">{SITE_BRAND_NAME}</div>
          <p className="text-xs text-[#D6CFC5] leading-relaxed">
            فروشگاه تخصصی لباس زیر زنانه، سوتین توری و بدون فنر، برالت، شورت لیزری و نخی، ست لباس
            زیر، بادی، گن فرم‌دهنده و لباس خواب ابریشمی با الیاف طبیعی و بسته‌بندی کاملاً محرمانه.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-[#EAD5D3]">مدل‌ها و دسته‌بندی لباس زیر</h3>
          <ul className="space-y-1.5 text-xs text-[#D6CFC5]">
            {categories.map((c) => (
              <li key={c.id}>
                <a
                  href={getCategoryHref(c.slug)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate({ view: 'catalog', categorySlug: c.slug });
                  }}
                  className="inline-block py-0.5 hover:text-white transition-colors"
                >
                  {c.nameFa}
                </a>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-[#EAD5D3]">راهنمای خرید لباس زیر و حریم خصوصی</h3>
          <ul className="space-y-2 text-xs text-[#D6CFC5]">
            {cmsPages.map((p) => (
              <li key={p.slug}>
                <a
                  href={getCmsHref(p.slug)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate({ view: 'cms', slug: p.slug });
                  }}
                  className="hover:text-white transition-colors"
                >
                  {p.titleFa}
                </a>
              </li>
            ))}
            <li>
              <a
                href={getTrackingHref()}
                onClick={(e) => {
                  e.preventDefault();
                  navigate({ view: 'tracking' });
                }}
                className="hover:text-white transition-colors"
              >
                پیگیری وضعیت سفارش
              </a>
            </li>
          </ul>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-[#EAD5D3]">ارتباط با {SITE_BRAND_NAME}</h3>
          <div className="space-y-2 text-xs text-[#D6CFC5]">
            <p className="tabular-nums">پشتیبانی تلفنی: {settings?.supportPhone || '021-88401200'}</p>
            <p dir="ltr" className="text-right">
              {settings?.supportEmail || 'concierge@narin-atelier.ir'}
            </p>
            <p>تهران، ارسال محرمانه روزانه به تمام شهرهای ایران</p>
          </div>
        </div>
      </div>

      <div className="border-t border-[#3F3A38] py-4 px-4 text-center text-[11px] text-[#A8A29E]">
        © ۱۴۰۵ {SITE_BRAND_NAME} — تمامی حقوق محفوظ است.
      </div>
    </footer>
  );
}
