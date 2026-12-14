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

  const navigate = useCallback((next: ActiveRoute) => {
    setRoute(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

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
      window.history.replaceState({}, '', '/');
    } else if (params.get('product')) {
      setRoute({ view: 'product', slug: params.get('product')! });
    } else if (params.get('category')) {
      setRoute({ view: 'catalog', categorySlug: params.get('category')! });
    } else if (params.get('page')) {
      setRoute({ view: 'cms', slug: params.get('page')! });
    }

    return () => {
      active = false;
    };
  }, [refreshCart, refreshHome, showToast]);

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
