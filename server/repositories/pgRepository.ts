import crypto from 'node:crypto';
import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm';
import type {
  Address,
  Banner,
  Brand,
  Category,
  CmsPage,
  Coupon,
  EnrichedCart,
  EnrichedCartItem,
  InventoryMovement,
  Order,
  OrderStatus,
  PaymentProviderId,
  PaymentTransaction,
  Product,
  ProductVariant,
  PublicUser,
  Review,
  ShippingMethod,
  SiteVisitRecord,
  StoreSettings,
  SystemUpdateRecord,
  UpdateStatus,
} from '../../src/types/ecommerce.ts';
import { getDb } from '../db/pool.ts';
import * as schema from '../db/schema.ts';
import { calculateShippingCost } from '../services/shipping.ts';
import { initiateOrderPayment, verifyZarinpalTransaction } from '../services/payments.ts';

const ALLOWED_ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ['paid', 'cancelled'],
  paid: ['processing', 'preparing_shipment', 'cancelled', 'refunded'],
  processing: ['preparing_shipment', 'shipped', 'cancelled', 'refunded'],
  preparing_shipment: ['shipped', 'cancelled', 'refunded'],
  shipped: ['delivered', 'returned'],
  delivered: ['returned', 'refunded'],
  cancelled: [],
  returned: ['refunded'],
  refunded: [],
};

export function isOrderTransitionAllowed(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return true;
  return (ALLOWED_ORDER_TRANSITIONS[from] || []).includes(to);
}

async function hydrateProducts(productRows: Array<typeof schema.products.$inferSelect>): Promise<Product[]> {
  if (productRows.length === 0) return [];
  const db = getDb();
  const ids = productRows.map((p) => p.id);

  const [imgRows, varRows, seoRows] = await Promise.all([
    db
      .select()
      .from(schema.productImages)
      .where(inArray(schema.productImages.productId, ids))
      .orderBy(asc(schema.productImages.sortOrder)),
    db
      .select()
      .from(schema.productVariants)
      .where(inArray(schema.productVariants.productId, ids)),
    db
      .select()
      .from(schema.seoMetadata)
      .where(
        and(eq(schema.seoMetadata.entityType, 'product'), inArray(schema.seoMetadata.entityId, ids)),
      ),
  ]);

  return productRows.map((p) => {
    const imgs = imgRows.filter((i) => i.productId === p.id).map((i) => i.url);
    const vars: ProductVariant[] = varRows
      .filter((v) => v.productId === p.id)
      .map((v) => ({
        id: v.id,
        productId: v.productId,
        sku: v.sku,
        barcode: v.barcode,
        size: v.size,
        colorName: v.colorName,
        colorHex: v.colorHex,
        stock: v.stock,
        priceOverrideToman: v.priceOverrideToman ?? undefined,
      }));
    const seoRow = seoRows.find((s) => s.entityId === p.id);

    return {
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
      basePriceToman: p.basePriceToman,
      discountPriceToman: p.discountPriceToman ?? null,
      discountEndsAt: p.discountEndsAt ? p.discountEndsAt.toISOString() : null,
      isFeatured: p.isFeatured,
      isBestSeller: p.isBestSeller,
      isNewArrival: p.isNewArrival,
      isPublished: p.isPublished,
      badgeText: p.badgeText ?? null,
      images: imgs,
      variants: vars,
      sizeGuide: p.sizeGuide || [],
      seo: seoRow
        ? {
            title: seoRow.title,
            description: seoRow.description,
            canonicalSlug: seoRow.canonicalSlug,
            keywords: seoRow.keywords || [],
          }
        : { title: p.titleFa, description: p.shortSubtitle, canonicalSlug: p.slug, keywords: [] },
      ratingAvg: Number(p.ratingAvg),
      reviewCount: p.reviewCount,
      createdAt: p.createdAt.toISOString(),
    };
  });
}

export async function pgGetStoreSettings(): Promise<StoreSettings> {
  const db = getDb();
  const [row] = await db.select().from(schema.storeSettings).where(eq(schema.storeSettings.id, 'global'));
  if (!row) {
    return {
      storeNameFa: 'نارین',
      supportPhone: '021-88401200',
      supportEmail: 'concierge@narin-atelier.ir',
      freeShippingThresholdToman: 3500000,
      codEnabled: true,
      zarinpalEnabled: true,
      snapppayEnabled: false,
      digipayEnabled: false,
      announcementBarText: 'ارسال رایگان و محرمانه برای سفارش‌های بالای ۳٬۵۰۰٬۰۰۰ تومان',
      announcementBarActive: true,
    };
  }
  return {
    storeNameFa: row.storeNameFa,
    supportPhone: row.supportPhone,
    supportEmail: row.supportEmail,
    freeShippingThresholdToman: row.freeShippingThresholdToman,
    codEnabled: row.codEnabled,
    zarinpalEnabled: row.zarinpalEnabled,
    snapppayEnabled: row.snapppayEnabled,
    digipayEnabled: row.digipayEnabled,
    announcementBarText: row.announcementBarText,
    announcementBarActive: row.announcementBarActive,
  };
}

