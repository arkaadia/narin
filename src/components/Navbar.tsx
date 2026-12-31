import React, { useState } from 'react';
import { ChevronDown, Menu, Search, ShoppingBag, User, X } from 'lucide-react';
import { useStore } from '../context/StoreContext.tsx';
import { toPersianDigits } from '../lib/formatters.ts';
import {
  SITE_BRAND_NAME,
  getCategoryHref,
  getCmsHref,
  getTrackingHref,
  getTryOnHref,
} from '../lib/seo.ts';

export function Navbar() {
  const { route, navigate, categories, settings, cart, setCartDrawerOpen, user } = useStore();
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [stylesMenuOpen, setStylesMenuOpen] = useState(false);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigate({ view: 'catalog', searchQuery: searchTerm.trim() });
    setSearchOpen(false);
    setMobileMenuOpen(false);
  };

  const navLinkClass = (active: boolean) =>
    `text-xs xl:text-sm whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b cursor-pointer ${
      active
        ? 'text-[#292524] border-[#292524] font-medium'
        : 'text-[#57534E] border-transparent hover:text-[#292524] hover:border-[#C89B9B]'
    }`;

  return (
    <div className="sticky top-0 z-40 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#E8DFD2]">
      {settings?.announcementBarActive && !bannerDismissed && (
        <div className="bg-[#292524] text-[#FAF7F2] text-[11px] sm:text-xs min-h-[2.25rem] px-3 sm:px-4 flex items-center justify-between gap-2">
          <span className="w-6 shrink-0" aria-hidden="true" />
          <p className="truncate text-center tracking-normal">{settings.announcementBarText}</p>
          <button
            type="button"
            onClick={() => setBannerDismissed(true)}
            aria-label="بستن اعلان"
            className="text-[#FAF7F2]/70 hover:text-white p-1.5 transition-colors shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <header className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3 xl:gap-6">
        {/* Zone 1: Brand Logo */}
        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden p-2 -mr-1.5 text-[#292524] hover:bg-[#EFE8DC] rounded-lg transition-colors shrink-0"
            aria-label="منوی ناوبری"
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'home' });
            }}
            className="text-[13px] sm:text-base xl:text-xl font-bold tracking-tight text-[#292524] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {SITE_BRAND_NAME}
          </a>
        </div>

        {/* Zone 2: Concise Single-Line Navigation Links with Lingerie Styles Dropdown */}
        <nav className="hidden lg:flex items-center gap-4 xl:gap-6" aria-label="منوی اصلی">
          <div
            className="relative"
            onMouseEnter={() => setStylesMenuOpen(true)}
            onMouseLeave={() => setStylesMenuOpen(false)}
          >
            <a
              href="/?view=catalog"
              onClick={(e) => {
                e.preventDefault();
                setStylesMenuOpen(false);
                navigate({ view: 'catalog' });
              }}
              aria-expanded={stylesMenuOpen}
              className={`inline-flex items-center gap-1 ${navLinkClass(route.view === 'catalog' && !route.onlyDiscounted)}`}
            >
              <span>مدل‌های لباس زیر</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </a>

            {stylesMenuOpen && categories.length > 0 && (
              <div className="absolute right-0 top-full pt-2.5 w-64 z-50">
                <div className="bg-white border border-[#E8DFD2] rounded-xl shadow-lg p-2 space-y-0.5">
                  <a
                    href="/?view=catalog"
                    onClick={(e) => {
                      e.preventDefault();
                      setStylesMenuOpen(false);
                      navigate({ view: 'catalog' });
                    }}
                    className="block px-3 py-2 text-xs font-semibold text-[#292524] rounded-lg bg-[#FAF7F2] hover:bg-[#EFE8DC] transition-colors"
                  >
                    همه مدل‌های لباس زیر زنانه
                  </a>
                  {categories.map((cat) => (
                    <a
                      key={cat.id}
                      href={getCategoryHref(cat.slug)}
                      onClick={(e) => {
                        e.preventDefault();
                        setStylesMenuOpen(false);
                        navigate({ view: 'catalog', categorySlug: cat.slug });
                      }}
                      className="block px-3 py-2 text-xs text-[#57534E] hover:text-[#292524] hover:bg-[#FAF7F2] rounded-lg transition-colors"
                    >
                      {cat.nameFa}
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          <a
            href={getTryOnHref()}
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'tryon' });
            }}
            className={navLinkClass(route.view === 'tryon')}
          >
            آتلیه سه‌بعدی
          </a>
          <a
            href="/?view=catalog&discounted=true"
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'catalog', onlyDiscounted: true });
            }}
            className={navLinkClass(route.view === 'catalog' && Boolean(route.onlyDiscounted))}
          >
            پیشنهادهای ویژه
          </a>
          <a
            href={getCmsHref('privacy-packaging')}
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'cms', slug: 'privacy-packaging' });
            }}
            className={navLinkClass(route.view === 'cms' && route.slug === 'privacy-packaging')}
          >
            ارسال محرمانه
          </a>
          <a
            href={getTrackingHref()}
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'tracking' });
            }}
            className={navLinkClass(route.view === 'tracking')}
          >
            پیگیری سفارش
          </a>
          <button
            type="button"
            onClick={() => navigate({ view: 'admin' })}
            className={navLinkClass(route.view === 'admin')}
          >
            مدیریت
          </button>
        </nav>

        {/* Zone 3: Actions (Search, Account, Primary Cart Button) */}
        <div className="flex items-center gap-1 sm:gap-2 xl:gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            aria-label="جستجو در محصولات لباس زیر زنانه"
            className="p-2 text-[#57534E] hover:text-[#292524] hover:bg-[#EFE8DC] rounded-lg transition-colors"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => navigate({ view: 'account' })}
            aria-label="حساب کاربری"
            className="flex items-center gap-1.5 p-2 xl:px-2.5 text-xs font-medium text-[#57534E] hover:text-[#292524] hover:bg-[#EFE8DC] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <User className="w-4 h-4" />
            <span className="hidden xl:inline">{user ? user.fullName : 'حساب کاربری'}</span>
          </button>
          <button
            type="button"
            onClick={() => setCartDrawerOpen(true)}
            aria-label="سبد خرید"
            className="flex items-center gap-1 sm:gap-2 px-2 sm:px-3.5 xl:px-4 py-2 text-xs font-medium bg-[#292524] text-[#FAF7F2] rounded-lg hover:bg-[#44403C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingBag className="w-4 h-4" />
            <span className="hidden sm:inline">سبد خرید</span>
            <span className="tabular-nums text-[#EAD5D3]">({toPersianDigits(cart.totalCount)})</span>
          </button>
        </div>
      </header>

      {/* Expandable Search Bar */}
      {searchOpen && (
        <div className="border-t border-[#E8DFD2] bg-white px-3 sm:px-4 py-3">
          <form onSubmit={handleSearchSubmit} className="max-w-2xl mx-auto flex items-center gap-2">
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="جستجوی مدل لباس زیر، سوتین، شورت، ست..."
              className="flex-1 min-w-0 bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 sm:px-4 py-2 text-xs sm:text-sm text-[#292524] placeholder:text-[#78716C] focus:outline-none focus:border-[#C89B9B]"
              autoFocus
            />
            <button
              type="submit"
              className="px-3 sm:px-4 py-2 text-xs font-medium bg-[#292524] text-white rounded-lg hover:bg-[#44403C] transition-colors whitespace-nowrap shrink-0"
            >
              جستجو
            </button>
            <button
              type="button"
              onClick={() => setSearchOpen(false)}
              className="p-2 text-[#78716C] hover:text-[#292524] shrink-0"
              aria-label="بستن جستجو"
            >
              <X className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Mobile Menu Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-[#E8DFD2] bg-[#FAF7F2] px-3 sm:px-4 py-4 space-y-2 max-h-[calc(100dvh-5rem)] overflow-y-auto shadow-lg">
          <a
            href="/?view=catalog"
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'catalog' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm font-semibold text-[#292524] hover:bg-[#EFE8DC]"
          >
            همه مدل‌های لباس زیر زنانه
          </a>
          {categories.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pr-2 pb-2">
              {categories.map((cat) => (
                <a
                  key={cat.id}
                  href={getCategoryHref(cat.slug)}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate({ view: 'catalog', categorySlug: cat.slug });
                    setMobileMenuOpen(false);
                  }}
                  className="text-right py-2 px-2.5 rounded-md text-xs text-[#57534E] bg-white border border-[#E8DFD2] hover:border-[#C89B9B] truncate"
                >
                  {cat.nameFa}
                </a>
              ))}
            </div>
          )}
          <a
            href={getTryOnHref()}
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'tryon' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            آتلیه سه‌بعدی مانکن
          </a>
          <a
            href="/?view=catalog&discounted=true"
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'catalog', onlyDiscounted: true });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            پیشنهادهای ویژه لباس زیر
          </a>
          <a
            href={getCmsHref('privacy-packaging')}
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'cms', slug: 'privacy-packaging' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            ارسال محرمانه و حریم خصوصی
          </a>
          <a
            href={getCmsHref('size-guide')}
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'cms', slug: 'size-guide' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            راهنمای سایز سوتین و لباس زیر
          </a>
          <a
            href={getTrackingHref()}
            onClick={(e) => {
              e.preventDefault();
              navigate({ view: 'tracking' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            پیگیری سفارش
          </a>
          <button
            type="button"
            onClick={() => {
              navigate({ view: 'admin' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            پنل مدیریت
          </button>
        </div>
      )}
    </div>
  );
}
