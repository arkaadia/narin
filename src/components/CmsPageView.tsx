import { useStore } from '../context/StoreContext.tsx';
import { formatJalaliDate } from '../lib/formatters.ts';
import { SITE_BRAND_NAME, getCmsHref } from '../lib/seo.ts';

export function CmsPageView({ slug }: { slug: string }) {
  const { cmsPages, navigate } = useStore();
  const page = cmsPages.find((p) => p.slug === slug);

  if (!page) {
    return (
      <main className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <p className="text-base font-medium">صفحه مورد نظر یافت نشد.</p>
        <button
          type="button"
          onClick={() => navigate({ view: 'home' })}
          className="px-4 py-2 bg-[#292524] text-white text-xs rounded-lg"
        >
          بازگشت به صفحه اصلی
        </button>
      </main>
    );
  }

  return (
    <main className="max-w-4xl mx-auto px-3 sm:px-6 py-6 sm:py-12 space-y-6 sm:space-y-8">
      <div className="bg-white border border-[#E8DFD2] rounded-2xl p-5 sm:p-8 lg:p-12 space-y-5 sm:space-y-6">
        <div className="space-y-2 border-b border-[#F3EDE3] pb-5 sm:pb-6">
          <div className="text-xs text-[#78716C]">
            {SITE_BRAND_NAME} · به‌روزرسانی {formatJalaliDate(page.updatedAt)}
          </div>
          <h1 className="text-xl sm:text-3xl font-bold text-[#292524]">{page.titleFa}</h1>
          <p className="text-xs sm:text-sm text-[#57534E]">{page.subtitle}</p>
        </div>

        <p className="text-sm sm:text-base text-[#292524] leading-loose whitespace-pre-line">
          {page.content}
        </p>

        <div className="pt-6 border-t border-[#F3EDE3] flex flex-wrap gap-3">
          {cmsPages.map((p) => (
            <a
              key={p.slug}
              href={getCmsHref(p.slug)}
              onClick={(e) => {
                e.preventDefault();
                navigate({ view: 'cms', slug: p.slug });
              }}
              className={`px-3.5 py-1.5 text-xs rounded-lg border transition-colors ${
                p.slug === slug
                  ? 'bg-[#292524] text-white border-[#292524]'
                  : 'bg-[#FAF7F2] text-[#292524] border-[#E8DFD2]'
              }`}
            >
              {p.titleFa}
            </a>
          ))}
        </div>
      </div>
    </main>
  );
}