export async function pgGetHomeData() {
  const db = getDb();
  const [catRows, brandRows, prodRows, bannerRows, cmsRows, shipRows, seoRows, settings] =
    await Promise.all([
      db.select().from(schema.categories).orderBy(asc(schema.categories.sortOrder)),
      db.select().from(schema.brands),
      db.select().from(schema.products).where(eq(schema.products.isPublished, true)),
      db.select().from(schema.banners).where(eq(schema.banners.isActive, true)).orderBy(asc(schema.banners.sortOrder)),
      db.select().from(schema.cmsPages),
      db.select().from(schema.shippingMethods).where(eq(schema.shippingMethods.isActive, true)),
      db.select().from(schema.seoMetadata),
      pgGetStoreSettings(),
    ]);

  const categories: Category[] = catRows.map((c) => {
    const seoRow = seoRows.find((s) => s.entityType === 'category' && s.entityId === c.id);
    return {
      id: c.id,
      slug: c.slug,
      nameFa: c.nameFa,
      nameEn: c.nameEn,
      description: c.description,
      parentId: c.parentId,
      sortOrder: c.sortOrder,
      imageUrl: c.imageUrl,
      seo: seoRow
        ? {
            title: seoRow.title,
            description: seoRow.description,
            canonicalSlug: seoRow.canonicalSlug,
            keywords: seoRow.keywords || [],
          }
        : { title: c.nameFa, description: c.description, canonicalSlug: c.slug, keywords: [] },
    };
  });

  const brands: Brand[] = brandRows.map((b) => ({
    id: b.id,
    slug: b.slug,
    nameFa: b.nameFa,
    nameEn: b.nameEn,
    country: b.country,
    description: b.description,
  }));

  const products = await hydrateProducts(prodRows);

  const banners: Banner[] = bannerRows.map((b) => ({
    id: b.id,
    titleFa: b.titleFa,
    subtitleFa: b.subtitleFa,
    ctaLabel: b.ctaLabel,
    targetCategorySlug: b.targetCategorySlug,
    imageUrl: b.imageUrl,
    isActive: b.isActive,
  }));

  const cmsPages: CmsPage[] = cmsRows.map((p) => {
    const seoRow = seoRows.find((s) => s.entityType === 'cms' && s.entityId === p.slug);
    return {
      slug: p.slug,
      titleFa: p.titleFa,
      subtitle: p.subtitle,
      content: p.content,
      seo: seoRow
        ? {
            title: seoRow.title,
            description: seoRow.description,
            canonicalSlug: seoRow.canonicalSlug,
            keywords: seoRow.keywords || [],
          }
        : { title: p.titleFa, description: p.subtitle, canonicalSlug: p.slug, keywords: [] },
      updatedAt: p.updatedAt.toISOString(),
    };
  });

  const shippingMethods: ShippingMethod[] = shipRows.map((s) => ({
    id: s.id,
    code: s.code,
    titleFa: s.titleFa,
    carrierName: s.carrierName,
    estimatedDays: s.estimatedDays,
    costToman: s.costToman,
    freeThresholdToman: s.freeThresholdToman ?? null,
    supportsDiscreet: s.supportsDiscreet,
    isActive: s.isActive,
  }));

  return { categories, brands, products, banners, cmsPages, shippingMethods, settings };
}

export async function pgGetProductDetail(slugOrId: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(schema.products)
    .where(
      and(
        eq(schema.products.isPublished, true),
        sql`(${schema.products.slug} = ${slugOrId} OR ${schema.products.id} = ${slugOrId})`,
      ),
    );
  if (!row) return null;

  const [product] = await hydrateProducts([row]);
  const [catRow] = await db.select().from(schema.categories).where(eq(schema.categories.id, product.categoryId));
  const [brandRow] = await db.select().from(schema.brands).where(eq(schema.brands.id, product.brandId));
  const revRows = await db
    .select()
    .from(schema.reviews)
    .where(eq(schema.reviews.productId, product.id))
    .orderBy(desc(schema.reviews.createdAt));

  const relatedRows = await db
    .select()
    .from(schema.products)
    .where(
      and(
        eq(schema.products.isPublished, true),
        eq(schema.products.categoryId, product.categoryId),
        sql`${schema.products.id} != ${product.id}`,
      ),
    )
    .limit(4);
  const related = await hydrateProducts(relatedRows);

  const reviews: Review[] = revRows.map((r) => ({
    id: r.id,
    productId: r.productId,
    userId: r.userId ?? undefined,
    userName: r.userName,
    rating: r.rating,
    title: r.title,
    comment: r.comment,
    isVerifiedPurchase: r.isVerifiedPurchase,
    createdAt: r.createdAt.toISOString(),
  }));

  return {
    product,
    category: catRow
      ? {
          ...catRow,
          seo: { title: catRow.nameFa, description: catRow.description, canonicalSlug: catRow.slug, keywords: [] },
        }
      : null,
    brand: brandRow || null,
    reviews,
    related,
  };
}

export async function pgGetEnrichedCart(cartId: string): Promise<EnrichedCart> {
  const db = getDb();
  const [cartRow] = await db.select().from(schema.carts).where(eq(schema.carts.id, cartId));
  if (!cartRow) {
    return {
      items: [],
      discreetPackaging: true,
      neutralSenderLabel: true,
      giftNote: '',
      subtotalToman: 0,
      originalSubtotalToman: 0,
      productSavingsToman: 0,
      totalCount: 0,
    };
  }

  const rows = await db
    .select({
      item: schema.cartItems,
      product: schema.products,
      variant: schema.productVariants,
    })
    .from(schema.cartItems)
    .innerJoin(schema.products, eq(schema.cartItems.productId, schema.products.id))
    .innerJoin(schema.productVariants, eq(schema.cartItems.variantId, schema.productVariants.id))
    .where(and(eq(schema.cartItems.cartId, cartId), eq(schema.products.isPublished, true)));

  const productIds = Array.from(new Set(rows.map((r) => r.product.id)));
  const imgs = productIds.length
    ? await db
        .select()
        .from(schema.productImages)
        .where(and(inArray(schema.productImages.productId, productIds), eq(schema.productImages.isPrimary, true)))
    : [];

  const enrichedItems: EnrichedCartItem[] = [];
  let subtotalToman = 0;
  let originalSubtotalToman = 0;
  let totalCount = 0;

  for (const r of rows) {
    const unitOriginal = r.variant.priceOverrideToman ?? r.product.basePriceToman;
    const unitEffective =
      r.product.discountPriceToman && r.product.discountPriceToman < unitOriginal
        ? r.product.discountPriceToman
        : unitOriginal;
    const qty = Math.max(0, Math.min(r.item.quantity, r.variant.stock));
    if (qty <= 0) continue;

    const lineTotal = unitEffective * qty;
    subtotalToman += lineTotal;
    originalSubtotalToman += unitOriginal * qty;
    totalCount += qty;

    const primaryImg = imgs.find((i) => i.productId === r.product.id)?.url || '';

    enrichedItems.push({
      variantId: r.variant.id,
      productId: r.product.id,
      slug: r.product.slug,
      titleFa: r.product.titleFa,
      imageUrl: primaryImg,
      size: r.variant.size,
      colorName: r.variant.colorName,
      colorHex: r.variant.colorHex,
      sku: r.variant.sku,
      unitPriceToman: unitEffective,
      originalPriceToman: unitOriginal,
      availableStock: r.variant.stock,
      quantity: qty,
      lineTotalToman: lineTotal,
    });
  }

  return {
    items: enrichedItems,
    discreetPackaging: cartRow.discreetPackaging,
    neutralSenderLabel: cartRow.neutralSenderLabel,
    giftNote: cartRow.giftNote,
    subtotalToman,
    originalSubtotalToman,
    productSavingsToman: Math.max(0, originalSubtotalToman - subtotalToman),
    totalCount,
  };
}

