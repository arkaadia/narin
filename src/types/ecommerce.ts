export type UserRole = 'customer' | 'admin';

export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'processing'
  | 'preparing_shipment'
  | 'shipped'
  | 'delivered'
  | 'cancelled'
  | 'returned'
  | 'refunded';

export type PaymentProviderId = 'zarinpal' | 'snapppay' | 'digipay' | 'cod';

export type PaymentTransactionStatus =
  | 'initiated'
  | 'verified'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'cod_pending';

export interface SeoMeta {
  title: string;
  description: string;
  canonicalSlug: string;
  keywords: string[];
}

export interface Category {
  id: string;
  slug: string;
  nameFa: string;
  nameEn: string;
  description: string;
  parentId: string | null;
  sortOrder: number;
  imageUrl: string;
  seo: SeoMeta;
}

export interface Brand {
  id: string;
  slug: string;
  nameFa: string;
  nameEn: string;
  country: string;
  description: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku: string;
  barcode: string;
  size: string;
  colorName: string;
  colorHex: string;
  stock: number;
  priceOverrideToman?: number;
}

export interface SizeGuideRow {
  size: string;
  bustCm: string;
  underbustCm: string;
  waistCm: string;
  hipCm: string;
}

export interface Product {
  id: string;
  slug: string;
  titleFa: string;
  titleEn: string;
  sku: string;
  brandId: string;
  categoryId: string;
  shortSubtitle: string;
  description: string;
  materialInfo: string;
  careInstructions: string;
  basePriceToman: number;
  discountPriceToman: number | null;
  discountEndsAt: string | null;
  isFeatured: boolean;
  isBestSeller: boolean;
  isNewArrival: boolean;
  isPublished: boolean;
  badgeText: string | null;
  images: string[];
  variants: ProductVariant[];
  sizeGuide: SizeGuideRow[];
  seo: SeoMeta;
  ratingAvg: number;
  reviewCount: number;
  createdAt: string;
}

export interface Review {
  id: string;
  productId: string;
  userId?: string;
  userName: string;
  rating: number;
  title: string;
  comment: string;
  isVerifiedPurchase: boolean;
  createdAt: string;
}

export interface User {
  id: string;
  mobile: string;
  email: string;
  fullName: string;
  role: UserRole;
  passwordHash: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  mobile: string;
  email: string;
  fullName: string;
  role: UserRole;
  createdAt: string;
}

export interface Address {
  id: string;
  userId: string;
  title: string;
  recipientName: string;
  mobile: string;
  province: string;
  city: string;
  streetAddress: string;
  postalCode: string;
  isDefault: boolean;
}

export interface CartItem {
  variantId: string;
  productId: string;
  quantity: number;
}

export interface CartRecord {
  id: string; // user:<id> or guest:<sessionId>
  items: CartItem[];
  discreetPackaging: boolean;
  neutralSenderLabel: boolean;
  giftNote: string;
  updatedAt: string;
}

export interface EnrichedCartItem {
  variantId: string;
  productId: string;
  slug: string;
  titleFa: string;
  imageUrl: string;
  size: string;
  colorName: string;
  colorHex: string;
  sku: string;
  unitPriceToman: number;
  originalPriceToman: number;
  availableStock: number;
  quantity: number;
  lineTotalToman: number;
}

export interface EnrichedCart {
  items: EnrichedCartItem[];
  discreetPackaging: boolean;
  neutralSenderLabel: boolean;
  giftNote: string;
  subtotalToman: number;
  originalSubtotalToman: number;
  productSavingsToman: number;
  totalCount: number;
}

export interface Coupon {
  id: string;
  code: string;
  title: string;
  type: 'percent' | 'fixed';
  value: number;
  minPurchaseToman: number;
  categoryId: string | null;
  expiresAt: string;
  isActive: boolean;
  usageCount: number;
}

export interface ShippingMethod {
  id: string;
  code: 'post_pishtaz' | 'tipax' | 'tehran_discreet';
  titleFa: string;
  carrierName: string;
  estimatedDays: string;
  costToman: number;
  freeThresholdToman: number | null;
  supportsDiscreet: boolean;
  isActive: boolean;
}

