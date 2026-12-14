import type {
  Address,
  Banner,
  Brand,
  Category,
  CmsPage,
  Coupon,
  EnrichedCart,
  GatewayConfigState,
  InstalledVersionInfo,
  InventoryMovement,
  Order,
  OrderStatus,
  PaymentProviderId,
  PaymentTransaction,
  Product,
  ProductVariant,
  PublicUser,
  ReleaseChannel,
  ReleaseManifest,
  Review,
  ShippingMethod,
  SiteAnalyticsSummary,
  StoreSettings,
  SystemUpdateRecord,
  UpdateStatus,
} from '../types/ecommerce.ts';

function getOrCreateGuestId(): string {
  try {
    const existing = sessionStorage.getItem('narin_guest_id');
    if (existing) return existing;
    const fresh = 'g_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    sessionStorage.setItem('narin_guest_id', fresh);
    return fresh;
  } catch {
    return 'g_session';
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('x-guest-id', getOrCreateGuestId());
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const resp = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });
  const text = await resp.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }
  if (!resp.ok) {
    throw new Error(String(data.error || 'خطا در ارتباط با سرور'));
  }
  return data as T;
}

export interface HomeBootstrapResponse {
  categories: Category[];
  brands: Brand[];
  products: Product[];
  banners: Banner[];
  cmsPages: CmsPage[];
  shippingMethods: ShippingMethod[];
  gatewayConfigs: GatewayConfigState[];
  settings: StoreSettings;
}