export const MAX_CART_ITEM_QTY = 20;

export async function pgAddToCart(cartId: string, userId: string | null, productId: string, variantId: string, quantity: number) {
  const db = getDb();
  await db.transaction(async (tx) => {
    const [variant] = await tx
      .select()
      .from(schema.productVariants)
      .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
      .where(
        and(
          eq(schema.productVariants.id, variantId),
          eq(schema.productVariants.productId, productId),
          eq(schema.products.isPublished, true),
        ),
      );
    if (!variant) throw new Error('VARIANT_NOT_FOUND');
    if (variant.product_variants.stock <= 0) throw new Error('OUT_OF_STOCK');

    await tx
      .insert(schema.carts)
      .values({ id: cartId, userId })
      .onConflictDoUpdate({ target: schema.carts.id, set: { updatedAt: new Date() } });

    const [existing] = await tx
      .select()
      .from(schema.cartItems)
      .where(and(eq(schema.cartItems.cartId, cartId), eq(schema.cartItems.variantId, variantId)));

    const maxAllowed = Math.min(variant.product_variants.stock, MAX_CART_ITEM_QTY);
    const targetQty = Math.min(maxAllowed, (existing?.quantity || 0) + Math.max(1, quantity));
    if (existing) {
      await tx.update(schema.cartItems).set({ quantity: targetQty }).where(eq(schema.cartItems.id, existing.id));
    } else {
      await tx.insert(schema.cartItems).values({
        id: `ci-${crypto.randomUUID().slice(0, 8)}`,
        cartId,
        productId,
        variantId,
        quantity: targetQty,
      });
    }
  });
  return pgGetEnrichedCart(cartId);
}

export async function pgMergeGuestCartIntoUserCart(
  rawGuestId: string,
  userId: string,
): Promise<{ mergedCount: number; skippedUnavailableCount: number }> {
  const cleanGuest = rawGuestId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanGuest || cleanGuest === 'anonymous' || !userId) {
    return { mergedCount: 0, skippedUnavailableCount: 0 };
  }

  const guestCartId = `guest:${cleanGuest}`;
  const userCartId = `user:${userId}`;
  const db = getDb();

  return db.transaction(async (tx) => {
    const guestCartRes = await tx.execute(
      sql`SELECT id, user_id, discreet_packaging, neutral_sender_label, gift_note FROM carts WHERE id = ${guestCartId} FOR UPDATE`,
    );
    const guestCartRow = guestCartRes.rows[0] as
      | {
          id: string;
          user_id: string | null;
          discreet_packaging: boolean;
          neutral_sender_label: boolean;
          gift_note: string;
        }
      | undefined;

    if (!guestCartRow) {
      return { mergedCount: 0, skippedUnavailableCount: 0 };
    }
    // Strict cross-account isolation: never merge a cart associated with any user account
    if (guestCartRow.user_id !== null) {
      throw new Error('CROSS_ACCOUNT_CART_FORBIDDEN');
    }

    const guestItems = await tx
      .select()
      .from(schema.cartItems)
      .where(eq(schema.cartItems.cartId, guestCartId));

    if (guestItems.length === 0) {
      await tx.delete(schema.carts).where(eq(schema.carts.id, guestCartId));
      return { mergedCount: 0, skippedUnavailableCount: 0 };
    }

    await tx
      .insert(schema.carts)
      .values({
        id: userCartId,
        userId,
        discreetPackaging: guestCartRow.discreet_packaging,
        neutralSenderLabel: guestCartRow.neutral_sender_label,
        giftNote: guestCartRow.gift_note,
      })
      .onConflictDoUpdate({
        target: schema.carts.id,
        set: { userId, updatedAt: new Date() },
      });

    await tx.execute(sql`SELECT id FROM carts WHERE id = ${userCartId} FOR UPDATE`);

    const userItems = await tx
      .select()
      .from(schema.cartItems)
      .where(eq(schema.cartItems.cartId, userCartId));

    let mergedCount = 0;
    let skippedUnavailableCount = 0;

    for (const gItem of guestItems) {
      const [variantJoin] = await tx
        .select({
          variant: schema.productVariants,
          product: schema.products,
        })
        .from(schema.productVariants)
        .innerJoin(schema.products, eq(schema.productVariants.productId, schema.products.id))
        .where(
          and(
            eq(schema.productVariants.id, gItem.variantId),
            eq(schema.productVariants.productId, gItem.productId),
            eq(schema.products.isPublished, true),
          ),
        );

      if (!variantJoin || variantJoin.variant.stock <= 0) {
        skippedUnavailableCount += 1;
        continue;
      }

      const maxAllowed = Math.min(variantJoin.variant.stock, MAX_CART_ITEM_QTY);
      const existing = userItems.find((ui) => ui.variantId === gItem.variantId);
      const nextQty = Math.min(maxAllowed, (existing?.quantity || 0) + Math.max(1, gItem.quantity));

      if (nextQty <= 0) {
        skippedUnavailableCount += 1;
        continue;
      }

      if (existing) {
        await tx
          .update(schema.cartItems)
          .set({ quantity: nextQty })
          .where(eq(schema.cartItems.id, existing.id));
        existing.quantity = nextQty;
      } else {
        const newId = `ci-${crypto.randomUUID().slice(0, 8)}`;
        await tx.insert(schema.cartItems).values({
          id: newId,
          cartId: userCartId,
          productId: gItem.productId,
          variantId: gItem.variantId,
          quantity: nextQty,
        });
        userItems.push({
          id: newId,
          cartId: userCartId,
          productId: gItem.productId,
          variantId: gItem.variantId,
          quantity: nextQty,
        });
      }
      mergedCount += 1;
    }

    // Consume guest cart atomically so retries never duplicate-merge items
    await tx.delete(schema.cartItems).where(eq(schema.cartItems.cartId, guestCartId));
    await tx.delete(schema.carts).where(eq(schema.carts.id, guestCartId));

    return { mergedCount, skippedUnavailableCount };
  });
}

