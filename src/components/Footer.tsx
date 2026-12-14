import { useStore } from '../context/StoreContext.tsx';

export function Footer() {
  const { categories, cmsPages, settings, navigate } = useStore();

  return (
    <footer className="bg-[#292524] text-[#FAF7F2] mt-16 border-t border-[#3F3A38]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
        <div className="space-y-3">
          <div className="text-2xl font-bold tracking-tight">نارین</div>
          <p className="text-xs text-[#D6CFC5] leading-relaxed">
            فروشگاه تخصصی لباس زیر، لباس خواب ابریشمی و پوشاک خانگی زنانه با تمرکز بر الیاف طبیعی،
            طراحی مینیمال و بسته‌بندی کاملاً محرمانه.
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-[#EAD5D3]">دسته‌بندی‌های فروشگاه</h3>
          <ul className="space-y-2 text-xs text-[#D6CFC5]">
            {categories.slice(0, 6).map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => navigate({ view: 'catalog', categorySlug: c.slug })}
                  className="hover:text-white transition-colors"
                >
                  {c.nameFa}
                </button>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-[#EAD5D3]">راهنمای مشتریان و حریم خصوصی</h3>
          <ul className="space-y-2 text-xs text-[#D6CFC5]">
            {cmsPages.map((p) => (
              <li key={p.slug}>
                <button
                  type="button"
                  onClick={() => navigate({ view: 'cms', slug: p.slug })}
                  className="hover:text-white transition-colors"
                >
                  {p.titleFa}
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={() => navigate({ view: 'tracking' })}
                className="hover:text-white transition-colors"
              >
                پیگیری وضعیت سفارش
              </button>
            </li>
          </ul>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-semibold text-[#EAD5D3]">ارتباط با آتلیه نارین</h3>
          <div className="space-y-2 text-xs text-[#D6CFC5]">
            <p className="tabular-nums">پشتیبانی تلفنی: {settings?.supportPhone || '021-88401200'}</p>
            <p dir="ltr" className="text-right">
              {settings?.supportEmail || 'concierge@narin-atelier.ir'}
            </p>
            <p>تهران، ارسال روزانه به تمام شهرهای ایران</p>
          </div>
        </div>
      </div>

      <div className="border-t border-[#3F3A38] py-4 px-4 text-center text-[11px] text-[#A8A29E]">
        © ۱۴۰۵ گالری نارین — تمامی حقوق محفوظ است.
      </div>
    </footer>
  );
}
