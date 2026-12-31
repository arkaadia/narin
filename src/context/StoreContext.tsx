import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type {
  Banner,
  Brand,
  Category,
  CmsPage,
  EnrichedCart,
  GatewayConfigState,
  Product,
  PublicUser,
  ShippingMethod,
  StoreSettings,
} from '../types/ecommerce.ts';
import { api } from '../lib/api.ts';
import {
  DEFAULT_SEO_DESCRIPTION,
  DEFAULT_SEO_KEYWORDS,
  DEFAULT_SEO_TITLE,
  SITE_BRAND_NAME,
  applyPageSeo,
  getCategoryHref,
  getCmsHref,
  getProductHref,
  getTrackingHref,
  getTryOnHref,
} from '../lib/seo.ts';

export type ActiveRoute =
  | { view: 'home' }
  | { view: 'catalog'; categorySlug?: string; searchQuery?: string; onlyDiscounted?: boolean }
  | { view: 'product'; slug: string }
  | { view: 'tryon'; productId?: string; variantId?: string }
  | { view: 'checkout' }
  | { view: 'account' }
  | { view: 'tracking'; initialOrderNumber?: string }
  | { view: 'cms'; slug: string }
  | { view: 'admin' };

interface StoreContextValue {
  route: ActiveRoute;
  navigate: (next: ActiveRoute) => void;
  loading: boolean;
  categories: Category[];
  brands: Brand[];
  products: Product[];
  banners: Banner[];
  cmsPages: CmsPage[];
  shippingMethods: ShippingMethod[];
  gatewayConfigs: GatewayConfigState[];
  settings: StoreSettings | null;
  cart: EnrichedCart;
  cartDrawerOpen: boolean;
  setCartDrawerOpen: (open: boolean) => void;
  wishlistIds: string[];
  user: PublicUser | null;
  toast: string | null;
  showToast: (msg: string) => void;
  refreshHome: () => Promise<void>;
  refreshCart: () => Promise<void>;
  addToCart: (productId: string, variantId: string, quantity?: number) => Promise<void>;
  updateCartQty: (variantId: string, quantity: number) => Promise<void>;
  removeCartItem: (variantId: string) => Promise<void>;
  updateCartPrefs: (prefs: {
    discreetPackaging?: boolean;
    neutralSenderLabel?: boolean;
    giftNote?: string;
  }) => Promise<void>;
  toggleWishlist: (productId: string) => Promise<void>;
  setSessionUser: (user: PublicUser | null) => Promise<void>;
  logout: () => Promise<void>;
}