export async function pgCheckoutAtomic(params: {
  cartId: string;
  userId: string | null;
  customerName: string;
  customerMobile: string;
  customerEmail: string;
  shippingAddress: Order['shippingAddress'];
  shippingMethodId: string;
  couponCode?: string;
  paymentMethod: PaymentProviderId;
  discreetPackaging: boolean;
  neutralSenderLabel: boolean;
  giftNote: string;
  callbackBase: string;
}): Promise<{ order: Order; transaction: PaymentTransaction; redirectUrl?: string }> {
  const db = getDb();
  const settings = await pgGetStoreSettings();

  return db.transaction(async (tx) => {
    const cartRows = await tx
      .select({
        item: schema.cartItems,
        product: schema.products,
      })
      .from(schema.cartItems)
      .innerJoin(schema.products, eq(schema.cartItems.productId, schema.products.id))
      .where(eq(schema.cartItems.cartId, params.cartId));

    if (cartRows.length === 0) throw new Error('EMPTY_CART');

    const [shippingRow] = await tx
      .select()
      .from(schema.shippingMethods)
      .where(and(eq(schema.shippingMethods.id, params.shippingMethodId), eq(schema.shippingMethods.isActive, true)));
    if (!shippingRow) throw new Error('INVALID_SHIPPING');

    const variantIds = cartRows.map((r) => r.item.variantId);
    // Lock variant rows FOR UPDATE inside PostgreSQL transaction to eliminate overselling races
    const lockedVariantsResult = await tx.execute(
      sql`SELECT id, product_id, sku, size, color_name, stock, price_override_toman FROM product_variants WHERE id IN (${sql.join(variantIds.map((id) => sql`${id}`), sql`, `)}) FOR UPDATE`,
    );
    const lockedVariants = lockedVariantsResult.rows as Array<{
      id: string;
      product_id: string;
      sku: string;
      size: string;
      color_name: string;
      stock: number;
      price_override_toman: number | null;
    }>;

    const primaryImgs = await tx
      .select()
      .from(schema.productImages)
      .where(
        and(
          inArray(
            schema.productImages.productId,
            cartRows.map((r) => r.product.id),
          ),
          eq(schema.productImages.isPrimary, true),
        ),
      );

    let subtotalToman = 0;
    const orderItemsSnapshot: Order['items'] = [];

    for (const row of cartRows) {
      const locked = lockedVariants.find((v) => v.id === row.item.variantId);
      if (!locked || locked.stock < row.item.quantity) {
        throw new Error(`STOCK_INSUFFICIENT:${row.product.titleFa}`);
      }
      const unitOrig = locked.price_override_toman ?? row.product.basePriceToman;
      const unitPrice =
        row.product.discountPriceToman && row.product.discountPriceToman < unitOrig
          ? row.product.discountPriceToman
          : unitOrig;
      const lineTotal = Math.round(unitPrice * row.item.quantity);
      subtotalToman += lineTotal;

      orderItemsSnapshot.push({
        productId: row.product.id,
        variantId: locked.id,
        sku: locked.sku,
        titleFa: row.product.titleFa,
        imageUrl: primaryImgs.find((i) => i.productId === row.product.id)?.url || '',
        size: locked.size,
        colorName: locked.color_name,
        quantity: row.item.quantity,
        unitPriceToman: unitPrice,
        lineTotalToman: lineTotal,
      });
    }

    let discountToman = 0;
    let appliedCouponId: string | null = null;
    let appliedCouponCode: string | null = null;
    if (params.couponCode?.trim()) {
      const code = params.couponCode.trim().toUpperCase();
      const [coupon] = await tx
        .select()
        .from(schema.coupons)
        .where(and(eq(schema.coupons.code, code), eq(schema.coupons.isActive, true)))
        .for('update');
      if (!coupon || coupon.expiresAt.getTime() < Date.now()) {
        throw new Error('COUPON_INVALID:کد تخفیف معتبر نیست یا منقضی شده است.');
      }
      if (subtotalToman < coupon.minPurchaseToman) {
        throw new Error('COUPON_INVALID:حداقل مبلغ خرید برای این کد رعایت نشده است.');
      }
      discountToman =
        coupon.type === 'percent'
          ? Math.round((subtotalToman * Math.min(100, coupon.value)) / 100)
          : Math.min(subtotalToman, coupon.value);
      appliedCouponId = coupon.id;
      appliedCouponCode = coupon.code;
      await tx
        .update(schema.coupons)
        .set({ usageCount: sql`${schema.coupons.usageCount} + 1` })
        .where(eq(schema.coupons.id, coupon.id));
    }

    const subtotalAfterDiscount = Math.max(0, subtotalToman - discountToman);
    const shippingCostToman = calculateShippingCost(
      {
        id: shippingRow.id,
        code: shippingRow.code,
        titleFa: shippingRow.titleFa,
        carrierName: shippingRow.carrierName,
        estimatedDays: shippingRow.estimatedDays,
        costToman: shippingRow.costToman,
        freeThresholdToman: shippingRow.freeThresholdToman ?? null,
        supportsDiscreet: shippingRow.supportsDiscreet,
        isActive: shippingRow.isActive,
      },
      subtotalAfterDiscount,
    );
    const totalToman = subtotalAfterDiscount + shippingCostToman;
    const now = new Date();
    const orderId = `ord-${crypto.randomUUID().slice(0, 8)}`;
    const orderNumber = `NRN-1405-${Math.floor(1000 + Math.random() * 9000)}`;
    const initialStatus: OrderStatus = params.paymentMethod === 'cod' ? 'processing' : 'pending_payment';

    const orderObj: Order = {
      id: orderId,
      orderNumber,
      userId: params.userId,
      customerName: params.customerName,
      customerMobile: params.customerMobile,
      customerEmail: params.customerEmail,
      shippingAddress: params.shippingAddress,
      items: orderItemsSnapshot,
      shippingMethodId: shippingRow.id,
      shippingMethodTitle: shippingRow.titleFa,
      carrierName: shippingRow.carrierName,
      shippingCostToman,
      discreetPackaging: params.discreetPackaging,
      neutralSenderLabel: params.neutralSenderLabel,
      giftNote: params.giftNote,
      subtotalToman,
      discountToman,
      couponCode: appliedCouponCode,
      totalToman,
      paymentMethod: params.paymentMethod,
      paymentStatus: params.paymentMethod === 'cod' ? 'cod_pending' : 'initiated',
      status: initialStatus,
      trackingCode: null,
      statusHistory: [
        {
          status: initialStatus,
          note:
            params.paymentMethod === 'cod'
              ? 'سفارش با روش پرداخت در محل ثبت شد.'
              : 'سفارش ایجاد و در انتظار تأیید درگاه پرداخت است.',
          actor: params.customerName,
          timestamp: now.toISOString(),
        },
      ],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    const paymentInit = await initiateOrderPayment(orderObj, params.paymentMethod, settings, params.callbackBase);
    if (!paymentInit.ok) {
      throw new Error(`PAYMENT_INIT_FAILED:${paymentInit.message}`);
    }

    await tx.insert(schema.orders).values({
      id: orderObj.id,
      orderNumber: orderObj.orderNumber,
      userId: orderObj.userId,
      customerName: orderObj.customerName,
      customerMobile: orderObj.customerMobile,
      customerEmail: orderObj.customerEmail,
      shippingAddress: orderObj.shippingAddress,
      shippingMethodId: orderObj.shippingMethodId,
      shippingMethodTitle: orderObj.shippingMethodTitle,
      carrierName: orderObj.carrierName,
      shippingCostToman: orderObj.shippingCostToman,
      discreetPackaging: orderObj.discreetPackaging,
      neutralSenderLabel: orderObj.neutralSenderLabel,
      giftNote: orderObj.giftNote,
      subtotalToman: orderObj.subtotalToman,
      discountToman: orderObj.discountToman,
      couponCode: orderObj.couponCode,
      totalToman: orderObj.totalToman,
      paymentMethod: orderObj.paymentMethod,
      paymentStatus: orderObj.paymentStatus,
      status: orderObj.status,
      trackingCode: null,
      createdAt: now,
      updatedAt: now,
    });

    for (let i = 0; i < orderItemsSnapshot.length; i++) {
      const it = orderItemsSnapshot[i];
      await tx.insert(schema.orderItems).values({
        id: `oi-${orderId}-${i + 1}`,
        orderId,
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
      });

      // Atomic stock decrement + inventory movement ledger
      const locked = lockedVariants.find((v) => v.id === it.variantId)!;
      const stockAfter = locked.stock - it.quantity;
      await tx
        .update(schema.productVariants)
        .set({ stock: stockAfter })
        .where(eq(schema.productVariants.id, it.variantId));

      await tx.insert(schema.inventoryMovements).values({
        id: `mov-${crypto.randomUUID().slice(0, 8)}`,
        variantId: it.variantId,
        productId: it.productId,
        delta: -it.quantity,
        stockAfter,
        reason: 'ORDER_RESERVATION',
        referenceType: 'order',
        referenceId: orderId,
        actorId: params.userId || 'guest',
      });
    }

    if (appliedCouponId) {
      await tx.insert(schema.couponRedemptions).values({
        id: `crd-${crypto.randomUUID().slice(0, 8)}`,
        couponId: appliedCouponId,
        orderId,
        userId: params.userId,
        discountToman,
      });
    }

    await tx.insert(schema.paymentTransactions).values({
      id: paymentInit.transaction.id,
      orderId,
      orderNumber,
      provider: paymentInit.transaction.provider,
      authority: paymentInit.transaction.authority,
      refId: paymentInit.transaction.refId,
      amountToman: paymentInit.transaction.amountToman,
      status: paymentInit.transaction.status,
      mode: paymentInit.transaction.mode,
      gatewayMessage: paymentInit.transaction.gatewayMessage,
      createdAt: now,
    });

    const shipmentId = `shp-${orderId}`;
    await tx.insert(schema.shipments).values({
      id: shipmentId,
      orderId,
      carrierName: shippingRow.carrierName,
      status: initialStatus,
      updatedAt: now,
    });

    await tx.insert(schema.trackingEvents).values({
      id: `trk-${crypto.randomUUID().slice(0, 8)}`,
      orderId,
      shipmentId,
      status: initialStatus,
      note: orderObj.statusHistory[0].note,
      actor: params.customerName,
      createdAt: now,
    });

    await tx.delete(schema.cartItems).where(eq(schema.cartItems.cartId, params.cartId));

    await tx.insert(schema.auditLogs).values({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      actorId: params.userId || 'guest',
      actorLabel: params.customerName,
      action: 'ORDER_CREATED',
      entityType: 'order',
      entityId: orderId,
      details: `ثبت سفارش ${orderNumber} به مبلغ ${totalToman} تومان`,
    });

    return { order: orderObj, transaction: paymentInit.transaction, redirectUrl: paymentInit.redirectUrl };
  });
}

export async function pgVerifyPaymentCallback(orderId: string, authority: string, statusParam: string) {
  const db = getDb();
  return db.transaction(async (tx) => {
    const [orderRow] = await tx.select().from(schema.orders).where(eq(schema.orders.id, orderId)).for('update');
    const [txRow] = await tx
      .select()
      .from(schema.paymentTransactions)
      .where(and(eq(schema.paymentTransactions.orderId, orderId), eq(schema.paymentTransactions.authority, authority)))
      .for('update');

    if (!orderRow || !txRow) {
      return { ok: false, message: 'تراکنش یا سفارش یافت نشد.' };
    }
    // Idempotency guard against duplicate callbacks (both verified and terminal failed/cancelled states)
    if (txRow.status === 'verified') {
      return { ok: true, orderNumber: orderRow.orderNumber, refId: txRow.refId, message: 'تراکنش پیش‌تر تأیید شده است.' };
    }
    if (txRow.status === 'failed' || txRow.status === 'cancelled' || orderRow.status === 'cancelled') {
      return {
        ok: false,
        orderNumber: orderRow.orderNumber,
        message: txRow.gatewayMessage || 'تراکنش پیش‌تر لغو یا ناموفق ثبت شده است.',
      };
    }

    const verify = await verifyZarinpalTransaction(authority, orderRow.totalToman, statusParam);
    const now = new Date();

    if (verify.ok) {
      await tx
        .update(schema.paymentTransactions)
        .set({ status: 'verified', refId: verify.refId || null, verifiedAt: now, gatewayMessage: verify.message })
        .where(eq(schema.paymentTransactions.id, txRow.id));
      await tx
        .update(schema.orders)
        .set({ paymentStatus: 'verified', status: 'paid', updatedAt: now })
        .where(eq(schema.orders.id, orderId));
      await tx.insert(schema.trackingEvents).values({
        id: `trk-${crypto.randomUUID().slice(0, 8)}`,
        orderId,
        status: 'paid',
        note: `پرداخت با موفقیت تأیید شد (کد رهگیری: ${verify.refId})`,
        actor: 'درگاه زرین‌پال',
        createdAt: now,
      });
      return { ok: true, orderNumber: orderRow.orderNumber, refId: verify.refId, message: verify.message };
    }

    // Failed/cancelled payment: restore reserved inventory atomically
    await tx
      .update(schema.paymentTransactions)
      .set({ status: verify.status, gatewayMessage: verify.message })
      .where(eq(schema.paymentTransactions.id, txRow.id));
    await tx
      .update(schema.orders)
      .set({ paymentStatus: verify.status, status: 'cancelled', updatedAt: now })
      .where(eq(schema.orders.id, orderId));

    const items = await tx.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, orderId));
    for (const item of items) {
      const [variant] = await tx
        .select()
        .from(schema.productVariants)
        .where(eq(schema.productVariants.id, item.variantId));
      if (variant) {
        const stockAfter = variant.stock + item.quantity;
        await tx
          .update(schema.productVariants)
          .set({ stock: stockAfter })
          .where(eq(schema.productVariants.id, item.variantId));
        await tx.insert(schema.inventoryMovements).values({
          id: `mov-${crypto.randomUUID().slice(0, 8)}`,
          variantId: item.variantId,
          productId: item.productId,
          delta: item.quantity,
          stockAfter,
          reason: 'PAYMENT_FAILED_RESTORE',
          referenceType: 'order',
          referenceId: orderId,
          actorId: 'system',
        });
      }
    }

    await tx.insert(schema.trackingEvents).values({
      id: `trk-${crypto.randomUUID().slice(0, 8)}`,
      orderId,
      status: 'cancelled',
      note: verify.message,
      actor: 'درگاه زرین‌پال',
      createdAt: now,
    });

    return { ok: false, orderNumber: orderRow.orderNumber, message: verify.message };
  });
}

