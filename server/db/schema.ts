import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  FabricPreset,
  FittingAssetKind,
  GarmentPreparationStatus,
  MannequinBodyType,
  Order,
  SizeGuideRow,
} from '../../src/types/ecommerce.ts';

// 1. Users & Customer Profiles
export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    mobile: text('mobile').notNull(),
    email: text('email').notNull().default(''),
    fullName: text('full_name').notNull(),
    role: text('role').$type<'customer' | 'admin'>().notNull().default('customer'),
    passwordHash: text('password_hash').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_mobile_uidx').on(t.mobile), index('users_role_idx').on(t.role)],
);

export const customerProfiles = pgTable('customer_profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  nationalCode: text('national_code').default(''),
  birthDateJalali: text('birth_date_jalali').default(''),
  preferredBraSize: text('preferred_bra_size').default(''),
  preferredApparelSize: text('preferred_apparel_size').default(''),
  newsletterOptIn: boolean('newsletter_opt_in').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const addresses = pgTable(
  'addresses',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    recipientName: text('recipient_name').notNull(),
    mobile: text('mobile').notNull(),
    province: text('province').notNull(),
    city: text('city').notNull(),
    streetAddress: text('street_address').notNull(),
    postalCode: text('postal_code').notNull().default(''),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('addresses_user_idx').on(t.userId)],
);

// 2. Server-Side Sessions & OTP Authentication Records
export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<'customer' | 'admin'>().notNull().default('customer'),
    isEnvAdmin: boolean('is_env_admin').notNull().default(false),
    ipAddress: text('ip_address').default(''),
    userAgent: text('user_agent').default(''),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_uidx').on(t.tokenHash),
    index('sessions_user_idx').on(t.userId),
    index('sessions_expires_idx').on(t.expiresAt),
  ],
);

export const otpChallenges = pgTable(
  'otp_challenges',
  {
    id: text('id').primaryKey(),
    mobile: text('mobile').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('otp_mobile_idx').on(t.mobile)],
);

// 3. Catalog: Categories, Brands, Products, Images, Variants & Inventory Movements
export const categories = pgTable(
  'categories',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    nameFa: text('name_fa').notNull(),
    nameEn: text('name_en').notNull().default(''),
    description: text('description').notNull().default(''),
    parentId: text('parent_id'),
    sortOrder: integer('sort_order').notNull().default(0),
    imageUrl: text('image_url').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('categories_slug_uidx').on(t.slug)],
);

export const brands = pgTable(
  'brands',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    nameFa: text('name_fa').notNull(),
    nameEn: text('name_en').notNull().default(''),
    country: text('country').notNull().default(''),
    description: text('description').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('brands_slug_uidx').on(t.slug)],
);

export const products = pgTable(
  'products',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    titleFa: text('title_fa').notNull(),
    titleEn: text('title_en').notNull().default(''),
    sku: text('sku').notNull(),
    brandId: text('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'restrict' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    shortSubtitle: text('short_subtitle').notNull().default(''),
    description: text('description').notNull().default(''),
    materialInfo: text('material_info').notNull().default(''),
    careInstructions: text('care_instructions').notNull().default(''),
    basePriceToman: integer('base_price_toman').notNull(),
    discountPriceToman: integer('discount_price_toman'),
    discountEndsAt: timestamp('discount_ends_at', { withTimezone: true }),
    isFeatured: boolean('is_featured').notNull().default(false),
    isBestSeller: boolean('is_best_seller').notNull().default(false),
    isNewArrival: boolean('is_new_arrival').notNull().default(true),
    isPublished: boolean('is_published').notNull().default(true),
    badgeText: text('badge_text'),
    sizeGuide: jsonb('size_guide').$type<SizeGuideRow[]>().notNull().default([]),
    ratingAvg: numeric('rating_avg', { precision: 3, scale: 2 }).notNull().default('5.00'),
    reviewCount: integer('review_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('products_slug_uidx').on(t.slug),
    uniqueIndex('products_sku_uidx').on(t.sku),
    index('products_category_idx').on(t.categoryId),
    index('products_brand_idx').on(t.brandId),
    index('products_published_idx').on(t.isPublished),
  ],
);

export const productImages = pgTable(
  'product_images',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    altText: text('alt_text').notNull().default(''),
    sortOrder: integer('sort_order').notNull().default(0),
    isPrimary: boolean('is_primary').notNull().default(false),
  },
  (t) => [index('product_images_prod_idx').on(t.productId)],
);

