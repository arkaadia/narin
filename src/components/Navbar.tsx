import React, { useState } from 'react';
import { Menu, Search, ShoppingBag, User, X } from 'lucide-react';
import { useStore } from '../context/StoreContext.tsx';
import { toPersianDigits } from '../lib/formatters.ts';

export function Navbar() {
  const { route, navigate, settings, cart, setCartDrawerOpen, user } = useStore();
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigate({ view: 'catalog', searchQuery: searchTerm.trim() });
    setSearchOpen(false);
    setMobileMenuOpen(false);
  };

  const navLinkClass = (active: boolean) =>
    `text-sm whitespace-nowrap shrink-0 pb-0.5 transition-colors border-b ${
      active
        ? 'text-[#292524] border-[#292524] font-medium'
        : 'text-[#57534E] border-transparent hover:text-[#292524] hover:border-[#C89B9B]'
    }`;

  return (
    <div className="sticky top-0 z-40 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#E8DFD2]">
      {settings?.announcementBarActive && !bannerDismissed && (
        <div className="bg-[#292524] text-[#FAF7F2] text-xs h-9 px-4 flex items-center justify-between">
          <span className="w-6" aria-hidden="true" />
          <p className="truncate text-center tracking-normal">{settings.announcementBarText}</p>
          <button
            type="button"
            onClick={() => setBannerDismissed(true)}
            aria-label="بستن اعلان"
            className="text-[#FAF7F2]/70 hover:text-white p-1 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <header className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="lg:hidden p-2 -mr-2 text-[#292524] hover:bg-[#EFE8DC] rounded-lg transition-colors"
            aria-label="منوی ناوبری"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={() => navigate({ view: 'home' })}
            className="text-2xl font-bold tracking-tight text-[#292524] whitespace-nowrap shrink-0 cursor-pointer"
          >
            نارین
          </button>
        </div>

        {/* Zone 2: Concise Single-Line Navigation Links */}
        <nav className="hidden lg:flex items-center gap-7" aria-label="منوی اصلی">
          <button
            type="button"
            onClick={() => navigate({ view: 'catalog' })}
            className={navLinkClass(route.view === 'catalog' && !route.onlyDiscounted)}
          >
            کلکسیون
          </button>
          <button
            type="button"
            onClick={() => navigate({ view: 'tryon' })}
            className={navLinkClass(route.view === 'tryon')}
          >
            آتلیه سه‌بعدی مانکن
          </button>
          <button
            type="button"
            onClick={() => navigate({ view: 'catalog', onlyDiscounted: true })}
            className={navLinkClass(route.view === 'catalog' && Boolean(route.onlyDiscounted))}
          >
            پیشنهادهای ویژه
          </button>
          <button
            type="button"
            onClick={() => navigate({ view: 'cms', slug: 'privacy-packaging' })}
            className={navLinkClass(route.view === 'cms' && route.slug === 'privacy-packaging')}
          >
            ارسال محرمانه
          </button>
          <button
            type="button"
            onClick={() => navigate({ view: 'tracking' })}
            className={navLinkClass(route.view === 'tracking')}
          >
            پیگیری سفارش
          </button>
          <button
            type="button"
            onClick={() => navigate({ view: 'admin' })}
            className={navLinkClass(route.view === 'admin')}
          >
            مدیریت
          </button>
        </nav>

        {/* Zone 3: Actions (Search, Account, Primary Cart Button) */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setSearchOpen((v) => !v)}
            aria-label="جستجو در محصولات"
            className="p-2 text-[#57534E] hover:text-[#292524] hover:bg-[#EFE8DC] rounded-lg transition-colors"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => navigate({ view: 'account' })}
            aria-label="حساب کاربری"
            className="flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#57534E] hover:text-[#292524] hover:bg-[#EFE8DC] rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <User className="w-4 h-4" />
            <span className="hidden sm:inline">{user ? user.fullName : 'حساب کاربری'}</span>
          </button>
          <button
            type="button"
            onClick={() => setCartDrawerOpen(true)}
            className="flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#292524] text-[#FAF7F2] rounded-lg hover:bg-[#44403C] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ShoppingBag className="w-4 h-4" />
            <span>سبد خرید</span>
            <span className="tabular-nums text-[#EAD5D3]">({toPersianDigits(cart.totalCount)})</span>
          </button>
        </div>
      </header>

      {/* Expandable Search Bar */}
      {searchOpen && (
        <div className="border-t border-[#E8DFD2] bg-white px-4 py-3">
          <form onSubmit={handleSearchSubmit} className="max-w-2xl mx-auto flex items-center gap-2">
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="جستجو در سوتین، برالت، لباس خواب ابریشمی، کد کالا..."
              className="flex-1 bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-4 py-2 text-sm text-[#292524] placeholder:text-[#78716C] focus:outline-none focus:border-[#C89B9B]"
              autoFocus
            />
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium bg-[#292524] text-white rounded-lg hover:bg-[#44403C] transition-colors whitespace-nowrap"
            >
              جستجو
            </button>
            <button
              type="button"
              onClick={() => setSearchOpen(false)}
              className="p-2 text-[#78716C] hover:text-[#292524]"
              aria-label="بستن جستجو"
            >
              <X className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Mobile Menu Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-[#E8DFD2] bg-[#FAF7F2] px-4 py-4 space-y-2">
          <button
            type="button"
            onClick={() => {
              navigate({ view: 'catalog' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            کلکسیون محصولات
          </button>
          <button
            type="button"
            onClick={() => {
              navigate({ view: 'tryon' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            آتلیه سه‌بعدی مانکن
          </button>
          <button
            type="button"
            onClick={() => {
              navigate({ view: 'catalog', onlyDiscounted: true });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            پیشنهادهای ویژه
          </button>
          <button
            type="button"
            onClick={() => {
              navigate({ view: 'cms', slug: 'privacy-packaging' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            ارسال محرمانه و حریم خصوصی
          </button>
          <button
            type="button"
            onClick={() => {
              navigate({ view: 'tracking' });
              setMobileMenuOpen(false);
            }}
            className="block w-full text-right py-2.5 px-3 rounded-lg text-sm text-[#292524] hover:bg-[#EFE8DC]"
          >
            پیگیری سفارش
          </button>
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
