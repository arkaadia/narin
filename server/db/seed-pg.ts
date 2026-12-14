import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { count, sql } from 'drizzle-orm';
import type { DatabaseSchema } from '../../src/types/ecommerce.ts';
import { closePool, getDb, isPostgresConfigured } from './pool.ts';
import * as schema from './schema.ts';
import { createInitialSeed } from './seed.ts';
import { buildInitialVirtualFittingSeed } from '../modules/virtual-fitting/services/virtualFittingService.ts';

dotenv.config();

export interface MigrationVerificationReport {
  source: 'data/store.json' | 'initial_seed';
  backupPath: string | null;
  expectedCounts: Record<string, number>;
  migratedCounts: Record<string, number>;
  countsMatched: boolean;
  expectedOrderTotalToman: number;
  migratedOrderTotalToman: number;
  expectedOrderSubtotalToman: number;
  migratedOrderSubtotalToman: number;
  expectedPaymentTotalToman: number;
  migratedPaymentTotalToman: number;
  financialAggregatesMatched: boolean;
  foreignKeyIntegrityPassed: boolean;
  orphanChecks: Record<string, number>;
  skippedDetails: string[];
}

export function createTimestampedStoreBackup(jsonPath: string): string {
  if (!fs.existsSync(jsonPath)) {
    throw new Error(`Source JSON store does not exist: ${jsonPath}`);
  }
  const backupDir = path.resolve(path.dirname(jsonPath), 'backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDir, `store-${stamp}.json`);
  fs.copyFileSync(jsonPath, backupPath);
  return backupPath;
}

export async function importDatasetToPostgres(
  dataset: DatabaseSchema,
  source: 'data/store.json' | 'initial_seed',
  backupPath: string | null = null,
): Promise<MigrationVerificationReport> {
  if (!isPostgresConfigured()) {
    throw new Error('DATABASE_URL or PGHOST must be configured to migrate data into PostgreSQL.');
  }
  const db = getDb();
  const skippedDetails: string[] = [];

  await db.transaction(async (tx) => {
    for (const u of dataset.users) {
      await tx
        .insert(schema.users)
        .values({
          id: u.id,
          mobile: u.mobile,
          email: u.email,
          fullName: u.fullName,
          role: u.role,
          passwordHash: u.passwordHash,
          createdAt: new Date(u.createdAt),
        })
        .onConflictDoNothing();

      if (u.role === 'customer') {
        await tx
          .insert(schema.customerProfiles)
          .values({ userId: u.id, newsletterOptIn: false })
          .onConflictDoNothing();
      }
    }

    for (const a of dataset.addresses) {
      await tx
        .insert(schema.addresses)
        .values({
          id: a.id,
          userId: a.userId,
          title: a.title,
          recipientName: a.recipientName,
          mobile: a.mobile,
          province: a.province,
          city: a.city,
          streetAddress: a.streetAddress,
          postalCode: a.postalCode,
          isDefault: a.isDefault,
        })
        .onConflictDoNothing();
    }

    for (const c of dataset.categories) {
      await tx
        .insert(schema.categories)
        .values({
          id: c.id,
          slug: c.slug,
          nameFa: c.nameFa,
          nameEn: c.nameEn,
          description: c.description,
          parentId: c.parentId,
          sortOrder: c.sortOrder,
          imageUrl: c.imageUrl,
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.seoMetadata)
        .values({
          id: `seo-cat-${c.id}`,
          entityType: 'category',
          entityId: c.id,
          title: c.seo.title,
          description: c.seo.description,
          canonicalSlug: c.seo.canonicalSlug,
          keywords: c.seo.keywords,
        })
        .onConflictDoNothing();
    }

    for (const b of dataset.brands) {
      await tx
        .insert(schema.brands)
        .values({
          id: b.id,
          slug: b.slug,
          nameFa: b.nameFa,
          nameEn: b.nameEn,
          country: b.country,
          description: b.description,
        })
        .onConflictDoNothing();
    }

    for (const p of dataset.products) {
      await tx
        .insert(schema.products)
        .values({
          id: p.id,
          slug: p.slug,
          titleFa: p.titleFa,
          titleEn: p.titleEn,
          sku: p.sku,
          brandId: p.brandId,
          categoryId: p.categoryId,
          shortSubtitle: p.shortSubtitle,
          description: p.description,
          materialInfo: p.materialInfo,
          careInstructions: p.careInstructions,
          basePriceToman: Math.round(p.basePriceToman),
          discountPriceToman: p.discountPriceToman ? Math.round(p.discountPriceToman) : null,
          discountEndsAt: p.discountEndsAt ? new Date(p.discountEndsAt) : null,
          isFeatured: p.isFeatured,
          isBestSeller: p.isBestSeller,
          isNewArrival: p.isNewArrival,
          isPublished: p.isPublished,
          badgeText: p.badgeText,
          sizeGuide: p.sizeGuide,
          ratingAvg: String(p.ratingAvg),
          reviewCount: p.reviewCount,
          createdAt: new Date(p.createdAt),
        })
        .onConflictDoNothing();

      for (let i = 0; i < p.images.length; i++) {
        await tx
          .insert(schema.productImages)
          .values({
            id: `img-${p.id}-${i + 1}`,
            productId: p.id,
            url: p.images[i],
            altText: p.titleFa,
            sortOrder: i,
            isPrimary: i === 0,
          })
          .onConflictDoNothing();
      }

      for (const v of p.variants) {
        await tx
          .insert(schema.productVariants)
          .values({
            id: v.id,
            productId: p.id,
            sku: v.sku,
            barcode: v.barcode,
            size: v.size,
            colorName: v.colorName,
            colorHex: v.colorHex,
            stock: v.stock,
            priceOverrideToman: v.priceOverrideToman ? Math.round(v.priceOverrideToman) : null,
          })
          .onConflictDoNothing();

        await tx
          .insert(schema.inventoryMovements)
          .values({
            id: `mov-init-${v.id}`,
            variantId: v.id,
            productId: p.id,
            delta: v.stock,
            stockAfter: v.stock,
            reason: 'INITIAL_MIGRATION',
            referenceType: 'migration',
            referenceId: source,
            actorId: 'system',
          })
          .onConflictDoNothing();
      }

      await tx
        .insert(schema.seoMetadata)
        .values({
          id: `seo-prod-${p.id}`,
          entityType: 'product',
          entityId: p.id,
          title: p.seo.title,
          description: p.seo.description,
          canonicalSlug: p.seo.canonicalSlug,
          keywords: p.seo.keywords,
        })
        .onConflictDoNothing();
    }

    for (const r of dataset.reviews) {
      await tx
        .insert(schema.reviews)
        .values({
          id: r.id,
          productId: r.productId,
          userId: r.userId || null,
          userName: r.userName,
          rating: r.rating,
          title: r.title,
          comment: r.comment,
          isVerifiedPurchase: r.isVerifiedPurchase,
          createdAt: new Date(r.createdAt),
        })
        .onConflictDoNothing();
    }

    for (const cp of dataset.coupons) {
      await tx
        .insert(schema.coupons)
        .values({
          id: cp.id,
          code: cp.code,
          title: cp.title,
          type: cp.type,
          value: cp.value,
          minPurchaseToman: cp.minPurchaseToman,
          categoryId: cp.categoryId,
          expiresAt: new Date(cp.expiresAt),
          isActive: cp.isActive,
          usageCount: cp.usageCount,
        })
        .onConflictDoNothing();
    }

    for (const sm of dataset.shippingMethods) {
      await tx
        .insert(schema.shippingMethods)
        .values({
          id: sm.id,
          code: sm.code,
          titleFa: sm.titleFa,
          carrierName: sm.carrierName,
          estimatedDays: sm.estimatedDays,
          costToman: sm.costToman,
          freeThresholdToman: sm.freeThresholdToman,
          supportsDiscreet: sm.supportsDiscreet,
          isActive: sm.isActive,
        })
        .onConflictDoNothing();
    }

    for (const c of dataset.carts) {
      const userId = c.id.startsWith('user:') ? c.id.slice(5) : null;
      await tx
        .insert(schema.carts)
        .values({
          id: c.id,
          userId,
          discreetPackaging: c.discreetPackaging,
          neutralSenderLabel: c.neutralSenderLabel,
          giftNote: c.giftNote,
          updatedAt: new Date(c.updatedAt),
        })
        .onConflictDoNothing();

      for (const item of c.items) {
        await tx
          .insert(schema.cartItems)
          .values({
            id: `ci-${c.id}-${item.variantId}`,
            cartId: c.id,
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.quantity,
          })
          .onConflictDoNothing();
      }
    }

    for (const [ownerKey, productIds] of Object.entries(dataset.wishlists)) {
      const userId = ownerKey.startsWith('user:') ? ownerKey.slice(5) : null;
      for (const productId of productIds) {
        await tx
          .insert(schema.wishlists)
          .values({
            id: `wl-${ownerKey}-${productId}`,
            ownerKey,
            userId,
            productId,
          })
          .onConflictDoNothing();
      }
    }

    for (const o of dataset.orders) {
      await tx
        .insert(schema.orders)
        .values({
          id: o.id,
          orderNumber: o.orderNumber,
          userId: o.userId,
          customerName: o.customerName,
          customerMobile: o.customerMobile,
          customerEmail: o.customerEmail,
          shippingAddress: o.shippingAddress,
          shippingMethodId: o.shippingMethodId,
          shippingMethodTitle: o.shippingMethodTitle,
          carrierName: o.carrierName,
          shippingCostToman: o.shippingCostToman,
          discreetPackaging: o.discreetPackaging,
          neutralSenderLabel: o.neutralSenderLabel,
          giftNote: o.giftNote,
          subtotalToman: o.subtotalToman,
          discountToman: o.discountToman,
          couponCode: o.couponCode,
          totalToman: o.totalToman,
          paymentMethod: o.paymentMethod,
          paymentStatus: o.paymentStatus,
          status: o.status,
          trackingCode: o.trackingCode,
          createdAt: new Date(o.createdAt),
          updatedAt: new Date(o.updatedAt),
        })
        .onConflictDoNothing();

      for (let i = 0; i < o.items.length; i++) {
        const it = o.items[i];
        await tx
          .insert(schema.orderItems)
          .values({
            id: `oi-${o.id}-${i + 1}`,
            orderId: o.id,
            productId: it.productId,
            variantId: it.variantId,
            sku: it.sku,
            titleFa: it.titleFa,
            imageUrl: it.imageUrl,
            size: it.size,
            colorName: it.colorName,
            quantity: it.quantity,
            unitPriceToman: it.unitPriceToman,
            lineTotalToman: it.lineTotalToman,
          })
          .onConflictDoNothing();
      }

      const shipmentId = `shp-${o.id}`;
      await tx
        .insert(schema.shipments)
        .values({
          id: shipmentId,
          orderId: o.id,
          carrierName: o.carrierName,
          trackingCode: o.trackingCode,
          status: o.status,
          updatedAt: new Date(o.updatedAt),
        })
        .onConflictDoNothing();

      for (let i = 0; i < o.statusHistory.length; i++) {
        const ev = o.statusHistory[i];
        await tx
          .insert(schema.trackingEvents)
          .values({
            id: `trk-${o.id}-${i + 1}`,
            orderId: o.id,
            shipmentId,
            status: ev.status,
            note: ev.note,
            actor: ev.actor,
            createdAt: new Date(ev.timestamp),
          })
          .onConflictDoNothing();
      }
    }

    for (const p of dataset.payments) {
      await tx
        .insert(schema.paymentTransactions)
        .values({
          id: p.id,
          orderId: p.orderId,
          orderNumber: p.orderNumber,
          provider: p.provider,
          authority: p.authority,
          refId: p.refId,
          amountToman: p.amountToman,
          status: p.status,
          mode: p.mode,
          gatewayMessage: p.gatewayMessage,
          createdAt: new Date(p.createdAt),
          verifiedAt: p.verifiedAt ? new Date(p.verifiedAt) : null,
        })
        .onConflictDoNothing();
    }

    for (const page of dataset.cmsPages) {
      await tx
        .insert(schema.cmsPages)
        .values({
          slug: page.slug,
          titleFa: page.titleFa,
          subtitle: page.subtitle,
          content: page.content,
          updatedAt: new Date(page.updatedAt),
        })
        .onConflictDoNothing();

      await tx
        .insert(schema.seoMetadata)
        .values({
          id: `seo-cms-${page.slug}`,
          entityType: 'cms',
          entityId: page.slug,
          title: page.seo.title,
          description: page.seo.description,
          canonicalSlug: page.seo.canonicalSlug,
          keywords: page.seo.keywords,
        })
        .onConflictDoNothing();
    }

    for (let i = 0; i < dataset.banners.length; i++) {
      const ban = dataset.banners[i];
      await tx
        .insert(schema.banners)
        .values({
          id: ban.id,
          titleFa: ban.titleFa,
          subtitleFa: ban.subtitleFa,
          ctaLabel: ban.ctaLabel,
          targetCategorySlug: ban.targetCategorySlug,
          imageUrl: ban.imageUrl,
          isActive: ban.isActive,
          sortOrder: i,
        })
        .onConflictDoNothing();
    }

    for (const sub of dataset.subscribers) {
      await tx
        .insert(schema.newsletterSubscribers)
        .values({
          id: sub.id,
          email: sub.email,
          createdAt: new Date(sub.createdAt),
        })
        .onConflictDoNothing();
    }

    await tx
      .insert(schema.storeSettings)
      .values({
        id: 'global',
        ...dataset.settings,
      })
      .onConflictDoNothing();

    for (const log of dataset.auditLogs) {
      await tx
        .insert(schema.auditLogs)
        .values({
          id: log.id,
          actorId: log.actorId,
          actorLabel: log.actorLabel,
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId,
          details: log.details,
          createdAt: new Date(log.createdAt),
        })
        .onConflictDoNothing();
    }

    const vfSlice =
      dataset.virtualAvatars && dataset.virtualAvatars.length > 0
        ? {
            virtualFittingAssets: dataset.virtualFittingAssets || [],
            virtualAvatars: dataset.virtualAvatars || [],
            virtualGarments: dataset.virtualGarments || [],
            garmentMaterials: dataset.garmentMaterials || [],
            garmentVariants: dataset.garmentVariants || [],
            garmentSizes: dataset.garmentSizes || [],
            virtualFittingSettings: dataset.virtualFittingSettings,
          }
        : buildInitialVirtualFittingSeed();

    for (const a of vfSlice.virtualFittingAssets) {
      await tx
        .insert(schema.virtualFittingAssets)
        .values({ ...a, createdAt: new Date(a.createdAt) })
        .onConflictDoNothing();
    }
    for (const av of vfSlice.virtualAvatars) {
      await tx
        .insert(schema.virtualAvatars)
        .values({ ...av, createdAt: new Date(av.createdAt), updatedAt: new Date(av.updatedAt) })
        .onConflictDoNothing();
    }
    for (const g of vfSlice.virtualGarments) {
      await tx
        .insert(schema.virtualGarments)
        .values({ ...g, createdAt: new Date(g.createdAt), updatedAt: new Date(g.updatedAt) })
        .onConflictDoNothing();
    }
    for (const m of vfSlice.garmentMaterials) {
      await tx
        .insert(schema.garmentMaterials)
        .values({ ...m, createdAt: new Date(m.createdAt) })
        .onConflictDoNothing();
    }
    for (const gv of vfSlice.garmentVariants) {
      await tx.insert(schema.garmentVariants).values(gv).onConflictDoNothing();
    }
    for (const gsz of vfSlice.garmentSizes) {
      await tx.insert(schema.garmentSizes).values(gsz).onConflictDoNothing();
    }
    if (vfSlice.virtualFittingSettings) {
      await tx
        .insert(schema.virtualFittingSettings)
        .values({
          ...vfSlice.virtualFittingSettings,
          updatedAt: new Date(vfSlice.virtualFittingSettings.updatedAt),
        })
        .onConflictDoNothing();
    }

    await tx.insert(schema.auditLogs).values({
      id: `aud-mig-${crypto.randomUUID().slice(0, 8)}`,
      actorId: 'system',
      actorLabel: 'Migration Runner',
      action: 'POSTGRES_DATA_IMPORT',
      entityType: 'database',
      entityId: source,
      details: `Imported dataset from ${source} into PostgreSQL`,
    });
  });

  // Verify post-migration counts, financial aggregates, and foreign-key integrity
  const [
    [catCount],
    [brandCount],
    [prodCount],
    [varCount],
    [imgCount],
    [userCount],
    [addrCount],
    [revCount],
    [coupCount],
    [shipMethodCount],
    [ordCount],
    [ordItemCount],
    [shipmentCount],
    [trackCount],
    [payCount],
    [cmsCount],
    [bannerCount],
    [sumRow],
    [paySumRow],
  ] = await Promise.all([
    db.select({ value: count() }).from(schema.categories),
    db.select({ value: count() }).from(schema.brands),
    db.select({ value: count() }).from(schema.products),
    db.select({ value: count() }).from(schema.productVariants),
    db.select({ value: count() }).from(schema.productImages),
    db.select({ value: count() }).from(schema.users),
    db.select({ value: count() }).from(schema.addresses),
    db.select({ value: count() }).from(schema.reviews),
    db.select({ value: count() }).from(schema.coupons),
    db.select({ value: count() }).from(schema.shippingMethods),
    db.select({ value: count() }).from(schema.orders),
    db.select({ value: count() }).from(schema.orderItems),
    db.select({ value: count() }).from(schema.shipments),
    db.select({ value: count() }).from(schema.trackingEvents),
    db.select({ value: count() }).from(schema.paymentTransactions),
    db.select({ value: count() }).from(schema.cmsPages),
    db.select({ value: count() }).from(schema.banners),
    db
      .select({
        total: sql<string>`COALESCE(SUM(${schema.orders.totalToman}), 0)`,
        subtotal: sql<string>`COALESCE(SUM(${schema.orders.subtotalToman}), 0)`,
      })
      .from(schema.orders),
    db
      .select({ total: sql<string>`COALESCE(SUM(${schema.paymentTransactions.amountToman}), 0)` })
      .from(schema.paymentTransactions),
  ]);

  const fkChecks = await Promise.all([
    db.execute(sql`SELECT COUNT(*)::int AS c FROM products p LEFT JOIN categories c ON p.category_id = c.id WHERE c.id IS NULL`),
    db.execute(sql`SELECT COUNT(*)::int AS c FROM products p LEFT JOIN brands b ON p.brand_id = b.id WHERE b.id IS NULL`),
    db.execute(sql`SELECT COUNT(*)::int AS c FROM product_variants v LEFT JOIN products p ON v.product_id = p.id WHERE p.id IS NULL`),
    db.execute(sql`SELECT COUNT(*)::int AS c FROM order_items oi LEFT JOIN orders o ON oi.order_id = o.id WHERE o.id IS NULL`),
    db.execute(sql`SELECT COUNT(*)::int AS c FROM payment_transactions pt LEFT JOIN orders o ON pt.order_id = o.id WHERE o.id IS NULL`),
    db.execute(sql`SELECT COUNT(*)::int AS c FROM shipments s LEFT JOIN orders o ON s.order_id = o.id WHERE o.id IS NULL`),
  ]);

  const orphanChecks: Record<string, number> = {
    productsMissingCategory: Number((fkChecks[0].rows[0] as { c: number }).c),
    productsMissingBrand: Number((fkChecks[1].rows[0] as { c: number }).c),
    variantsMissingProduct: Number((fkChecks[2].rows[0] as { c: number }).c),
    orderItemsMissingOrder: Number((fkChecks[3].rows[0] as { c: number }).c),
    paymentsMissingOrder: Number((fkChecks[4].rows[0] as { c: number }).c),
    shipmentsMissingOrder: Number((fkChecks[5].rows[0] as { c: number }).c),
  };
  const foreignKeyIntegrityPassed = Object.values(orphanChecks).every((c) => c === 0);

  const expectedCounts: Record<string, number> = {
    categories: dataset.categories.length,
    brands: dataset.brands.length,
    products: dataset.products.length,
    variants: dataset.products.reduce((s, p) => s + p.variants.length, 0),
    images: dataset.products.reduce((s, p) => s + p.images.length, 0),
    users: dataset.users.length,
    addresses: dataset.addresses.length,
    reviews: dataset.reviews.length,
    coupons: dataset.coupons.length,
    shippingMethods: dataset.shippingMethods.length,
    orders: dataset.orders.length,
    orderItems: dataset.orders.reduce((s, o) => s + o.items.length, 0),
    shipments: dataset.orders.length,
    trackingEvents: dataset.orders.reduce((s, o) => s + o.statusHistory.length, 0),
    payments: dataset.payments.length,
    cmsPages: dataset.cmsPages.length,
    banners: dataset.banners.length,
  };

  const migratedCounts: Record<string, number> = {
    categories: Number(catCount.value),
    brands: Number(brandCount.value),
    products: Number(prodCount.value),
    variants: Number(varCount.value),
    images: Number(imgCount.value),
    users: Number(userCount.value),
    addresses: Number(addrCount.value),
    reviews: Number(revCount.value),
    coupons: Number(coupCount.value),
    shippingMethods: Number(shipMethodCount.value),
    orders: Number(ordCount.value),
    orderItems: Number(ordItemCount.value),
    shipments: Number(shipmentCount.value),
    trackingEvents: Number(trackCount.value),
    payments: Number(payCount.value),
    cmsPages: Number(cmsCount.value),
    banners: Number(bannerCount.value),
  };

  const countsMatched = Object.keys(expectedCounts).every((k) => migratedCounts[k] >= expectedCounts[k]);

  const expectedOrderTotalToman = dataset.orders.reduce((s, o) => s + o.totalToman, 0);
  const migratedOrderTotalToman = Number(sumRow.total);
  const expectedOrderSubtotalToman = dataset.orders.reduce((s, o) => s + o.subtotalToman, 0);
  const migratedOrderSubtotalToman = Number(sumRow.subtotal);
  const expectedPaymentTotalToman = dataset.payments.reduce((s, p) => s + p.amountToman, 0);
  const migratedPaymentTotalToman = Number(paySumRow.total);

  const financialAggregatesMatched =
    migratedOrderTotalToman >= expectedOrderTotalToman &&
    migratedOrderSubtotalToman >= expectedOrderSubtotalToman &&
    migratedPaymentTotalToman >= expectedPaymentTotalToman;

  return {
    source,
    backupPath,
    expectedCounts,
    migratedCounts,
    countsMatched,
    expectedOrderTotalToman,
    migratedOrderTotalToman,
    expectedOrderSubtotalToman,
    migratedOrderSubtotalToman,
    expectedPaymentTotalToman,
    migratedPaymentTotalToman,
    financialAggregatesMatched,
    foreignKeyIntegrityPassed,
    orphanChecks,
    skippedDetails,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const mode = process.argv.includes('--from-json') ? 'json' : 'seed';
  const jsonPath = path.resolve(process.cwd(), 'data', 'store.json');
  const useJson = mode === 'json' && fs.existsSync(jsonPath);
  const backupPath = useJson ? createTimestampedStoreBackup(jsonPath) : null;
  const dataset: DatabaseSchema = useJson
    ? (JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as DatabaseSchema)
    : createInitialSeed();

  importDatasetToPostgres(dataset, useJson ? 'data/store.json' : 'initial_seed', backupPath)
    .then(async (report) => {
      console.log('PostgreSQL import report:', JSON.stringify(report, null, 2));
      if (!report.countsMatched || !report.financialAggregatesMatched || !report.foreignKeyIntegrityPassed) {
        console.error('Migration verification FAILED!');
        process.exitCode = 1;
      }
      await closePool();
    })
    .catch(async (err) => {
      console.error('PostgreSQL import failed:', err);
      await closePool();
      process.exit(1);
    });
}