export const productVariants = pgTable(
  'product_variants',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    sku: text('sku').notNull(),
    barcode: text('barcode').notNull().default(''),
    size: text('size').notNull(),
    colorName: text('color_name').notNull(),
    colorHex: text('color_hex').notNull(),
    stock: integer('stock').notNull().default(0),
    priceOverrideToman: integer('price_override_toman'),
  },
  (t) => [
    uniqueIndex('product_variants_sku_uidx').on(t.sku),
    uniqueIndex('product_variants_combo_uidx').on(t.productId, t.size, t.colorName),
    index('product_variants_prod_idx').on(t.productId),
  ],
);

export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: text('id').primaryKey(),
    variantId: text('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    stockAfter: integer('stock_after').notNull(),
    reason: text('reason').notNull(),
    referenceType: text('reference_type').notNull().default('system'),
    referenceId: text('reference_id').notNull().default(''),
    actorId: text('actor_id').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('inv_movements_variant_idx').on(t.variantId),
    index('inv_movements_created_idx').on(t.createdAt),
  ],
);

// 4. Shopping Carts & Wishlists
export const carts = pgTable(
  'carts',
  {
    id: text('id').primaryKey(), // e.g., user:<id> or guest:<id>
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    discreetPackaging: boolean('discreet_packaging').notNull().default(true),
    neutralSenderLabel: boolean('neutral_sender_label').notNull().default(true),
    giftNote: text('gift_note').notNull().default(''),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('carts_user_idx').on(t.userId)],
);

