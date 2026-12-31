import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { and, desc, eq, sql } from 'drizzle-orm';
import type {
  Category,
  Coupon,
  Order,
  OrderStatus,
  PaymentProviderId,
  Product,
  StoreSettings,
} from './src/types/ecommerce.ts';
import { checkPostgresHealth, closePool, getDb, isPostgresConfigured } from './server/db/pool.ts';
import * as schema from './server/db/schema.ts';
import { loadStore, withTransaction } from './server/db/store.ts';
import {
  MAX_CART_ITEM_QTY,
  isOrderTransitionAllowed,
  pgAddToCart,
  pgAdjustVariantInventory,
  pgCheckoutAtomic,
  pgGetAccountData,
  pgGetAdminDashboardData,
  pgGetEnrichedCart,
  pgGetHomeData,
  pgGetProductDetail,
  pgGetStoreSettings,
  pgHydrateOrders,
  pgInsertAuditLog,
  pgListSystemUpdates,
  pgMergeGuestCartIntoUserCart,
  pgRecordSiteVisit,
  pgUpsertSystemUpdate,
  pgVerifyPaymentCallback,
} from './server/repositories/pgRepository.ts';
import {
  type AuthRequest,
  clearSessionCookie,
  createAuthMiddlewares,
  createOtpChallenge,
  createServerSession,
  getAdminBootstrapStatus,
  hashPassword,
  isSmsGatewayConfigured,
  normalizeIranMobile,
  requireCsrfProtection,
  revokeSessionFromRequest,
  sanitizeUser,
  setSessionCookie,
  verifyOtpChallenge,
  verifyPassword,
} from './server/services/auth.ts';
import {
  enrichCart,
  evaluateCoupon,
  getOrCreateCartRecord,
  mergeGuestCartIntoUserCart,
} from './server/services/cart.ts';
import { computeAnalyticsSummary, enrichInventoryMovements } from './server/services/analytics.ts';
import {
  getGatewayConfigs,
  initiateOrderPayment,
  verifyZarinpalTransaction,
} from './server/services/payments.ts';
import { calculateShippingCost, getCarrierIntegrationStatus } from './server/services/shipping.ts';
import { createVirtualFittingRouter } from './server/modules/virtual-fitting/routes/virtualFittingRoutes.ts';
import { NarinUpdaterService, type UpdateExecutionHooks } from './server/services/updater.ts';
import { getInstalledVersionInfo } from './server/services/version.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

// Sliding-window rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
    }
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({ error: 'تعداد درخواست‌های شما زیاد است. لطفاً کمی صبر کنید.' });
    }
    bucket.count += 1;
    next();
  };
}

