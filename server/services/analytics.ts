import type {
  InventoryMovement,
  Order,
  Product,
  SiteAnalyticsSummary,
  SiteVisitRecord,
} from '../../src/types/ecommerce.ts';

export function computeAnalyticsSummary(
  visits: SiteVisitRecord[],
  orders: Order[],
  products: Product[],
): SiteAnalyticsSummary {
  const todayPrefix = new Date().toISOString().slice(0, 10);
  const sevenDaysAgoMs = Date.now() - 6 * 24 * 60 * 60 * 1000;
  const sevenDaysPrefix = new Date(sevenDaysAgoMs).toISOString().slice(0, 10);

  const uniqueVisitorKeys = new Set<string>();
  let todayVisits = 0;
  let last7DaysVisits = 0;
  const productViewsMap = new Map<string, number>();

  for (const v of visits) {
    if (v.visitorKey) uniqueVisitorKeys.add(v.visitorKey);
    const day = v.createdAt.slice(0, 10);
    if (day === todayPrefix) todayVisits += 1;
    if (day >= sevenDaysPrefix) last7DaysVisits += 1;
    if (v.productId) {
      productViewsMap.set(v.productId, (productViewsMap.get(v.productId) || 0) + 1);
    }
  }

  const validOrders = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'refunded');
  const uniqueVisitors = uniqueVisitorKeys.size;
  const conversionRatePercent =
    uniqueVisitors > 0 ? Math.min(100, Number(((validOrders.length / uniqueVisitors) * 100).toFixed(1))) : 0;

  const productById = new Map(products.map((p) => [p.id, p]));
  const topViewedProducts = Array.from(productViewsMap.entries())
    .map(([productId, views]) => {
      const prod = productById.get(productId);
      const totalStock = prod ? prod.variants.reduce((s, vr) => s + vr.stock, 0) : 0;
      return {
        productId,
        productTitle: prod?.titleFa || 'محصول حذف‌شده',
        slug: prod?.slug || productId,
        views,
        totalStock,
      };
    })
    .sort((a, b) => b.views - a.views)
    .slice(0, 6);

  // Build 7-day daily trend series (oldest -> newest)
  const dailySeries: SiteAnalyticsSummary['dailySeries'] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(Date.now() - offset * 24 * 60 * 60 * 1000);
    const dateKey = d.toISOString().slice(0, 10);
    const dayVisits = visits.filter((v) => v.createdAt.slice(0, 10) === dateKey).length;
    const dayOrders = validOrders.filter((o) => o.createdAt.slice(0, 10) === dateKey);
    dailySeries.push({
      date: dateKey,
      visits: dayVisits,
      orders: dayOrders.length,
      salesToman: dayOrders.reduce((s, o) => s + o.totalToman, 0),
    });
  }

  return {
    totalVisits: visits.length,
    uniqueVisitors,
    todayVisits,
    last7DaysVisits,
    conversionRatePercent,
    topViewedProducts,
    dailySeries,
  };
}

export function enrichInventoryMovements(
  movements: InventoryMovement[],
  products: Product[],
): InventoryMovement[] {
  const productMap = new Map(products.map((p) => [p.id, p]));
  return movements.slice(0, 40).map((m) => {
    const prod = productMap.get(m.productId);
    const variant = prod?.variants.find((v) => v.id === m.variantId);
    return {
      ...m,
      productTitle: m.productTitle || prod?.titleFa || 'کالا',
      variantLabel: m.variantLabel || (variant ? `سایز ${variant.size} · ${variant.colorName}` : m.variantId),
      sku: m.sku || variant?.sku || '',
    };
  });
}