export const cartItems = pgTable(
  'cart_items',
  {
    id: text('id').primaryKey(),
    cartId: text('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    variantId: text('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').notNull().default(1),
  },
  (t) => [
    uniqueIndex('cart_items_cart_variant_uidx').on(t.cartId, t.variantId),
    index('cart_items_cart_idx').on(t.cartId),
  ],
);

export const wishlists = pgTable(
  'wishlists',
  {
    id: text('id').primaryKey(),
    ownerKey: text('owner_key').notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('wishlists_owner_prod_uidx').on(t.ownerKey, t.productId),
    index('wishlists_owner_idx').on(t.ownerKey),
  ],
);

// 5. Coupons, Shipping, Orders, Payments & Tracking
export const coupons = pgTable(
  'coupons',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull(),
    title: text('title').notNull(),
    type: text('type').$type<'percent' | 'fixed'>().notNull(),
    value: integer('value').notNull(),
    minPurchaseToman: integer('min_purchase_toman').notNull().default(0),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    usageCount: integer('usage_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('coupons_code_uidx').on(t.code)],
);

export const shippingMethods = pgTable(
  'shipping_methods',
  {
    id: text('id').primaryKey(),
    code: text('code').$type<'post_pishtaz' | 'tipax' | 'tehran_discreet'>().notNull(),
    titleFa: text('title_fa').notNull(),
    carrierName: text('carrier_name').notNull(),
    estimatedDays: text('estimated_days').notNull(),
    costToman: integer('cost_toman').notNull(),
    freeThresholdToman: integer('free_threshold_toman'),
    supportsDiscreet: boolean('supports_discreet').notNull().default(true),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [uniqueIndex('shipping_methods_code_uidx').on(t.code)],
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    orderNumber: text('order_number').notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    customerName: text('customer_name').notNull(),
    customerMobile: text('customer_mobile').notNull(),
    customerEmail: text('customer_email').notNull().default(''),
    shippingAddress: jsonb('shipping_address').$type<Order['shippingAddress']>().notNull(),
    shippingMethodId: text('shipping_method_id')
      .notNull()
      .references(() => shippingMethods.id, { onDelete: 'restrict' }),
    shippingMethodTitle: text('shipping_method_title').notNull(),
    carrierName: text('carrier_name').notNull(),
    shippingCostToman: integer('shipping_cost_toman').notNull(),
    discreetPackaging: boolean('discreet_packaging').notNull().default(true),
    neutralSenderLabel: boolean('neutral_sender_label').notNull().default(true),
    giftNote: text('gift_note').notNull().default(''),
    subtotalToman: integer('subtotal_toman').notNull(),
    discountToman: integer('discount_toman').notNull().default(0),
    couponCode: text('coupon_code'),
    totalToman: integer('total_toman').notNull(),
    paymentMethod: text('payment_method')
      .$type<'zarinpal' | 'snapppay' | 'digipay' | 'cod'>()
      .notNull(),
    paymentStatus: text('payment_status').notNull(),
    status: text('status').notNull(),
    trackingCode: text('tracking_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('orders_number_uidx').on(t.orderNumber),
    index('orders_user_idx').on(t.userId),
    index('orders_mobile_idx').on(t.customerMobile),
    index('orders_status_idx').on(t.status),
  ],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    variantId: text('variant_id')
      .notNull()
      .references(() => productVariants.id, { onDelete: 'restrict' }),
    sku: text('sku').notNull(),
    titleFa: text('title_fa').notNull(),
    imageUrl: text('image_url').notNull().default(''),
    size: text('size').notNull(),
    colorName: text('color_name').notNull(),
    quantity: integer('quantity').notNull(),
    unitPriceToman: integer('unit_price_toman').notNull(),
    lineTotalToman: integer('line_total_toman').notNull(),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)],
);

export const couponRedemptions = pgTable(
  'coupon_redemptions',
  {
    id: text('id').primaryKey(),
    couponId: text('coupon_id')
      .notNull()
      .references(() => coupons.id, { onDelete: 'cascade' }),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    discountToman: integer('discount_toman').notNull(),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('coupon_redemptions_order_uidx').on(t.orderId)],
);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    orderNumber: text('order_number').notNull(),
    provider: text('provider').$type<'zarinpal' | 'snapppay' | 'digipay' | 'cod'>().notNull(),
    authority: text('authority'),
    refId: text('ref_id'),
    amountToman: integer('amount_toman').notNull(),
    status: text('status').notNull(),
    mode: text('mode').$type<'live' | 'unconfigured' | 'cod'>().notNull(),
    gatewayMessage: text('gateway_message').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
  },
  (t) => [
    index('payments_order_idx').on(t.orderId),
    uniqueIndex('payments_authority_uidx').on(t.authority),
  ],
);

export const shipments = pgTable(
  'shipments',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    carrierName: text('carrier_name').notNull(),
    trackingCode: text('tracking_code'),
    status: text('status').notNull(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('shipments_order_uidx').on(t.orderId)],
);

export const trackingEvents = pgTable(
  'tracking_events',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    shipmentId: text('shipment_id').references(() => shipments.id, { onDelete: 'set null' }),
    status: text('status').notNull(),
    note: text('note').notNull(),
    actor: text('actor').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('tracking_events_order_idx').on(t.orderId)],
);

// 6. Reviews, CMS, SEO, Settings & Audit Logs
export const reviews = pgTable(
  'reviews',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    userName: text('user_name').notNull(),
    rating: integer('rating').notNull(),
    title: text('title').notNull(),
    comment: text('comment').notNull(),
    isVerifiedPurchase: boolean('is_verified_purchase').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('reviews_product_idx').on(t.productId)],
);

