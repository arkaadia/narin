import type { OrderStatus, PaymentTransactionStatus } from '../types/ecommerce.ts';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)] ?? digit);
}

export function formatToman(amount: number, includeUnit = true): string {
  const formatted = new Intl.NumberFormat('fa-IR').format(Math.max(0, Math.round(amount)));
  return includeUnit ? `${formatted} تومان` : formatted;
}

export function formatRial(amountToman: number): string {
  const formatted = new Intl.NumberFormat('fa-IR').format(Math.max(0, Math.round(amountToman * 10)));
  return `${formatted} ریال`;
}

export function calculateDiscountPercent(original: number, discounted: number | null): number {
  if (!discounted || discounted >= original || original <= 0) return 0;
  return Math.round(((original - discounted) / original) * 100);
}

export function formatJalaliDate(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return isoDate;
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(date);
  } catch {
    return isoDate;
  }
}

export function formatJalaliDateTime(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return isoDate;
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return isoDate;
  }
}

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'در انتظار پرداخت',
  paid: 'پرداخت شده',
  processing: 'در حال پردازش',
  preparing_shipment: 'آماده‌سازی و بسته‌بندی محرمانه',
  shipped: 'تحویل به شرکت حمل',
  delivered: 'تحویل داده شده',
  cancelled: 'لغو شده',
  returned: 'مرجوع شده',
  refunded: 'مبلغ بازگشت داده شده',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentTransactionStatus, string> = {
  initiated: 'در انتظار تأیید درگاه',
  verified: 'تأیید شده',
  failed: 'ناموفق',
  cancelled: 'انصراف از پرداخت',
  expired: 'منقضی شده',
  cod_pending: 'پرداخت در محل (در انتظار تحویل)',
};

export function isSafeUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('/')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