export async function pgHydrateOrders(orderRows: Array<typeof schema.orders.$inferSelect>): Promise<Order[]> {
  if (orderRows.length === 0) return [];
  const db = getDb();
  const ids = orderRows.map((o) => o.id);
  const [itemsRows, eventRows] = await Promise.all([
    db.select().from(schema.orderItems).where(inArray(schema.orderItems.orderId, ids)),
    db.select().from(schema.trackingEvents).where(inArray(schema.trackingEvents.orderId, ids)).orderBy(asc(schema.trackingEvents.createdAt)),
  ]);

  return orderRows.map((o) => ({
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
    paymentStatus: o.paymentStatus as Order['paymentStatus'],
    status: o.status as OrderStatus,
    trackingCode: o.trackingCode,
    items: itemsRows
      .filter((i) => i.orderId === o.id)
      .map((i) => ({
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
    statusHistory: eventRows
      .filter((e) => e.orderId === o.id)
      .map((e) => ({
        status: e.status as OrderStatus,
        note: e.note,
        actor: e.actor,
        timestamp: e.createdAt.toISOString(),
      })),
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  }));
}

export async function pgGetAdminDashboardData() {
  const db = getDb();
  const [
    orderRows,
    prodRows,
    catRows,
    brandRows,
    payRows,
    couponRows,
    userRows,
    cmsRows,
    auditRows,
    visitRows,
    movementRows,
    settings,
  ] = await Promise.all([
    db.select().from(schema.orders).orderBy(desc(schema.orders.createdAt)),
    db.select().from(schema.products).orderBy(desc(schema.products.createdAt)),
    db.select().from(schema.categories).orderBy(asc(schema.categories.sortOrder)),
    db.select().from(schema.brands),
    db.select().from(schema.paymentTransactions).orderBy(desc(schema.paymentTransactions.createdAt)),
    db.select().from(schema.coupons).orderBy(desc(schema.coupons.createdAt)),
    db.select().from(schema.users).where(eq(schema.users.role, 'customer')),
    db.select().from(schema.cmsPages),
    db.select().from(schema.auditLogs).orderBy(desc(schema.auditLogs.createdAt)).limit(50),
    db.select().from(schema.siteVisits).orderBy(desc(schema.siteVisits.createdAt)).limit(3000),
    db.select().from(schema.inventoryMovements).orderBy(desc(schema.inventoryMovements.createdAt)).limit(40),
    pgGetStoreSettings(),
  ]);

  const [orders, products] = await Promise.all([pgHydrateOrders(orderRows), hydrateProducts(prodRows)]);

  const categories: Category[] = catRows.map((c) => ({
    ...c,
    seo: { title: c.nameFa, description: c.description, canonicalSlug: c.slug, keywords: [] },
  }));

  const payments: PaymentTransaction[] = payRows.map((p) => ({
    id: p.id,
    orderId: p.orderId,
    orderNumber: p.orderNumber,
    provider: p.provider,
    authority: p.authority,
    refId: p.refId,
    amountToman: p.amountToman,
    status: p.status as PaymentTransaction['status'],
    mode: p.mode,
    gatewayMessage: p.gatewayMessage,
    createdAt: p.createdAt.toISOString(),
    verifiedAt: p.verifiedAt ? p.verifiedAt.toISOString() : null,
  }));

  const coupons: Coupon[] = couponRows.map((c) => ({
    id: c.id,
    code: c.code,
    title: c.title,
    type: c.type,
    value: c.value,
    minPurchaseToman: c.minPurchaseToman,
    categoryId: c.categoryId,
    expiresAt: c.expiresAt.toISOString(),
    isActive: c.isActive,
    usageCount: c.usageCount,
  }));

  const customers: PublicUser[] = userRows.map((u) => ({
    id: u.id,
    mobile: u.mobile,
    email: u.email,
    fullName: u.fullName,
    role: u.role,
    createdAt: u.createdAt.toISOString(),
  }));

  const cmsPages: CmsPage[] = cmsRows.map((p) => ({
    slug: p.slug,
    titleFa: p.titleFa,
    subtitle: p.subtitle,
    content: p.content,
    seo: { title: p.titleFa, description: p.subtitle, canonicalSlug: p.slug, keywords: [] },
    updatedAt: p.updatedAt.toISOString(),
  }));

  const siteVisits: SiteVisitRecord[] = visitRows.map((v) => ({
    id: v.id,
    visitorKey: v.visitorKey,
    userId: v.userId,
    route: v.route,
    productId: v.productId,
    productSlug: v.productSlug,
    categorySlug: v.categorySlug,
    referrer: v.referrer,
    createdAt: v.createdAt.toISOString(),
  }));

  const inventoryMovements: InventoryMovement[] = movementRows.map((m) => ({
    id: m.id,
    variantId: m.variantId,
    productId: m.productId,
    delta: m.delta,
    stockAfter: m.stockAfter,
    reason: m.reason,
    referenceType: m.referenceType,
    referenceId: m.referenceId,
    actorId: m.actorId,
    createdAt: m.createdAt.toISOString(),
  }));

  return {
    orders,
    products,
    categories,
    brands: brandRows,
    payments,
    coupons,
    customers,
    cmsPages,
    auditLogs: auditRows.map((a) => ({
      id: a.id,
      actorId: a.actorId,
      actorLabel: a.actorLabel,
      action: a.action,
      entityType: a.entityType,
      entityId: a.entityId,
      details: a.details,
      createdAt: a.createdAt.toISOString(),
    })),
    siteVisits,
    inventoryMovements,
    settings,
  };
}

export async function pgGetAccountData(userId: string, _mobile: string): Promise<{
  addresses: Address[];
  orders: Order[];
  payments: PaymentTransaction[];
  wishlistIds: string[];
}> {
  const db = getDb();
  const [addrRows, orderRows, wlRows] = await Promise.all([
    db.select().from(schema.addresses).where(eq(schema.addresses.userId, userId)),
    db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.userId, userId))
      .orderBy(desc(schema.orders.createdAt)),
    db.select().from(schema.wishlists).where(eq(schema.wishlists.ownerKey, `user:${userId}`)),
  ]);

  const orders = await pgHydrateOrders(orderRows);
  const orderIds = orders.map((o) => o.id);
  const payRows = orderIds.length
    ? await db.select().from(schema.paymentTransactions).where(inArray(schema.paymentTransactions.orderId, orderIds))
    : [];

  return {
    addresses: addrRows.map((a) => ({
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
    })),
    orders,
    payments: payRows.map((p) => ({
      id: p.id,
      orderId: p.orderId,
      orderNumber: p.orderNumber,
      provider: p.provider,
      authority: p.authority,
      refId: p.refId,
      amountToman: p.amountToman,
      status: p.status as PaymentTransaction['status'],
      mode: p.mode,
      gatewayMessage: p.gatewayMessage,
      createdAt: p.createdAt.toISOString(),
      verifiedAt: p.verifiedAt ? p.verifiedAt.toISOString() : null,
    })),
    wishlistIds: wlRows.map((w) => w.productId),
  };
}

export async function pgCleanupExpiredSessions() {
  const db = getDb();
  await db.delete(schema.sessions).where(lte(schema.sessions.expiresAt, new Date()));
}

export async function pgUpsertSystemUpdate(record: SystemUpdateRecord) {
  const db = getDb();
  await db
    .insert(schema.systemUpdates)
    .values({
      id: record.id,
      previousVersion: record.previousVersion,
      targetVersion: record.targetVersion,
      releaseId: record.releaseId,
      channel: record.channel,
      status: record.status,
      initiatedById: record.initiatedById,
      initiatedByLabel: record.initiatedByLabel,
      checksumVerified: record.checksumVerified,
      backupId: record.backupId,
      backupPath: record.backupPath,
      migrationResult: record.migrationResult,
      healthCheckResult: record.healthCheckResult,
      errorDetails: record.errorDetails,
      logs: record.logs,
      startedAt: new Date(record.startedAt),
      finishedAt: record.finishedAt ? new Date(record.finishedAt) : null,
    })
    .onConflictDoUpdate({
      target: schema.systemUpdates.id,
      set: {
        status: record.status,
        checksumVerified: record.checksumVerified,
        backupId: record.backupId,
        backupPath: record.backupPath,
        migrationResult: record.migrationResult,
        healthCheckResult: record.healthCheckResult,
        errorDetails: record.errorDetails,
        logs: record.logs,
        finishedAt: record.finishedAt ? new Date(record.finishedAt) : null,
      },
    });
}

export async function pgListSystemUpdates(limit = 30): Promise<SystemUpdateRecord[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.systemUpdates)
    .orderBy(desc(schema.systemUpdates.startedAt))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    previousVersion: r.previousVersion,
    targetVersion: r.targetVersion,
    releaseId: r.releaseId,
    channel: r.channel,
    status: r.status as UpdateStatus,
    initiatedById: r.initiatedById,
    initiatedByLabel: r.initiatedByLabel,
    checksumVerified: r.checksumVerified,
    backupId: r.backupId,
    backupPath: r.backupPath,
    migrationResult: r.migrationResult,
    healthCheckResult: r.healthCheckResult,
    errorDetails: r.errorDetails,
    logs: Array.isArray(r.logs) ? r.logs : [],
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  }));
}