function getCartOwnerKey(req: AuthRequest): string {
  if (req.authUser) return `user:${req.authUser.id}`;
  const rawGuest = String(req.headers['x-guest-id'] || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return `guest:${rawGuest || 'anonymous'}`;
}

function getBaseUrl(req: Request): string {
  if (process.env.APP_URL?.trim()) return process.env.APP_URL.trim().replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

export async function createApp(options?: { rootDir?: string; updaterHooks?: UpdateExecutionHooks }) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Check PostgreSQL availability transparently
  const pgHealth = await checkPostgresHealth();
  let usePostgres = pgHealth.configured && pgHealth.connected;

  if (pgHealth.configured && !pgHealth.connected) {
    console.error(`[NARIN DB] PostgreSQL configured but unreachable: ${pgHealth.error}`);
  } else if (!pgHealth.configured) {
    console.warn(
      '[NARIN DB] PostgreSQL (DATABASE_URL / PGHOST) is not configured in this environment. Running in legacy JSON preview mode because ALLOW_LEGACY_JSON_PREVIEW is not false.',
    );
  } else {
    console.log('[NARIN DB] Connected to self-hosted PostgreSQL via Drizzle ORM.');
  }

  const getUsePostgres = () => usePostgres;
  const { optionalAuth, requireAuth, requireAdmin } = createAuthMiddlewares(getUsePostgres);

  // Baseline security headers (iframe-compatible)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Database-Mode', usePostgres ? 'postgresql-drizzle' : 'legacy-json-preview');
    next();
  });

  // Fail closed on API routes if legacy fallback is explicitly disabled and Postgres is unavailable
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') return next();
    if (!usePostgres && process.env.ALLOW_LEGACY_JSON_PREVIEW === 'false') {
      return res.status(503).json({
        error: 'اتصال پایگاه‌داده PostgreSQL برقرار نیست و حالت پیش‌نمایش غیرفعال است.',
      });
    }
    next();
  });

  // CSRF protection on all mutating /api/* routes (except external payment gateway POST callbacks if any)
  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/payments/callback/')) return next();
    return requireCsrfProtection(req, res, next);
  });

  if (!usePostgres) {
    loadStore();
  }

  // Self-hosted Three.js decoders (Zero external CDN)
  const threeLibsRoot = path.resolve(options?.rootDir || process.cwd(), 'node_modules/three/examples/jsm/libs');
  const dracoDir = path.join(threeLibsRoot, 'draco');
  const basisDir = path.join(threeLibsRoot, 'basis');
  if (fs.existsSync(dracoDir)) {
    app.use('/3d-decoders/draco', express.static(dracoDir, { maxAge: '7d' }));
  }
  if (fs.existsSync(basisDir)) {
    app.use('/3d-decoders/basis', express.static(basisDir, { maxAge: '7d' }));
  }

  // Self-hosted 3D Virtual Fitting Engine & NARIN 3D STUDIO routes
  app.use(
    '/api',
    createVirtualFittingRouter({
      getUsePostgres,
      requireAdmin,
    }),
  );

  const updater = new NarinUpdaterService(
    {
      isPostgres: () => usePostgres,
      saveUpdateRecord: async (record) => {
        if (usePostgres) {
          await pgUpsertSystemUpdate(record);
          return;
        }
        await withTransaction((db) => {
          db.systemUpdates ||= [];
          const idx = db.systemUpdates.findIndex((u) => u.id === record.id);
          if (idx >= 0) db.systemUpdates[idx] = record;
          else db.systemUpdates.unshift(record);
        });
      },
      listUpdateRecords: async () => {
        if (usePostgres) {
          return pgListSystemUpdates(30);
        }
        const db = loadStore();
        return [...(db.systemUpdates || [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 30);
      },
      writeAuditLog: async (actorId, actorLabel, action, entityId, details) => {
        if (usePostgres) {
          await pgInsertAuditLog({
            actorId,
            actorLabel,
            action,
            entityType: 'system_update',
            entityId,
            details,
          });
          return;
        }
        await withTransaction((db) => {
          db.auditLogs.unshift({
            id: `aud-${crypto.randomUUID().slice(0, 8)}`,
            actorId,
            actorLabel,
            action,
            entityType: 'system_update',
            entityId,
            details,
            createdAt: new Date().toISOString(),
          });
        });
      },
      getLocalHealthCheckUrl: () => `http://127.0.0.1:${PORT}`,
    },
    { rootDir: options?.rootDir, hooks: options?.updaterHooks },
  );
  app.locals.updater = updater;

  // ==========================================
  // HEALTH, VERSION & SEO
  // ==========================================
  app.get('/api/health', async (_req, res) => {
    const liveCheck = await checkPostgresHealth();
    usePostgres = liveCheck.configured && liveCheck.connected;
    const ver = getInstalledVersionInfo(options?.rootDir);
    res.status(usePostgres || process.env.ALLOW_LEGACY_JSON_PREVIEW !== 'false' ? 200 : 503).json({
      status: usePostgres ? 'ok' : 'degraded_external_postgres_required',
      version: ver.version,
      releaseChannel: ver.releaseChannel,
      postgresConfigured: liveCheck.configured,
      postgresConnected: liveCheck.connected,
      postgresError: liveCheck.error || null,
      mode: usePostgres ? 'postgresql_drizzle' : 'legacy_json_preview',
    });
  });

  app.get('/api/system/version', (_req, res) => {
    const ver = getInstalledVersionInfo(options?.rootDir);
    res.json({
      appName: ver.appName,
      appNameFa: ver.appNameFa,
      version: ver.version,
      releaseDate: ver.releaseDate,
      releaseChannel: ver.releaseChannel,
      dbSchemaVersion: ver.dbSchemaVersion,
    });
  });

  app.get('/robots.txt', (req, res) => {
    const base = getBaseUrl(req);
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${base}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', async (req, res) => {
    const base = getBaseUrl(req);
    const data = usePostgres ? await pgGetHomeData() : loadStore();
    const today = new Date().toISOString().slice(0, 10);
    const escapeXml = (val: string) =>
      val
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
    const urls: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [
      { loc: `${base}/`, lastmod: today, changefreq: 'daily', priority: '1.0' },
      { loc: `${base}/?view=catalog`, lastmod: today, changefreq: 'daily', priority: '0.9' },
      { loc: `${base}/?view=tryon`, lastmod: today, changefreq: 'weekly', priority: '0.8' },
    ];
    for (const cat of data.categories) {
      urls.push({
        loc: `${base}/?category=${encodeURIComponent(cat.slug)}`,
        lastmod: today,
        changefreq: 'daily',
        priority: '0.85',
      });
    }
    for (const prod of data.products.filter((p) => p.isPublished)) {
      urls.push({
        loc: `${base}/?product=${encodeURIComponent(prod.slug)}`,
        lastmod: prod.createdAt.slice(0, 10),
        changefreq: 'weekly',
        priority: '0.9',
      });
    }
    for (const page of data.cmsPages) {
      urls.push({
        loc: `${base}/?page=${encodeURIComponent(page.slug)}`,
        lastmod: page.updatedAt.slice(0, 10),
        changefreq: 'monthly',
        priority: '0.6',
      });
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map(
        (u) =>
          `  <url>\n    <loc>${escapeXml(u.loc)}</loc>\n    <lastmod>${escapeXml(u.lastmod)}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`,
      )
      .join('\n')}\n</urlset>`;
    res.type('application/xml').send(xml);
  });

  // ==========================================
  // CATALOG & CMS ROUTES
  // ==========================================
  app.get('/api/catalog/home', async (_req, res) => {
    if (usePostgres) {
      const home = await pgGetHomeData();
      return res.json({
        ...home,
        gatewayConfigs: getGatewayConfigs(home.settings),
      });
    }
    const db = loadStore();
    res.json({
      categories: [...db.categories].sort((a, b) => a.sortOrder - b.sortOrder),
      brands: db.brands,
      products: db.products.filter((p) => p.isPublished),
      banners: db.banners.filter((b) => b.isActive),
      cmsPages: db.cmsPages,
      shippingMethods: db.shippingMethods.filter((s) => s.isActive),
      gatewayConfigs: getGatewayConfigs(db.settings),
      settings: db.settings,
    });
  });

  app.get('/api/catalog/products', async (req, res) => {
    const source = usePostgres ? await pgGetHomeData() : loadStore();
    const {
      category,
      brand,
      size,
      color,
      minPrice,
      maxPrice,
      inStock,
      discounted,
      q,
      sort = 'featured',
      page = '1',
      limit = '12',
    } = req.query as Record<string, string | undefined>;

    let list = source.products.filter((p) => p.isPublished);

    if (category && category !== 'all') {
      const cat = source.categories.find((c) => c.slug === category || c.id === category);
      if (cat) list = list.filter((p) => p.categoryId === cat.id);
    }
    if (brand && brand !== 'all') {
      const br = source.brands.find((b) => b.slug === brand || b.id === brand);
      if (br) list = list.filter((p) => p.brandId === br.id);
    }
    if (size) list = list.filter((p) => p.variants.some((v) => v.size === size && v.stock > 0));
    if (color) list = list.filter((p) => p.variants.some((v) => v.colorName === color && v.stock > 0));
    if (inStock === 'true') list = list.filter((p) => p.variants.some((v) => v.stock > 0));
    if (discounted === 'true') list = list.filter((p) => p.discountPriceToman !== null && p.discountPriceToman < p.basePriceToman);
    if (minPrice) {
      const min = Number(minPrice);
      if (!Number.isNaN(min)) list = list.filter((p) => (p.discountPriceToman ?? p.basePriceToman) >= min);
    }
    if (maxPrice) {
      const max = Number(maxPrice);
      if (!Number.isNaN(max)) list = list.filter((p) => (p.discountPriceToman ?? p.basePriceToman) <= max);
    }
    if (q?.trim()) {
      const needle = q.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.titleFa.toLowerCase().includes(needle) ||
          p.titleEn.toLowerCase().includes(needle) ||
          p.shortSubtitle.toLowerCase().includes(needle) ||
          p.sku.toLowerCase().includes(needle),
      );
    }

    const effectivePrice = (p: Product) => p.discountPriceToman ?? p.basePriceToman;
    if (sort === 'price_asc') list.sort((a, b) => effectivePrice(a) - effectivePrice(b));
    else if (sort === 'price_desc') list.sort((a, b) => effectivePrice(b) - effectivePrice(a));
    else if (sort === 'newest') list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    else if (sort === 'bestseller') list.sort((a, b) => Number(b.isBestSeller) - Number(a.isBestSeller));
    else list.sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(48, Math.max(1, Number(limit) || 12));
    const total = list.length;
    const items = list.slice((pageNum - 1) * limitNum, pageNum * limitNum);

    res.json({ items, total, page: pageNum, totalPages: Math.max(1, Math.ceil(total / limitNum)) });
  });

  app.get('/api/catalog/products/:slug', async (req, res) => {
    if (usePostgres) {
      const detail = await pgGetProductDetail(req.params.slug);
      if (!detail) return res.status(404).json({ error: 'محصول مورد نظر یافت نشد.' });
      return res.json(detail);
    }
    const db = loadStore();
    const product = db.products.find(
      (p) => p.isPublished && (p.slug === req.params.slug || p.id === req.params.slug),
    );
    if (!product) return res.status(404).json({ error: 'محصول مورد نظر یافت نشد.' });
    const category = db.categories.find((c) => c.id === product.categoryId) || null;
    const brand = db.brands.find((b) => b.id === product.brandId) || null;
    const reviews = db.reviews.filter((r) => r.productId === product.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const related = db.products.filter((p) => p.isPublished && p.id !== product.id && p.categoryId === product.categoryId).slice(0, 4);
    res.json({ product, category, brand, reviews, related });
  });

  app.post('/api/catalog/products/:id/reviews', optionalAuth, rateLimit(10, 60_000), async (req: AuthRequest, res) => {
    const { rating, title, comment, userName } = req.body as {
      rating?: number;
      title?: string;
      comment?: string;
      userName?: string;
    };
    const numericRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));
    if (!comment?.trim() || comment.trim().length < 6) {
      return res.status(400).json({ error: 'متن دیدگاه باید حداقل ۶ کاراکتر باشد.' });
    }

    if (usePostgres) {
      const db = getDb();
      const [prod] = await db.select().from(schema.products).where(eq(schema.products.id, req.params.id));
      if (!prod) return res.status(404).json({ error: 'محصول یافت نشد.' });
      const newRev = await db.transaction(async (tx) => {
        const revId = `rev-${crypto.randomUUID().slice(0, 8)}`;
        const [inserted] = await tx
          .insert(schema.reviews)
          .values({
            id: revId,
            productId: prod.id,
            userId: req.authUser?.id || null,
            userName: req.authUser?.fullName || userName?.trim() || 'مشتری نارین',
            rating: numericRating,
            title: title?.trim() || 'تجربه خرید',
            comment: comment.trim(),
            isVerifiedPurchase: false,
          })
          .returning();
        const allRevs = await tx.select().from(schema.reviews).where(eq(schema.reviews.productId, prod.id));
        const avg = (allRevs.reduce((s, r) => s + r.rating, 0) / allRevs.length).toFixed(2);
        await tx.update(schema.products).set({ ratingAvg: avg, reviewCount: allRevs.length }).where(eq(schema.products.id, prod.id));
        return inserted;
      });
      return res.status(201).json({ review: { ...newRev, userId: newRev.userId ?? undefined, createdAt: newRev.createdAt.toISOString() } });
    }

    try {
      const review = await withTransaction((db) => {
        const product = db.products.find((p) => p.id === req.params.id);
        if (!product) throw new Error('NOT_FOUND');
        const newRev = {
          id: `rev-${crypto.randomUUID().slice(0, 8)}`,
          productId: product.id,
          userId: req.authUser?.id,
          userName: req.authUser?.fullName || userName?.trim() || 'مشتری نارین',
          rating: numericRating,
          title: title?.trim() || 'تجربه خرید',
          comment: comment.trim(),
          isVerifiedPurchase: Boolean(
            req.authUser && db.orders.some((o) => o.userId === req.authUser!.id && o.items.some((i) => i.productId === product.id)),
          ),
          createdAt: new Date().toISOString(),
        };
        db.reviews.push(newRev);
        const prodReviews = db.reviews.filter((r) => r.productId === product.id);
        product.reviewCount = prodReviews.length;
        product.ratingAvg = Number((prodReviews.reduce((s, r) => s + r.rating, 0) / prodReviews.length).toFixed(1));
        return newRev;
      });
      res.status(201).json({ review });
    } catch {
      res.status(404).json({ error: 'محصول یافت نشد.' });
    }
  });

  app.post('/api/newsletter', rateLimit(10, 60_000), async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'لطفاً یک ایمیل معتبر وارد کنید.' });
    }
    if (usePostgres) {
      const db = getDb();
      await db.insert(schema.newsletterSubscribers).values({ id: `sub-${crypto.randomUUID().slice(0, 8)}`, email }).onConflictDoNothing();
      return res.json({ message: 'ایمیل شما با موفقیت در خبرنامه ویژه نارین ثبت شد.' });
    }
    await withTransaction((db) => {
      if (!db.subscribers.some((s) => s.email === email)) {
        db.subscribers.push({ id: `sub-${crypto.randomUUID().slice(0, 8)}`, email, createdAt: new Date().toISOString() });
      }
    });
    res.json({ message: 'ایمیل شما با موفقیت در خبرنامه ویژه نارین ثبت شد.' });
  });

  // ==========================================
  // SITE ANALYTICS & VIRTUAL MANNEQUIN TRY-ON
  // ==========================================
  app.post('/api/analytics/visit', optionalAuth, rateLimit(80, 60_000), async (req: AuthRequest, res) => {
    const route = String(req.body?.route || 'home').trim().slice(0, 64);
    if (!route || route === 'admin') {
      return res.json({ ok: true, ignored: true });
    }
    const productId = typeof req.body?.productId === 'string' && req.body.productId.trim() ? req.body.productId.trim() : null;
    const productSlug = typeof req.body?.productSlug === 'string' && req.body.productSlug.trim() ? req.body.productSlug.trim() : null;
    const categorySlug = typeof req.body?.categorySlug === 'string' && req.body.categorySlug.trim() ? req.body.categorySlug.trim() : null;
    const referrer = typeof req.body?.referrer === 'string' ? req.body.referrer.slice(0, 240) : '';
    const visitorKey = getCartOwnerKey(req);

    if (usePostgres) {
      await pgRecordSiteVisit({
        visitorKey,
        userId: req.authUser?.id || null,
        route,
        productId,
        productSlug,
        categorySlug,
        referrer,
        userAgent: String(req.headers['user-agent'] || ''),
      });
      return res.status(201).json({ ok: true });
    }

    await withTransaction((db) => {
      db.siteVisits ||= [];
      let resolvedProdId = productId;
      if (!resolvedProdId && productSlug) {
        resolvedProdId = db.products.find((p) => p.slug === productSlug)?.id || null;
      }
      const recent = db.siteVisits[0];
      if (
        recent &&
        recent.visitorKey === visitorKey &&
        recent.route === route &&
        recent.productId === resolvedProdId &&
        Date.now() - new Date(recent.createdAt).getTime() < 90_000
      ) {
        return;
      }
      db.siteVisits.unshift({
        id: `vis-${crypto.randomUUID().slice(0, 10)}`,
        visitorKey,
        userId: req.authUser?.id || null,
        route,
        productId: resolvedProdId,
        productSlug,
        categorySlug,
        referrer,
        createdAt: new Date().toISOString(),
      });
      if (db.siteVisits.length > 5000) {
        db.siteVisits.length = 5000;
      }
    });
    res.status(201).json({ ok: true });
  });

  // ==========================================
  // AUTHENTICATION & SERVER-SIDE HTTPONLY SESSIONS
  // ==========================================
  app.get('/api/auth/session', optionalAuth, (req: AuthRequest, res) => {
    res.json({ user: req.authUser || null });
  });

  app.post('/api/auth/logout', async (req, res) => {
    await revokeSessionFromRequest(req, usePostgres);
    clearSessionCookie(res, req);
    res.json({ ok: true });
  });

  app.get('/api/auth/bootstrap-status', async (_req, res) => {
    const status = await getAdminBootstrapStatus(usePostgres);
    res.json({ ...status, smsGatewayConfigured: isSmsGatewayConfigured() });
  });

  app.post('/api/auth/otp/request', rateLimit(5, 60_000), async (req, res) => {
    const mobile = normalizeIranMobile(String(req.body?.mobile || ''));
    if (!mobile) {
      return res.status(400).json({ error: 'شماره موبایل معتبر ایران (مانند 09123456789) وارد کنید.' });
    }
    const result = await createOtpChallenge(mobile, usePostgres);
    res.json({ mobile, ...result });
  });

  app.post('/api/auth/otp/verify', rateLimit(10, 60_000), async (req, res) => {
    const mobile = normalizeIranMobile(String(req.body?.mobile || ''));
    const code = String(req.body?.code || '');
    const fullName = String(req.body?.fullName || '').trim();
    if (!mobile) return res.status(400).json({ error: 'شماره موبایل معتبر نیست.' });

    const check = await verifyOtpChallenge(mobile, code, usePostgres);
    if (!check.ok) return res.status(400).json({ error: check.error });

    const guestId = String(req.headers['x-guest-id'] || '').replace(/[^a-zA-Z0-9_-]/g, '');

    if (usePostgres) {
      const pgDb = getDb();
      let [user] = await pgDb.select().from(schema.users).where(eq(schema.users.mobile, mobile));
      if (!user) {
        const newId = `usr-${crypto.randomUUID().slice(0, 8)}`;
        const [inserted] = await pgDb
          .insert(schema.users)
          .values({
            id: newId,
            mobile,
            email: '',
            fullName: fullName || 'مشتری نارین',
            role: 'customer',
            passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
          })
          .returning();
        await pgDb.insert(schema.customerProfiles).values({ userId: newId }).onConflictDoNothing();
        user = inserted;
      }
      if (guestId && guestId !== 'anonymous') {
        await pgMergeGuestCartIntoUserCart(guestId, user.id);
      }
      const { rawToken } = await createServerSession({ userId: user.id, role: user.role, req, usePostgres: true });
      setSessionCookie(res, req, rawToken);
      return res.json({
        user: {
          id: user.id,
          mobile: user.mobile,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          createdAt: user.createdAt.toISOString(),
        },
      });
    }

    const user = await withTransaction((db) => {
      let existing = db.users.find((u) => u.mobile === mobile);
      if (!existing) {
        existing = {
          id: `usr-${crypto.randomUUID().slice(0, 8)}`,
          mobile,
          email: '',
          fullName: fullName || 'مشتری نارین',
          role: 'customer',
          passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
          createdAt: new Date().toISOString(),
        };
        db.users.push(existing);
      }
      if (guestId && guestId !== 'anonymous') mergeGuestCartIntoUserCart(db, `guest:${guestId}`, `user:${existing.id}`);
      return sanitizeUser(existing);
    });

    const { rawToken } = await createServerSession({ userId: user.id, role: user.role, req, usePostgres: false });
    setSessionCookie(res, req, rawToken);
    res.json({ user });
  });

  app.post('/api/auth/register', rateLimit(10, 60_000), async (req, res) => {
    const mobile = normalizeIranMobile(String(req.body?.mobile || ''));
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!mobile) return res.status(400).json({ error: 'شماره موبایل معتبر نیست.' });
    if (fullName.length < 2) return res.status(400).json({ error: 'نام و نام خانوادگی را وارد کنید.' });
    if (password.length < 6) return res.status(400).json({ error: 'رمز عبور باید حداقل ۶ کاراکتر باشد.' });

    const guestId = String(req.headers['x-guest-id'] || '').replace(/[^a-zA-Z0-9_-]/g, '');

    if (usePostgres) {
      const pgDb = getDb();
      const existing = await pgDb.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.mobile, mobile));
      if (existing.length > 0) return res.status(409).json({ error: 'این شماره موبایل قبلاً ثبت‌نام شده است.' });
      const newId = `usr-${crypto.randomUUID().slice(0, 8)}`;
      const [created] = await pgDb
        .insert(schema.users)
        .values({
          id: newId,
          mobile,
          email,
          fullName,
          role: 'customer',
          passwordHash: hashPassword(password),
        })
        .returning();
      await pgDb.insert(schema.customerProfiles).values({ userId: newId }).onConflictDoNothing();
      if (guestId && guestId !== 'anonymous') {
        await pgMergeGuestCartIntoUserCart(guestId, created.id);
      }
      const { rawToken } = await createServerSession({ userId: created.id, role: created.role, req, usePostgres: true });
      setSessionCookie(res, req, rawToken);
      return res.status(201).json({
        user: {
          id: created.id,
          mobile: created.mobile,
          email: created.email,
          fullName: created.fullName,
          role: created.role,
          createdAt: created.createdAt.toISOString(),
        },
      });
    }

    try {
      const user = await withTransaction((db) => {
        if (db.users.some((u) => u.mobile === mobile)) throw new Error('DUPLICATE_MOBILE');
        const created = {
          id: `usr-${crypto.randomUUID().slice(0, 8)}`,
          mobile,
          email,
          fullName,
          role: 'customer' as const,
          passwordHash: hashPassword(password),
          createdAt: new Date().toISOString(),
        };
        db.users.push(created);
        if (guestId && guestId !== 'anonymous') mergeGuestCartIntoUserCart(db, `guest:${guestId}`, `user:${created.id}`);
        return sanitizeUser(created);
      });
      const { rawToken } = await createServerSession({ userId: user.id, role: user.role, req, usePostgres: false });
      setSessionCookie(res, req, rawToken);
      res.status(201).json({ user });
    } catch (err) {
      if (err instanceof Error && err.message === 'DUPLICATE_MOBILE') {
        return res.status(409).json({ error: 'این شماره موبایل قبلاً ثبت‌نام شده است.' });
      }
      res.status(500).json({ error: 'خطا در ثبت‌نام.' });
    }
  });

  app.post('/api/auth/login', rateLimit(12, 60_000), async (req, res) => {
    const identifier = String(req.body?.identifier || '').trim();
    const password = String(req.body?.password || '');
    const normalizedMobile = normalizeIranMobile(identifier);
    const guestId = String(req.headers['x-guest-id'] || '').replace(/[^a-zA-Z0-9_-]/g, '');

    if (usePostgres) {
      const pgDb = getDb();
      const rows = await pgDb
        .select()
        .from(schema.users)
        .where(
          normalizedMobile
            ? eq(schema.users.mobile, normalizedMobile)
            : sql`LOWER(${schema.users.email}) = ${identifier.toLowerCase()}`,
        );
      const user = rows[0];
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return res.status(401).json({ error: 'شماره موبایل یا رمز عبور نادرست است.' });
      }
      if (guestId && guestId !== 'anonymous') {
        await pgMergeGuestCartIntoUserCart(guestId, user.id);
      }
      const { rawToken } = await createServerSession({ userId: user.id, role: user.role, req, usePostgres: true });
      setSessionCookie(res, req, rawToken);
      return res.json({
        user: {
          id: user.id,
          mobile: user.mobile,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          createdAt: user.createdAt.toISOString(),
        },
      });
    }

    const db = loadStore();
    const user = db.users.find(
      (u) =>
        (normalizedMobile && u.mobile === normalizedMobile) ||
        (identifier.includes('@') && u.email.toLowerCase() === identifier.toLowerCase()),
    );
    if (!user || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({ error: 'شماره موبایل یا رمز عبور نادرست است.' });
    }
    if (guestId && guestId !== 'anonymous') {
      await withTransaction((txDb) => {
        mergeGuestCartIntoUserCart(txDb, `guest:${guestId}`, `user:${user.id}`);
      });
    }
    const { rawToken } = await createServerSession({ userId: user.id, role: user.role, req, usePostgres: false });
    setSessionCookie(res, req, rawToken);
    res.json({ user: sanitizeUser(user) });
  });

  app.post('/api/admin/bootstrap', rateLimit(5, 60_000), async (req, res) => {
    const status = await getAdminBootstrapStatus(usePostgres);
    if (status.hasAdmin || status.envPasscodeConfigured) {
      return res.status(403).json({ error: 'حساب مدیریت قبلاً فعال شده است.' });
    }
    const mobile = normalizeIranMobile(String(req.body?.mobile || '')) || '09120000000';
    const fullName = String(req.body?.fullName || 'مدیر فروشگاه نارین').trim();
    const password = String(req.body?.password || '');
    if (password.length < 8) return res.status(400).json({ error: 'رمز عبور مدیریت باید حداقل ۸ کاراکتر باشد.' });

    if (usePostgres) {
      const pgDb = getDb();
      const adminId = `adm-${crypto.randomUUID().slice(0, 8)}`;
      const [admin] = await pgDb
        .insert(schema.users)
        .values({
          id: adminId,
          mobile,
          email: 'admin@narin-atelier.ir',
          fullName,
          role: 'admin',
          passwordHash: hashPassword(password),
        })
        .returning();
      await pgDb.insert(schema.auditLogs).values({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: admin.id,
        actorLabel: admin.fullName,
        action: 'ADMIN_BOOTSTRAP',
        entityType: 'user',
        entityId: admin.id,
        details: 'فعال‌سازی اولیه حساب مدیر فروشگاه',
      });
      const { rawToken } = await createServerSession({ userId: admin.id, role: 'admin', req, usePostgres: true });
      setSessionCookie(res, req, rawToken);
      return res.status(201).json({
        user: {
          id: admin.id,
          mobile: admin.mobile,
          email: admin.email,
          fullName: admin.fullName,
          role: admin.role,
          createdAt: admin.createdAt.toISOString(),
        },
      });
    }

    const adminUser = await withTransaction((db) => {
      if (db.users.some((u) => u.role === 'admin')) throw new Error('ALREADY_EXISTS');
      const admin = {
        id: `adm-${crypto.randomUUID().slice(0, 8)}`,
        mobile,
        email: 'admin@narin-atelier.ir',
        fullName,
        role: 'admin' as const,
        passwordHash: hashPassword(password),
        createdAt: new Date().toISOString(),
      };
      db.users.push(admin);
      db.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: admin.id,
        actorLabel: admin.fullName,
        action: 'ADMIN_BOOTSTRAP',
        entityType: 'user',
        entityId: admin.id,
        details: 'فعال‌سازی اولیه حساب مدیر فروشگاه',
        createdAt: new Date().toISOString(),
      });
      return sanitizeUser(admin);
    });
    const { rawToken } = await createServerSession({ userId: adminUser.id, role: 'admin', req, usePostgres: false });
    setSessionCookie(res, req, rawToken);
    res.status(201).json({ user: adminUser });
  });

  app.post('/api/admin/login', rateLimit(10, 60_000), async (req, res) => {
    const password = String(req.body?.password || '');
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();

    if (envPasscode) {
      const a = crypto.createHash('sha256').update(password).digest();
      const b = crypto.createHash('sha256').update(envPasscode).digest();
      if (crypto.timingSafeEqual(a, b)) {
        const envAdmin = {
          id: 'env-admin',
          mobile: '09000000000',
          email: 'admin@narin-atelier.ir',
          fullName: 'مدیر ارشد نارین',
          role: 'admin' as const,
          createdAt: new Date().toISOString(),
        };
        const { rawToken } = await createServerSession({
          userId: null,
          role: 'admin',
          isEnvAdmin: true,
          req,
          usePostgres,
        });
        setSessionCookie(res, req, rawToken);
        return res.json({ user: envAdmin });
      }
    }

    if (usePostgres) {
      const pgDb = getDb();
      const admins = await pgDb.select().from(schema.users).where(eq(schema.users.role, 'admin'));
      const matched = admins.find((u) => verifyPassword(password, u.passwordHash));
      if (!matched) return res.status(401).json({ error: 'رمز عبور مدیریت نادرست است.' });
      const { rawToken } = await createServerSession({ userId: matched.id, role: 'admin', req, usePostgres: true });
      setSessionCookie(res, req, rawToken);
      return res.json({
        user: {
          id: matched.id,
          mobile: matched.mobile,
          email: matched.email,
          fullName: matched.fullName,
          role: matched.role,
          createdAt: matched.createdAt.toISOString(),
        },
      });
    }

    const db = loadStore();
    const admin = db.users.find((u) => u.role === 'admin' && verifyPassword(password, u.passwordHash));
    if (!admin) return res.status(401).json({ error: 'رمز عبور مدیریت نادرست است.' });
    const { rawToken } = await createServerSession({ userId: admin.id, role: 'admin', req, usePostgres: false });
    setSessionCookie(res, req, rawToken);
    res.json({ user: sanitizeUser(admin) });
  });

  // ==========================================
  // CUSTOMER ACCOUNT & WISHLIST
  // ==========================================
  app.get('/api/account/me', requireAuth, async (req: AuthRequest, res) => {
    const user = req.authUser!;
    if (usePostgres) {
      const data = await pgGetAccountData(user.id, user.mobile);
      return res.json({ user, ...data });
    }
    const db = loadStore();
    const addresses = db.addresses.filter((a) => a.userId === user.id);
    const orders = db.orders
      .filter((o) => o.userId === user.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const orderIds = new Set(orders.map((o) => o.id));
    const payments = db.payments.filter((p) => orderIds.has(p.orderId));
    const wishlistIds = db.wishlists[`user:${user.id}`] || [];
    res.json({ user, addresses, orders, payments, wishlistIds });
  });

  app.patch('/api/account/profile', requireAuth, async (req: AuthRequest, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (usePostgres) {
      const pgDb = getDb();
      const [updated] = await pgDb
        .update(schema.users)
        .set({ ...(fullName ? { fullName } : {}), email, updatedAt: new Date() })
        .where(eq(schema.users.id, req.authUser!.id))
        .returning();
      return res.json({
        user: updated
          ? { id: updated.id, mobile: updated.mobile, email: updated.email, fullName: updated.fullName, role: updated.role, createdAt: updated.createdAt.toISOString() }
          : null,
      });
    }
    const updated = await withTransaction((db) => {
      const user = db.users.find((u) => u.id === req.authUser!.id);
      if (!user) return null;
      if (fullName) user.fullName = fullName;
      user.email = email;
      return sanitizeUser(user);
    });
    res.json({ user: updated });
  });

  app.post('/api/account/addresses', requireAuth, async (req: AuthRequest, res) => {
    const { title, recipientName, mobile, province, city, streetAddress, postalCode, isDefault } =
      req.body as Record<string, unknown>;
    if (!streetAddress || !city || !province || !recipientName) {
      return res.status(400).json({ error: 'تمامی فیلدهای ضروری آدرس را تکمیل کنید.' });
    }
    if (usePostgres) {
      const pgDb = getDb();
      const created = await pgDb.transaction(async (tx) => {
        if (isDefault) {
          await tx.update(schema.addresses).set({ isDefault: false }).where(eq(schema.addresses.userId, req.authUser!.id));
        }
        const [ins] = await tx
          .insert(schema.addresses)
          .values({
            id: `addr-${crypto.randomUUID().slice(0, 8)}`,
            userId: req.authUser!.id,
            title: String(title || 'منزل'),
            recipientName: String(recipientName),
            mobile: normalizeIranMobile(String(mobile || req.authUser!.mobile)) || req.authUser!.mobile,
            province: String(province),
            city: String(city),
            streetAddress: String(streetAddress),
            postalCode: String(postalCode || ''),
            isDefault: Boolean(isDefault),
          })
          .returning();
        return ins;
      });
      return res.status(201).json({ address: created });
    }
    const address = await withTransaction((db) => {
      if (isDefault) {
        for (const a of db.addresses) {
          if (a.userId === req.authUser!.id) a.isDefault = false;
        }
      }
      const created = {
        id: `addr-${crypto.randomUUID().slice(0, 8)}`,
        userId: req.authUser!.id,
        title: String(title || 'منزل'),
        recipientName: String(recipientName),
        mobile: normalizeIranMobile(String(mobile || req.authUser!.mobile)) || req.authUser!.mobile,
        province: String(province),
        city: String(city),
        streetAddress: String(streetAddress),
        postalCode: String(postalCode || ''),
        isDefault: Boolean(isDefault) || !db.addresses.some((a) => a.userId === req.authUser!.id),
      };
      db.addresses.push(created);
      return created;
    });
    res.status(201).json({ address });
  });

  app.delete('/api/account/addresses/:id', requireAuth, async (req: AuthRequest, res) => {
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb
        .delete(schema.addresses)
        .where(and(eq(schema.addresses.id, req.params.id), eq(schema.addresses.userId, req.authUser!.id)));
      return res.json({ ok: true });
    }
    await withTransaction((db) => {
      db.addresses = db.addresses.filter((a) => !(a.id === req.params.id && a.userId === req.authUser!.id));
    });
    res.json({ ok: true });
  });

  app.get('/api/wishlist', optionalAuth, async (req: AuthRequest, res) => {
    const key = getCartOwnerKey(req);
    if (usePostgres) {
      const pgDb = getDb();
      const rows = await pgDb.select().from(schema.wishlists).where(eq(schema.wishlists.ownerKey, key));
      return res.json({ productIds: rows.map((r) => r.productId) });
    }
    const db = loadStore();
    res.json({ productIds: db.wishlists[key] || [] });
  });

  app.post('/api/wishlist/toggle', optionalAuth, async (req: AuthRequest, res) => {
    const productId = String(req.body?.productId || '');
    const key = getCartOwnerKey(req);
    if (usePostgres) {
      const pgDb = getDb();
      const existing = await pgDb
        .select()
        .from(schema.wishlists)
        .where(and(eq(schema.wishlists.ownerKey, key), eq(schema.wishlists.productId, productId)));
      if (existing.length > 0) {
        await pgDb.delete(schema.wishlists).where(eq(schema.wishlists.id, existing[0].id));
      } else {
        await pgDb
          .insert(schema.wishlists)
          .values({ id: `wl-${crypto.randomUUID().slice(0, 8)}`, ownerKey: key, userId: req.authUser?.id || null, productId })
          .onConflictDoNothing();
      }
      const rows = await pgDb.select().from(schema.wishlists).where(eq(schema.wishlists.ownerKey, key));
      return res.json({ productIds: rows.map((r) => r.productId) });
    }
    const productIds = await withTransaction((db) => {
      const current = new Set(db.wishlists[key] || []);
      if (current.has(productId)) current.delete(productId);
      else if (db.products.some((p) => p.id === productId)) current.add(productId);
      db.wishlists[key] = Array.from(current);
      return db.wishlists[key];
    });
    res.json({ productIds });
  });

  // ==========================================
  // CART & COUPON ROUTES
  // ==========================================
  app.get('/api/cart', optionalAuth, async (req: AuthRequest, res) => {
    const cartId = getCartOwnerKey(req);
    if (usePostgres) {
      return res.json({ cart: await pgGetEnrichedCart(cartId) });
    }
    const db = loadStore();
    const cart = db.carts.find((c) => c.id === cartId) || {
      id: cartId,
      items: [],
      discreetPackaging: true,
      neutralSenderLabel: true,
      giftNote: '',
      updatedAt: new Date().toISOString(),
    };
    res.json({ cart: enrichCart(db, cart) });
  });

  app.post('/api/cart/items', optionalAuth, async (req: AuthRequest, res) => {
    const productId = String(req.body?.productId || '');
    const variantId = String(req.body?.variantId || '');
    const quantity = Math.max(1, Math.round(Number(req.body?.quantity) || 1));
    const cartId = getCartOwnerKey(req);

    try {
      if (usePostgres) {
        const cart = await pgAddToCart(cartId, req.authUser?.id || null, productId, variantId, quantity);
        return res.json({ cart });
      }
      const enriched = await withTransaction((db) => {
        const product = db.products.find((p) => p.id === productId && p.isPublished);
        const variant = product?.variants.find((v) => v.id === variantId);
        if (!product || !variant) throw new Error('VARIANT_NOT_FOUND');
        if (variant.stock <= 0) throw new Error('OUT_OF_STOCK');

        const cart = getOrCreateCartRecord(db, cartId);
        const maxAllowed = Math.min(variant.stock, MAX_CART_ITEM_QTY);
        const existing = cart.items.find((i) => i.variantId === variantId);
        if (existing) existing.quantity = Math.min(maxAllowed, existing.quantity + quantity);
        else cart.items.push({ productId, variantId, quantity: Math.min(maxAllowed, quantity) });
        cart.updatedAt = new Date().toISOString();
        return enrichCart(db, cart);
      });
      res.json({ cart: enriched });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'OUT_OF_STOCK') return res.status(409).json({ error: 'موجودی این سایز و رنگ در حال حاضر به اتمام رسیده است.' });
      res.status(404).json({ error: 'محصول یا تنوع انتخابی یافت نشد.' });
    }
  });

  app.patch('/api/cart/items/:variantId', optionalAuth, async (req: AuthRequest, res) => {
    const quantity = Math.round(Number(req.body?.quantity) || 0);
    const cartId = getCartOwnerKey(req);
    if (usePostgres) {
      const pgDb = getDb();
      if (quantity <= 0) {
        await pgDb
          .delete(schema.cartItems)
          .where(and(eq(schema.cartItems.cartId, cartId), eq(schema.cartItems.variantId, req.params.variantId)));
      } else {
        const [variant] = await pgDb.select().from(schema.productVariants).where(eq(schema.productVariants.id, req.params.variantId));
        const maxStock = Math.min(variant?.stock ?? 0, MAX_CART_ITEM_QTY);
        if (maxStock <= 0) {
          await pgDb
            .delete(schema.cartItems)
            .where(and(eq(schema.cartItems.cartId, cartId), eq(schema.cartItems.variantId, req.params.variantId)));
        } else {
          await pgDb
            .update(schema.cartItems)
            .set({ quantity: Math.min(maxStock, quantity) })
            .where(and(eq(schema.cartItems.cartId, cartId), eq(schema.cartItems.variantId, req.params.variantId)));
        }
      }
      return res.json({ cart: await pgGetEnrichedCart(cartId) });
    }

    const enriched = await withTransaction((db) => {
      const cart = getOrCreateCartRecord(db, cartId);
      if (quantity <= 0) {
        cart.items = cart.items.filter((i) => i.variantId !== req.params.variantId);
      } else {
        const item = cart.items.find((i) => i.variantId === req.params.variantId);
        if (item) {
          const prod = db.products.find((p) => p.id === item.productId);
          const variant = prod?.variants.find((v) => v.id === item.variantId);
          const maxStock = Math.min(variant?.stock ?? 0, MAX_CART_ITEM_QTY);
          if (maxStock <= 0) cart.items = cart.items.filter((i) => i.variantId !== req.params.variantId);
          else item.quantity = Math.min(maxStock, quantity);
        }
      }
      cart.updatedAt = new Date().toISOString();
      return enrichCart(db, cart);
    });
    res.json({ cart: enriched });
  });

  app.delete('/api/cart/items/:variantId', optionalAuth, async (req: AuthRequest, res) => {
    const cartId = getCartOwnerKey(req);
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb
        .delete(schema.cartItems)
        .where(and(eq(schema.cartItems.cartId, cartId), eq(schema.cartItems.variantId, req.params.variantId)));
      return res.json({ cart: await pgGetEnrichedCart(cartId) });
    }
    const enriched = await withTransaction((db) => {
      const cart = getOrCreateCartRecord(db, cartId);
      cart.items = cart.items.filter((i) => i.variantId !== req.params.variantId);
      cart.updatedAt = new Date().toISOString();
      return enrichCart(db, cart);
    });
    res.json({ cart: enriched });
  });

  app.patch('/api/cart/preferences', optionalAuth, async (req: AuthRequest, res) => {
    const cartId = getCartOwnerKey(req);
    const { discreetPackaging, neutralSenderLabel, giftNote } = req.body as {
      discreetPackaging?: boolean;
      neutralSenderLabel?: boolean;
      giftNote?: string;
    };
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb
        .insert(schema.carts)
        .values({
          id: cartId,
          userId: req.authUser?.id || null,
          discreetPackaging: discreetPackaging ?? true,
          neutralSenderLabel: neutralSenderLabel ?? true,
          giftNote: typeof giftNote === 'string' ? giftNote.slice(0, 240) : '',
        })
        .onConflictDoUpdate({
          target: schema.carts.id,
          set: {
            ...(typeof discreetPackaging === 'boolean' ? { discreetPackaging } : {}),
            ...(typeof neutralSenderLabel === 'boolean' ? { neutralSenderLabel } : {}),
            ...(typeof giftNote === 'string' ? { giftNote: giftNote.slice(0, 240) } : {}),
            updatedAt: new Date(),
          },
        });
      return res.json({ cart: await pgGetEnrichedCart(cartId) });
    }
    const enriched = await withTransaction((db) => {
      const cart = getOrCreateCartRecord(db, cartId);
      if (typeof discreetPackaging === 'boolean') cart.discreetPackaging = discreetPackaging;
      if (typeof neutralSenderLabel === 'boolean') cart.neutralSenderLabel = neutralSenderLabel;
      if (typeof giftNote === 'string') cart.giftNote = giftNote.slice(0, 240);
      cart.updatedAt = new Date().toISOString();
      return enrichCart(db, cart);
    });
    res.json({ cart: enriched });
  });

  app.post('/api/coupons/validate', optionalAuth, async (req: AuthRequest, res) => {
    const cartId = getCartOwnerKey(req);
    if (usePostgres) {
      const pgDb = getDb();
      const enriched = await pgGetEnrichedCart(cartId);
      const code = String(req.body?.code || '').trim().toUpperCase();
      const [couponRow] = await pgDb
        .select()
        .from(schema.coupons)
        .where(and(eq(schema.coupons.code, code), eq(schema.coupons.isActive, true)));
      if (!couponRow || couponRow.expiresAt.getTime() < Date.now()) {
        return res.json({ valid: false, discountToman: 0, message: 'کد تخفیف معتبر نیست یا منقضی شده است.' });
      }
      if (enriched.subtotalToman < couponRow.minPurchaseToman) {
        return res.json({ valid: false, discountToman: 0, message: 'حداقل مبلغ خرید رعایت نشده است.' });
      }
      const discountToman =
        couponRow.type === 'percent'
          ? Math.round((enriched.subtotalToman * Math.min(100, couponRow.value)) / 100)
          : Math.min(enriched.subtotalToman, couponRow.value);
      return res.json({
        valid: true,
        discountToman,
        coupon: { ...couponRow, expiresAt: couponRow.expiresAt.toISOString() },
        message: `کد ${couponRow.code} با موفقیت اعمال شد.`,
      });
    }
    const db = loadStore();
    const cart = getOrCreateCartRecord(db, cartId);
    const enriched = enrichCart(db, cart);
    res.json(evaluateCoupon(db, String(req.body?.code || ''), enriched));
  });

  // ==========================================
  // CHECKOUT, PAYMENT & ORDER TRACKING
  // ==========================================
  app.post('/api/checkout', optionalAuth, rateLimit(8, 60_000), async (req: AuthRequest, res) => {
    const {
      customerName,
      customerMobile,
      customerEmail,
      shippingAddress,
      shippingMethodId,
      couponCode,
      paymentMethod,
      discreetPackaging = true,
      neutralSenderLabel = true,
      giftNote = '',
    } = req.body as {
      customerName?: string;
      customerMobile?: string;
      customerEmail?: string;
      shippingAddress?: Order['shippingAddress'];
      shippingMethodId?: string;
      couponCode?: string;
      paymentMethod?: PaymentProviderId;
      discreetPackaging?: boolean;
      neutralSenderLabel?: boolean;
      giftNote?: string;
    };

    const mobile = normalizeIranMobile(String(customerMobile || shippingAddress?.mobile || ''));
    if (!customerName?.trim() || !mobile || !shippingAddress?.streetAddress?.trim() || !shippingAddress?.city?.trim()) {
      return res.status(400).json({ error: 'اطلاعات گیرنده، شماره موبایل معتبر و نشانی پستی کامل الزامی است.' });
    }
    const provider: PaymentProviderId = paymentMethod || 'cod';
    const cartId = getCartOwnerKey(req);
    const callbackBase = getBaseUrl(req);

    try {
      if (usePostgres) {
        const outcome = await pgCheckoutAtomic({
          cartId,
          userId: req.authUser?.id || null,
          customerName: customerName.trim(),
          customerMobile: mobile,
          customerEmail: String(customerEmail || req.authUser?.email || '').trim(),
          shippingAddress: {
            title: shippingAddress.title || 'منزل',
            recipientName: shippingAddress.recipientName || customerName.trim(),
            mobile: normalizeIranMobile(shippingAddress.mobile || mobile) || mobile,
            province: shippingAddress.province || 'تهران',
            city: shippingAddress.city,
            streetAddress: shippingAddress.streetAddress,
            postalCode: shippingAddress.postalCode || '',
          },
          shippingMethodId: shippingMethodId || 'ship-tehran',
          couponCode,
          paymentMethod: provider,
          discreetPackaging: Boolean(discreetPackaging),
          neutralSenderLabel: Boolean(neutralSenderLabel),
          giftNote: String(giftNote || '').slice(0, 240),
          callbackBase,
        });
        return res.status(201).json(outcome);
      }

      const checkoutOutcome = await withTransaction(async (db) => {
        const cart = db.carts.find((c) => c.id === cartId);
        if (!cart || cart.items.length === 0) throw new Error('EMPTY_CART');

        for (const rawItem of cart.items) {
          const prod = db.products.find((p) => p.id === rawItem.productId && p.isPublished);
          const variant = prod?.variants.find((v) => v.id === rawItem.variantId);
          if (!prod || !variant || variant.stock < rawItem.quantity) {
            throw new Error(`STOCK_INSUFFICIENT:${prod?.titleFa || 'کالا'}`);
          }
        }

        const enriched = enrichCart(db, cart);
        if (enriched.items.length === 0) throw new Error('EMPTY_CART');

        const shippingMethod = db.shippingMethods.find((s) => s.id === shippingMethodId && s.isActive);
        if (!shippingMethod) throw new Error('INVALID_SHIPPING');

        let discountToman = 0;
        let appliedCouponCode: string | null = null;
        if (couponCode?.trim()) {
          const couponEval = evaluateCoupon(db, couponCode, enriched);
          if (!couponEval.valid || !couponEval.coupon) throw new Error(`COUPON_INVALID:${couponEval.message}`);
          discountToman = couponEval.discountToman;
          appliedCouponCode = couponEval.coupon.code;
          couponEval.coupon.usageCount += 1;
        }

        const subtotalAfterDiscount = Math.max(0, enriched.subtotalToman - discountToman);
        const shippingCostToman = calculateShippingCost(shippingMethod, subtotalAfterDiscount);
        const totalToman = subtotalAfterDiscount + shippingCostToman;
        const now = new Date().toISOString();
        const orderNumber = `NRN-${1405}-${Math.floor(1000 + Math.random() * 9000)}`;

        const order: Order = {
          id: `ord-${crypto.randomUUID().slice(0, 8)}`,
          orderNumber,
          userId: req.authUser?.id || null,
          customerName: customerName.trim(),
          customerMobile: mobile,
          customerEmail: String(customerEmail || req.authUser?.email || '').trim(),
          shippingAddress: {
            title: shippingAddress.title || 'منزل',
            recipientName: shippingAddress.recipientName || customerName.trim(),
            mobile: normalizeIranMobile(shippingAddress.mobile || mobile) || mobile,
            province: shippingAddress.province || 'تهران',
            city: shippingAddress.city,
            streetAddress: shippingAddress.streetAddress,
            postalCode: shippingAddress.postalCode || '',
          },
          items: enriched.items.map((i) => ({
            productId: i.productId,
            variantId: i.variantId,
            sku: i.sku,
            titleFa: i.titleFa,
            imageUrl: i.imageUrl,
            size: i.size,
            colorName: i.colorName,
            quantity: i.quantity,
            unitPriceToman: i.unitPriceToman,
            lineTotalToman: i.lineTotalToman,
          })),
          shippingMethodId: shippingMethod.id,
          shippingMethodTitle: shippingMethod.titleFa,
          carrierName: shippingMethod.carrierName,
          shippingCostToman,
          discreetPackaging: Boolean(discreetPackaging),
          neutralSenderLabel: Boolean(neutralSenderLabel),
          giftNote: String(giftNote || '').slice(0, 240),
          subtotalToman: enriched.subtotalToman,
          discountToman,
          couponCode: appliedCouponCode,
          totalToman,
          paymentMethod: provider,
          paymentStatus: provider === 'cod' ? 'cod_pending' : 'initiated',
          status: provider === 'cod' ? 'processing' : 'pending_payment',
          trackingCode: null,
          statusHistory: [
            {
              status: provider === 'cod' ? 'processing' : 'pending_payment',
              note: provider === 'cod' ? 'سفارش با روش پرداخت در محل ثبت شد.' : 'سفارش ایجاد و در انتظار تأیید درگاه پرداخت است.',
              actor: customerName.trim(),
              timestamp: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        };

        const paymentInit = await initiateOrderPayment(order, provider, db.settings, callbackBase);
        db.payments.unshift(paymentInit.transaction);
        if (!paymentInit.ok) throw new Error(`PAYMENT_INIT_FAILED:${paymentInit.message}`);

        db.inventoryMovements ||= [];
        for (const item of order.items) {
          const prod = db.products.find((p) => p.id === item.productId);
          const variant = prod?.variants.find((v) => v.id === item.variantId);
          if (variant) {
            variant.stock = Math.max(0, variant.stock - item.quantity);
            db.inventoryMovements.unshift({
              id: `mov-${crypto.randomUUID().slice(0, 8)}`,
              variantId: variant.id,
              productId: item.productId,
              delta: -item.quantity,
              stockAfter: variant.stock,
              reason: 'کسر موجودی بابت ثبت سفارش',
              referenceType: 'order',
              referenceId: order.id,
              actorId: req.authUser?.id || 'guest',
              createdAt: now,
              productTitle: prod?.titleFa,
              variantLabel: `سایز ${variant.size} · ${variant.colorName}`,
              sku: variant.sku,
            });
          }
        }

        db.orders.unshift(order);
        cart.items = [];
        cart.updatedAt = now;
        db.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.authUser?.id || 'guest',
          actorLabel: order.customerName,
          action: 'ORDER_CREATED',
          entityType: 'order',
          entityId: order.id,
          details: `ثبت سفارش ${order.orderNumber} به مبلغ ${order.totalToman} تومان (${provider})`,
          createdAt: now,
        });
        return { order, transaction: paymentInit.transaction, redirectUrl: paymentInit.redirectUrl };
      });
      res.status(201).json(checkoutOutcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'EMPTY_CART') return res.status(400).json({ error: 'سبد خرید شما خالی است.' });
      if (msg.startsWith('STOCK_INSUFFICIENT:')) return res.status(409).json({ error: `موجودی «${msg.split(':')[1]}» کافی نیست.` });
      if (msg.startsWith('COUPON_INVALID:')) return res.status(400).json({ error: msg.split(':').slice(1).join(':') });
      if (msg.startsWith('PAYMENT_INIT_FAILED:')) {
        return res.status(503).json({ error: msg.split(':').slice(1).join(':'), unconfiguredGateway: true });
      }
      res.status(500).json({ error: 'خطا در ثبت سفارش.' });
    }
  });

  app.get('/api/payments/callback/zarinpal', async (req, res) => {
    const orderId = String(req.query.orderId || '');
    const authority = String(req.query.Authority || '');
    const statusParam = String(req.query.Status || '');

    const outcome = usePostgres
      ? await pgVerifyPaymentCallback(orderId, authority, statusParam)
      : await withTransaction(async (db) => {
          const order = db.orders.find((o) => o.id === orderId);
          const tx = db.payments.find((p) => p.orderId === orderId && p.authority === authority);
          if (!order || !tx) return { ok: false, message: 'تراکنش یا سفارش یافت نشد.' };
          if (tx.status === 'verified') {
            return { ok: true, orderNumber: order.orderNumber, refId: tx.refId, message: 'تراکنش پیش‌تر تأیید شده است.' };
          }
          if (tx.status === 'failed' || tx.status === 'cancelled' || order.status === 'cancelled') {
            return {
              ok: false,
              orderNumber: order.orderNumber,
              message: tx.gatewayMessage || 'تراکنش پیش‌تر لغو یا ناموفق ثبت شده است.',
            };
          }
          const verify = await verifyZarinpalTransaction(authority, order.totalToman, statusParam);
          const now = new Date().toISOString();
          if (verify.ok) {
            tx.status = 'verified';
            tx.refId = verify.refId || null;
            tx.verifiedAt = now;
            tx.gatewayMessage = verify.message;
            order.paymentStatus = 'verified';
            order.status = 'paid';
            order.updatedAt = now;
            order.statusHistory.push({
              status: 'paid',
              note: `پرداخت با موفقیت تأیید شد (کد رهگیری: ${verify.refId})`,
              actor: 'درگاه زرین‌پال',
              timestamp: now,
            });
            return { ok: true, orderNumber: order.orderNumber, refId: verify.refId, message: verify.message };
          }
          tx.status = verify.status;
          tx.gatewayMessage = verify.message;
          order.paymentStatus = verify.status;
          order.status = 'cancelled';
          order.updatedAt = now;
          db.inventoryMovements ||= [];
          for (const item of order.items) {
            const prod = db.products.find((p) => p.id === item.productId);
            const variant = prod?.variants.find((v) => v.id === item.variantId);
            if (variant) {
              variant.stock += item.quantity;
              db.inventoryMovements.unshift({
                id: `mov-${crypto.randomUUID().slice(0, 8)}`,
                variantId: variant.id,
                productId: item.productId,
                delta: item.quantity,
                stockAfter: variant.stock,
                reason: 'بازگشت موجودی بابت لغو پرداخت',
                referenceType: 'order',
                referenceId: order.id,
                actorId: 'system',
                createdAt: now,
                productTitle: prod?.titleFa,
                variantLabel: `سایز ${variant.size} · ${variant.colorName}`,
                sku: variant.sku,
              });
            }
          }
          order.statusHistory.push({ status: 'cancelled', note: verify.message, actor: 'درگاه زرین‌پال', timestamp: now });
          return { ok: false, orderNumber: order.orderNumber, message: verify.message };
        });

    const params = new URLSearchParams({
      paymentResult: outcome.ok ? 'success' : 'failed',
      orderNumber: outcome.orderNumber || '',
      message: outcome.message,
    });
    res.redirect(`/?${params.toString()}`);
  });

  app.get('/api/orders/track', rateLimit(20, 60_000), async (req, res) => {
    const orderNumber = String(req.query.orderNumber || '').trim().toUpperCase();
    const mobile = normalizeIranMobile(String(req.query.mobile || ''));
    if (!orderNumber || !mobile) {
      return res.status(400).json({ error: 'کد سفارش و شماره موبایل ثبت‌شده هر دو الزامی هستند.' });
    }
    if (usePostgres) {
      const pgDb = getDb();
      const rows = await pgDb
        .select()
        .from(schema.orders)
        .where(and(sql`UPPER(${schema.orders.orderNumber}) = ${orderNumber}`, eq(schema.orders.customerMobile, mobile)));
      if (rows.length === 0) return res.status(404).json({ error: 'سفارشی با این مشخصات یافت نشد.' });
      const [order] = await pgHydrateOrders(rows);
      return res.json({ order, carrierStatus: getCarrierIntegrationStatus() });
    }
    const db = loadStore();
    const order = db.orders.find((o) => o.orderNumber.toUpperCase() === orderNumber && o.customerMobile === mobile);
    if (!order) return res.status(404).json({ error: 'سفارشی با این مشخصات یافت نشد.' });
    res.json({ order, carrierStatus: getCarrierIntegrationStatus() });
  });

  // ==========================================
  // ADMIN DASHBOARD ROUTES
  // ==========================================
  app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
    const data = usePostgres ? await pgGetAdminDashboardData() : loadStore();
    const validOrders = data.orders.filter((o) => o.status !== 'cancelled' && o.status !== 'refunded');
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const monthPrefix = new Date().toISOString().slice(0, 7);

    const totalSales = validOrders.reduce((s, o) => s + o.totalToman, 0);
    const todaySales = validOrders.filter((o) => o.createdAt.startsWith(todayPrefix)).reduce((s, o) => s + o.totalToman, 0);
    const monthlySales = validOrders.filter((o) => o.createdAt.startsWith(monthPrefix)).reduce((s, o) => s + o.totalToman, 0);
    const pendingOrders = data.orders.filter((o) =>
      ['pending_payment', 'paid', 'processing', 'preparing_shipment'].includes(o.status),
    ).length;
    const completedOrders = data.orders.filter((o) => o.status === 'delivered').length;

    const lowStockVariants = data.products.flatMap((p) =>
      p.variants
        .filter((v) => v.stock <= 3)
        .map((v) => ({
          productId: p.id,
          productTitle: p.titleFa,
          sku: v.sku,
          size: v.size,
          colorName: v.colorName,
          stock: v.stock,
        })),
    );

    const salesByProduct = new Map<string, { title: string; qty: number; revenue: number }>();
    for (const o of validOrders) {
      for (const item of o.items) {
        const cur = salesByProduct.get(item.productId) || { title: item.titleFa, qty: 0, revenue: 0 };
        cur.qty += item.quantity;
        cur.revenue += item.lineTotalToman;
        salesByProduct.set(item.productId, cur);
      }
    }
    const bestSellers = Array.from(salesByProduct.entries())
      .map(([id, val]) => ({ id, ...val }))
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    const customers = usePostgres
      ? (data as Awaited<ReturnType<typeof pgGetAdminDashboardData>>).customers
      : loadStore().users.filter((u) => u.role === 'customer').map(sanitizeUser);

    const rawVisits = usePostgres
      ? (data as Awaited<ReturnType<typeof pgGetAdminDashboardData>>).siteVisits
      : loadStore().siteVisits || [];
    const rawMovements = usePostgres
      ? (data as Awaited<ReturnType<typeof pgGetAdminDashboardData>>).inventoryMovements
      : loadStore().inventoryMovements || [];

    const analytics = computeAnalyticsSummary(rawVisits, data.orders, data.products);
    const inventoryMovements = enrichInventoryMovements(rawMovements, data.products);

    res.json({
      kpis: {
        totalSales,
        todaySales,
        monthlySales,
        totalOrders: data.orders.length,
        pendingOrders,
        completedOrders,
        totalCustomers: customers.length,
      },
      analytics,
      lowStockVariants,
      bestSellers,
      inventoryMovements,
      products: data.products,
      categories: data.categories,
      brands: data.brands,
      orders: data.orders,
      payments: data.payments,
      coupons: data.coupons,
      customers,
      cmsPages: data.cmsPages,
      settings: data.settings,
      gatewayConfigs: getGatewayConfigs(data.settings),
      carrierStatus: getCarrierIntegrationStatus(),
      auditLogs: data.auditLogs.slice(0, 50),
    });
  });

  app.post('/api/admin/inventory/adjust', requireAdmin, async (req: AuthRequest, res) => {
    const variantId = String(req.body?.variantId || '').trim();
    const mode = req.body?.mode === 'set' ? 'set' : 'delta';
    const amount = Number(req.body?.amount);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 160) : '';

    if (!variantId || !Number.isFinite(amount)) {
      return res.status(400).json({ error: 'شناسه تنوع کالا و مقدار تغییر موجودی معتبر نیست.' });
    }

    try {
      if (usePostgres) {
        const result = await pgAdjustVariantInventory({
          variantId,
          mode,
          amount,
          reason,
          actorId: req.authUser!.id,
          actorLabel: req.authUser!.fullName,
        });
        return res.json(result);
      }

      const result = await withTransaction((db) => {
        let targetProduct: Product | undefined;
        let targetVariant: Product['variants'][number] | undefined;
        for (const p of db.products) {
          const found = p.variants.find((v) => v.id === variantId);
          if (found) {
            targetProduct = p;
            targetVariant = found;
            break;
          }
        }
        if (!targetProduct || !targetVariant) throw new Error('VARIANT_NOT_FOUND');

        const rounded = Math.round(amount);
        const nextStock = mode === 'set' ? rounded : targetVariant.stock + rounded;
        if (nextStock < 0) throw new Error('NEGATIVE_STOCK');

        const delta = nextStock - targetVariant.stock;
        const prevStock = targetVariant.stock;
        targetVariant.stock = nextStock;

        const now = new Date().toISOString();
        const reasonText =
          reason || (delta > 0 ? 'افزایش دستی موجودی انبار' : delta < 0 ? 'کاهش دستی موجودی انبار' : 'ثبت موجودی انبار');
        const movement = {
          id: `mov-${crypto.randomUUID().slice(0, 8)}`,
          variantId: targetVariant.id,
          productId: targetProduct.id,
          delta,
          stockAfter: nextStock,
          reason: reasonText,
          referenceType: 'admin_adjustment',
          referenceId: targetVariant.id,
          actorId: req.authUser!.id,
          createdAt: now,
          productTitle: targetProduct.titleFa,
          variantLabel: `سایز ${targetVariant.size} · ${targetVariant.colorName}`,
          sku: targetVariant.sku,
        };
        db.inventoryMovements ||= [];
        db.inventoryMovements.unshift(movement);
        if (db.inventoryMovements.length > 500) db.inventoryMovements.length = 500;

        db.auditLogs.unshift({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.authUser!.id,
          actorLabel: req.authUser!.fullName,
          action: 'INVENTORY_ADJUSTED',
          entityType: 'product_variant',
          entityId: targetVariant.id,
          details: `تغییر موجودی «${targetProduct.titleFa}» (${targetVariant.size} · ${targetVariant.colorName}) از ${prevStock} به ${nextStock}`,
          createdAt: now,
        });

        return { variant: targetVariant, product: targetProduct, movement };
      });
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'VARIANT_NOT_FOUND' || msg === 'PRODUCT_NOT_FOUND') {
        return res.status(404).json({ error: 'تنوع محصول مورد نظر در انبار یافت نشد.' });
      }
      if (msg === 'NEGATIVE_STOCK') {
        return res.status(400).json({ error: 'موجودی انبار نمی‌تواند کمتر از صفر باشد.' });
      }
      return res.status(500).json({ error: 'خطا در به‌روزرسانی موجودی انبار.' });
    }
  });

  app.post('/api/admin/products', requireAdmin, async (req: AuthRequest, res) => {
    const body = req.body as Partial<Product>;
    if (!body.titleFa?.trim() || !body.categoryId || !body.basePriceToman) {
      return res.status(400).json({ error: 'نام محصول، دسته‌بندی و قیمت پایه الزامی است.' });
    }
    const id = `prod-${crypto.randomUUID().slice(0, 8)}`;
    const slug = (body.slug?.trim() || body.titleFa.trim().replace(/\s+/g, '-')) + '-' + id.slice(-4);
    const created: Product = {
      id,
      slug,
      titleFa: body.titleFa.trim(),
      titleEn: body.titleEn?.trim() || '',
      sku: body.sku?.trim() || `NRN-${id.slice(-4).toUpperCase()}`,
      brandId: body.brandId || 'brand-narin',
      categoryId: body.categoryId,
      shortSubtitle: body.shortSubtitle?.trim() || '',
      description: body.description?.trim() || '',
      materialInfo: body.materialInfo?.trim() || '',
      careInstructions: body.careInstructions?.trim() || '',
      basePriceToman: Math.round(Number(body.basePriceToman)),
      discountPriceToman: body.discountPriceToman ? Math.round(Number(body.discountPriceToman)) : null,
      discountEndsAt: body.discountEndsAt || null,
      isFeatured: Boolean(body.isFeatured),
      isBestSeller: Boolean(body.isBestSeller),
      isNewArrival: Boolean(body.isNewArrival ?? true),
      isPublished: Boolean(body.isPublished ?? true),
      badgeText: body.badgeText || null,
      images: body.images?.length ? body.images : ['/src/assets/images/prod_lace_bralette_1796629121168.jpg'],
      variants: body.variants?.length
        ? body.variants.map((v, idx) => ({ ...v, id: v.id || `var-${id}-${idx + 1}`, productId: id }))
        : [{ id: `var-${id}-1`, productId: id, sku: `${body.sku || 'NRN'}-M`, barcode: '62600099901', size: 'M', colorName: 'رز خاکی', colorHex: '#C89B9B', stock: 10 }],
      sizeGuide: body.sizeGuide || [],
      seo: body.seo || { title: `${body.titleFa} | نارین`, description: body.shortSubtitle || body.titleFa, canonicalSlug: slug, keywords: [] },
      ratingAvg: 5,
      reviewCount: 0,
      createdAt: new Date().toISOString(),
    };

    if (usePostgres) {
      const pgDb = getDb();
      await pgDb.transaction(async (tx) => {
        await tx.insert(schema.products).values({
          id: created.id,
          slug: created.slug,
          titleFa: created.titleFa,
          titleEn: created.titleEn,
          sku: created.sku,
          brandId: created.brandId,
          categoryId: created.categoryId,
          shortSubtitle: created.shortSubtitle,
          description: created.description,
          materialInfo: created.materialInfo,
          careInstructions: created.careInstructions,
          basePriceToman: created.basePriceToman,
          discountPriceToman: created.discountPriceToman,
          isFeatured: created.isFeatured,
          isBestSeller: created.isBestSeller,
          isNewArrival: created.isNewArrival,
          isPublished: created.isPublished,
          badgeText: created.badgeText,
          sizeGuide: created.sizeGuide,
        });
        for (let i = 0; i < created.images.length; i++) {
          await tx.insert(schema.productImages).values({
            id: `img-${created.id}-${i + 1}`,
            productId: created.id,
            url: created.images[i],
            altText: created.titleFa,
            sortOrder: i,
            isPrimary: i === 0,
          });
        }
        for (const v of created.variants) {
          await tx.insert(schema.productVariants).values({
            id: v.id,
            productId: created.id,
            sku: v.sku,
            barcode: v.barcode,
            size: v.size,
            colorName: v.colorName,
            colorHex: v.colorHex,
            stock: v.stock,
          });
        }
        await tx.insert(schema.auditLogs).values({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          actorId: req.authUser!.id,
          actorLabel: req.authUser!.fullName,
          action: 'PRODUCT_CREATED',
          entityType: 'product',
          entityId: created.id,
          details: `افزودن محصول ${created.titleFa}`,
        });
      });
      return res.status(201).json({ product: created });
    }

    await withTransaction((db) => {
      db.products.unshift(created);
      db.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.authUser!.id,
        actorLabel: req.authUser!.fullName,
        action: 'PRODUCT_CREATED',
        entityType: 'product',
        entityId: created.id,
        details: `افزودن محصول ${created.titleFa}`,
        createdAt: new Date().toISOString(),
      });
    });
    res.status(201).json({ product: created });
  });

  app.patch('/api/admin/products/:id', requireAdmin, async (req: AuthRequest, res) => {
    const patch = req.body as Partial<Product>;
    if (usePostgres) {
      const pgDb = getDb();
      const [updated] = await pgDb
        .update(schema.products)
        .set({
          ...(patch.titleFa !== undefined ? { titleFa: patch.titleFa } : {}),
          ...(patch.basePriceToman !== undefined ? { basePriceToman: Math.round(patch.basePriceToman) } : {}),
          ...(patch.discountPriceToman !== undefined ? { discountPriceToman: patch.discountPriceToman } : {}),
          ...(patch.isPublished !== undefined ? { isPublished: patch.isPublished } : {}),
          ...(patch.isFeatured !== undefined ? { isFeatured: patch.isFeatured } : {}),
          ...(patch.isBestSeller !== undefined ? { isBestSeller: patch.isBestSeller } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.products.id, req.params.id))
        .returning();
      if (!updated) return res.status(404).json({ error: 'محصول یافت نشد.' });
      return res.json({ product: updated });
    }
    const updated = await withTransaction((db) => {
      const prod = db.products.find((p) => p.id === req.params.id);
      if (!prod) return null;
      Object.assign(prod, patch, { id: prod.id });
      return prod;
    });
    if (!updated) return res.status(404).json({ error: 'محصول یافت نشد.' });
    res.json({ product: updated });
  });

  app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => {
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb.delete(schema.products).where(eq(schema.products.id, req.params.id));
      return res.json({ ok: true });
    }
    await withTransaction((db) => {
      db.products = db.products.filter((p) => p.id !== req.params.id);
    });
    res.json({ ok: true });
  });

  app.post('/api/admin/categories', requireAdmin, async (req, res) => {
    const body = req.body as Partial<Category>;
    if (!body.nameFa?.trim()) return res.status(400).json({ error: 'نام دسته‌بندی الزامی است.' });
    const created: Category = {
      id: `cat-${crypto.randomUUID().slice(0, 6)}`,
      slug: body.slug?.trim() || body.nameFa.trim().replace(/\s+/g, '-') + '-' + Date.now().toString(36).slice(-3),
      nameFa: body.nameFa.trim(),
      nameEn: body.nameEn?.trim() || '',
      description: body.description?.trim() || '',
      parentId: body.parentId || null,
      sortOrder: Number(body.sortOrder) || 99,
      imageUrl: body.imageUrl || '/src/assets/images/prod_lace_bralette_1796629121168.jpg',
      seo: body.seo || { title: `${body.nameFa} | نارین`, description: body.description || body.nameFa, canonicalSlug: body.slug || body.nameFa, keywords: [] },
    };
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb.insert(schema.categories).values({
        id: created.id,
        slug: created.slug,
        nameFa: created.nameFa,
        nameEn: created.nameEn,
        description: created.description,
        parentId: created.parentId,
        sortOrder: created.sortOrder,
        imageUrl: created.imageUrl,
      });
      return res.status(201).json({ category: created });
    }
    await withTransaction((db) => {
      db.categories.push(created);
    });
    res.status(201).json({ category: created });
  });

  app.delete('/api/admin/categories/:id', requireAdmin, async (req, res) => {
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb.delete(schema.categories).where(eq(schema.categories.id, req.params.id));
      return res.json({ ok: true });
    }
    await withTransaction((db) => {
      db.categories = db.categories.filter((c) => c.id !== req.params.id);
    });
    res.json({ ok: true });
  });

  app.patch('/api/admin/orders/:id', requireAdmin, async (req: AuthRequest, res) => {
    const { status, trackingCode, carrierName, note } = req.body as {
      status?: OrderStatus;
      trackingCode?: string;
      carrierName?: string;
      note?: string;
    };

    if (usePostgres) {
      const pgDb = getDb();
      try {
        const order = await pgDb.transaction(async (tx) => {
          const [existing] = await tx.select().from(schema.orders).where(eq(schema.orders.id, req.params.id));
          if (!existing) throw new Error('NOT_FOUND');
          const nextStatus = status || (existing.status as OrderStatus);
          if (!isOrderTransitionAllowed(existing.status as OrderStatus, nextStatus)) {
            throw new Error(`INVALID_TRANSITION:${existing.status}->${nextStatus}`);
          }
          const now = new Date();
          await tx
            .update(schema.orders)
            .set({
              status: nextStatus,
              ...(trackingCode !== undefined ? { trackingCode: trackingCode.trim() || null } : {}),
              ...(carrierName ? { carrierName: carrierName.trim() } : {}),
              updatedAt: now,
            })
            .where(eq(schema.orders.id, existing.id));
          await tx
            .update(schema.shipments)
            .set({
              status: nextStatus,
              ...(trackingCode !== undefined ? { trackingCode: trackingCode.trim() || null } : {}),
              ...(carrierName ? { carrierName: carrierName.trim() } : {}),
              updatedAt: now,
            })
            .where(eq(schema.shipments.orderId, existing.id));
          await tx.insert(schema.trackingEvents).values({
            id: `trk-${crypto.randomUUID().slice(0, 8)}`,
            orderId: existing.id,
            status: nextStatus,
            note: note?.trim() || `به‌روزرسانی وضعیت سفارش${trackingCode ? ` (کد رهگیری: ${trackingCode})` : ''}`,
            actor: req.authUser!.fullName,
            createdAt: now,
          });
          return existing.id;
        });
        const [hydrated] = await pgHydrateOrders(await pgDb.select().from(schema.orders).where(eq(schema.orders.id, order)));
        return res.json({ order: hydrated });
      } catch (err) {
        const m = err instanceof Error ? err.message : '';
        if (m === 'NOT_FOUND') return res.status(404).json({ error: 'سفارش یافت نشد.' });
        if (m.startsWith('INVALID_TRANSITION:')) return res.status(400).json({ error: 'تغییر وضعیت به این حالت مجاز نیست.' });
        return res.status(500).json({ error: 'خطا در به‌روزرسانی سفارش.' });
      }
    }

    const updated = await withTransaction((db) => {
      const order = db.orders.find((o) => o.id === req.params.id);
      if (!order) return null;
      if (status && !isOrderTransitionAllowed(order.status, status)) {
        throw new Error('INVALID_TRANSITION');
      }
      const now = new Date().toISOString();
      if (status) order.status = status;
      if (trackingCode !== undefined) order.trackingCode = trackingCode.trim() || null;
      if (carrierName) order.carrierName = carrierName.trim();
      order.updatedAt = now;
      order.statusHistory.push({
        status: order.status,
        note: note?.trim() || `به‌روزرسانی وضعیت سفارش${trackingCode ? ` (کد رهگیری: ${trackingCode})` : ''}`,
        actor: req.authUser!.fullName,
        timestamp: now,
      });
      return order;
    }).catch((err) => {
      if (err instanceof Error && err.message === 'INVALID_TRANSITION') return 'INVALID' as const;
      throw err;
    });
    if (updated === 'INVALID') return res.status(400).json({ error: 'تغییر وضعیت به این حالت مجاز نیست.' });
    if (!updated) return res.status(404).json({ error: 'سفارش یافت نشد.' });
    res.json({ order: updated });
  });

  app.get('/api/admin/orders/export', requireAdmin, async (_req, res) => {
    const orders = usePostgres ? (await pgGetAdminDashboardData()).orders : loadStore().orders;
    const header = ['OrderNumber', 'CustomerName', 'Mobile', 'City', 'TotalToman', 'Status', 'Payment', 'TrackingCode', 'CreatedAt'];
    const rows = orders.map((o) =>
      [o.orderNumber, o.customerName, o.customerMobile, o.shippingAddress.city, o.totalToman, o.status, o.paymentMethod, o.trackingCode || '', o.createdAt]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(','),
    );
    const csv = '\uFEFF' + [header.join(','), ...rows].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="narin-orders.csv"');
    res.send(csv);
  });

  app.post('/api/admin/coupons', requireAdmin, async (req, res) => {
    const body = req.body as Partial<Coupon>;
    if (!body.code?.trim() || !body.value) return res.status(400).json({ error: 'کد تخفیف و مقدار الزامی است.' });
    const created: Coupon = {
      id: `coup-${crypto.randomUUID().slice(0, 6)}`,
      code: body.code.trim().toUpperCase(),
      title: body.title?.trim() || 'کد تخفیف اختصاصی',
      type: body.type === 'fixed' ? 'fixed' : 'percent',
      value: Math.round(Number(body.value)),
      minPurchaseToman: Math.round(Number(body.minPurchaseToman) || 0),
      categoryId: body.categoryId || null,
      expiresAt: body.expiresAt || new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
      isActive: body.isActive ?? true,
      usageCount: 0,
    };
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb.insert(schema.coupons).values({ ...created, expiresAt: new Date(created.expiresAt) });
      return res.status(201).json({ coupon: created });
    }
    await withTransaction((db) => {
      db.coupons.unshift(created);
    });
    res.status(201).json({ coupon: created });
  });

  app.delete('/api/admin/coupons/:id', requireAdmin, async (req, res) => {
    if (usePostgres) {
      await getDb().delete(schema.coupons).where(eq(schema.coupons.id, req.params.id));
      return res.json({ ok: true });
    }
    await withTransaction((db) => {
      db.coupons = db.coupons.filter((c) => c.id !== req.params.id);
    });
    res.json({ ok: true });
  });

  app.patch('/api/admin/cms/:slug', requireAdmin, async (req, res) => {
    const { titleFa, subtitle, content } = req.body as { titleFa?: string; subtitle?: string; content?: string };
    if (usePostgres) {
      const pgDb = getDb();
      const [updated] = await pgDb
        .update(schema.cmsPages)
        .set({
          ...(titleFa ? { titleFa } : {}),
          ...(subtitle !== undefined ? { subtitle } : {}),
          ...(content !== undefined ? { content } : {}),
          updatedAt: new Date(),
        })
        .where(eq(schema.cmsPages.slug, req.params.slug))
        .returning();
      if (!updated) return res.status(404).json({ error: 'صفحه یافت نشد.' });
      return res.json({ page: { ...updated, seo: { title: updated.titleFa, description: updated.subtitle, canonicalSlug: updated.slug, keywords: [] }, updatedAt: updated.updatedAt.toISOString() } });
    }
    const updated = await withTransaction((db) => {
      const page = db.cmsPages.find((p) => p.slug === req.params.slug);
      if (!page) return null;
      if (titleFa) page.titleFa = titleFa;
      if (subtitle !== undefined) page.subtitle = subtitle;
      if (content !== undefined) page.content = content;
      page.updatedAt = new Date().toISOString();
      return page;
    });
    if (!updated) return res.status(404).json({ error: 'صفحه یافت نشد.' });
    res.json({ page: updated });
  });

  app.patch('/api/admin/settings', requireAdmin, async (req: AuthRequest, res) => {
    const patch = req.body as Partial<StoreSettings>;
    if (usePostgres) {
      const pgDb = getDb();
      await pgDb
        .update(schema.storeSettings)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(schema.storeSettings.id, 'global'));
      const settings = await pgGetStoreSettings();
      return res.json({ settings, gatewayConfigs: getGatewayConfigs(settings) });
    }
    const settings = await withTransaction((db) => {
      Object.assign(db.settings, patch);
      db.auditLogs.unshift({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        actorId: req.authUser!.id,
        actorLabel: req.authUser!.fullName,
        action: 'SETTINGS_UPDATED',
        entityType: 'settings',
        entityId: 'global',
        details: 'به‌روزرسانی تنظیمات فروشگاه و درگاه‌های پرداخت',
        createdAt: new Date().toISOString(),
      });
      return db.settings;
    });
    res.json({ settings, gatewayConfigs: getGatewayConfigs(settings) });
  });

  // ==========================================
  // ADMIN SYSTEM UPDATES (Settings -> System -> Updates)
  // ==========================================
  app.get('/api/admin/system/updates', requireAdmin, async (_req, res) => {
    try {
      const data = await updater.getSystemOverview();
      res.json(data);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'خطا در دریافت وضعیت به‌روزرسانی سیستم' });
    }
  });

  app.post('/api/admin/system/updates/channel', requireAdmin, async (req, res) => {
    const channel = req.body?.channel === 'beta' ? 'beta' : req.body?.channel === 'stable' ? 'stable' : null;
    if (!channel) {
      return res.status(400).json({ error: 'کانال انتشار باید stable یا beta باشد.' });
    }
    try {
      const state = updater.setChannel(channel);
      res.json({ state });
    } catch (err) {
      if (err instanceof Error && err.message === 'UPDATE_IN_PROGRESS') {
        return res.status(409).json({ error: 'فرآیند به‌روزرسانی هم‌اکنون در حال اجرا است.' });
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در تغییر کانال انتشار' });
    }
  });

  app.post('/api/admin/system/updates/check', requireAdmin, async (req, res) => {
    const requestedChannel =
      req.body?.channel === 'beta' ? 'beta' : req.body?.channel === 'stable' ? 'stable' : undefined;
    try {
      const state = await updater.checkForUpdates(requestedChannel);
      res.json({ state });
    } catch (err) {
      if (err instanceof Error && err.message === 'UPDATE_IN_PROGRESS') {
        return res.status(409).json({ error: 'عملیات بررسی یا نصب دیگری در حال اجرا است.' });
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در بررسی نسخه جدید' });
    }
  });

  app.post('/api/admin/system/updates/download', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const result = await updater.downloadVerifiedPackage(req.authUser!.id, req.authUser!.fullName);
      res.json({ result, state: updater.getRuntimeState() });
    } catch (err) {
      if (err instanceof Error && err.message === 'UPDATE_IN_PROGRESS') {
        return res.status(409).json({ error: 'فرآیند به‌روزرسانی دیگری در حال اجرا است.' });
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در دانلود یا راستی‌آزمایی بسته' });
    }
  });

  app.post('/api/admin/system/updates/install', requireAdmin, async (req: AuthRequest, res) => {
    try {
      const record = await updater.installDownloadedUpdate(req.authUser!.id, req.authUser!.fullName);
      const overview = await updater.getSystemOverview();
      const statusCode = record.status === 'completed' ? 200 : 500;
      res.status(statusCode).json({ record, overview });
    } catch (err) {
      if (err instanceof Error && err.message === 'UPDATE_IN_PROGRESS') {
        return res.status(409).json({ error: 'فرآیند به‌روزرسانی هم‌اکنون در حال اجرا است.' });
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'خطا در اجرای به‌روزرسانی' });
    }
  });

  return { app, usePostgres, updater };
}

function resolveRealPathSafe(targetPath: string): string {
  const absolute = path.resolve(targetPath);
  try {
    return fs.realpathSync(absolute);
  } catch {
    return absolute;
  }
}

function isDirectExecution(metaUrl: string): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  return resolveRealPathSafe(fileURLToPath(metaUrl)) === resolveRealPathSafe(entryArg);
}

async function startServer() {
  const ver = getInstalledVersionInfo();
  const scriptDir = path.dirname(resolveRealPathSafe(fileURLToPath(import.meta.url)));
  console.log(
    `[NARIN BOOT] Starting Narin v${ver.version} (NODE_ENV=${process.env.NODE_ENV || 'development'}, host=${HOST}, port=${PORT}, cwd=${process.cwd()}, entryDir=${scriptDir})`,
  );

  const { app } = await createApp();

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const cwdDistDir = path.resolve(process.cwd(), 'dist');
    const scriptDistDir = path.resolve(scriptDir, 'dist');
    const distDir = fs.existsSync(path.join(cwdDistDir, 'index.html')) ? cwdDistDir : scriptDistDir;
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      console.warn(`[NARIN BOOT] Warning: dist/index.html not found at ${cwdDistDir} or ${scriptDistDir}.`);
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) res.sendFile(indexFile);
      else res.status(404).send('Build output not found.');
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`Narin Boutique server running on http://${HOST}:${PORT}`);
  });

  server.on('error', async (err) => {
    console.error('[NARIN FATAL] HTTP server failed to bind or encountered a fatal error:', err);
    await closePool().catch(() => {});
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[NARIN SHUTDOWN] Received ${signal}, closing HTTP server and database pool...`);
    const forceTimer = setTimeout(() => {
      console.error('[NARIN SHUTDOWN] Forced exit after timeout.');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.close(async (closeErr) => {
      if (closeErr) {
        console.error('[NARIN SHUTDOWN] Error while closing HTTP server:', closeErr);
      }
      await closePool().catch((poolErr) => {
        console.error('[NARIN SHUTDOWN] Error while closing PostgreSQL pool:', poolErr);
      });
      clearTimeout(forceTimer);
      process.exit(closeErr ? 1 : 0);
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

if (isDirectExecution(import.meta.url)) {
  startServer().catch(async (err) => {
    console.error('[NARIN FATAL] Unhandled server startup failure:', err);
    await closePool().catch(() => {});
    process.exit(1);
  });
}