export const api = {
  getHome: () => apiFetch<HomeBootstrapResponse>('/api/catalog/home'),

  getProducts: (params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    return apiFetch<{ items: Product[]; total: number; page: number; totalPages: number }>(
      `/api/catalog/products?${qs.toString()}`,
    );
  },

  getProductDetail: (slug: string) =>
    apiFetch<{
      product: Product;
      category: Category | null;
      brand: Brand | null;
      reviews: Review[];
      related: Product[];
    }>(`/api/catalog/products/${encodeURIComponent(slug)}`),

  addReview: (productId: string, body: { rating: number; title: string; comment: string; userName?: string }) =>
    apiFetch<{ review: Review }>(`/api/catalog/products/${encodeURIComponent(productId)}/reviews`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  subscribeNewsletter: (email: string) =>
    apiFetch<{ message: string }>('/api/newsletter', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  recordVisit: (body: {
    route: string;
    productId?: string;
    productSlug?: string;
    categorySlug?: string;
    referrer?: string;
  }) =>
    apiFetch<{ ok: boolean }>('/api/analytics/visit', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Auth & HttpOnly Cookie Session
  getSession: () => apiFetch<{ user: PublicUser | null }>('/api/auth/session'),

  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  getBootstrapStatus: () =>
    apiFetch<{ hasAdmin: boolean; envPasscodeConfigured: boolean; smsGatewayConfigured: boolean }>(
      '/api/auth/bootstrap-status',
    ),

  requestOtp: (mobile: string) =>
    apiFetch<{
      mobile: string;
      sentViaSms: boolean;
      sandboxCode?: string;
      expiresInSeconds: number;
      notice: string;
    }>('/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ mobile }),
    }),

  verifyOtp: (mobile: string, code: string, fullName?: string) =>
    apiFetch<{ user: PublicUser }>('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ mobile, code, fullName }),
    }),

  register: (body: { mobile: string; fullName: string; email?: string; password: string }) =>
    apiFetch<{ user: PublicUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (identifier: string, password: string) =>
    apiFetch<{ user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier, password }),
    }),

  bootstrapAdmin: (body: { mobile: string; fullName: string; password: string }) =>
    apiFetch<{ user: PublicUser }>('/api/admin/bootstrap', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  loginAdmin: (password: string) =>
    apiFetch<{ user: PublicUser }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  // Account & Wishlist
  getAccount: () =>
    apiFetch<{
      user: PublicUser;
      addresses: Address[];
      orders: Order[];
      payments: PaymentTransaction[];
      wishlistIds: string[];
    }>('/api/account/me'),

  updateProfile: (body: { fullName: string; email: string }) =>
    apiFetch<{ user: PublicUser }>('/api/account/profile', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  addAddress: (body: Omit<Address, 'id' | 'userId'>) =>
    apiFetch<{ address: Address }>('/api/account/addresses', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  deleteAddress: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/account/addresses/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getWishlist: () => apiFetch<{ productIds: string[] }>('/api/wishlist'),

  toggleWishlist: (productId: string) =>
    apiFetch<{ productIds: string[] }>('/api/wishlist/toggle', {
      method: 'POST',
      body: JSON.stringify({ productId }),
    }),

  // Cart & Checkout
  getCart: () => apiFetch<{ cart: EnrichedCart }>('/api/cart'),

  addToCart: (productId: string, variantId: string, quantity = 1) =>
    apiFetch<{ cart: EnrichedCart }>('/api/cart/items', {
      method: 'POST',
      body: JSON.stringify({ productId, variantId, quantity }),
    }),

  updateCartQty: (variantId: string, quantity: number) =>
    apiFetch<{ cart: EnrichedCart }>(`/api/cart/items/${encodeURIComponent(variantId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ quantity }),
    }),

  removeCartItem: (variantId: string) =>
    apiFetch<{ cart: EnrichedCart }>(`/api/cart/items/${encodeURIComponent(variantId)}`, {
      method: 'DELETE',
    }),

  updateCartPreferences: (prefs: {
    discreetPackaging?: boolean;
    neutralSenderLabel?: boolean;
    giftNote?: string;
  }) =>
    apiFetch<{ cart: EnrichedCart }>('/api/cart/preferences', {
      method: 'PATCH',
      body: JSON.stringify(prefs),
    }),

  validateCoupon: (code: string) =>
    apiFetch<{ valid: boolean; discountToman: number; coupon?: Coupon; message: string }>(
      '/api/coupons/validate',
      { method: 'POST', body: JSON.stringify({ code }) },
    ),

  checkout: (payload: {
    customerName: string;
    customerMobile: string;
    customerEmail?: string;
    shippingAddress: Order['shippingAddress'];
    shippingMethodId: string;
    couponCode?: string;
    paymentMethod: PaymentProviderId;
    discreetPackaging: boolean;
    neutralSenderLabel: boolean;
    giftNote: string;
  }) =>
    apiFetch<{ order: Order; transaction: PaymentTransaction; redirectUrl?: string }>('/api/checkout', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  trackOrder: (orderNumber: string, mobile: string) =>
    apiFetch<{
      order: Order;
      carrierStatus: Record<string, { nameFa: string; configured: boolean; trackingPortalUrl: string }>;
    }>(
      `/api/orders/track?orderNumber=${encodeURIComponent(orderNumber)}&mobile=${encodeURIComponent(mobile)}`,
    ),

  // Admin
  getAdminOverview: () =>
    apiFetch<{
      kpis: {
        totalSales: number;
        todaySales: number;
        monthlySales: number;
        totalOrders: number;
        pendingOrders: number;
        completedOrders: number;
        totalCustomers: number;
      };
      analytics: SiteAnalyticsSummary;
      lowStockVariants: Array<{
        productId: string;
        productTitle: string;
        sku: string;
        size: string;
        colorName: string;
        stock: number;
      }>;
      bestSellers: Array<{ id: string; title: string; qty: number; revenue: number }>;
      inventoryMovements: InventoryMovement[];
      products: Product[];
      categories: Category[];
      brands: Brand[];
      orders: Order[];
      payments: PaymentTransaction[];
      coupons: Coupon[];
      customers: PublicUser[];
      cmsPages: CmsPage[];
      settings: StoreSettings;
      gatewayConfigs: GatewayConfigState[];
      auditLogs: Array<{
        id: string;
        actorLabel: string;
        action: string;
        details: string;
        createdAt: string;
      }>;
    }>('/api/admin/overview'),

  adminAdjustInventory: (body: {
    variantId: string;
    mode: 'delta' | 'set';
    amount: number;
    reason?: string;
  }) =>
    apiFetch<{
      variant: ProductVariant;
      product: Product;
      movement: InventoryMovement;
    }>('/api/admin/inventory/adjust', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  adminCreateProduct: (body: Partial<Product>) =>
    apiFetch<{ product: Product }>('/api/admin/products', { method: 'POST', body: JSON.stringify(body) }),

  adminUpdateProduct: (id: string, body: Partial<Product>) =>
    apiFetch<{ product: Product }>(`/api/admin/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  adminDeleteProduct: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/admin/products/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  adminCreateCategory: (body: Partial<Category>) =>
    apiFetch<{ category: Category }>('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  adminDeleteCategory: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  adminUpdateOrder: (
    id: string,
    body: { status?: OrderStatus; trackingCode?: string; carrierName?: string; note?: string },
  ) =>
    apiFetch<{ order: Order }>(`/api/admin/orders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  adminCreateCoupon: (body: Partial<Coupon>) =>
    apiFetch<{ coupon: Coupon }>('/api/admin/coupons', { method: 'POST', body: JSON.stringify(body) }),

  adminDeleteCoupon: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/admin/coupons/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  adminUpdateCmsPage: (slug: string, body: { titleFa?: string; subtitle?: string; content?: string }) =>
    apiFetch<{ page: CmsPage }>(`/api/admin/cms/${encodeURIComponent(slug)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  adminUpdateSettings: (body: Partial<StoreSettings>) =>
    apiFetch<{ settings: StoreSettings; gatewayConfigs: GatewayConfigState[] }>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  getSystemVersion: () =>
    apiFetch<{
      appName: string;
      appNameFa: string;
      version: string;
      releaseDate: string;
      releaseChannel: ReleaseChannel;
      dbSchemaVersion: string;
    }>('/api/system/version'),

  getAdminSystemUpdates: () =>
    apiFetch<{
      installedVersion: InstalledVersionInfo;
      state: {
        status: UpdateStatus;
        channel: ReleaseChannel;
        lastCheckedAt: string | null;
        latestManifest: ReleaseManifest | null;
        updateAvailable: boolean;
        compatibilityOk: boolean;
        compatibilityReason: string | null;
        downloadedReleaseId: string | null;
        downloadedPackagePath: string | null;
        downloadedChecksumVerified: boolean;
        activeUpdateId: string | null;
        progressPercent: number;
        statusMessage: string;
        lastError: string | null;
      };
      config: {
        channel: ReleaseChannel;
        manifestConfigured: boolean;
        manifestHost: string | null;
        trustedHosts: string[];
        versionedLayoutDetected: boolean;
        serviceName: string;
      };
      health: {
        databaseMode: string;
        postgresConnected: boolean;
        diskFreeMb: number;
        minDiskRequiredMb: number;
        healthy: boolean;
      };
      history: SystemUpdateRecord[];
    }>('/api/admin/system/updates'),

  adminSetUpdateChannel: (channel: ReleaseChannel) =>
    apiFetch<{ state: Awaited<ReturnType<typeof api.getAdminSystemUpdates>>['state'] }>(
      '/api/admin/system/updates/channel',
      { method: 'POST', body: JSON.stringify({ channel }) },
    ),

  adminCheckForUpdates: (channel?: ReleaseChannel) =>
    apiFetch<{ state: Awaited<ReturnType<typeof api.getAdminSystemUpdates>>['state'] }>(
      '/api/admin/system/updates/check',
      { method: 'POST', body: JSON.stringify({ channel }) },
    ),

  adminDownloadUpdate: () =>
    apiFetch<{
      result: { releaseId: string; version: string; sha256Verified: boolean };
      state: Awaited<ReturnType<typeof api.getAdminSystemUpdates>>['state'];
    }>('/api/admin/system/updates/download', { method: 'POST' }),

  adminInstallUpdate: () =>
    apiFetch<{
      record: SystemUpdateRecord;
      overview: Awaited<ReturnType<typeof api.getAdminSystemUpdates>>;
    }>('/api/admin/system/updates/install', { method: 'POST' }),
};