export async function pgInsertAuditLog(params: {
  actorId: string;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
}) {
  const db = getDb();
  await db.insert(schema.auditLogs).values({
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    actorId: params.actorId,
    actorLabel: params.actorLabel,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    details: params.details,
  });
}

export async function pgRecordSiteVisit(params: {
  visitorKey: string;
  userId: string | null;
  route: string;
  productId: string | null;
  productSlug: string | null;
  categorySlug: string | null;
  referrer: string;
  userAgent: string;
}) {
  const db = getDb();
  const [recent] = await db
    .select({ id: schema.siteVisits.id, createdAt: schema.siteVisits.createdAt })
    .from(schema.siteVisits)
    .where(and(eq(schema.siteVisits.visitorKey, params.visitorKey), eq(schema.siteVisits.route, params.route)))
    .orderBy(desc(schema.siteVisits.createdAt))
    .limit(1);

  if (recent && Date.now() - recent.createdAt.getTime() < 90_000 && !params.productId) {
    return;
  }

  let validProductId = params.productId;
  if (validProductId) {
    const [pRow] = await db.select({ id: schema.products.id }).from(schema.products).where(eq(schema.products.id, validProductId));
    if (!pRow) validProductId = null;
  }

  await db.insert(schema.siteVisits).values({
    id: `vis-${crypto.randomUUID().slice(0, 10)}`,
    visitorKey: params.visitorKey,
    userId: params.userId,
    route: params.route.slice(0, 64),
    productId: validProductId,
    productSlug: params.productSlug ? params.productSlug.slice(0, 160) : null,
    categorySlug: params.categorySlug ? params.categorySlug.slice(0, 120) : null,
    referrer: params.referrer.slice(0, 240),
    userAgent: params.userAgent.slice(0, 240),
  });
}

