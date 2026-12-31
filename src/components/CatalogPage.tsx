import { useEffect, useMemo, useState } from 'react';
import { Filter, RotateCcw, Search, X } from 'lucide-react';
import type { Product } from '../types/ecommerce.ts';
import { useStore } from '../context/StoreContext.tsx';
import { api } from '../lib/api.ts';
import { toPersianDigits } from '../lib/formatters.ts';
import { ProductCard } from './ProductCard.tsx';
import { SITE_BRAND_NAME } from '../lib/seo.ts';

interface CatalogPageProps {
  initialCategorySlug?: string;
  initialSearch?: string;
  initialDiscounted?: boolean;
}

export function CatalogPage({
  initialCategorySlug = 'all',
  initialSearch = '',
  initialDiscounted = false,
}: CatalogPageProps) {
  const { categories, brands, products: allSeedProducts, navigate } = useStore();

  const [category, setCategory] = useState(initialCategorySlug);
  const [brand, setBrand] = useState('all');
  const [size, setSize] = useState('');
  const [color, setColor] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [inStock, setInStock] = useState(false);
  const [discounted, setDiscounted] = useState(initialDiscounted);
  const [q, setQ] = useState(initialSearch);
  const [sort, setSort] = useState('featured');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<Product[]>(allSeedProducts);
  const [total, setTotal] = useState(allSeedProducts.length);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  useEffect(() => {
    setCategory(initialCategorySlug || 'all');
  }, [initialCategorySlug]);

  useEffect(() => {
    setQ(initialSearch || '');
  }, [initialSearch]);

  useEffect(() => {
    setDiscounted(Boolean(initialDiscounted));
  }, [initialDiscounted]);

  const availableSizes = useMemo(() => {
    const set = new Set<string>();
    allSeedProducts.forEach((p) => p.variants.forEach((v) => set.add(v.size)));
    return Array.from(set);
  }, [allSeedProducts]);

  const availableColors = useMemo(() => {
    const map = new Map<string, string>();
    allSeedProducts.forEach((p) => p.variants.forEach((v) => map.set(v.colorName, v.colorHex)));
    return Array.from(map.entries());
  }, [allSeedProducts]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getProducts({
        category,
        brand,
        size,
        color,
        minPrice,
        maxPrice,
        inStock: inStock ? 'true' : undefined,
        discounted: discounted ? 'true' : undefined,
        q,
        sort,
        page,
        limit: 9,
      })
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      })
      .catch(console.error)
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [category, brand, size, color, minPrice, maxPrice, inStock, discounted, q, sort, page]);

  const resetFilters = () => {
    setCategory('all');
    setBrand('all');
    setSize('');
    setColor('');
    setMinPrice('');
    setMaxPrice('');
    setInStock(false);
    setDiscounted(false);
    setQ('');
    setSort('featured');
    setPage(1);
  };

  const activeCategoryObj = categories.find((c) => c.slug === category);

  const FilterControls = (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-[#292524]">فیلترهای پیشرفته</h2>
        <button
          type="button"
          onClick={resetFilters}
          className="text-xs text-[#78716C] hover:text-[#292524] flex items-center gap-1"
        >
          <RotateCcw className="w-3 h-3" />
          <span>پاک‌کردن</span>
        </button>
      </div>

      {/* Category */}
      <div className="space-y-2 border-t border-[#F3EDE3] pt-4">
        <div className="text-xs font-medium text-[#292524]">دسته‌بندی</div>
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              setCategory('all');
              setPage(1);
            }}
            className={`w-full text-right text-xs px-2.5 py-1.5 rounded-md transition-colors ${
              category === 'all' ? 'bg-[#292524] text-white' : 'text-[#57534E] hover:bg-[#EFE8DC]'
            }`}
          >
            همه دسته‌بندی‌ها
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.slug);
                setPage(1);
              }}
              className={`w-full text-right text-xs px-2.5 py-1.5 rounded-md transition-colors ${
                category === cat.slug
                  ? 'bg-[#292524] text-white'
                  : 'text-[#57534E] hover:bg-[#EFE8DC]'
              }`}
            >
              {cat.nameFa}
            </button>
          ))}
        </div>
      </div>

      {/* Brand */}
      <div className="space-y-2 border-t border-[#F3EDE3] pt-4">
        <label className="block text-xs font-medium text-[#292524]">برند</label>
        <select
          value={brand}
          onChange={(e) => {
            setBrand(e.target.value);
            setPage(1);
          }}
          className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-[#292524]"
        >
          <option value="all">همه برندها</option>
          {brands.map((b) => (
            <option key={b.id} value={b.slug}>
              {b.nameFa}
            </option>
          ))}
        </select>
      </div>

      {/* Size */}
      <div className="space-y-2 border-t border-[#F3EDE3] pt-4">
        <div className="text-xs font-medium text-[#292524]">سایز موجود</div>
        <div className="flex flex-wrap gap-1.5">
          {availableSizes.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setSize(size === s ? '' : s);
                setPage(1);
              }}
              className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                size === s
                  ? 'bg-[#292524] text-white border-[#292524]'
                  : 'bg-[#FAF7F2] text-[#292524] border-[#E8DFD2] hover:border-[#C89B9B]'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {/* Color */}
      <div className="space-y-2 border-t border-[#F3EDE3] pt-4">
        <div className="text-xs font-medium text-[#292524]">رنگ</div>
        <div className="flex flex-wrap gap-2">
          {availableColors.map(([name, hex]) => (
            <button
              key={name}
              type="button"
              onClick={() => {
                setColor(color === name ? '' : name);
                setPage(1);
              }}
              className={`flex items-center gap-1.5 px-2 py-1 text-xs rounded-md border transition-colors ${
                color === name
                  ? 'border-[#292524] bg-[#EFE8DC] font-medium'
                  : 'border-[#E8DFD2] bg-white hover:border-[#C89B9B]'
              }`}
            >
              <span
                className="w-3 h-3 rounded-full border border-[#D6CFC5]"
                style={{ backgroundColor: hex }}
              />
              <span>{name}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Price Range */}
      <div className="space-y-2 border-t border-[#F3EDE3] pt-4">
        <div className="text-xs font-medium text-[#292524]">محدوده قیمت (تومان)</div>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="number"
            placeholder="از..."
            value={minPrice}
            onChange={(e) => {
              setMinPrice(e.target.value);
              setPage(1);
            }}
            className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
          />
          <input
            type="number"
            placeholder="تا..."
            value={maxPrice}
            onChange={(e) => {
              setMaxPrice(e.target.value);
              setPage(1);
            }}
            className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
          />
        </div>
      </div>

      {/* Availability & Discount */}
      <div className="space-y-2.5 border-t border-[#F3EDE3] pt-4 text-xs text-[#292524]">
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={inStock}
            onChange={(e) => {
              setInStock(e.target.checked);
              setPage(1);
            }}
            className="accent-[#292524]"
          />
          <span>فقط کالاهای موجود</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={discounted}
            onChange={(e) => {
              setDiscounted(e.target.checked);
              setPage(1);
            }}
            className="accent-[#292524]"
          />
          <span>فقط کالاهای تخفیف‌دار</span>
        </label>
      </div>
    </div>
  );

  return (
    <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8">
      {/* Category Header */}
      <div className="mb-6 sm:mb-8 pb-5 sm:pb-6 border-b border-[#E8DFD2] flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <nav className="text-xs text-[#78716C] mb-1" aria-label="مسیر">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate({ view: 'home' });
              }}
              className="hover:text-[#292524]"
            >
              {SITE_BRAND_NAME}
            </a>{' '}
            / {activeCategoryObj ? activeCategoryObj.nameFa : 'انواع مدل‌های لباس زیر'}
          </nav>
          <h1 className="text-xl sm:text-3xl font-bold text-[#292524]">
            {activeCategoryObj ? `خرید ${activeCategoryObj.nameFa}` : 'خرید انواع لباس زیر زنانه نارین'}
          </h1>
          <p className="text-xs sm:text-sm text-[#57534E] mt-1 max-w-2xl">
            {activeCategoryObj
              ? activeCategoryObj.description
              : 'مجموعه کامل سوتین توری و بدون فنر، برالت، شورت لیزری و نخی، ست لباس زیر، بادی، گن فرم‌دهنده و لباس خواب ابریشمی با ارسال محرمانه.'}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 w-full md:w-auto">
          <div className="relative flex-1 sm:w-56 md:w-60">
            <Search className="w-3.5 h-3.5 text-[#78716C] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="جستجوی مدل لباس زیر..."
              className="w-full bg-white border border-[#E8DFD2] rounded-lg pr-9 pl-3 py-2.5 sm:py-2 text-xs text-[#292524] focus:outline-none focus:border-[#C89B9B]"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              className="flex-1 sm:flex-none bg-white border border-[#E8DFD2] rounded-lg px-3 py-2.5 sm:py-2 text-xs text-[#292524]"
              aria-label="مرتب‌سازی"
            >
              <option value="featured">پیشنهاد نارین</option>
              <option value="newest">جدیدترین</option>
              <option value="bestseller">پرفروش‌ترین</option>
              <option value="price_asc">ارزان‌ترین</option>
              <option value="price_desc">گران‌ترین</option>
            </select>

            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className="lg:hidden flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 bg-white border border-[#E8DFD2] rounded-lg text-xs font-medium whitespace-nowrap"
            >
              <Filter className="w-3.5 h-3.5" />
              <span>فیلترها</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block lg:col-span-3 bg-white border border-[#E8DFD2] rounded-xl p-5 self-start sticky top-24">
          {FilterControls}
        </aside>

        {/* Product Grid */}
        <div className="lg:col-span-9 space-y-6">
          <div className="flex items-center justify-between text-xs text-[#78716C]">
            <span className="tabular-nums">{toPersianDigits(total)} محصول یافت شد</span>
            {loading && <span>در حال به‌روزرسانی...</span>}
          </div>

          {items.length === 0 ? (
            <div className="bg-white border border-[#E8DFD2] rounded-xl p-12 text-center space-y-3">
              <p className="text-base font-medium text-[#292524]">
                محصولی با فیلترهای انتخابی یافت نشد.
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="px-4 py-2 text-xs font-medium bg-[#292524] text-white rounded-lg"
              >
                نمایش همه محصولات
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6">
              {items.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-4">
              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPage(p)}
                  className={`w-9 h-9 text-xs font-medium rounded-lg border tabular-nums transition-colors ${
                    page === p
                      ? 'bg-[#292524] text-white border-[#292524]'
                      : 'bg-white text-[#292524] border-[#E8DFD2] hover:border-[#292524]'
                  }`}
                >
                  {toPersianDigits(p)}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Mobile Filters Modal */}
      {mobileFiltersOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex justify-end"
          onClick={() => setMobileFiltersOpen(false)}
        >
          <div
            className="w-[min(21rem,90vw)] bg-white h-[100dvh] flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E8DFD2] shrink-0">
              <span className="text-sm font-semibold">فیلتر محصولات</span>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                aria-label="بستن فیلترها"
                className="p-1.5 rounded-lg hover:bg-[#FAF7F2]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">{FilterControls}</div>
            <div className="p-4 border-t border-[#E8DFD2] bg-white shrink-0">
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="w-full py-3 bg-[#292524] text-white text-xs font-medium rounded-lg"
              >
                اعمال و مشاهده نتایج
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
