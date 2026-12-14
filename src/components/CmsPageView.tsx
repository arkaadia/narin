import { useStore } from '../context/StoreContext.tsx';
import { formatJalaliDate } from '../lib/formatters.ts';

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
    <main className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="bg-white border border-[#E8DFD2] rounded-2xl p-8 sm:p-12 space-y-6">
        <div className="space-y-2 border-b border-[#F3EDE3] pb-6">
          <div className="text-xs text-[#78716C]">
            خانه مد نارین · به‌روزرسانی {formatJalaliDate(page.updatedAt)}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#292524]">{page.titleFa}</h1>
          <p className="text-sm text-[#57534E]">{page.subtitle}</p>
        </div>

        <p className="text-sm sm:text-base text-[#292524] leading-loose whitespace-pre-line">
          {page.content}
        </p>

        <div className="pt-6 border-t border-[#F3EDE3] flex flex-wrap gap-3">
          {cmsPages.map((p) => (
            <button
              key={p.slug}
              type="button"
              onClick={() => navigate({ view: 'cms', slug: p.slug })}
              className={`px-3.5 py-1.5 text-xs rounded-lg border transition-colors ${
                p.slug === slug
                  ? 'bg-[#292524] text-white border-[#292524]'
                  : 'bg-[#FAF7F2] text-[#292524] border-[#E8DFD2]'
              }`}
            >
              {p.titleFa}
            </button>
          ))}
        </div>
      </div>
    </main>
  );
}
