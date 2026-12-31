import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { checkPostgresHealth, closePool, isPostgresConfigured } from '../server/db/pool.ts';
import { withTransaction } from '../server/db/store.ts';
import { createApp } from '../server.ts';

interface TestResult {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIPPED';
  detail?: string;
}

class CookieJar {
  private cookies = new Map<string, string>();

  capture(res: Response) {
    const setCookies =
      typeof (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (res.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
        : res.headers.get('set-cookie')
          ? [res.headers.get('set-cookie')!]
          : [];
    for (const raw of setCookies) {
      const first = raw.split(';')[0];
      const eq = first.indexOf('=');
      if (eq > 0) {
        const k = first.slice(0, eq).trim();
        const v = first.slice(eq + 1).trim();
        if (!v) this.cookies.delete(k);
        else this.cookies.set(k, v);
      }
    }
  }

  header(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }
}

async function apiReq(
  baseUrl: string,
  jar: CookieJar | null,
  method: string,
  route: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
) {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...extraHeaders,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (jar && jar.header()) headers['Cookie'] = jar.header();

  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  if (jar) jar.capture(res);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function main() {
  const results: TestResult[] = [];
  const tempStorePath = path.join(os.tmpdir(), `narin-test-store-${Date.now()}.json`);
  process.env.NARIN_STORE_PATH = tempStorePath;

  const record = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      results.push({ name, status: 'PASS' });
      console.log(`PASS  ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({ name, status: 'FAIL', detail: msg });
      console.error(`FAIL  ${name}: ${msg}`);
    }
  };

  let server: http.Server | null = null;

  try {
    // 1. Drizzle migration artifact verification + live PostgreSQL connectivity check
    await record('Drizzle PostgreSQL migration SQL integrity (29 tables)', async () => {
      const sqlFile = path.resolve(process.cwd(), 'drizzle/0000_cynical_blazing_skull.sql');
      assert.equal(fs.existsSync(sqlFile), true, 'Migration SQL file must exist');
      const sqlText = fs.readFileSync(sqlFile, 'utf-8');
      const requiredTables = [
        'users',
        'customer_profiles',
        'addresses',
        'sessions',
        'otp_challenges',
        'categories',
        'brands',
        'products',
        'product_images',
        'product_variants',
        'inventory_movements',
        'carts',
        'cart_items',
        'wishlists',
        'orders',
        'order_items',
        'payment_transactions',
        'shipments',
        'tracking_events',
        'coupons',
        'coupon_redemptions',
        'reviews',
        'cms_pages',
        'seo_metadata',
        'banners',
        'shipping_methods',
        'newsletter_subscribers',
        'store_settings',
        'audit_logs',
      ];
      for (const tbl of requiredTables) {
        assert.match(sqlText, new RegExp(`CREATE TABLE "${tbl}"`), `Missing CREATE TABLE "${tbl}"`);
      }
    });

    const pgConfigured = isPostgresConfigured();
    const pgHealth = await checkPostgresHealth();
    if (!pgConfigured || !pgHealth.connected) {
      const reason = !pgConfigured
        ? 'External PostgreSQL (DATABASE_URL / PGHOST) is not configured in this sandbox container'
        : `PostgreSQL unreachable: ${pgHealth.error}`;
      results.push({ name: 'Live PostgreSQL connection & migration execution', status: 'SKIPPED', detail: reason });
      console.log(`SKIP  Live PostgreSQL connection & migration execution — ${reason}`);
    } else {
      await record('Live PostgreSQL connection & health verification', async () => {
        assert.equal(pgHealth.connected, true);
      });
    }

    const { app } = await createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // 2. Health endpoint reflects actual DB state honestly
    await record('GET /api/health reports accurate database mode', async () => {
      const res = await apiReq(baseUrl, null, 'GET', '/api/health');
      assert.equal(res.status, 200);
      assert.equal(typeof res.json.postgresConfigured, 'boolean');
      assert.equal(typeof res.json.postgresConnected, 'boolean');
      assert.ok(
        res.json.mode === 'postgresql_drizzle' || res.json.mode === 'legacy_json_preview',
      );
    });

    // 3. CSRF enforcement
    await record('CSRF protection blocks missing X-Requested-With and mismatched Origin', async () => {
      const noHeader = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: '09121112233', password: 'secret' }),
      });
      assert.equal(noHeader.status, 403);

      const badOrigin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://malicious.example.com',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ identifier: '09121112233', password: 'secret' }),
      });
      assert.equal(badOrigin.status, 403);
    });

    // 4. Customer registration, HttpOnly cookie issuance, rotation on login, revocation on logout
    const customerJar = new CookieJar();
    await record('Customer registration sets HttpOnly session cookie (no token in body)', async () => {
      const res = await apiReq(baseUrl, customerJar, 'POST', '/api/auth/register', {
        fullName: 'مریم کاظمی',
        mobile: '09121112233',
        email: 'maryam@example.com',
        password: 'password123',
      });
      assert.equal(res.status, 201);
      assert.equal((res.json.user as { mobile: string }).mobile, '09121112233');
      assert.equal(res.json.token, undefined, 'Session token must NOT be exposed in JSON body');
      assert.ok(customerJar.get('narin_session'), 'HttpOnly session cookie must be set');
      const setCookieRaw = res.headers.get('set-cookie') || '';
      assert.match(setCookieRaw, /HttpOnly/i);
    });

    await record('Session rotation on login revokes previous session; logout revokes current session', async () => {
      const oldToken = customerJar.get('narin_session')!;
      const oldJar = new CookieJar();
      oldJar['cookies'].set('narin_session', oldToken);

      // Re-login rotates session cookie
      const loginRes = await apiReq(baseUrl, customerJar, 'POST', '/api/auth/login', {
        identifier: '09121112233',
        password: 'password123',
      });
      assert.equal(loginRes.status, 200);
      const rotatedToken = customerJar.get('narin_session')!;
      assert.notEqual(rotatedToken, oldToken, 'Session token must rotate on login');

      // Old session must now be revoked
      const oldCheck = await apiReq(baseUrl, oldJar, 'GET', '/api/auth/session');
      assert.equal(oldCheck.json.user, null, 'Old session token must be rejected after rotation');

      // Current session works
      const curCheck = await apiReq(baseUrl, customerJar, 'GET', '/api/auth/session');
      assert.equal((curCheck.json.user as { mobile: string }).mobile, '09121112233');

      // Logout revokes current session
      const logoutRes = await apiReq(baseUrl, customerJar, 'POST', '/api/auth/logout');
      assert.equal(logoutRes.status, 200);

      const postLogoutJar = new CookieJar();
      postLogoutJar['cookies'].set('narin_session', rotatedToken);
      const afterLogout = await apiReq(baseUrl, postLogoutJar, 'GET', '/api/auth/session');
      assert.equal(afterLogout.json.user, null, 'Revoked session must not resolve user after logout');
    });

    // 5. OTP verification & attempt-limit enforcement
    await record('OTP challenge locks out after 5 wrong attempts and allows fresh valid OTP', async () => {
      const req1 = await apiReq(baseUrl, null, 'POST', '/api/auth/otp/request', { mobile: '09123334455' });
      assert.equal(req1.status, 200);
      assert.ok(req1.json.sandboxCode);

      for (let i = 0; i < 5; i++) {
        const bad = await apiReq(baseUrl, null, 'POST', '/api/auth/otp/verify', {
          mobile: '09123334455',
          code: '000000',
        });
        assert.equal(bad.status, 400);
      }
      const locked = await apiReq(baseUrl, null, 'POST', '/api/auth/otp/verify', {
        mobile: '09123334455',
        code: String(req1.json.sandboxCode),
      });
      assert.equal(locked.status, 400, 'Locked challenge must reject even real code after 5 failed attempts');

      // Request fresh code and verify
      const req2 = await apiReq(baseUrl, null, 'POST', '/api/auth/otp/request', { mobile: '09123334455' });
      const otpJar = new CookieJar();
      const ok = await apiReq(baseUrl, otpJar, 'POST', '/api/auth/otp/verify', {
        mobile: '09123334455',
        code: String(req2.json.sandboxCode),
        fullName: 'سارا احمدی',
      });
      assert.equal(ok.status, 200);
      assert.ok(otpJar.get('narin_session'));
    });

    // 6. Authorization boundaries & admin bootstrap
    const adminJar = new CookieJar();
    await record('Authorization boundaries reject unauthenticated and non-admin requests', async () => {
      const unauthAccount = await apiReq(baseUrl, null, 'GET', '/api/account/me');
      assert.equal(unauthAccount.status, 401);

      const unauthAdmin = await apiReq(baseUrl, null, 'GET', '/api/admin/overview');
      assert.equal(unauthAdmin.status, 403);

      // Log customer back in
      await apiReq(baseUrl, customerJar, 'POST', '/api/auth/login', {
        identifier: '09121112233',
        password: 'password123',
      });
      const custAdmin = await apiReq(baseUrl, customerJar, 'GET', '/api/admin/overview');
      assert.equal(custAdmin.status, 403);

      // Bootstrap admin once
      const boot = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/bootstrap', {
        fullName: 'مدیر تست نارین',
        mobile: '09120000000',
        password: 'AdminPass!2026',
      });
      assert.equal(boot.status, 201);

      // Second bootstrap must fail
      const bootAgain = await apiReq(baseUrl, null, 'POST', '/api/admin/bootstrap', {
        fullName: 'مهاجم',
        mobile: '09120000001',
        password: 'AdminPass!2026',
      });
      assert.equal(bootAgain.status, 403);

      const okAdmin = await apiReq(baseUrl, adminJar, 'GET', '/api/admin/overview');
      assert.equal(okAdmin.status, 200);
    });

    // 7. Admin Product & Variant creation + Guest-to-User Cart persistence
    let limitedProductId = '';
    let limitedVariantId = '';
    await record('Admin product/variant creation and guest cart merge persistence', async () => {
      const created = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/products', {
        titleFa: 'ست ابریشمی تست هم‌زمانی',
        categoryId: 'cat-bras',
        brandId: 'brand-narin',
        basePriceToman: 1200000,
        variants: [
          {
            id: 'var-concurrency-1',
            productId: '',
            sku: 'TEST-CONC-1',
            barcode: '6269990001',
            size: '75B',
            colorName: 'عاجی',
            colorHex: '#FAF7F2',
            stock: 2,
          },
        ],
      });
      assert.equal(created.status, 201);
      const prod = created.json.product as { id: string; variants: Array<{ id: string; stock: number }> };
      limitedProductId = prod.id;
      limitedVariantId = prod.variants[0].id;
      assert.equal(prod.variants[0].stock, 2);

      // Guest adds 2 items with guest header, then registers as buyer2 and cart merges
      const guestHeaders = { 'x-guest-id': 'guest_merge_test_1' };
      const addRes = await apiReq(
        baseUrl,
        null,
        'POST',
        '/api/cart/items',
        { productId: limitedProductId, variantId: limitedVariantId, quantity: 2 },
        guestHeaders,
      );
      assert.equal(addRes.status, 200);

      const buyer2Jar = new CookieJar();
      const reg2 = await apiReq(
        baseUrl,
        buyer2Jar,
        'POST',
        '/api/auth/register',
        {
          fullName: 'نگار رضایی',
          mobile: '09125556677',
          password: 'password123',
        },
        guestHeaders,
      );
      assert.equal(reg2.status, 201);

      const mergedCart = await apiReq(baseUrl, buyer2Jar, 'GET', '/api/cart');
      const items = (mergedCart.json.cart as { items: Array<{ variantId: string; quantity: number }> }).items;
      assert.equal(items.length, 1);
      assert.equal(items[0].variantId, limitedVariantId);
      assert.equal(items[0].quantity, 2);
    });

    // 8. Concurrent checkout race prevention (overselling protection) + order state transitions
    let createdOrderId = '';
    await record('Concurrent checkouts prevent overselling on limited stock (1 wins 201, 1 fails 409)', async () => {
      // Customer 1 adds quantity 2
      await apiReq(baseUrl, customerJar, 'POST', '/api/cart/items', {
        productId: limitedProductId,
        variantId: limitedVariantId,
        quantity: 2,
      });

      // Customer 2 (buyer2) already has quantity 2 from merged cart; re-login to get buyer2Jar
      const buyer2Jar = new CookieJar();
      await apiReq(baseUrl, buyer2Jar, 'POST', '/api/auth/login', {
        identifier: '09125556677',
        password: 'password123',
      });

      const checkoutBody = (name: string, mobile: string) => ({
        customerName: name,
        customerMobile: mobile,
        shippingAddress: {
          title: 'منزل',
          recipientName: name,
          mobile,
          province: 'تهران',
          city: 'تهران',
          streetAddress: 'خیابان فرشته، پلاک ۱۲',
          postalCode: '1965812345',
        },
        shippingMethodId: 'ship-tehran',
        paymentMethod: 'cod',
        discreetPackaging: true,
        neutralSenderLabel: true,
        giftNote: '',
      });

      const [r1, r2] = await Promise.all([
        apiReq(baseUrl, customerJar, 'POST', '/api/checkout', checkoutBody('مریم کاظمی', '09121112233')),
        apiReq(baseUrl, buyer2Jar, 'POST', '/api/checkout', checkoutBody('نگار رضایی', '09125556677')),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409], `Expected one 201 and one 409, got ${statuses.join(', ')}`);

      const winner = r1.status === 201 ? r1 : r2;
      createdOrderId = (winner.json.order as { id: string }).id;

      // Verify remaining variant stock is exactly 0
      const adminData = await apiReq(baseUrl, adminJar, 'GET', '/api/admin/overview');
      const prods = adminData.json.products as Array<{ id: string; variants: Array<{ id: string; stock: number }> }>;
      const targetVar = prods.find((p) => p.id === limitedProductId)?.variants.find((v) => v.id === limitedVariantId);
      assert.equal(targetVar?.stock, 0, 'Variant stock must be 0 and never negative');
    });

    await record('Order status transition state machine rejects invalid jumps and allows valid progression', async () => {
      // Winner COD order starts in 'processing'. Jumping back to 'pending_payment' or direct to 'delivered' must fail 400.
      const invalidJump = await apiReq(baseUrl, adminJar, 'PATCH', `/api/admin/orders/${createdOrderId}`, {
        status: 'delivered',
      });
      assert.equal(invalidJump.status, 400);

      const validJump = await apiReq(baseUrl, adminJar, 'PATCH', `/api/admin/orders/${createdOrderId}`, {
        status: 'preparing_shipment',
        trackingCode: 'TRK-990011',
      });
      assert.equal(validJump.status, 200);
      assert.equal((validJump.json.order as { status: string }).status, 'preparing_shipment');
    });

    // 9. Payment callback idempotency (duplicate NOK callback must not double-restore stock)
    await record('Duplicate payment callback is idempotent and restores stock at most once', async () => {
      // Seed an initiated Zarinpal order & payment for 1 unit of limitedVariantId (currently stock=0 -> bump to 1 first then reserve to 0)
      const cbOrderId = 'ord-cb-idemp-1';
      const cbAuthority = 'A00000000000000000000000000012345678';
      await withTransaction((db) => {
        const now = new Date().toISOString();
        db.orders.unshift({
          id: cbOrderId,
          orderNumber: 'NRN-1405-9999',
          userId: null,
          customerName: 'آزمایش بازگشت',
          customerMobile: '09128889900',
          customerEmail: '',
          shippingAddress: {
            title: 'منزل',
            recipientName: 'آزمایش بازگشت',
            mobile: '09128889900',
            province: 'تهران',
            city: 'تهران',
            streetAddress: 'تست',
            postalCode: '1111111111',
          },
          items: [
            {
              productId: limitedProductId,
              variantId: limitedVariantId,
              sku: 'TEST-CONC-1',
              titleFa: 'ست ابریشمی تست هم‌زمانی',
              imageUrl: '',
              size: '75B',
              colorName: 'عاجی',
              quantity: 1,
              unitPriceToman: 1200000,
              lineTotalToman: 1200000,
            },
          ],
          shippingMethodId: 'ship-tehran',
          shippingMethodTitle: 'پیک ویژه',
          carrierName: 'نارین',
          shippingCostToman: 0,
          discreetPackaging: true,
          neutralSenderLabel: true,
          giftNote: '',
          subtotalToman: 1200000,
          discountToman: 0,
          couponCode: null,
          totalToman: 1200000,
          paymentMethod: 'zarinpal',
          paymentStatus: 'initiated',
          status: 'pending_payment',
          trackingCode: null,
          statusHistory: [],
          createdAt: now,
          updatedAt: now,
        });
        db.payments.unshift({
          id: 'pay-cb-idemp-1',
          orderId: cbOrderId,
          orderNumber: 'NRN-1405-9999',
          provider: 'zarinpal',
          mode: 'live',
          amountToman: 1200000,
          authority: cbAuthority,
          refId: null,
          status: 'initiated',
          gatewayMessage: 'در انتظار پرداخت',
          createdAt: now,
          verifiedAt: null,
        });
      });

      // Call NOK callback twice
      const cb1 = await apiReq(
        baseUrl,
        null,
        'GET',
        `/api/payments/callback/zarinpal?orderId=${cbOrderId}&Authority=${cbAuthority}&Status=NOK`,
      );
      assert.equal(cb1.status, 302);

      const cb2 = await apiReq(
        baseUrl,
        null,
        'GET',
        `/api/payments/callback/zarinpal?orderId=${cbOrderId}&Authority=${cbAuthority}&Status=NOK`,
      );
      assert.equal(cb2.status, 302);

      const adminData = await apiReq(baseUrl, adminJar, 'GET', '/api/admin/overview');
      const prods = adminData.json.products as Array<{ id: string; variants: Array<{ id: string; stock: number }> }>;
      const targetVar = prods.find((p) => p.id === limitedProductId)?.variants.find((v) => v.id === limitedVariantId);
      assert.equal(targetVar?.stock, 1, 'Stock must be restored exactly once (from 0 to 1, never 2)');
    });

    // 10. Guest cart merge on password login & OTP verify, variant sum capping, retry idempotency, and cross-account isolation
    await record('Guest cart merge works across password login & OTP, caps at stock, and prevents duplicate merge on retry', async () => {
      // Bump stock on limitedVariantId to 3 so we can verify sum + capping (user already has 0 in cart)
      await withTransaction((db) => {
        const p = db.products.find((pr) => pr.id === limitedProductId);
        const v = p?.variants.find((vr) => vr.id === limitedVariantId);
        if (v) v.stock = 3;
      });

      // Seed user cart with qty 2, guest cart with qty 2 -> merge on login must cap at 3 (stock=3)
      await apiReq(baseUrl, customerJar, 'POST', '/api/cart/items', {
        productId: limitedProductId,
        variantId: limitedVariantId,
        quantity: 2,
      });
      const loginGuestHdr = { 'x-guest-id': 'guest_login_merge_1' };
      await apiReq(
        baseUrl,
        null,
        'POST',
        '/api/cart/items',
        { productId: limitedProductId, variantId: limitedVariantId, quantity: 2 },
        loginGuestHdr,
      );

      const loginMerge = await apiReq(
        baseUrl,
        customerJar,
        'POST',
        '/api/auth/login',
        { identifier: '09121112233', password: 'password123' },
        loginGuestHdr,
      );
      assert.equal(loginMerge.status, 200);

      // Retry login with same guest header -> quantity must stay 3 (no duplicate merge)
      await apiReq(
        baseUrl,
        customerJar,
        'POST',
        '/api/auth/login',
        { identifier: '09121112233', password: 'password123' },
        loginGuestHdr,
      );
      const cartAfterLogin = await apiReq(baseUrl, customerJar, 'GET', '/api/cart');
      const itemsAfterLogin = (cartAfterLogin.json.cart as { items: Array<{ variantId: string; quantity: number }> }).items;
      assert.equal(itemsAfterLogin[0].quantity, 3);

      // OTP guest cart merge
      const otpGuestHdr = { 'x-guest-id': 'guest_otp_merge_1' };
      await apiReq(
        baseUrl,
        null,
        'POST',
        '/api/cart/items',
        { productId: limitedProductId, variantId: limitedVariantId, quantity: 1 },
        otpGuestHdr,
      );
      const otpReq = await apiReq(baseUrl, null, 'POST', '/api/auth/otp/request', { mobile: '09127778899' });
      assert.equal(otpReq.status, 200);
      const otpJar = new CookieJar();
      const otpVerify = await apiReq(
        baseUrl,
        otpJar,
        'POST',
        '/api/auth/otp/verify',
        { mobile: '09127778899', code: String(otpReq.json.sandboxCode), fullName: 'کاربر او‌تی‌پی' },
        otpGuestHdr,
      );
      assert.equal(otpVerify.status, 200);
      const otpCart = await apiReq(baseUrl, otpJar, 'GET', '/api/cart');
      const otpItems = (otpCart.json.cart as { items: Array<{ variantId: string; quantity: number }> }).items;
      assert.equal(otpItems.length, 1);
      assert.equal(otpItems[0].quantity, 1);

      // Cross-account order isolation: otpJar user cannot see customerJar user's winning order
      const otpAcc = await apiReq(baseUrl, otpJar, 'GET', '/api/account/me');
      const otpOrders = (otpAcc.json.orders as Array<{ id: string }>).map((o) => o.id);
      assert.equal(otpOrders.includes(createdOrderId), false, 'Account orders must never leak across customers');
    });

    // 11. Timestamped JSON backup preserves source store untouched
    await record('Timestamped backup creates exact copy without modifying source JSON store', async () => {
      const { createTimestampedStoreBackup } = await import('../server/db/seed-pg.ts');
      const backupPath = createTimestampedStoreBackup(tempStorePath);
      try {
        assert.equal(fs.existsSync(backupPath), true);
        assert.equal(fs.readFileSync(backupPath, 'utf-8'), fs.readFileSync(tempStorePath, 'utf-8'));
      } finally {
        if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
      }
    });

    // 12. Drizzle 0002 migration SQL creates site_visits table and indexes
    await record('Drizzle 0002 migration creates site_visits analytics table', async () => {
      const sql0002 = path.resolve(process.cwd(), 'drizzle/0002_opposite_jigsaw.sql');
      assert.equal(fs.existsSync(sql0002), true, '0002 migration SQL must exist');
      const text = fs.readFileSync(sql0002, 'utf-8');
      assert.match(text, /CREATE TABLE "site_visits"/);
      assert.match(text, /site_visits_created_idx/);
      assert.match(text, /site_visits_product_idx/);
    });

    // 13. Site visit tracking & admin analytics summary + conversion rate
    await record('Site visit tracking feeds admin traffic analytics & top-viewed products', async () => {
      const vHome = await apiReq(
        baseUrl,
        null,
        'POST',
        '/api/analytics/visit',
        { route: 'home' },
        { 'x-guest-id': 'guest_analytics_1' },
      );
      assert.equal(vHome.status, 201);
      assert.equal(vHome.json.ok, true);

      const vProd = await apiReq(
        baseUrl,
        null,
        'POST',
        '/api/analytics/visit',
        { route: 'product', productId: limitedProductId, categorySlug: 'bras' },
        { 'x-guest-id': 'guest_analytics_2' },
      );
      assert.equal(vProd.status, 201);
      assert.equal(vProd.json.ok, true);

      const vAdminIgnored = await apiReq(
        baseUrl,
        adminJar,
        'POST',
        '/api/analytics/visit',
        { route: 'admin' },
      );
      assert.equal(vAdminIgnored.status, 200);
      assert.equal(vAdminIgnored.json.ignored, true);

      const overview = await apiReq(baseUrl, adminJar, 'GET', '/api/admin/overview');
      assert.equal(overview.status, 200);
      const analytics = overview.json.analytics as {
        totalVisits: number;
        uniqueVisitors: number;
        todayVisits: number;
        last7DaysVisits: number;
        conversionRatePercent: number;
        topViewedProducts: Array<{ productId: string; views: number }>;
        dailySeries: Array<{ dateKey: string; visits: number; orders: number }>;
      };
      assert.ok(analytics.totalVisits >= 2, 'Should record at least 2 storefront visits');
      assert.ok(analytics.uniqueVisitors >= 2, 'Should count at least 2 distinct visitors');
      assert.equal(analytics.dailySeries.length, 7, 'Should include 7-day trend series');
      const topTarget = analytics.topViewedProducts.find((p) => p.productId === limitedProductId);
      assert.ok(topTarget && topTarget.views >= 1, 'Top viewed products must include visited product');
    });

    // 14. Admin inventory controls (+/-/set), out-of-stock enforcement, and movement ledger
    await record('Admin inventory adjust updates stock, enforces out-of-stock on storefront/cart, and logs ledger', async () => {
      // Non-admin must be rejected 403
      const forbidden = await apiReq(baseUrl, customerJar, 'POST', '/api/admin/inventory/adjust', {
        variantId: limitedVariantId,
        mode: 'delta',
        amount: 5,
      });
      assert.equal(forbidden.status, 403);

      // Increment +5 (3 -> 8)
      const incRes = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/inventory/adjust', {
        variantId: limitedVariantId,
        mode: 'delta',
        amount: 5,
        reason: 'شارژ انبار تست',
      });
      assert.equal(incRes.status, 200);
      assert.equal((incRes.json.variant as { stock: number }).stock, 8);
      assert.equal((incRes.json.movement as { delta: number; stockAfter: number }).delta, 5);

      // Decrement -2 (8 -> 6)
      const decRes = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/inventory/adjust', {
        variantId: limitedVariantId,
        mode: 'delta',
        amount: -2,
        reason: 'اصلاح موجودی',
      });
      assert.equal(decRes.status, 200);
      assert.equal((decRes.json.variant as { stock: number }).stock, 6);

      // Reject negative stock
      const negRes = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/inventory/adjust', {
        variantId: limitedVariantId,
        mode: 'delta',
        amount: -99,
      });
      assert.equal(negRes.status, 400);

      // Set exact stock to 0 (اتمام موجودی)
      const zeroRes = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/inventory/adjust', {
        variantId: limitedVariantId,
        mode: 'set',
        amount: 0,
        reason: 'توقف فروش موقت',
      });
      assert.equal(zeroRes.status, 200);
      assert.equal((zeroRes.json.variant as { stock: number }).stock, 0);

      // Storefront inStock=true filter hides out-of-stock product, while full catalog shows stock=0
      const inStockCatalog = await apiReq(
        baseUrl,
        null,
        'GET',
        '/api/catalog/products?inStock=true&q=تست هم‌زمانی',
      );
      assert.equal(inStockCatalog.status, 200);
      const inStockItems = inStockCatalog.json.items as Array<{ id: string }>;
      assert.equal(inStockItems.some((p) => p.id === limitedProductId), false);

      // Cart rejects adding out-of-stock variant with 409
      const oosCart = await apiReq(
        baseUrl,
        null,
        'POST',
        '/api/cart/items',
        { productId: limitedProductId, variantId: limitedVariantId, quantity: 1 },
        { 'x-guest-id': 'guest_oos_check' },
      );
      assert.equal(oosCart.status, 409);

      // Restock to 4 and confirm catalog + movement ledger
      const restockRes = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/inventory/adjust', {
        variantId: limitedVariantId,
        mode: 'set',
        amount: 4,
        reason: 'شارژ مجدد',
      });
      assert.equal(restockRes.status, 200);
      assert.equal((restockRes.json.variant as { stock: number }).stock, 4);

      const overview = await apiReq(baseUrl, adminJar, 'GET', '/api/admin/overview');
      const movements = overview.json.inventoryMovements as Array<{ variantId: string; delta: number; reason: string }>;
      assert.ok(movements.some((m) => m.variantId === limitedVariantId && m.delta === 5));
      assert.ok(movements.some((m) => m.variantId === limitedVariantId && m.delta === -2));
      assert.ok(movements.some((m) => m.variantId === limitedVariantId && m.delta === -6));
    });

    // 15. Drizzle 0003 migration + built-in GLB assets & local Three.js decoder endpoints
    await record('Drizzle 0003 migration, built-in GLBs, and local Three.js decoders verify cleanly', async () => {
      const sql0003 = path.resolve(process.cwd(), 'drizzle/0003_silent_mentallo.sql');
      assert.equal(fs.existsSync(sql0003), true, '0003 migration SQL must exist');
      const sqlText = fs.readFileSync(sql0003, 'utf-8');
      for (const tbl of [
        'virtual_fitting_assets',
        'virtual_avatars',
        'virtual_garments',
        'garment_materials',
        'garment_variants',
        'garment_sizes',
        'virtual_fitting_settings',
      ]) {
        assert.match(sqlText, new RegExp(`CREATE TABLE "${tbl}"`));
      }

      const { validateGlbBuffer } = await import(
        '../server/modules/virtual-fitting/validators/assetValidators.ts'
      );
      const mannequinPath = path.resolve(
        process.cwd(),
        'storage/3d/mannequins/narin-female-mannequin-v1.glb',
      );
      const silkPath = path.resolve(process.cwd(), 'storage/3d/garments/silk-sleepwear-set.glb');
      assert.equal(fs.existsSync(mannequinPath), true);
      assert.equal(fs.existsSync(silkPath), true);

      const mInfo = validateGlbBuffer(fs.readFileSync(mannequinPath), 50 * 1024 * 1024);
      assert.equal(mInfo.glbVersion, 2);
      assert.ok(mInfo.meshCount >= 4);
      assert.ok(mInfo.triangleCount > 1000);
      assert.ok(mInfo.morphTargets.includes('Slim'));
      assert.ok(mInfo.morphTargets.includes('Curvy'));
      assert.ok(mInfo.morphTargets.includes('PlusSize'));

      const gInfo = validateGlbBuffer(fs.readFileSync(silkPath), 50 * 1024 * 1024);
      assert.equal(gInfo.glbVersion, 2);
      assert.ok(gInfo.meshCount >= 2);
      assert.ok(gInfo.morphTargets.includes('Curvy'));

      // Verify MannequinBody is a closed watertight 2-manifold and fitted garments have zero body penetration
      const parseBodyAndGarments = (buf: Buffer) => {
        const jsonLen = buf.readUInt32LE(12);
        const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as {
          meshes: Array<{ name: string; primitives: Array<{ attributes: { POSITION: number; NORMAL: number }; indices: number }> }>;
          accessors: Array<{ bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }>;
          bufferViews: Array<{ buffer: number; byteOffset?: number }>;
        };
        const binLen = buf.readUInt32LE(20 + jsonLen);
        const bin = buf.subarray(28 + jsonLen, 28 + jsonLen + binLen);
        const readAcc = (idx: number) => {
          const acc = gltf.accessors[idx];
          const bv = gltf.bufferViews[acc.bufferView];
          const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
          const comp = acc.type === 'VEC3' ? 3 : 1;
          if (acc.componentType === 5126) return new Float32Array(bin.buffer, bin.byteOffset + off, acc.count * comp);
          return new Uint32Array(bin.buffer, bin.byteOffset + off, acc.count * comp);
        };
        return gltf.meshes.map((m) => ({
          name: m.name,
          positions: readAcc(m.primitives[0].attributes.POSITION) as Float32Array,
          normals: readAcc(m.primitives[0].attributes.NORMAL) as Float32Array,
          indices: readAcc(m.primitives[0].indices) as Uint32Array,
        }));
      };

      const manMeshes = parseBodyAndGarments(fs.readFileSync(mannequinPath));
      const bodyMesh = manMeshes.find((m) => m.name === 'MannequinBody');
      assert.ok(bodyMesh);
      const halfEdges = new Map<string, number>();
      for (let i = 0; i < bodyMesh.indices.length; i += 3) {
        const tri = [bodyMesh.indices[i], bodyMesh.indices[i + 1], bodyMesh.indices[i + 2]];
        for (let k = 0; k < 3; k++) {
          const key = `${tri[k]}:${tri[(k + 1) % 3]}`;
          halfEdges.set(key, (halfEdges.get(key) || 0) + 1);
        }
      }
      let boundaryOrNonManifold = 0;
      for (const [key, count] of halfEdges.entries()) {
        const [a, b] = key.split(':');
        if (count !== 1 || halfEdges.get(`${b}:${a}`) !== 1) boundaryOrNonManifold++;
      }
      assert.equal(boundaryOrNonManifold, 0, 'MannequinBody must remain a watertight 2-manifold');

      const bodysuitPath = path.resolve(process.cwd(), 'storage/3d/garments/architectural-bodysuit-noir.glb');
      assert.equal(fs.existsSync(bodysuitPath), true);
      for (const garmentFile of [bodysuitPath, silkPath]) {
        const gMeshes = parseBodyAndGarments(fs.readFileSync(garmentFile));
        for (const gm of gMeshes) {
          for (let i = 0; i < gm.positions.length; i += 3) {
            const gx = gm.positions[i], gy = gm.positions[i + 1], gz = gm.positions[i + 2];
            let bestDist = Infinity;
            let signed = 0;
            for (let j = 0; j < bodyMesh.positions.length; j += 3) {
              const dx = gx - bodyMesh.positions[j];
              const dy = gy - bodyMesh.positions[j + 1];
              const dz = gz - bodyMesh.positions[j + 2];
              const d = dx * dx + dy * dy + dz * dz;
              if (d < bestDist) {
                bestDist = d;
                signed = dx * bodyMesh.normals[j] + dy * bodyMesh.normals[j + 1] + dz * bodyMesh.normals[j + 2];
              }
            }
            assert.ok(signed >= -0.0001, `${path.basename(garmentFile)}/${gm.name} penetrated body (${signed})`);
          }
        }
      }

      const assetResp = await fetch(`${baseUrl}/api/3d/assets/asset-mannequin-female-v1/file`);
      assert.equal(assetResp.status, 200);
      assert.equal(assetResp.headers.get('content-type'), 'model/gltf-binary');
      assert.equal(assetResp.headers.get('x-content-type-options'), 'nosniff');
      const assetBuf = Buffer.from(await assetResp.arrayBuffer());
      assert.equal(assetBuf.subarray(0, 4).toString('ascii'), 'glTF');

      const dracoResp = await fetch(`${baseUrl}/3d-decoders/draco/draco_wasm_wrapper.js`);
      assert.equal(dracoResp.status, 200);
      const basisResp = await fetch(`${baseUrl}/3d-decoders/basis/basis_transcoder.js`);
      assert.equal(basisResp.status, 200);
    });

    // 16. Storefront 3D product bundle, showroom bundle & clean non-3D fallback
    await record('Storefront 3D API serves published garments and falls back cleanly for non-3D items', async () => {
      const prod2Res = await apiReq(baseUrl, null, 'GET', '/api/3d/products/prod-2');
      assert.equal(prod2Res.status, 200);
      assert.equal(prod2Res.json.enabled, true);
      const garment = prod2Res.json.garment as {
        productId: string;
        preparationStatus: string;
        glbUrl: string;
        avatarUrl: string;
        variants: Array<{ colorName: string }>;
        sizes: Array<{ sizeLabel: string }>;
      };
      assert.ok(garment);
      assert.equal(garment.productId, 'prod-2');
      assert.equal(garment.preparationStatus, 'published');
      assert.ok(garment.glbUrl.includes('/api/3d/assets/'));
      assert.ok(garment.avatarUrl.includes('/api/3d/assets/'));
      assert.ok(garment.variants.length >= 2);
      assert.ok(garment.sizes.length >= 3);

      // prod-3 has no 3D model -> graceful null fallback
      const prod3Res = await apiReq(baseUrl, null, 'GET', '/api/3d/products/prod-3');
      assert.equal(prod3Res.status, 200);
      assert.equal(prod3Res.json.garment, null);

      const showroomRes = await apiReq(baseUrl, null, 'GET', '/api/3d/showroom');
      assert.equal(showroomRes.status, 200);
      const garments = showroomRes.json.garments as Array<{ productId: string }>;
      assert.ok(garments.some((g) => g.productId === 'prod-2'));
      assert.ok(garments.some((g) => g.productId === 'prod-1'));
      assert.ok(garments.some((g) => g.productId === 'prod-4'));
    });

    // 17. NARIN 3D STUDIO admin RBAC, GLB/texture binary validation & corrupted/traversal rejection
    let uploadedTestAssetId = '';
    await record('NARIN 3D STUDIO enforces admin RBAC, validates real GLBs/textures, and rejects invalid/corrupted uploads', async () => {
      const nonAdminOverview = await apiReq(baseUrl, customerJar, 'GET', '/api/admin/3d/overview');
      assert.equal(nonAdminOverview.status, 403);

      // Corrupted fake GLB must be rejected 400
      const badForm = new FormData();
      badForm.append('assetKind', 'garment_glb');
      badForm.append('file', new Blob([Buffer.from('not-a-valid-glb-file')], { type: 'model/gltf-binary' }), 'corrupt.glb');
      const badUpload = await fetch(`${baseUrl}/api/admin/3d/upload`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest', Cookie: adminJar.header() },
        body: badForm,
      });
      assert.equal(badUpload.status, 400);

      // Valid PNG uploaded as GLB must be rejected 400
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
      const wrongExtForm = new FormData();
      wrongExtForm.append('assetKind', 'garment_glb');
      wrongExtForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'fabric.png');
      const wrongExtUpload = await fetch(`${baseUrl}/api/admin/3d/upload`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest', Cookie: adminJar.header() },
        body: wrongExtForm,
      });
      assert.equal(wrongExtUpload.status, 400);

      // Valid GLB upload succeeds 201
      const validGlbBytes = fs.readFileSync(path.resolve(process.cwd(), 'storage/3d/garments/lace-bralette-madeline.glb'));
      const goodForm = new FormData();
      goodForm.append('assetKind', 'garment_glb');
      goodForm.append('file', new Blob([validGlbBytes], { type: 'model/gltf-binary' }), 'custom-garment.glb');
      const goodUpload = await fetch(`${baseUrl}/api/admin/3d/upload`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest', Cookie: adminJar.header() },
        body: goodForm,
      });
      assert.equal(goodUpload.status, 201);
      const uploadedJson = (await goodUpload.json()) as {
        asset: { id: string; assetKind: string; meshCount: number; url: string };
      };
      assert.ok(uploadedJson.asset.id);
      assert.ok(uploadedJson.asset.meshCount >= 1);
      uploadedTestAssetId = uploadedJson.asset.id;

      // Path traversal attempt on asset delivery returns 404 safely
      const travRes = await fetch(`${baseUrl}/api/3d/assets/..%2F..%2Fpackage.json/file`);
      assert.equal(travRes.status, 404);

      // Publishing a garment without glbAssetId fails 400
      const noGlbPublish = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/3d/garments', {
        productId: 'prod-3',
        avatarId: 'avatar-female-narin',
        glbAssetId: null,
        titleFa: 'بدون فایل',
        preparationStatus: 'published',
        is3dEnabled: true,
        positionX: 0,
        positionY: 0,
        positionZ: 0,
        rotationX: 0,
        rotationY: 0,
        rotationZ: 0,
        scaleX: 1,
        scaleY: 1,
        scaleZ: 1,
        fabricType: 'مودال',
        drapeNotes: '',
      });
      assert.equal(noGlbPublish.status, 400);
    });

    // 18. NARIN 3D STUDIO publish/update/in-use-guard/delete lifecycle
    await record('NARIN 3D STUDIO supports transform/material editing, publishing, asset protection, and deletion', async () => {
      const saved = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/3d/garments', {
        productId: 'prod-3',
        avatarId: 'avatar-female-narin',
        glbAssetId: uploadedTestAssetId,
        titleFa: 'ست مودال سه‌بعدی تست',
        preparationStatus: 'published',
        is3dEnabled: true,
        positionX: 0.01,
        positionY: 0.02,
        positionZ: 0,
        rotationX: 0,
        rotationY: 15,
        rotationZ: 0,
        scaleX: 1.02,
        scaleY: 1,
        scaleZ: 1.02,
        fabricType: 'مودال اتریشی',
        drapeNotes: 'تنظیم‌شده در استودیو',
        material: {
          nameFa: 'مودال تست',
          fabricPreset: 'modal',
          baseColorHex: '#3A3634',
          roughness: 0.55,
          metalness: 0,
          sheen: 0.45,
          sheenRoughness: 0.6,
          opacity: 1,
          albedoAssetId: null,
          normalAssetId: null,
          roughnessAssetId: null,
          aoAssetId: null,
        },
        variants: [
          {
            productVariantId: 'var-3-1',
            colorName: 'ذغالی',
            colorHex: '#3A3634',
            isDefault: true,
            isActive: true,
          },
        ],
        sizes: [
          {
            sizeLabel: 'M',
            bodyType: 'regular',
            scaleX: 1,
            scaleY: 1,
            scaleZ: 1,
            offsetX: 0,
            offsetY: 0,
            offsetZ: 0,
            fitNotesFa: 'فیت استاندارد تست',
          },
        ],
      });
      assert.equal(saved.status, 200);
      const savedGarment = saved.json.garment as { id: string; glbAssetId: string; rotationY: number };
      assert.equal(savedGarment.glbAssetId, uploadedTestAssetId);
      assert.equal(savedGarment.rotationY, 15);

      // Now prod-3 appears on storefront 3D endpoint
      const pubProd3 = await apiReq(baseUrl, null, 'GET', '/api/3d/products/prod-3');
      assert.equal(pubProd3.status, 200);
      assert.ok(pubProd3.json.garment);

      // Deleting referenced asset returns 409 conflict
      const delInUse = await apiReq(baseUrl, adminJar, 'DELETE', `/api/admin/3d/assets/${uploadedTestAssetId}`);
      assert.equal(delInUse.status, 409);

      // Delete garment association then delete asset cleanly
      const delGarment = await apiReq(baseUrl, adminJar, 'DELETE', `/api/admin/3d/garments/${savedGarment.id}`);
      assert.equal(delGarment.status, 200);
      const delAsset = await apiReq(baseUrl, adminJar, 'DELETE', `/api/admin/3d/assets/${uploadedTestAssetId}`);
      assert.equal(delAsset.status, 200);

      // Storefront reverts to null fallback cleanly
      const afterDel = await apiReq(baseUrl, null, 'GET', '/api/3d/products/prod-3');
      assert.equal(afterDel.json.garment, null);
    });

    // 19. Verify zero external AI dependencies in runtime 3D fitting pipeline
    await record('Verify runtime server and frontend contain zero external AI try-on calls', async () => {
      const serverCode = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
      const apiClientCode = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/api.ts'), 'utf-8');
      assert.equal(serverCode.includes('@google/genai'), false);
      assert.equal(serverCode.includes('/api/tryon/mannequin'), false);
      assert.equal(apiClientCode.includes('/api/tryon/mannequin'), false);
      assert.equal(fs.existsSync(path.resolve(process.cwd(), 'server/services/tryon.ts')), false);
    });

    // 20. Verify seed foreign-key integrity and installer SQL/env hygiene
    await record('Seed dataset has zero broken foreign keys and installer avoids -c psql variable bugs', async () => {
      const { createInitialSeed } = await import('../server/db/seed.ts');
      const seed = createInitialSeed();
      const vfAssets = seed.virtualFittingAssets || [];
      const vfAvatars = seed.virtualAvatars || [];
      const vfGarments = seed.virtualGarments || [];
      const vfVariants = seed.garmentVariants || [];
      const vfMaterials = seed.garmentMaterials || [];
      const vfSizes = seed.garmentSizes || [];

      assert.ok(vfAssets.length >= 4, 'Expected built-in 3D assets in initial seed');
      assert.ok(vfAvatars.length >= 1, 'Expected built-in 3D avatar in initial seed');

      const userIds = new Set(seed.users.map((u) => u.id));
      const assetIds = new Set(vfAssets.map((a) => a.id));
      const avatarIds = new Set(vfAvatars.map((a) => a.id));
      const productIds = new Set(seed.products.map((p) => p.id));
      const variantIds = new Set(seed.products.flatMap((p) => p.variants.map((v) => v.id)));

      for (const asset of vfAssets) {
        if (asset.storageKey.startsWith('builtin/')) {
          assert.equal(asset.uploadedById, null, `Built-in asset ${asset.id} must have uploadedById=null`);
        }
        if (asset.uploadedById !== null) {
          assert.equal(userIds.has(asset.uploadedById), true, `Missing uploader FK for ${asset.id}`);
        }
      }
      for (const av of vfAvatars) {
        assert.ok(av.baseAssetId !== null, `Avatar ${av.id} must reference a base asset`);
        assert.equal(assetIds.has(av.baseAssetId), true, `Missing baseAssetId for avatar ${av.id}`);
      }
      const garmentIds = new Set(vfGarments.map((g) => g.id));
      for (const g of vfGarments) {
        assert.equal(productIds.has(g.productId), true, `Missing productId for garment ${g.id}`);
        assert.equal(avatarIds.has(g.avatarId), true, `Missing avatarId for garment ${g.id}`);
        if (g.glbAssetId) assert.equal(assetIds.has(g.glbAssetId), true);
      }
      for (const gv of vfVariants) {
        assert.equal(garmentIds.has(gv.garmentId), true, `Missing garmentId for variant ${gv.id}`);
        if (gv.productVariantId) {
          assert.equal(variantIds.has(gv.productVariantId), true, `Missing variantId ${gv.productVariantId}`);
        }
      }
      for (const gm of vfMaterials) {
        assert.equal(garmentIds.has(gm.garmentId), true, `Missing garmentId for material ${gm.id}`);
      }
      for (const gs of vfSizes) {
        assert.equal(garmentIds.has(gs.garmentId), true, `Missing garmentId for size ${gs.id}`);
      }

      const installScript = fs.readFileSync(path.resolve(process.cwd(), 'install.sh'), 'utf-8');
      assert.equal(/-tAc[^#\n]*:'[A-Za-z_]/.test(installScript), false, 'install.sh must not pass psql :var inside -c');
      assert.match(installScript, /psql[\s\S]*<<'EOSQL'[\s\S]*:'db_user'/);
      assert.match(installScript, /psql[\s\S]*<<'EOSQL'[\s\S]*:'db_name'/);
      const envTemplateMatch = installScript.match(/cat > "\$\{env_file\}\.tmp" <<EOF[\s\S]*?\nEOF/);
      assert.ok(envTemplateMatch, 'install.sh .env heredoc must exist');
      assert.equal(/^NODE_ENV=production/m.test(envTemplateMatch[0]), false, '.env template must not set NODE_ENV=production');
    });

    // 21. Production deployment regression checks (symlink startup, dynamic vite import, systemd unit, lockfile)
    await record('Deployment invariants: dynamic vite import, systemd [Unit] limits, PG :true check, package-lock.json', async () => {
      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf-8');
      assert.equal(/^import\s+.*from\s+['"]vite['"]/m.test(serverSrc), false, 'server.ts must not statically import vite at top level');
      assert.match(serverSrc, /await import\('vite'\)/, 'server.ts must dynamically import vite in dev mode only');
      assert.match(serverSrc, /realpathSync/, 'server.ts entry check must resolve symlinks with realpathSync');
      assert.match(serverSrc, /process\.on\('SIGTERM'/, 'server.ts must handle SIGTERM gracefully');

      for (const rel of ['server/db/migrate.ts', 'server/db/seed-pg.ts', 'scripts/generate-3d-assets.ts']) {
        const src = fs.readFileSync(path.resolve(process.cwd(), rel), 'utf-8');
        assert.match(src, /realpathSync/, `${rel} entry check must resolve symlinks with realpathSync`);
      }

      const installScript = fs.readFileSync(path.resolve(process.cwd(), 'install.sh'), 'utf-8');
      assert.equal(installScript.includes('${DB_NAME}:${DB_USER}:t"'), false, 'install.sh must not compare PG boolean text to :t');
      assert.match(installScript, /\$\{DB_NAME\}:\$\{DB_USER\}:true/, 'install.sh must verify :true');
      assert.match(installScript, /npm ci --include=dev/, 'install.sh must run reproducible npm ci --include=dev');
      assert.match(installScript, /Rolling back active symlink/, 'install.sh must roll back current symlink on health failure');

      const unitMatch = installScript.match(/\[Unit\]([\s\S]*?)\[Service\]([\s\S]*?)\[Install\]/);
      assert.ok(unitMatch, 'install.sh systemd unit template must contain [Unit], [Service], and [Install]');
      assert.match(unitMatch[1], /StartLimitIntervalSec=/, 'StartLimitIntervalSec must be in [Unit]');
      assert.match(unitMatch[1], /StartLimitBurst=/, 'StartLimitBurst must be in [Unit]');
      assert.equal(/StartLimitIntervalSec=|StartLimitBurst=/.test(unitMatch[2]), false, 'StartLimit* must not be in [Service]');

      const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      assert.ok(pkg.dependencies?.tsx, 'tsx must be in runtime dependencies');
      assert.equal(pkg.devDependencies?.esbuild, undefined, 'unused root esbuild must not conflict with vite peerOptional');
      assert.equal(fs.existsSync(path.resolve(process.cwd(), 'package-lock.json')), true, 'package-lock.json must be committed');
      const lock = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package-lock.json'), 'utf-8')) as {
        packages?: Record<string, { version?: string }>;
      };
      assert.ok(lock.packages?.['node_modules/vite']?.version, 'package-lock.json must lock vite');
      assert.ok(lock.packages?.['node_modules/rolldown']?.version, 'package-lock.json must lock rolldown');
      assert.ok(lock.packages?.['node_modules/tsx']?.version, 'package-lock.json must lock tsx');
    });

    console.log('\n--- TEST SUMMARY (PREVIEW SUITE + PG CHECKS) ---');
    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    const skipped = results.filter((r) => r.status === 'SKIPPED').length;
    console.log(`Passed: ${passed}, Failed: ${failed}, Skipped: ${skipped}`);
    if (!pgConfigured || !pgHealth.connected) {
      console.log('PostgreSQL Live Suite (npm run test:pg): NOT RUN — External PostgreSQL 16 runtime not available in this container.');
    }

    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closePool();
    if (fs.existsSync(tempStorePath)) {
      fs.unlinkSync(tempStorePath);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