const EMPTY_CART: EnrichedCart = {
  items: [],
  discreetPackaging: true,
  neutralSenderLabel: true,
  giftNote: '',
  subtotalToman: 0,
  originalSubtotalToman: 0,
  productSavingsToman: 0,
  totalCount: 0,
};

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<ActiveRoute>({ view: 'home' });
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [cmsPages, setCmsPages] = useState<CmsPage[]>([]);
  const [shippingMethods, setShippingMethods] = useState<ShippingMethod[]>([]);
  const [gatewayConfigs, setGatewayConfigs] = useState<GatewayConfigState[]>([]);
  const [settings, setSettings] = useState<StoreSettings | null>(null);
  const [cart, setCart] = useState<EnrichedCart>(EMPTY_CART);
  const [cartDrawerOpen, setCartDrawerOpen] = useState(false);
  const [wishlistIds, setWishlistIds] = useState<string[]>([]);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((current) => (current === msg ? null : current));
    }, 3400);
  }, []);

  const routeToUrl = useCallback((next: ActiveRoute): string => {
    switch (next.view) {
      case 'home':
        return '/';
      case 'catalog': {
        if (next.categorySlug && next.categorySlug !== 'all' && !next.searchQuery && !next.onlyDiscounted) {
          return getCategoryHref(next.categorySlug);
        }
        const params = new URLSearchParams();
        params.set('view', 'catalog');
        if (next.categorySlug && next.categorySlug !== 'all') params.set('category', next.categorySlug);
        if (next.searchQuery) params.set('q', next.searchQuery);
        if (next.onlyDiscounted) params.set('discounted', 'true');
        return `/?${params.toString()}`;
      }
      case 'product':
        return getProductHref(next.slug);
      case 'tryon':
        return getTryOnHref(next.productId, next.variantId);
      case 'cms':
        return getCmsHref(next.slug);
      case 'tracking':
        return getTrackingHref(next.initialOrderNumber);
      case 'checkout':
        return '/?view=checkout';
      case 'account':
        return '/?view=account';
      case 'admin':
        return '/?view=admin';
    }
  }, []);

  const parseRouteFromLocation = useCallback((): ActiveRoute => {
    const params = new URLSearchParams(window.location.search);
    const product = params.get('product');
    if (product) return { view: 'product', slug: product };
    const page = params.get('page');
    if (page) return { view: 'cms', slug: page };
    const view = params.get('view');
    const category = params.get('category');
    if (view === 'tryon') {
      return {
        view: 'tryon',
        productId: params.get('productId') || undefined,
        variantId: params.get('variantId') || undefined,
      };
    }
    if (view === 'catalog' || category || params.get('q') || params.get('discounted') === 'true') {
      return {
        view: 'catalog',
        categorySlug: category || undefined,
        searchQuery: params.get('q') || undefined,
        onlyDiscounted: params.get('discounted') === 'true' || undefined,
      };
    }
    if (view === 'tracking') {
      return { view: 'tracking', initialOrderNumber: params.get('orderNumber') || undefined };
    }
    if (view === 'checkout') return { view: 'checkout' };
    if (view === 'account') return { view: 'account' };
    if (view === 'admin') return { view: 'admin' };
    return { view: 'home' };
  }, []);

  const navigate = useCallback(
    (next: ActiveRoute) => {
      setRoute(next);
      const targetUrl = routeToUrl(next);
      if (typeof window !== 'undefined' && `${window.location.pathname}${window.location.search}` !== targetUrl) {
        window.history.pushState({}, '', targetUrl);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [routeToUrl],
  );

  const refreshHome = useCallback(async () => {
    const home = await api.getHome();
    setCategories(home.categories);
    setBrands(home.brands);
    setProducts(home.products);
    setBanners(home.banners);
    setCmsPages(home.cmsPages);
    setShippingMethods(home.shippingMethods);
    setGatewayConfigs(home.gatewayConfigs);
    setSettings(home.settings);
  }, []);

  const refreshCart = useCallback(async () => {
    const [{ cart: c }, { productIds }] = await Promise.all([api.getCart(), api.getWishlist()]);
    setCart(c);
    setWishlistIds(productIds);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      refreshHome(),
      api.getSession().then((s) => {
        if (active) setUser(s.user);
      }),
      refreshCart(),
    ])
      .catch((err) => {
        console.error('Bootstrap error:', err);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const params = new URLSearchParams(window.location.search);
    const paymentResult = params.get('paymentResult');
    const orderNumber = params.get('orderNumber');
    const message = params.get('message');
    if (paymentResult && orderNumber) {
      showToast(message || (paymentResult === 'success' ? 'پرداخت با موفقیت تأیید شد.' : 'پرداخت ناموفق بود.'));
      setRoute({ view: 'tracking', initialOrderNumber: orderNumber });
      window.history.replaceState({}, '', getTrackingHref(orderNumber));
    } else {
      setRoute(parseRouteFromLocation());
    }

    const onPopState = () => setRoute(parseRouteFromLocation());
    window.addEventListener('popstate', onPopState);

    return () => {
      active = false;
      window.removeEventListener('popstate', onPopState);
    };
  }, [parseRouteFromLocation, refreshCart, refreshHome, showToast]);

  useEffect(() => {
    if (route.view === 'product') return;
    if (route.view === 'home') {
      applyPageSeo({
        title: DEFAULT_SEO_TITLE,
        description: DEFAULT_SEO_DESCRIPTION,
        keywords: DEFAULT_SEO_KEYWORDS,
        canonicalPath: '/',
      });
    } else if (route.view === 'catalog') {
      const cat = categories.find((c) => c.slug === route.categorySlug);
      if (cat) {
        applyPageSeo({
          title: cat.seo?.title || `خرید ${cat.nameFa} | ${SITE_BRAND_NAME}`,
          description: cat.seo?.description || cat.description || DEFAULT_SEO_DESCRIPTION,
          keywords: cat.seo?.keywords?.length ? cat.seo.keywords : [cat.nameFa, 'لباس زیر زنانه', SITE_BRAND_NAME],
          canonicalPath: getCategoryHref(cat.slug),
        });
      } else if (route.onlyDiscounted) {
        applyPageSeo({
          title: `تخفیف و پیشنهادهای ویژه لباس زیر زنانه | ${SITE_BRAND_NAME}`,
          description: 'جدیدترین پیشنهادهای ویژه و تخفیف‌های فصلی انواع سوتین، برالت، شورت، ست لباس زیر و لباس خواب زنانه در نارین.',
          canonicalPath: routeToUrl(route),
        });
      } else {
        applyPageSeo({
          title: `خرید انواع مدل‌های لباس زیر زنانه | ${SITE_BRAND_NAME}`,
          description: DEFAULT_SEO_DESCRIPTION,
          keywords: DEFAULT_SEO_KEYWORDS,
          canonicalPath: '/?view=catalog',
        });
      }
    } else if (route.view === 'tryon') {
      applyPageSeo({
        title: `آتلیه سه‌بعدی لباس زیر روی مانکن | ${SITE_BRAND_NAME}`,
        description: 'نمایش تعاملی ۳۶۰ درجه انواع مدل‌های لباس زیر زنانه روی مانکن سه‌بعدی با امکان تغییر سایز اندام و رنگ در نارین.',
        keywords: ['پرو سه‌بعدی لباس زیر', 'مانکن سه‌بعدی نارین', 'لباس زیر زنانه'],
        canonicalPath: '/?view=tryon',
      });
    } else if (route.view === 'cms') {
      const page = cmsPages.find((p) => p.slug === route.slug);
      applyPageSeo({
        title: page?.seo?.title || `${page?.titleFa || 'راهنما'} | ${SITE_BRAND_NAME}`,
        description: page?.seo?.description || page?.subtitle || DEFAULT_SEO_DESCRIPTION,
        keywords: page?.seo?.keywords?.length ? page.seo.keywords : DEFAULT_SEO_KEYWORDS,
        canonicalPath: getCmsHref(route.slug),
        ogType: 'article',
      });
    } else if (route.view === 'tracking') {
      applyPageSeo({
        title: `پیگیری محرمانه سفارش | ${SITE_BRAND_NAME}`,
        description: 'پیگیری وضعیت بسته‌بندی محرمانه و ارسال سفارش لباس زیر زنانه در فروشگاه نارین.',
        canonicalPath: '/?view=tracking',
        robots: 'noindex, follow',
      });
    } else if (route.view === 'checkout' || route.view === 'account' || route.view === 'admin') {
      applyPageSeo({
        title:
          route.view === 'admin'
            ? `پنل مدیریت | ${SITE_BRAND_NAME}`
            : route.view === 'checkout'
              ? `تکمیل خرید محرمانه | ${SITE_BRAND_NAME}`
              : `حساب کاربری | ${SITE_BRAND_NAME}`,
        description: DEFAULT_SEO_DESCRIPTION,
        canonicalPath: routeToUrl(route),
        robots: 'noindex, nofollow',
      });
    }
  }, [categories, cmsPages, route, routeToUrl]);

  useEffect(() => {
    if (loading) return;
    if (route.view === 'admin' || route.view === 'product') return;
    api
      .recordVisit({
        route: route.view,
        categorySlug: route.view === 'catalog' ? route.categorySlug : undefined,
        productId: route.view === 'tryon' ? route.productId : undefined,
        referrer: typeof document !== 'undefined' ? document.referrer : '',
      })
      .catch(() => undefined);
  }, [loading, route]);

  const addToCart = useCallback(
    async (productId: string, variantId: string, quantity = 1) => {
      const { cart: nextCart } = await api.addToCart(productId, variantId, quantity);
      setCart(nextCart);
      setCartDrawerOpen(true);
      showToast('به سبد خرید محرمانه شما اضافه شد.');
    },
    [showToast],
  );

  const updateCartQty = useCallback(async (variantId: string, quantity: number) => {
    const { cart: nextCart } = await api.updateCartQty(variantId, quantity);
    setCart(nextCart);
  }, []);

  const removeCartItem = useCallback(async (variantId: string) => {
    const { cart: nextCart } = await api.removeCartItem(variantId);
    setCart(nextCart);
  }, []);

  const updateCartPrefs = useCallback(
    async (prefs: { discreetPackaging?: boolean; neutralSenderLabel?: boolean; giftNote?: string }) => {
      const { cart: nextCart } = await api.updateCartPreferences(prefs);
      setCart(nextCart);
    },
    [],
  );

  const toggleWishlist = useCallback(
    async (productId: string) => {
      const { productIds } = await api.toggleWishlist(productId);
      setWishlistIds(productIds);
      showToast(productIds.includes(productId) ? 'به علاقه‌مندی‌ها اضافه شد.' : 'از علاقه‌مندی‌ها حذف شد.');
    },
    [showToast],
  );

  const setSessionUser = useCallback(
    async (nextUser: PublicUser | null) => {
      setUser(nextUser);
      await refreshCart();
    },
    [refreshCart],
  );

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setUser(null);
    await refreshCart();
    setRoute({ view: 'home' });
    showToast('از حساب کاربری خارج شدید.');
  }, [refreshCart, showToast]);

  return (
    <StoreContext.Provider
      value={{
        route,
        navigate,
        loading,
        categories,
        brands,
        products,
        banners,
        cmsPages,
        shippingMethods,
        gatewayConfigs,
        settings,
        cart,
        cartDrawerOpen,
        setCartDrawerOpen,
        wishlistIds,
        user,
        toast,
        showToast,
        refreshHome,
        refreshCart,
        addToCart,
        updateCartQty,
        removeCartItem,
        updateCartPrefs,
        toggleWishlist,
        setSessionUser,
        logout,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}