export interface OrderItemSnapshot {
  productId: string;
  variantId: string;
  sku: string;
  titleFa: string;
  imageUrl: string;
  size: string;
  colorName: string;
  quantity: number;
  unitPriceToman: number;
  lineTotalToman: number;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  note: string;
  actor: string;
  timestamp: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: string | null;
  customerName: string;
  customerMobile: string;
  customerEmail: string;
  shippingAddress: {
    title: string;
    recipientName: string;
    mobile: string;
    province: string;
    city: string;
    streetAddress: string;
    postalCode: string;
  };
  items: OrderItemSnapshot[];
  shippingMethodId: string;
  shippingMethodTitle: string;
  carrierName: string;
  shippingCostToman: number;
  discreetPackaging: boolean;
  neutralSenderLabel: boolean;
  giftNote: string;
  subtotalToman: number;
  discountToman: number;
  couponCode: string | null;
  totalToman: number;
  paymentMethod: PaymentProviderId;
  paymentStatus: PaymentTransactionStatus;
  status: OrderStatus;
  trackingCode: string | null;
  statusHistory: OrderStatusEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface PaymentTransaction {
  id: string;
  orderId: string;
  orderNumber: string;
  provider: PaymentProviderId;
  authority: string | null;
  refId: string | null;
  amountToman: number;
  status: PaymentTransactionStatus;
  mode: 'live' | 'unconfigured' | 'cod';
  gatewayMessage: string;
  createdAt: string;
  verifiedAt: string | null;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorLabel: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface CmsPage {
  slug: string;
  titleFa: string;
  subtitle: string;
  content: string;
  seo: SeoMeta;
  updatedAt: string;
}

export interface Banner {
  id: string;
  titleFa: string;
  subtitleFa: string;
  ctaLabel: string;
  targetCategorySlug: string;
  imageUrl: string;
  isActive: boolean;
}

export interface NewsletterSubscriber {
  id: string;
  email: string;
  createdAt: string;
}

export interface GatewayConfigState {
  provider: PaymentProviderId;
  titleFa: string;
  subtitleFa: string;
  isBnpl: boolean;
  enabledByAdmin: boolean;
  configuredInEnv: boolean;
  operational: boolean;
  missingEnvVars: string[];
  statusNote: string;
}

export interface StoreSettings {
  storeNameFa: string;
  supportPhone: string;
  supportEmail: string;
  freeShippingThresholdToman: number;
  codEnabled: boolean;
  zarinpalEnabled: boolean;
  snapppayEnabled: boolean;
  digipayEnabled: boolean;
  announcementBarText: string;
  announcementBarActive: boolean;
}

export type ReleaseChannel = 'stable' | 'beta';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'update_available'
  | 'downloading'
  | 'verifying'
  | 'preparing_backup'
  | 'installing'
  | 'running_migrations'
  | 'restarting_services'
  | 'verifying_health'
  | 'completed'
  | 'failed'
  | 'rolled_back';

export interface VersionMetadata {
  appName: string;
  appNameFa: string;
  version: string;
  releaseDate: string;
  releaseChannel: ReleaseChannel;
  minSupportedUpdateVersion: string;
  releaseId: string;
  dbSchemaVersion: string;
}

export interface InstalledVersionInfo extends VersionMetadata {
  migrationCount: number;
  nodeVersion: string;
}

export interface ReleaseManifest {
  appName: string;
  version: string;
  releaseId: string;
  releaseDate: string;
  channel: ReleaseChannel;
  downloadUrl: string;
  sha256: string;
  releaseNotes: string;
  minCompatibleVersion: string;
  requiredDbMigrationVersion: string;
  mandatory: boolean;
  backupRequired: boolean;
  rollbackSupported: boolean;
}

export interface SystemUpdateRecord {
  id: string;
  previousVersion: string;
  targetVersion: string;
  releaseId: string;
  channel: ReleaseChannel;
  status: UpdateStatus;
  initiatedById: string;
  initiatedByLabel: string;
  checksumVerified: boolean;
  backupId: string | null;
  backupPath: string | null;
  migrationResult: string;
  healthCheckResult: string;
  errorDetails: string | null;
  logs: string[];
  startedAt: string;
  finishedAt: string | null;
}

export interface InventoryMovement {
  id: string;
  variantId: string;
  productId: string;
  delta: number;
  stockAfter: number;
  reason: string;
  referenceType: string;
  referenceId: string;
  actorId: string;
  createdAt: string;
  productTitle?: string;
  variantLabel?: string;
  sku?: string;
}

export interface SiteVisitRecord {
  id: string;
  visitorKey: string;
  userId: string | null;
  route: string;
  productId: string | null;
  productSlug: string | null;
  categorySlug: string | null;
  referrer: string;
  createdAt: string;
}

export interface SiteAnalyticsSummary {
  totalVisits: number;
  uniqueVisitors: number;
  todayVisits: number;
  last7DaysVisits: number;
  conversionRatePercent: number;
  topViewedProducts: Array<{
    productId: string;
    productTitle: string;
    slug: string;
    views: number;
    totalStock: number;
  }>;
  dailySeries: Array<{
    date: string;
    visits: number;
    orders: number;
    salesToman: number;
  }>;
}

import type {
  GarmentMaterialRecord,
  GarmentSizeProfile,
  GarmentVariantMapping,
  VirtualAvatar,
  VirtualFittingAsset,
  VirtualFittingSettings,
  VirtualGarment,
} from '../modules/virtual-fitting/types/index.ts';

export type {
  FabricPreset,
  FittingAssetKind,
  GarmentMaterialRecord,
  GarmentPreparationStatus,
  GarmentSizeProfile,
  GarmentVariantMapping,
  HydratedVirtualGarment,
  MannequinBodyType,
  Product3dViewBundle,
  VirtualAvatar,
  VirtualFittingAsset,
  VirtualFittingSettings,
  VirtualGarment,
} from '../modules/virtual-fitting/types/index.ts';

export interface DatabaseSchema {
  users: User[];
  addresses: Address[];
  categories: Category[];
  brands: Brand[];
  products: Product[];
  reviews: Review[];
  carts: CartRecord[];
  wishlists: Record<string, string[]>; // key: userId or guest:<id> -> productId[]
  coupons: Coupon[];
  shippingMethods: ShippingMethod[];
  orders: Order[];
  payments: PaymentTransaction[];
  auditLogs: AuditLog[];
  cmsPages: CmsPage[];
  banners: Banner[];
  subscribers: NewsletterSubscriber[];
  settings: StoreSettings;
  systemUpdates?: SystemUpdateRecord[];
  inventoryMovements?: InventoryMovement[];
  siteVisits?: SiteVisitRecord[];
  virtualAvatars?: VirtualAvatar[];
  virtualFittingAssets?: VirtualFittingAsset[];
  virtualGarments?: VirtualGarment[];
  garmentMaterials?: GarmentMaterialRecord[];
  garmentVariants?: GarmentVariantMapping[];
  garmentSizes?: GarmentSizeProfile[];
  virtualFittingSettings?: VirtualFittingSettings;
}
