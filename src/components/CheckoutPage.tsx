import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Lock, ShieldCheck, Truck } from 'lucide-react';
import type { Order, PaymentProviderId } from '../types/ecommerce.ts';
import { useStore } from '../context/StoreContext.tsx';
import { api } from '../lib/api.ts';
import { formatJalaliDateTime, formatToman, toPersianDigits } from '../lib/formatters.ts';

const IRAN_PROVINCES = [
  'تهران',
  'اصفهان',
  'فارس',
  'خراسان رضوی',
  'آذربایجان شرقی',
  'البرز',
  'مازندران',
  'گیلان',
  'یزد',
  'کرمان',
  'خوزستان',
  'قم',
];

export function CheckoutPage() {
  const {
    cart,
    user,
    shippingMethods,
    gatewayConfigs,
    refreshCart,
    refreshHome,
    navigate,
    showToast,
  } = useStore();

  const [customerName, setCustomerName] = useState(user?.fullName || '');
  const [customerMobile, setCustomerMobile] = useState(user?.mobile || '');
  const [customerEmail, setCustomerEmail] = useState(user?.email || '');

  const [province, setProvince] = useState('تهران');
  const [city, setCity] = useState('تهران');
  const [streetAddress, setStreetAddress] = useState('');
  const [postalCode, setPostalCode] = useState('');

  const [shippingMethodId, setShippingMethodId] = useState(shippingMethods[0]?.id || 'ship-tehran');
  const [paymentMethod, setPaymentMethod] = useState<PaymentProviderId>('cod');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountToman: number; message: string } | null>(null);
  const [giftNote, setGiftNote] = useState(cart.giftNote || '');
  const [discreetPackaging, setDiscreetPackaging] = useState(cart.discreetPackaging);
  const [neutralSenderLabel, setNeutralSenderLabel] = useState(cart.neutralSenderLabel);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  useEffect(() => {
    if (user) {
      if (!customerName) setCustomerName(user.fullName);
      if (!customerMobile) setCustomerMobile(user.mobile);
      if (!customerEmail) setCustomerEmail(user.email);
      api
        .getAccount()
        .then((acc) => {
          const def = acc.addresses.find((a) => a.isDefault) || acc.addresses[0];
          if (def && !streetAddress) {
            setProvince(def.province);
            setCity(def.city);
            setStreetAddress(def.streetAddress);
            setPostalCode(def.postalCode);
          }
        })
        .catch(() => undefined);
    }
  }, [user, customerName, customerMobile, customerEmail, streetAddress]);

  const selectedShipping = shippingMethods.find((m) => m.id === shippingMethodId) || shippingMethods[0];
  const discountToman = appliedCoupon?.discountToman || 0;
  const subtotalAfterDiscount = Math.max(0, cart.subtotalToman - discountToman);
  const shippingCostToman =
    selectedShipping &&
    selectedShipping.freeThresholdToman !== null &&
    subtotalAfterDiscount >= selectedShipping.freeThresholdToman
      ? 0
      : selectedShipping?.costToman || 0;
  const payableTotal = subtotalAfterDiscount + shippingCostToman;

  const handleApplyCoupon = async () => {
    setErrorMsg(null);
    try {
      const res = await api.validateCoupon(couponInput);
      if (res.valid && res.coupon) {
        setAppliedCoupon({
          code: res.coupon.code,
          discountToman: res.discountToman,
          message: res.message,
        });
        showToast(res.message);
      } else {
        setAppliedCoupon(null);
        setErrorMsg(res.message);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در بررسی کد تخفیف');
    }
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await api.checkout({
        customerName,
        customerMobile,
        customerEmail,
        shippingAddress: {
          title: 'آدرس تحویل',
          recipientName: customerName,
          mobile: customerMobile,
          province,
          city,
          streetAddress,
          postalCode,
        },
        shippingMethodId,
        couponCode: appliedCoupon?.code,
        paymentMethod,
        discreetPackaging,
        neutralSenderLabel,
        giftNote,
      });

      await Promise.all([refreshCart(), refreshHome()]);

      if (res.redirectUrl) {
        window.location.assign(res.redirectUrl);
        return;
      }
      setConfirmedOrder(res.order);
      showToast('سفارش شما با موفقیت ثبت شد.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'خطا در ثبت سفارش');
    } finally {
      setSubmitting(false);
    }
  };

  if (confirmedOrder) {
    return (
      <main className="max-w-3xl mx-auto px-4 py-12">
        <div className="bg-white border border-[#E8DFD2] rounded-2xl p-8 space-y-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-7 h-7 text-[#292524] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h1 className="text-xl sm:text-2xl font-bold text-[#292524]">
                سفارش شما ثبت شد — کد سفارش {confirmedOrder.orderNumber}
              </h1>
              <p className="text-xs sm:text-sm text-[#57534E]">
                ثبت شده در {formatJalaliDateTime(confirmedOrder.createdAt)} ·{' '}
                {confirmedOrder.discreetPackaging ? 'بسته‌بندی کاملاً محرمانه فعال است' : 'بسته‌بندی استاندارد'}
              </p>
            </div>
          </div>

          <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-5 space-y-3 text-xs sm:text-sm">
            <div className="flex justify-between">
              <span className="text-[#78716C]">گیرنده و نشانی:</span>
              <span className="text-[#292524] font-medium">
                {confirmedOrder.shippingAddress.recipientName} — {confirmedOrder.shippingAddress.city}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#78716C]">روش ارسال:</span>
              <span className="text-[#292524]">{confirmedOrder.shippingMethodTitle}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#78716C]">مبلغ کل سفارش:</span>
              <span className="font-bold text-[#292524] tabular-nums">
                {formatToman(confirmedOrder.totalToman)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => navigate({ view: 'tracking', initialOrderNumber: confirmedOrder.orderNumber })}
              className="px-5 py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
            >
              پیگیری وضعیت سفارش
            </button>
            <button
              type="button"
              onClick={() => navigate({ view: 'catalog' })}
              className="px-5 py-2.5 border border-[#E8DFD2] text-[#292524] text-xs font-medium rounded-lg"
            >
              ادامه خرید
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (cart.items.length === 0) {
    return (
      <main className="max-w-2xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-xl font-bold text-[#292524]">سبد خرید شما خالی است</h1>
        <p className="text-sm text-[#78716C]">برای ثبت سفارش ابتدا محصول مورد نظر خود را انتخاب کنید.</p>
        <button
          type="button"
          onClick={() => navigate({ view: 'catalog' })}
          className="px-5 py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
        >
          مشاهده کلکسیون
        </button>
      </main>
    );
  }

  return (
    <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8">
      <div className="mb-6 sm:mb-8">
        <h1 className="text-xl sm:text-2xl font-bold text-[#292524]">تکمیل خرید و ارسال محرمانه</h1>
        <p className="text-xs sm:text-sm text-[#78716C] mt-1">
          امکان ثبت سفارش به‌صورت مهمان یا با حساب کاربری بدون نمایش محتوای بسته روی مرسوله
        </p>
      </div>

      {errorMsg && (
        <div className="mb-6 bg-[#FDF2F2] border border-[#E5B8B8] text-[#8B3A3A] rounded-xl p-4 flex items-start gap-2.5 text-xs sm:text-sm">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleCheckoutSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
        <div className="lg:col-span-8 space-y-5 sm:space-y-6">
          {/* Step 1: Customer Info */}
          <section className="bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 space-y-4">
            <h2 className="text-sm font-bold text-[#292524]">۱. اطلاعات تماس خریدار</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">نام و نام خانوادگی</label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="سارا محمدی"
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">شماره موبایل</label>
                <input
                  type="tel"
                  required
                  dir="ltr"
                  value={customerMobile}
                  onChange={(e) => setCustomerMobile(e.target.value)}
                  placeholder="09123456789"
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">ایمیل (اختیاری)</label>
                <input
                  type="email"
                  dir="ltr"
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right"
                />
              </div>
            </div>
          </section>

          {/* Step 2: Shipping Address */}
          <section className="bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 space-y-4">
            <h2 className="text-sm font-bold text-[#292524]">۲. نشانی تحویل مرسوله</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">استان</label>
                <select
                  value={province}
                  onChange={(e) => setProvince(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                >
                  {IRAN_PROVINCES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">شهر</label>
                <input
                  type="text"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">کد پستی (۱۰ رقمی)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  placeholder="1967713451"
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right tabular-nums"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-[#57534E]">نشانی کامل پستی</label>
              <textarea
                rows={2}
                required
                value={streetAddress}
                onChange={(e) => setStreetAddress(e.target.value)}
                placeholder="خیابان، کوچه، پلاک، طبقه و واحد..."
                className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
              />
            </div>
          </section>

          {/* Step 3: Shipping Method & Discreet Options */}
          <section className="bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 space-y-4">
            <h2 className="text-sm font-bold text-[#292524] flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#C89B9B]" />
              <span>۳. روش ارسال و بسته‌بندی محرمانه</span>
            </h2>
            <div className="space-y-2.5">
              {shippingMethods.map((method) => {
                const isFree =
                  method.freeThresholdToman !== null &&
                  subtotalAfterDiscount >= method.freeThresholdToman;
                return (
                  <label
                    key={method.id}
                    className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      shippingMethodId === method.id
                        ? 'border-[#292524] bg-[#FAF7F2]'
                        : 'border-[#E8DFD2] hover:border-[#C89B9B]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="shippingMethod"
                        checked={shippingMethodId === method.id}
                        onChange={() => setShippingMethodId(method.id)}
                        className="mt-1 accent-[#292524]"
                      />
                      <div>
                        <div className="text-xs font-semibold text-[#292524]">{method.titleFa}</div>
                        <div className="text-[11px] text-[#78716C] mt-0.5">
                          {method.carrierName} · {method.estimatedDays}
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-[#292524] tabular-nums">
                      {isFree ? 'رایگان' : formatToman(method.costToman)}
                    </span>
                  </label>
                );
              })}
            </div>

            <div className="pt-3 border-t border-[#F3EDE3] space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={discreetPackaging}
                  onChange={(e) => setDiscreetPackaging(e.target.checked)}
                  className="accent-[#292524]"
                />
                <span>بسته‌بندی محرمانه در جعبه ساده بدون اشاره به محتوا</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={neutralSenderLabel}
                  onChange={(e) => setNeutralSenderLabel(e.target.checked)}
                  className="accent-[#292524]"
                />
                <span>برچسب فرستنده خنثی و پیامک محرمانه</span>
              </label>
              <input
                type="text"
                value={giftNote}
                onChange={(e) => setGiftNote(e.target.value)}
                placeholder="یادداشت کارت هدیه یا توضیحات پیک (اختیاری)"
                className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs mt-1"
              />
            </div>
          </section>

          {/* Step 4: Payment Gateway Architecture */}
          <section className="bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 space-y-4">
            <h2 className="text-sm font-bold text-[#292524] flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#C89B9B]" />
              <span>۴. روش پرداخت (درگاه امن و پرداخت در محل)</span>
            </h2>
            <div className="space-y-2.5">
              {gatewayConfigs.map((gw) => {
                const selectable = gw.operational;
                return (
                  <label
                    key={gw.provider}
                    className={`flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4 p-3.5 sm:p-4 rounded-xl border transition-colors ${
                      !selectable
                        ? 'border-[#E8DFD2] bg-[#FAF7F2]/60 opacity-75 cursor-not-allowed'
                        : paymentMethod === gw.provider
                          ? 'border-[#292524] bg-[#FAF7F2] cursor-pointer'
                          : 'border-[#E8DFD2] hover:border-[#C89B9B] cursor-pointer'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="paymentMethod"
                        disabled={!selectable}
                        checked={paymentMethod === gw.provider}
                        onChange={() => setPaymentMethod(gw.provider)}
                        className="mt-1 accent-[#292524]"
                      />
                      <div>
                        <div className="text-xs font-semibold text-[#292524]">
                          {gw.titleFa}
                          {gw.isBnpl && ' · اقساطی'}
                        </div>
                        <div className="text-[11px] text-[#78716C] mt-0.5">{gw.subtitleFa}</div>
                        {!gw.operational && (
                          <div className="text-[11px] text-[#9E5A5A] mt-1">{gw.statusNote}</div>
                        )}
                      </div>
                    </div>
                    <span className="text-[11px] text-[#57534E] whitespace-nowrap">
                      {gw.operational ? 'آماده پرداخت' : 'غیرفعال / بدون کلید'}
                    </span>
                  </label>
                );
              })}
            </div>
          </section>
        </div>

        {/* Order Summary Sidebar */}
        <aside className="lg:col-span-4 bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-6 space-y-5 lg:sticky lg:top-24">
          <h2 className="text-sm font-bold text-[#292524]">خلاصه سفارش</h2>

          <div className="space-y-3 max-h-60 overflow-y-auto pl-1">
            {cart.items.map((item) => (
              <div key={item.variantId} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-[#292524] truncate">{item.titleFa}</div>
                  <div className="text-[11px] text-[#78716C] tabular-nums">
                    {toPersianDigits(item.quantity)} × سایز {item.size} ({item.colorName})
                  </div>
                </div>
                <span className="font-medium text-[#292524] tabular-nums shrink-0">
                  {formatToman(item.lineTotalToman)}
                </span>
              </div>
            ))}
          </div>

          {/* Coupon Code */}
          <div className="pt-4 border-t border-[#F3EDE3] space-y-2">
            <label className="text-xs font-medium text-[#292524]">کد تخفیف</label>
            <div className="flex gap-2">
              <input
                type="text"
                dir="ltr"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
                placeholder="NARIN15"
                className="flex-1 min-w-0 bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right uppercase"
              />
              <button
                type="button"
                onClick={handleApplyCoupon}
                className="px-4 py-2 text-xs font-medium border border-[#292524] rounded-lg hover:bg-[#FAF7F2]"
              >
                اعمال
              </button>
            </div>
            {appliedCoupon && (
              <div className="text-[11px] text-[#292524]">{appliedCoupon.message}</div>
            )}
          </div>

          <div className="pt-4 border-t border-[#F3EDE3] space-y-2 text-xs">
            <div className="flex justify-between text-[#57534E]">
              <span>جمع کالاها</span>
              <span className="tabular-nums">{formatToman(cart.subtotalToman)}</span>
            </div>
            {discountToman > 0 && (
              <div className="flex justify-between text-[#9E5A5A]">
                <span>تخفیف کد ({appliedCoupon?.code})</span>
                <span className="tabular-nums">−{formatToman(discountToman)}</span>
              </div>
            )}
            <div className="flex justify-between text-[#57534E]">
              <span>هزینه ارسال</span>
              <span className="tabular-nums">
                {shippingCostToman === 0 ? 'رایگان' : formatToman(shippingCostToman)}
              </span>
            </div>
            <div className="pt-3 border-t border-[#E8DFD2] flex justify-between text-sm font-bold text-[#292524]">
              <span>مبلغ قابل پرداخت</span>
              <span className="tabular-nums">{formatToman(payableTotal)}</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 bg-[#292524] text-white text-sm font-medium rounded-lg hover:bg-[#44403C] disabled:opacity-50 transition-colors cursor-pointer"
          >
            {submitting ? 'در حال ثبت نهایی...' : 'ثبت نهایی سفارش'}
          </button>

          <div className="flex items-center gap-2 text-[11px] text-[#78716C]">
            <ShieldCheck className="w-4 h-4 text-[#C89B9B] shrink-0" />
            <span>موجودی کالا در لحظه ثبت سفارش به‌صورت اتمی کنترل و رزرو می‌شود.</span>
          </div>
        </aside>
      </form>
    </main>
  );
}
