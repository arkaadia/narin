import type {
  CartRecord,
  Coupon,
  DatabaseSchema,
  EnrichedCart,
  EnrichedCartItem,
} from '../../src/types/ecommerce.ts';

export function getOrCreateCartRecord(db: DatabaseSchema, cartId: string): CartRecord {
  let cart = db.carts.find((c) => c.id === cartId);
  if (!cart) {
    cart = {
      id: cartId,
      items: [],
      discreetPackaging: true,
      neutralSenderLabel: true,
      giftNote: '',
      updatedAt: new Date().toISOString(),
    };
    db.carts.push(cart);
  }
  return cart;
}

export function enrichCart(db: DatabaseSchema, cart: CartRecord): EnrichedCart {
  const enrichedItems: EnrichedCartItem[] = [];
  let subtotalToman = 0;
  let originalSubtotalToman = 0;
  let totalCount = 0;

  for (const item of cart.items) {
    const product = db.products.find((p) => p.id === item.productId && p.isPublished);
    if (!product) continue;
    const variant = product.variants.find((v) => v.id === item.variantId);
    if (!variant) continue;

    const unitOriginal = variant.priceOverrideToman ?? product.basePriceToman;
    const unitEffective =
      product.discountPriceToman && product.discountPriceToman < unitOriginal
        ? product.discountPriceToman
        : unitOriginal;

    const qty = Math.max(0, Math.min(item.quantity, variant.stock));
    if (qty <= 0) continue;

    const lineTotal = unitEffective * qty;
    subtotalToman += lineTotal;
    originalSubtotalToman += unitOriginal * qty;
    totalCount += qty;

    enrichedItems.push({
      variantId: variant.id,
      productId: product.id,
      slug: product.slug,
      titleFa: product.titleFa,
      imageUrl: product.images[0] || '',
      size: variant.size,
      colorName: variant.colorName,
      colorHex: variant.colorHex,
      sku: variant.sku,
      unitPriceToman: unitEffective,
      originalPriceToman: unitOriginal,
      availableStock: variant.stock,
      quantity: qty,
      lineTotalToman: lineTotal,
    });
  }

  return {
    items: enrichedItems,
    discreetPackaging: cart.discreetPackaging,
    neutralSenderLabel: cart.neutralSenderLabel,
    giftNote: cart.giftNote,
    subtotalToman,
    originalSubtotalToman,
    productSavingsToman: Math.max(0, originalSubtotalToman - subtotalToman),
    totalCount,
  };
}

export const MAX_CART_ITEM_QTY = 20;

export function mergeGuestCartIntoUserCart(db: DatabaseSchema, guestCartId: string, userCartId: string) {
  if (
    !guestCartId.startsWith('guest:') ||
    guestCartId === 'guest:anonymous' ||
    !userCartId.startsWith('user:') ||
    guestCartId === userCartId
  ) {
    return;
  }
  const guestCart = db.carts.find((c) => c.id === guestCartId);
  if (!guestCart || guestCart.items.length === 0) return;
  const userCart = getOrCreateCartRecord(db, userCartId);

  for (const gItem of guestCart.items) {
    const product = db.products.find((p) => p.id === gItem.productId && p.isPublished);
    const variant = product?.variants.find((v) => v.id === gItem.variantId);
    if (!variant || variant.stock <= 0) continue;

    const maxAllowed = Math.min(variant.stock, MAX_CART_ITEM_QTY);
    const existing = userCart.items.find((i) => i.variantId === gItem.variantId);
    if (existing) {
      existing.quantity = Math.min(maxAllowed, existing.quantity + Math.max(1, gItem.quantity));
    } else {
      userCart.items.push({
        productId: gItem.productId,
        variantId: gItem.variantId,
        quantity: Math.min(maxAllowed, Math.max(1, gItem.quantity)),
      });
    }
  }
  userCart.updatedAt = new Date().toISOString();
  guestCart.items = [];
}

export function evaluateCoupon(
  db: DatabaseSchema,
  codeRaw: string,
  enrichedCart: EnrichedCart,
): { valid: boolean; discountToman: number; coupon?: Coupon; message: string } {
  const code = codeRaw.trim().toUpperCase();
  if (!code) {
    return { valid: false, discountToman: 0, message: 'لطفاً کد تخفیف را وارد کنید.' };
  }
  const coupon = db.coupons.find((c) => c.code.toUpperCase() === code && c.isActive);
  if (!coupon) {
    return { valid: false, discountToman: 0, message: 'کد تخفیف معتبر نیست یا غیرفعال شده است.' };
  }
  if (new Date(coupon.expiresAt).getTime() < Date.now()) {
    return { valid: false, discountToman: 0, message: 'مهلت استفاده از این کد تخفیف به پایان رسیده است.' };
  }
  if (enrichedCart.subtotalToman < coupon.minPurchaseToman) {
    return {
      valid: false,
      discountToman: 0,
      message: `حداقل مبلغ خرید برای این کد ${new Intl.NumberFormat('fa-IR').format(coupon.minPurchaseToman)} تومان است.`,
    };
  }

  let eligibleAmount = enrichedCart.subtotalToman;
  if (coupon.categoryId) {
    eligibleAmount = enrichedCart.items.reduce((sum, item) => {
      const prod = db.products.find((p) => p.id === item.productId);
      return prod?.categoryId === coupon.categoryId ? sum + item.lineTotalToman : sum;
    }, 0);
    if (eligibleAmount <= 0) {
      return { valid: false, discountToman: 0, message: 'این کد تخفیف شامل محصولات سبد شما نمی‌شود.' };
    }
  }

  const discountToman =
    coupon.type === 'percent'
      ? Math.round((eligibleAmount * Math.min(100, coupon.value)) / 100)
      : Math.min(eligibleAmount, coupon.value);

  return {
    valid: true,
    discountToman,
    coupon,
    message: `کد ${coupon.code} با موفقیت اعمال شد.`,
  };
}
