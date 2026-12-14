import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { checkPostgresHealth, closePool, getDb, isPostgresConfigured } from '../server/db/pool.ts';
import * as schema from '../server/db/schema.ts';
import { createInitialSeed } from '../server/db/seed.ts';
import { createTimestampedStoreBackup, importDatasetToPostgres } from '../server/db/seed-pg.ts';
import type { DatabaseSchema } from '../src/types/ecommerce.ts';
import { createApp } from '../server.ts';

dotenv.config();

interface PgTestResult {
  name: string;
  status: 'PASS' | 'FAIL';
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
      const eqIdx = first.indexOf('=');
      if (eqIdx > 0) {
        const k = first.slice(0, eqIdx).trim();
        const v = first.slice(eqIdx + 1).trim();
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

  setRaw(name: string, value: string) {
    this.cookies.set(name, value);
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

async function startHttpServer() {
  const { app, usePostgres } = await createApp();
  assert.equal(usePostgres, true, 'Server must start in PostgreSQL mode for live PG integration tests');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    server,
    baseUrl: `http://127.0.0.1:${addr.port}`,
  };
}

async function main() {
  if (!process.env.SESSION_SECRET) {
    process.env.SESSION_SECRET = 'narin-pg-integration-test-session-secret-2026';
  }
  process.env.ALLOW_LEGACY_JSON_PREVIEW = 'false';

  if (!isPostgresConfigured()) {
    console.error('ABORT: DATABASE_URL or PGHOST is not configured. Live PostgreSQL integration suite requires PostgreSQL 16.');
    process.exit(1);
  }
  const health = await checkPostgresHealth();
  if (!health.connected) {
    console.error(`ABORT: PostgreSQL is unreachable: ${health.error}`);
    process.exit(1);
  }

  const results: PgTestResult[] = [];
  const record = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      results.push({ name, status: 'PASS' });
      console.log(`PASS [PG] ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      results.push({ name, status: 'FAIL', detail: msg });
      console.error(`FAIL [PG] ${name}: ${msg}`);
    }
  };

  let activeServer: http.Server | null = null;

  try {
    const db = getDb();

    await record('1. Drizzle migrations apply cleanly to PostgreSQL 16', async () => {
      await migrate(db, { migrationsFolder: path.resolve(process.cwd(), 'drizzle') });
    });

    await record('2. Safe JSON backup + idempotent import + count/financial/FK verification', async () => {
      const jsonPath = path.resolve(process.cwd(), 'data', 'store.json');
      const hasJson = fs.existsSync(jsonPath);
      const backupPath = hasJson ? createTimestampedStoreBackup(jsonPath) : null;
      const dataset: DatabaseSchema = hasJson
        ? (JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as DatabaseSchema)
        : createInitialSeed();

      const report1 = await importDatasetToPostgres(dataset, hasJson ? 'data/store.json' : 'initial_seed', backupPath);
      assert.equal(report1.countsMatched, true, 'Post-import counts must match source');
      assert.equal(report1.financialAggregatesMatched, true, 'Order & payment Toman totals must match source');
      assert.equal(report1.foreignKeyIntegrityPassed, true, 'Zero FK orphans allowed');
      assert.ok(report1.migratedCounts.virtualFittingAssets >= 4, 'Built-in 3D assets must be seeded');
      assert.ok(report1.migratedCounts.virtualAvatars >= 1, 'Built-in 3D avatar must be seeded');

      const [mannequinRow] = await db
        .select()
        .from(schema.virtualFittingAssets)
        .where(eq(schema.virtualFittingAssets.id, 'asset-mannequin-female-v1'));
      assert.ok(mannequinRow, 'asset-mannequin-female-v1 must exist in virtual_fitting_assets');
      assert.equal(mannequinRow.uploadedById, null, 'Built-in system asset must use NULL uploaded_by_id');

      // Run import a second time to verify idempotency (no duplicates or errors)
      const report2 = await importDatasetToPostgres(dataset, hasJson ? 'data/store.json' : 'initial_seed', null);
      assert.deepEqual(report2.migratedCounts, report1.migratedCounts, 'Re-running import must not duplicate rows');
      assert.equal(report2.migratedOrderTotalToman, report1.migratedOrderTotalToman);

      if (backupPath && fs.existsSync(backupPath)) {
        fs.unlinkSync(backupPath);
      }
    });

    let srv = await startHttpServer();
    activeServer = srv.server;
    let baseUrl = srv.baseUrl;

    await record('3. GET /api/health confirms postgresql_drizzle mode', async () => {
      const res = await apiReq(baseUrl, null, 'GET', '/api/health');
      assert.equal(res.status, 200);
      assert.equal(res.json.mode, 'postgresql_drizzle');
      assert.equal(res.json.postgresConnected, true);
    });

    const adminJar = new CookieJar();
    let testProdId = '';
    let testVariantId = '';
    let unpublishedProdId = '';
    let unpublishedVariantId = '';

    await record('4. Admin bootstrap, product/variant creation & unpublished item setup in PostgreSQL', async () => {
      const boot = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/bootstrap', {
        fullName: 'مدیر تست PG',
        mobile: '09120000099',
        password: 'PgAdminPass!2026',
      });
      if (boot.status !== 201) {
        const login = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/login', { password: 'PgAdminPass!2026' });
        assert.equal(login.status, 200);
      }

      const p1 = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/products', {
        titleFa: 'ست ابریشمی تست PG',
        categoryId: 'cat-bras',
        brandId: 'brand-narin',
        basePriceToman: 1450000,
        variants: [
          {
            id: `var-pg-${Date.now()}-1`,
            productId: '',
            sku: `PG-SKU-${Date.now()}-1`,
            barcode: '6260000011',
            size: '75B',
            colorName: 'عاجی',
            colorHex: '#FAF7F2',
            stock: 3,
          },
        ],
      });
      assert.equal(p1.status, 201);
      const created1 = p1.json.product as { id: string; variants: Array<{ id: string }> };
      testProdId = created1.id;
      testVariantId = created1.variants[0].id;

      const p2 = await apiReq(baseUrl, adminJar, 'POST', '/api/admin/products', {
        titleFa: 'محصول ناموجود تست PG',
        categoryId: 'cat-bras',
        brandId: 'brand-narin',
        basePriceToman: 900000,
        isPublished: false,
        variants: [
          {
            id: `var-pg-${Date.now()}-2`,
            productId: '',
            sku: `PG-SKU-${Date.now()}-2`,
            barcode: '6260000012',
            size: '80C',
            colorName: 'مشکی',
            colorHex: '#292524',
            stock: 5,
          },
        ],
      });
      assert.equal(p2.status, 201);
      const created2 = p2.json.product as { id: string; variants: Array<{ id: string }> };
      unpublishedProdId = created2.id;
      unpublishedVariantId = created2.variants[0].id;
    });

    const user1Jar = new CookieJar();
    const user1Mobile = `0912${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    await record('5. PostgreSQL registration merges guest cart, caps stock, and ignores unpublished items', async () => {
      const gId = `pg_reg_${Date.now()}`;
      const gHdr = { 'x-guest-id': gId };

      const add1 = await apiReq(baseUrl, null, 'POST', '/api/cart/items', {
        productId: testProdId,
        variantId: testVariantId,
        quantity: 2,
      }, gHdr);
      assert.equal(add1.status, 200);

      // Seed an unavailable/unpublished cart item directly in guest cart to prove safe skip during merge
      await db.insert(schema.cartItems).values({
        id: `ci-unpub-${Date.now()}`,
        cartId: `guest:${gId}`,
        productId: unpublishedProdId,
        variantId: unpublishedVariantId,
        quantity: 1,
      });

      const reg = await apiReq(baseUrl, user1Jar, 'POST', '/api/auth/register', {
        fullName: 'زهرا پی‌جی',
        mobile: user1Mobile,
        password: 'PgUserPass123',
      }, gHdr);
      assert.equal(reg.status, 201);

      const cartRes = await apiReq(baseUrl, user1Jar, 'GET', '/api/cart');
      const items = (cartRes.json.cart as { items: Array<{ variantId: string; quantity: number }> }).items;
      assert.equal(items.length, 1);
      assert.equal(items[0].variantId, testVariantId);
      assert.equal(items[0].quantity, 2);

      // Guest cart must be deleted/consumed in PostgreSQL
      const leftover = await db.select().from(schema.carts).where(eq(schema.carts.id, `guest:${gId}`));
      assert.equal(leftover.length, 0, 'Guest cart must be consumed after merge');
    });

    await record('6. PostgreSQL password login merges identical variants capped at stock and prevents duplicate merge on retry', async () => {
      const gId = `pg_login_${Date.now()}`;
      const gHdr = { 'x-guest-id': gId };

      // Guest adds 2 more of testVariantId (user1 already has 2; stock is 3 -> merged qty must cap at 3!)
      const addRes = await apiReq(baseUrl, null, 'POST', '/api/cart/items', {
        productId: testProdId,
        variantId: testVariantId,
        quantity: 2,
      }, gHdr);
      assert.equal(addRes.status, 200);

      const login1 = await apiReq(baseUrl, user1Jar, 'POST', '/api/auth/login', {
        identifier: user1Mobile,
        password: 'PgUserPass123',
      }, gHdr);
      assert.equal(login1.status, 200);

      // Retry login with same guest header -> must NOT duplicate or change quantity
      const login2 = await apiReq(baseUrl, user1Jar, 'POST', '/api/auth/login', {
        identifier: user1Mobile,
        password: 'PgUserPass123',
      }, gHdr);
      assert.equal(login2.status, 200);

      const cartRes = await apiReq(baseUrl, user1Jar, 'GET', '/api/cart');
      const items = (cartRes.json.cart as { items: Array<{ variantId: string; quantity: number }> }).items;
      assert.equal(items.length, 1);
      assert.equal(items[0].quantity, 3, 'Merged variant quantity must be capped at available stock (3)');
    });

    const user2Jar = new CookieJar();
    const user2Mobile = `0912${String(Math.floor(1000000 + Math.random() * 8999999))}`;
    await record('7. PostgreSQL OTP verification merges guest cart & blocks cross-account cart merge', async () => {
      const gId = `pg_otp_${Date.now()}`;
      const gHdr = { 'x-guest-id': gId };

      await apiReq(baseUrl, null, 'POST', '/api/cart/items', {
        productId: testProdId,
        variantId: testVariantId,
        quantity: 2,
      }, gHdr);

      const otpReq = await apiReq(baseUrl, null, 'POST', '/api/auth/otp/request', { mobile: user2Mobile });
      assert.equal(otpReq.status, 200);

      const otpVerify = await apiReq(baseUrl, user2Jar, 'POST', '/api/auth/otp/verify', {
        mobile: user2Mobile,
        code: String(otpReq.json.sandboxCode),
        fullName: 'سارا پی‌جی',
      }, gHdr);
      assert.equal(otpVerify.status, 200);

      const cartRes = await apiReq(baseUrl, user2Jar, 'GET', '/api/cart');
      const items = (cartRes.json.cart as { items: Array<{ variantId: string; quantity: number }> }).items;
      assert.equal(items.length, 1);
      assert.equal(items[0].quantity, 2);

      // Cross-account cart access check: user2 passing user1's user ID as guest header cannot touch user1 cart
      const user1Session = await apiReq(baseUrl, user1Jar, 'GET', '/api/auth/session');
      const user1Id = (user1Session.json.user as { id: string }).id;
      const loginBypassAttempt = await apiReq(baseUrl, user2Jar, 'POST', '/api/auth/otp/request', { mobile: user2Mobile });
      assert.equal(loginBypassAttempt.status, 200);
      const otpBypass = await apiReq(baseUrl, user2Jar, 'POST', '/api/auth/otp/verify', {
        mobile: user2Mobile,
        code: String(loginBypassAttempt.json.sandboxCode),
      }, { 'x-guest-id': `user:${user1Id}` });
      assert.equal(otpBypass.status, 200);

      const user1CartCheck = await apiReq(baseUrl, user1Jar, 'GET', '/api/cart');
      assert.equal((user1CartCheck.json.cart as { totalCount: number }).totalCount, 3, 'User1 cart must remain untouched');
    });

    let winningOrderId = '';
    await record('8. PostgreSQL concurrent checkout FOR UPDATE prevents overselling (stock=3, requests 3+2 -> 1 wins 201, 1 fails 409)', async () => {
      const bodyFor = (name: string, mobile: string) => ({
        customerName: name,
        customerMobile: mobile,
        shippingAddress: {
          title: 'منزل',
          recipientName: name,
          mobile,
          province: 'تهران',
          city: 'تهران',
          streetAddress: 'بلوار اندرزگو',
          postalCode: '1938811111',
        },
        shippingMethodId: 'ship-tehran',
        paymentMethod: 'cod',
        discreetPackaging: true,
        neutralSenderLabel: true,
        giftNote: '',
      });

      const [r1, r2] = await Promise.all([
        apiReq(baseUrl, user1Jar, 'POST', '/api/checkout', bodyFor('زهرا پی‌جی', user1Mobile)),
        apiReq(baseUrl, user2Jar, 'POST', '/api/checkout', bodyFor('سارا پی‌جی', user2Mobile)),
      ]);
      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409]);

      const winner = r1.status === 201 ? r1 : r2;
      winningOrderId = (winner.json.order as { id: string }).id;

      // Verify remaining stock in PostgreSQL is >= 0 and inventory movement recorded
      const [variantRow] = await db.select().from(schema.productVariants).where(eq(schema.productVariants.id, testVariantId));
      assert.ok(variantRow.stock === 0 || variantRow.stock === 1);
      const movements = await db.select().from(schema.inventoryMovements).where(eq(schema.inventoryMovements.referenceId, winningOrderId));
      assert.equal(movements.length, 1);
    });

    await record('9. Customer order isolation, order state transitions & Zarinpal callback idempotency in PG', async () => {
      const [ordRow] = await db.select().from(schema.orders).where(eq(schema.orders.id, winningOrderId));
      const acc1 = await apiReq(baseUrl, user1Jar, 'GET', '/api/account/me');
      const acc2 = await apiReq(baseUrl, user2Jar, 'GET', '/api/account/me');
      const u1Orders = (acc1.json.orders as Array<{ id: string }>).map((o) => o.id);
      const u2Orders = (acc2.json.orders as Array<{ id: string }>).map((o) => o.id);
      assert.equal(u1Orders.includes(winningOrderId) && u2Orders.includes(winningOrderId), false, 'Orders must be isolated per customer');
      assert.ok(ordRow.userId);

      // Invalid status transition blocked; valid allowed
      const badTrans = await apiReq(baseUrl, adminJar, 'PATCH', `/api/admin/orders/${winningOrderId}`, { status: 'delivered' });
      assert.equal(badTrans.status, 400);
      const okTrans = await apiReq(baseUrl, adminJar, 'PATCH', `/api/admin/orders/${winningOrderId}`, {
        status: 'preparing_shipment',
        trackingCode: 'PG-TRK-77',
      });
      assert.equal(okTrans.status, 200);

      // Zarinpal callback idempotency in PostgreSQL
      const [beforeVar] = await db.select().from(schema.productVariants).where(eq(schema.productVariants.id, testVariantId));
      const cbOrderId = `ord-pg-cb-${Date.now()}`;
      const cbAuth = `A00000000000000000000000000999999999`;
      await db.insert(schema.orders).values({
        id: cbOrderId,
        orderNumber: `NRN-1405-PG${Math.floor(100 + Math.random() * 899)}`,
        userId: ordRow.userId,
        customerName: 'تست پی‌جی',
        customerMobile: user1Mobile,
        customerEmail: '',
        shippingAddress: ordRow.shippingAddress,
        shippingMethodId: 'ship-tehran',
        shippingMethodTitle: 'پیک ویژه',
        carrierName: 'نارین',
        shippingCostToman: 0,
        discreetPackaging: true,
        neutralSenderLabel: true,
        giftNote: '',
        subtotalToman: 1450000,
        discountToman: 0,
        couponCode: null,
        totalToman: 1450000,
        paymentMethod: 'zarinpal',
        paymentStatus: 'initiated',
        status: 'pending_payment',
        trackingCode: null,
      });
      await db.insert(schema.orderItems).values({
        id: `oi-pg-cb-${Date.now()}`,
        orderId: cbOrderId,
        productId: testProdId,
        variantId: testVariantId,
        sku: beforeVar.sku,
        titleFa: 'ست ابریشمی تست PG',
        imageUrl: '',
        size: beforeVar.size,
        colorName: beforeVar.colorName,
        quantity: 1,
        unitPriceToman: 1450000,
        lineTotalToman: 1450000,
      });
      await db.insert(schema.paymentTransactions).values({
        id: `pay-pg-cb-${Date.now()}`,
        orderId: cbOrderId,
        orderNumber: 'NRN-1405-PGCB',
        provider: 'zarinpal',
        authority: cbAuth,
        refId: null,
        amountToman: 1450000,
        status: 'initiated',
        mode: 'live',
        gatewayMessage: 'در انتظار پرداخت',
      });

      const cb1 = await apiReq(baseUrl, null, 'GET', `/api/payments/callback/zarinpal?orderId=${cbOrderId}&Authority=${cbAuth}&Status=NOK`);
      const cb2 = await apiReq(baseUrl, null, 'GET', `/api/payments/callback/zarinpal?orderId=${cbOrderId}&Authority=${cbAuth}&Status=NOK`);
      assert.equal(cb1.status, 302);
      assert.equal(cb2.status, 302);

      const [afterVar] = await db.select().from(schema.productVariants).where(eq(schema.productVariants.id, testVariantId));
      assert.equal(afterVar.stock, beforeVar.stock + 1, 'PostgreSQL stock must be restored once only');
      await db.execute(sql`DELETE FROM orders WHERE id = ${cbOrderId}`);
    });

    await record('10. Restart application and verify PostgreSQL session, order & inventory persistence', async () => {
      await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
      activeServer = null;

      srv = await startHttpServer();
      activeServer = srv.server;
      baseUrl = srv.baseUrl;

      const sessionAfterRestart = await apiReq(baseUrl, user1Jar, 'GET', '/api/auth/session');
      assert.equal((sessionAfterRestart.json.user as { mobile: string }).mobile, user1Mobile, 'PostgreSQL session must persist across restart');

      const adminAfterRestart = await apiReq(baseUrl, adminJar, 'GET', '/api/admin/overview');
      assert.equal(adminAfterRestart.status, 200);
      const orders = adminAfterRestart.json.orders as Array<{ id: string; status: string }>;
      assert.equal(orders.find((o) => o.id === winningOrderId)?.status, 'preparing_shipment');
    });

    await record('11. Session logout revokes PostgreSQL session token', async () => {
      const tok = user1Jar.get('narin_session')!;
      const logoutRes = await apiReq(baseUrl, user1Jar, 'POST', '/api/auth/logout');
      assert.equal(logoutRes.status, 200);

      const staleJar = new CookieJar();
      staleJar.setRaw('narin_session', tok);
      const check = await apiReq(baseUrl, staleJar, 'GET', '/api/auth/session');
      assert.equal(check.json.user, null, 'Revoked PostgreSQL session must be rejected');
    });

    // Clean up synthetic test records from PostgreSQL
    await db.execute(sql`DELETE FROM orders WHERE id = ${winningOrderId}`);
    await db.execute(sql`DELETE FROM products WHERE id IN (${testProdId}, ${unpublishedProdId})`);
    await db.execute(sql`DELETE FROM users WHERE mobile IN (${user1Mobile}, ${user2Mobile})`);

    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.filter((r) => r.status === 'FAIL').length;
    console.log(`\n--- POSTGRESQL INTEGRATION SUMMARY ---\nPassed: ${passed}, Failed: ${failed}`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    if (activeServer) {
      await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
    }
    await closePool();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