export const cmsPages = pgTable('cms_pages', {
  slug: text('slug').primaryKey(),
  titleFa: text('title_fa').notNull(),
  subtitle: text('subtitle').notNull().default(''),
  content: text('content').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const banners = pgTable('banners', {
  id: text('id').primaryKey(),
  titleFa: text('title_fa').notNull(),
  subtitleFa: text('subtitle_fa').notNull().default(''),
  ctaLabel: text('cta_label').notNull().default(''),
  targetCategorySlug: text('target_category_slug').notNull().default('all'),
  imageUrl: text('image_url').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const newsletterSubscribers = pgTable(
  'newsletter_subscribers',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('newsletter_email_uidx').on(t.email)],
);

export const seoMetadata = pgTable(
  'seo_metadata',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type').$type<'product' | 'category' | 'cms'>().notNull(),
    entityId: text('entity_id').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    canonicalSlug: text('canonical_slug').notNull(),
    keywords: jsonb('keywords').$type<string[]>().notNull().default([]),
  },
  (t) => [uniqueIndex('seo_entity_uidx').on(t.entityType, t.entityId)],
);

export const storeSettings = pgTable('store_settings', {
  id: text('id').primaryKey(),
  storeNameFa: text('store_name_fa').notNull().default('نارین'),
  supportPhone: text('support_phone').notNull(),
  supportEmail: text('support_email').notNull(),
  freeShippingThresholdToman: integer('free_shipping_threshold_toman').notNull().default(3500000),
  codEnabled: boolean('cod_enabled').notNull().default(true),
  zarinpalEnabled: boolean('zarinpal_enabled').notNull().default(true),
  snapppayEnabled: boolean('snapppay_enabled').notNull().default(false),
  digipayEnabled: boolean('digipay_enabled').notNull().default(false),
  announcementBarText: text('announcement_bar_text').notNull().default(''),
  announcementBarActive: boolean('announcement_bar_active').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id').notNull(),
    actorLabel: text('actor_label').notNull(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    details: text('details').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_created_idx').on(t.createdAt)],
);

export const systemUpdates = pgTable(
  'system_updates',
  {
    id: text('id').primaryKey(),
    previousVersion: text('previous_version').notNull(),
    targetVersion: text('target_version').notNull(),
    releaseId: text('release_id').notNull(),
    channel: text('channel').$type<'stable' | 'beta'>().notNull().default('stable'),
    status: text('status').notNull(),
    initiatedById: text('initiated_by_id').notNull(),
    initiatedByLabel: text('initiated_by_label').notNull(),
    checksumVerified: boolean('checksum_verified').notNull().default(false),
    backupId: text('backup_id'),
    backupPath: text('backup_path'),
    migrationResult: text('migration_result').notNull().default('pending'),
    healthCheckResult: text('health_check_result').notNull().default('pending'),
    errorDetails: text('error_details'),
    logs: jsonb('logs').$type<string[]>().notNull().default([]),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('system_updates_started_idx').on(t.startedAt),
    index('system_updates_status_idx').on(t.status),
  ],
);

export const siteVisits = pgTable(
  'site_visits',
  {
    id: text('id').primaryKey(),
    visitorKey: text('visitor_key').notNull(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    route: text('route').notNull().default('home'),
    productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
    productSlug: text('product_slug'),
    categorySlug: text('category_slug'),
    referrer: text('referrer').notNull().default(''),
    userAgent: text('user_agent').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('site_visits_created_idx').on(t.createdAt),
    index('site_visits_visitor_idx').on(t.visitorKey),
    index('site_visits_product_idx').on(t.productId),
  ],
);

// 7. Self-Hosted 3D Virtual Fitting Engine & NARIN 3D STUDIO
export const virtualFittingAssets = pgTable(
  'virtual_fitting_assets',
  {
    id: text('id').primaryKey(),
    assetKind: text('asset_kind').$type<FittingAssetKind>().notNull(),
    originalFilename: text('original_filename').notNull(),
    storageKey: text('storage_key').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    glbVersion: integer('glb_version'),
    meshCount: integer('mesh_count').notNull().default(0),
    triangleCount: integer('triangle_count').notNull().default(0),
    morphTargets: jsonb('morph_targets').$type<string[]>().notNull().default([]),
    uploadedById: text('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('vf_assets_kind_idx').on(t.assetKind),
    uniqueIndex('vf_assets_storage_key_uidx').on(t.storageKey),
  ],
);

export const virtualAvatars = pgTable(
  'virtual_avatars',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    nameFa: text('name_fa').notNull(),
    nameEn: text('name_en').notNull(),
    description: text('description').notNull().default(''),
    defaultBodyType: text('default_body_type').$type<MannequinBodyType>().notNull().default('regular'),
    supportedBodyTypes: jsonb('supported_body_types')
      .$type<MannequinBodyType[]>()
      .notNull()
      .default(['slim', 'regular', 'curvy', 'plus_size']),
    morphTargetNames: jsonb('morph_target_names')
      .$type<Record<MannequinBodyType, string>>()
      .notNull()
      .default({ slim: 'Slim', regular: 'Regular', curvy: 'Curvy', plus_size: 'PlusSize' }),
    baseAssetId: text('base_asset_id').references(() => virtualFittingAssets.id, { onDelete: 'set null' }),
    defaultSkinHex: text('default_skin_hex').notNull().default('#EAD4C3'),
    heightCm: integer('height_cm').notNull().default(170),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('vf_avatars_slug_uidx').on(t.slug)],
);

export const virtualGarments = pgTable(
  'virtual_garments',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    avatarId: text('avatar_id')
      .notNull()
      .references(() => virtualAvatars.id, { onDelete: 'restrict' }),
    glbAssetId: text('glb_asset_id').references(() => virtualFittingAssets.id, { onDelete: 'set null' }),
    titleFa: text('title_fa').notNull(),
    preparationStatus: text('preparation_status')
      .$type<GarmentPreparationStatus>()
      .notNull()
      .default('no_3d_model'),
    is3dEnabled: boolean('is_3d_enabled').notNull().default(false),
    positionX: doublePrecision('position_x').notNull().default(0),
    positionY: doublePrecision('position_y').notNull().default(0),
    positionZ: doublePrecision('position_z').notNull().default(0),
    rotationX: doublePrecision('rotation_x').notNull().default(0),
    rotationY: doublePrecision('rotation_y').notNull().default(0),
    rotationZ: doublePrecision('rotation_z').notNull().default(0),
    scaleX: doublePrecision('scale_x').notNull().default(1),
    scaleY: doublePrecision('scale_y').notNull().default(1),
    scaleZ: doublePrecision('scale_z').notNull().default(1),
    fabricType: text('fabric_type').notNull().default(''),
    drapeNotes: text('drape_notes').notNull().default(''),
    sourceWorkflow: text('source_workflow').notNull().default('Blender / Marvelous Designer GLB'),
    validationError: text('validation_error'),
    assetVersion: integer('asset_version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('vf_garments_product_uidx').on(t.productId),
    index('vf_garments_status_idx').on(t.preparationStatus),
  ],
);

export const garmentMaterials = pgTable(
  'garment_materials',
  {
    id: text('id').primaryKey(),
    garmentId: text('garment_id')
      .notNull()
      .references(() => virtualGarments.id, { onDelete: 'cascade' }),
    nameFa: text('name_fa').notNull(),
    fabricPreset: text('fabric_preset').$type<FabricPreset>().notNull().default('silk'),
    baseColorHex: text('base_color_hex').notNull().default('#C89B9B'),
    roughness: doublePrecision('roughness').notNull().default(0.35),
    metalness: doublePrecision('metalness').notNull().default(0.02),
    sheen: doublePrecision('sheen').notNull().default(0.75),
    sheenRoughness: doublePrecision('sheen_roughness').notNull().default(0.4),
    opacity: doublePrecision('opacity').notNull().default(1),
    albedoAssetId: text('albedo_asset_id').references(() => virtualFittingAssets.id, { onDelete: 'set null' }),
    normalAssetId: text('normal_asset_id').references(() => virtualFittingAssets.id, { onDelete: 'set null' }),
    roughnessAssetId: text('roughness_asset_id').references(() => virtualFittingAssets.id, { onDelete: 'set null' }),
    aoAssetId: text('ao_asset_id').references(() => virtualFittingAssets.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('garment_materials_garment_idx').on(t.garmentId)],
);

export const garmentVariants = pgTable(
  'garment_variants',
  {
    id: text('id').primaryKey(),
    garmentId: text('garment_id')
      .notNull()
      .references(() => virtualGarments.id, { onDelete: 'cascade' }),
    productVariantId: text('product_variant_id').references(() => productVariants.id, { onDelete: 'set null' }),
    colorName: text('color_name').notNull(),
    colorHex: text('color_hex').notNull(),
    materialId: text('material_id').references(() => garmentMaterials.id, { onDelete: 'set null' }),
    meshTargetName: text('mesh_target_name'),
    isDefault: boolean('is_default').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
  },
  (t) => [index('garment_variants_garment_idx').on(t.garmentId)],
);

export const garmentSizes = pgTable(
  'garment_sizes',
  {
    id: text('id').primaryKey(),
    garmentId: text('garment_id')
      .notNull()
      .references(() => virtualGarments.id, { onDelete: 'cascade' }),
    sizeLabel: text('size_label').notNull(),
    bodyType: text('body_type').$type<MannequinBodyType>().notNull().default('regular'),
    scaleX: doublePrecision('scale_x').notNull().default(1),
    scaleY: doublePrecision('scale_y').notNull().default(1),
    scaleZ: doublePrecision('scale_z').notNull().default(1),
    offsetX: doublePrecision('offset_x').notNull().default(0),
    offsetY: doublePrecision('offset_y').notNull().default(0),
    offsetZ: doublePrecision('offset_z').notNull().default(0),
    fitNotesFa: text('fit_notes_fa').notNull().default(''),
  },
  (t) => [index('garment_sizes_garment_idx').on(t.garmentId)],
);

export const virtualFittingSettings = pgTable('virtual_fitting_settings', {
  id: text('id').primaryKey(),
  enable3dStorefront: boolean('enable_3d_storefront').notNull().default(true),
  defaultAvatarId: text('default_avatar_id'),
  defaultBodyType: text('default_body_type').$type<MannequinBodyType>().notNull().default('regular'),
  studioLightingPreset: text('studio_lighting_preset')
    .$type<'atelier_warm' | 'daylight_soft' | 'editorial_contrast'>()
    .notNull()
    .default('atelier_warm'),
  backgroundHex: text('background_hex').notNull().default('#F5EFE6'),
  maxGlbSizeMb: integer('max_glb_size_mb').notNull().default(50),
  allowMobile3d: boolean('allow_mobile_3d').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Drizzle Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  profile: one(customerProfiles, { fields: [users.id], references: [customerProfiles.userId] }),
  addresses: many(addresses),
  sessions: many(sessions),
  orders: many(orders),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  category: one(categories, { fields: [products.categoryId], references: [categories.id] }),
  brand: one(brands, { fields: [products.brandId], references: [brands.id] }),
  images: many(productImages),
  variants: many(productVariants),
  reviews: many(reviews),
}));

export const productImagesRelations = relations(productImages, ({ one }) => ({
  product: one(products, { fields: [productImages.productId], references: [products.id] }),
}));

export const productVariantsRelations = relations(productVariants, ({ one, many }) => ({
  product: one(products, { fields: [productVariants.productId], references: [products.id] }),
  inventoryMovements: many(inventoryMovements),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  user: one(users, { fields: [orders.userId], references: [users.id] }),
  items: many(orderItems),
  payments: many(paymentTransactions),
  shipment: one(shipments, { fields: [orders.id], references: [shipments.orderId] }),
  trackingEvents: many(trackingEvents),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
  product: one(products, { fields: [orderItems.productId], references: [products.id] }),
  variant: one(productVariants, { fields: [orderItems.variantId], references: [productVariants.id] }),
}));
