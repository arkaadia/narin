import type { ShippingMethod } from '../../src/types/ecommerce.ts';

export function calculateShippingCost(method: ShippingMethod, subtotalAfterDiscountToman: number): number {
  if (method.freeThresholdToman !== null && subtotalAfterDiscountToman >= method.freeThresholdToman) {
    return 0;
  }
  return method.costToman;
}

export function getCarrierIntegrationStatus() {
  return {
    post: {
      nameFa: 'شرکت ملی پست ایران',
      configured: Boolean(process.env.POST_API_KEY?.trim()),
      trackingPortalUrl: 'https://tracking.post.ir/',
    },
    tipax: {
      nameFa: 'تیپاکس',
      configured: Boolean(process.env.TIPAX_API_KEY?.trim()),
      trackingPortalUrl: 'https://tipaxco.com/tracking',
    },
  };
}
