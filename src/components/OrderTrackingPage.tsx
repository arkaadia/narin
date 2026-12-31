import React, { useState } from 'react';
import { PackageSearch, ShieldCheck, Truck } from 'lucide-react';
import type { Order } from '../types/ecommerce.ts';
import { api } from '../lib/api.ts';
import {
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  formatJalaliDateTime,
  formatToman,
} from '../lib/formatters.ts';

export function OrderTrackingPage({ initialOrderNumber = '' }: { initialOrderNumber?: string }) {
  const [orderNumber, setOrderNumber] = useState(initialOrderNumber);
  const [mobile, setMobile] = useState('');
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.trackOrder(orderNumber, mobile);
      setOrder(res.order);
    } catch (err) {
      setOrder(null);
      setError(err instanceof Error ? err.message : 'سفارشی یافت نشد');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="max-w-3xl mx-auto px-3 sm:px-4 py-8 sm:py-12 space-y-6 sm:space-y-8">
      <div className="bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-8 space-y-5">
        <div className="flex items-center gap-2.5">
          <PackageSearch className="w-5 h-5 text-[#C89B9B]" />
          <h1 className="text-xl font-bold text-[#292524]">پیگیری محرمانه سفارش</h1>
        </div>
        <p className="text-xs sm:text-sm text-[#57534E]">
          برای حفظ حریم خصوصی، استعلام وضعیت مرسوله نیازمند واردکردن هم‌زمان کد سفارش و شماره موبایل
          ثبت‌شده است. (سفارش نمونه برای آزمایش: <span className="font-mono" dir="ltr">NRN-1405-1001</span> و{' '}
          <span className="font-mono" dir="ltr">09123456789</span>)
        </p>

        <form onSubmit={handleTrack} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            dir="ltr"
            value={orderNumber}
            onChange={(e) => setOrderNumber(e.target.value)}
            placeholder="NRN-1405-1001"
            className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2.5 text-xs text-right tabular-nums"
          />
          <input
            type="tel"
            required
            dir="ltr"
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
            placeholder="09123456789"
            className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2.5 text-xs text-right tabular-nums"
          />
          <button
            type="submit"
            disabled={loading}
            className="py-2.5 px-5 bg-[#292524] text-white text-xs font-medium rounded-lg hover:bg-[#44403C]"
          >
            {loading ? 'در حال استعلام...' : 'استعلام وضعیت'}
          </button>
        </form>

        {error && (
          <div className="bg-[#FDF2F2] border border-[#E5B8B8] text-[#8B3A3A] rounded-lg p-3 text-xs">
            {error}
          </div>
        )}
      </div>

      {order && (
        <div className="bg-white border border-[#E8DFD2] rounded-2xl p-4 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E8DFD2]">
            <div>
              <div className="text-base font-bold text-[#292524] tabular-nums">{order.orderNumber}</div>
              <div className="text-xs text-[#78716C] mt-0.5">
                تاریخ ثبت: {formatJalaliDateTime(order.createdAt)}
              </div>
            </div>
            <div className="text-xs font-semibold text-[#9E5A5A]">
              {ORDER_STATUS_LABELS[order.status]}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs bg-[#FAF7F2] border border-[#E8DFD2] rounded-xl p-4">
            <div>
              <div className="text-[#78716C]">شرکت حمل / روش ارسال</div>
              <div className="font-semibold text-[#292524] mt-1 flex items-center gap-1.5">
                <Truck className="w-3.5 h-3.5 text-[#C89B9B]" />
                <span>{order.carrierName}</span>
              </div>
            </div>
            <div>
              <div className="text-[#78716C]">کد رهگیری مرسوله</div>
              <div className="font-semibold text-[#292524] mt-1 tabular-nums" dir="ltr">
                {order.trackingCode || 'پس از تحویل به پست ثبت می‌شود'}
              </div>
            </div>
            <div>
              <div className="text-[#78716C]">وضعیت مالی</div>
              <div className="font-semibold text-[#292524] mt-1">
                {PAYMENT_STATUS_LABELS[order.paymentStatus]} ({formatToman(order.totalToman)})
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h2 className="text-xs font-bold text-[#292524]">تاریخچه مراحل پردازش و ارسال</h2>
            <div className="space-y-3 border-r border-[#E8DFD2] pr-4">
              {order.statusHistory.map((ev, idx) => (
                <div key={idx} className="space-y-0.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-0.5 sm:gap-2 text-[#292524] font-semibold">
                    <span>{ORDER_STATUS_LABELS[ev.status]}</span>
                    <span className="text-[11px] text-[#78716C] font-normal tabular-nums">
                      {formatJalaliDateTime(ev.timestamp)}
                    </span>
                  </div>
                  <p className="text-[#57534E]">{ev.note}</p>
                </div>
              ))}
            </div>
          </div>

          {order.discreetPackaging && (
            <div className="flex items-center gap-2 text-xs text-[#57534E] pt-3 border-t border-[#F3EDE3]">
              <ShieldCheck className="w-4 h-4 text-[#9E5A5A]" />
              <span>این سفارش با بسته‌بندی بدون نام و برچسب خنثی ثبت شده است.</span>
            </div>
          )}
        </div>
      )}
    </main>
  );
}