export async function pgAdjustVariantInventory(params: {
  variantId: string;
  mode: 'delta' | 'set';
  amount: number;
  reason?: string;
  actorId: string;
  actorLabel: string;
}): Promise<{ variant: ProductVariant; movement: InventoryMovement; product: Product }> {
  const db = getDb();
  return db.transaction(async (tx) => {
    const lockedRes = await tx.execute(
      sql`SELECT id, product_id, sku, barcode, size, color_name, color_hex, stock, price_override_toman FROM product_variants WHERE id = ${params.variantId} FOR UPDATE`,
    );
    const locked = lockedRes.rows[0] as
      | {
          id: string;
          product_id: string;
          sku: string;
          barcode: string;
          size: string;
          color_name: string;
          color_hex: string;
          stock: number;
          price_override_toman: number | null;
        }
      | undefined;

    if (!locked) throw new Error('VARIANT_NOT_FOUND');

    const [prodRow] = await tx.select().from(schema.products).where(eq(schema.products.id, locked.product_id));
    if (!prodRow) throw new Error('PRODUCT_NOT_FOUND');

    const rounded = Math.round(params.amount);
    const nextStock = params.mode === 'set' ? rounded : locked.stock + rounded;
    if (!Number.isFinite(nextStock) || nextStock < 0) {
      throw new Error('NEGATIVE_STOCK');
    }

    const delta = nextStock - locked.stock;
    await tx
      .update(schema.productVariants)
      .set({ stock: nextStock })
      .where(eq(schema.productVariants.id, locked.id));

    const now = new Date();
    const reasonText =
      params.reason?.trim() ||
      (delta > 0 ? 'افزایش دستی موجودی انبار' : delta < 0 ? 'کاهش دستی موجودی انبار' : 'ثبت موجودی انبار');
    const movementId = `mov-${crypto.randomUUID().slice(0, 8)}`;

    await tx.insert(schema.inventoryMovements).values({
      id: movementId,
      variantId: locked.id,
      productId: locked.product_id,
      delta,
      stockAfter: nextStock,
      reason: reasonText,
      referenceType: 'admin_adjustment',
      referenceId: locked.id,
      actorId: params.actorId,
      createdAt: now,
    });

    await tx.insert(schema.auditLogs).values({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      actorId: params.actorId,
      actorLabel: params.actorLabel,
      action: 'INVENTORY_ADJUSTED',
      entityType: 'product_variant',
      entityId: locked.id,
      details: `تغییر موجودی «${prodRow.titleFa}» (${locked.size} · ${locked.color_name}) از ${locked.stock} به ${nextStock}`,
      createdAt: now,
    });

    const [hydratedProd] = await hydrateProducts([prodRow]);
    const updatedVariant = hydratedProd.variants.find((v) => v.id === locked.id)!;
    return {
      variant: updatedVariant,
      product: hydratedProd,
      movement: {
        id: movementId,
        variantId: locked.id,
        productId: locked.product_id,
        delta,
        stockAfter: nextStock,
        reason: reasonText,
        referenceType: 'admin_adjustment',
        referenceId: locked.id,
        actorId: params.actorId,
        createdAt: now.toISOString(),
        productTitle: prodRow.titleFa,
        variantLabel: `سایز ${locked.size} · ${locked.color_name}`,
        sku: locked.sku,
      },
    };
  });
}
