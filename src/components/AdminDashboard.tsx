import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Box,
  Boxes,
  Download,
  Eye,
  FileText,
  Layers,
  Lock,
  Minus,
  Package,
  Plus,
  Settings,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import type { OrderStatus } from '../types/ecommerce.ts';
import { useStore } from '../context/StoreContext.tsx';
import { api } from '../lib/api.ts';
import {
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  formatJalaliDate,
  formatJalaliDateTime,
  formatToman,
  toPersianDigits,
} from '../lib/formatters.ts';
import { AdminSystemUpdatesPanel } from './AdminSystemUpdatesPanel.tsx';
import { Narin3dStudioPanel } from '../modules/virtual-fitting/admin/Narin3dStudioPanel.tsx';

type AdminTab =
  | 'overview'
  | 'inventory'
  | 'products'
  | 'studio3d'
  | 'orders'
  | 'coupons'
  | 'cms'
  | 'settings';

export function AdminDashboard() {
  const { user, setSessionUser, refreshHome, showToast } = useStore();
  const [bootstrapStatus, setBootstrapStatus] = useState<{
    hasAdmin: boolean;
    envPasscodeConfigured: boolean;
    smsGatewayConfigured: boolean;
  } | null>(null);

  // Auth forms
  const [adminPassword, setAdminPassword] = useState('');
  const [claimName, setClaimName] = useState('مدیر فروشگاه نارین');
  const [claimMobile, setClaimMobile] = useState('09120000000');
  const [claimPassword, setClaimPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  // Dashboard data
  const [tab, setTab] = useState<AdminTab>('overview');
  const [settingsSection, setSettingsSection] = useState<'gateways' | 'system_updates'>('gateways');
  const [overview, setOverview] = useState<Awaited<ReturnType<typeof api.getAdminOverview>> | null>(
    null,
  );
  const [loading, setLoading] = useState(false);

  // Create Product Form
  const [showNewProd, setShowNewProd] = useState(false);
  const [npTitle, setNpTitle] = useState('');
  const [npCat, setNpCat] = useState('cat-bras');
  const [npBrand, setNpBrand] = useState('brand-narin');
  const [npPrice, setNpPrice] = useState('');
  const [npDiscount, setNpDiscount] = useState('');
  const [npDesc, setNpDesc] = useState('');
  const [npSize, setNpSize] = useState('75B');
  const [npColor, setNpColor] = useState('رز خاکی');
  const [npStock, setNpStock] = useState('10');

  // Create Category Form
  const [ncName, setNcName] = useState('');
  const [ncNameEn, setNcNameEn] = useState('');

  // Create Coupon Form
  const [cpCode, setCpCode] = useState('');
  const [cpTitle, setCpTitle] = useState('');
  const [cpType, setCpType] = useState<'percent' | 'fixed'>('percent');
  const [cpValue, setCpValue] = useState('10');
  const [cpMin, setCpMin] = useState('1000000');

  // Order edits
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [trackingDrafts, setTrackingDrafts] = useState<Record<string, string>>({});

  // Inventory controls
  const [invSearch, setInvSearch] = useState('');
  const [invFilter, setInvFilter] = useState<'all' | 'in_stock' | 'low' | 'out'>('all');
  const [stockDrafts, setStockDrafts] = useState<Record<string, string>>({});
  const [invReason, setInvReason] = useState('');
  const [adjustingVariantId, setAdjustingVariantId] = useState<string | null>(null);

  // CMS edit
  const [editingCmsSlug, setEditingCmsSlug] = useState('about');
  const [cmsTitle, setCmsTitle] = useState('');
  const [cmsContent, setCmsContent] = useState('');

  useEffect(() => {
    api.getBootstrapStatus().then(setBootstrapStatus).catch(console.error);
  }, []);

  const loadOverview = useCallback(async () => {
    if (user?.role !== 'admin') return;
    setLoading(true);
    try {
      const data = await api.getAdminOverview();
      setOverview(data);
      const firstPage = data.cmsPages.find((p) => p.slug === editingCmsSlug) || data.cmsPages[0];
      if (firstPage) {
        setEditingCmsSlug(firstPage.slug);
        setCmsTitle(firstPage.titleFa);
        setCmsContent(firstPage.content);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات پنل مدیریت');
    } finally {
      setLoading(false);
    }
  }, [user, editingCmsSlug, showToast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.loginAdmin(adminPassword);
      await setSessionUser(res.user);
      showToast('با موفقیت وارد پنل مدیریت شدید.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'ورود ناموفق');
    }
  };

  const handleAdminBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    try {
      const res = await api.bootstrapAdmin({
        fullName: claimName,
        mobile: claimMobile,
        password: claimPassword,
      });
      await setSessionUser(res.user);
      showToast('حساب مدیر فروشگاه با موفقیت ایجاد شد.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'خطا در فعال‌سازی مدیریت');
    }
  };

  const handleExportOrdersCsv = async () => {
    const resp = await fetch('/api/admin/orders/export', {
      credentials: 'include',
    });
    if (!resp.ok) {
      showToast('خطا در خروجی گرفتن سفارش‌ها');
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'narin-orders.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleInventoryAdjust = async (
    variantId: string,
    mode: 'delta' | 'set',
    amount: number,
  ) => {
    setAdjustingVariantId(variantId);
    try {
      const res = await api.adminAdjustInventory({
        variantId,
        mode,
        amount,
        reason: invReason.trim() || undefined,
      });
      setStockDrafts((prev) => ({
        ...prev,
        [variantId]: String(res.variant.stock),
      }));
      await Promise.all([loadOverview(), refreshHome()]);
      showToast(
        res.variant.stock === 0
          ? 'موجودی به صفر رسید و در فروشگاه «اتمام موجودی» ثبت شد.'
          : `موجودی انبار به ${toPersianDigits(res.variant.stock)} عدد به‌روزرسانی شد.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در تغییر موجودی انبار');
    } finally {
      setAdjustingVariantId(null);
    }
  };

  if (user?.role !== 'admin') {
    const needsBootstrap =
      bootstrapStatus && !bootstrapStatus.hasAdmin && !bootstrapStatus.envPasscodeConfigured;

    return (
      <main className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white border border-[#E8DFD2] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-2.5">
            <Lock className="w-5 h-5 text-[#C89B9B]" />
            <div>
              <h1 className="text-lg font-bold text-[#292524]">
                {needsBootstrap ? 'راه‌اندازی اولیه حساب مدیر' : 'ورود به پنل مدیریت نارین'}
              </h1>
              <p className="text-xs text-[#78716C]">
                {needsBootstrap
                  ? 'رمز عبور مدیر فروشگاه را یک‌بار برای همیشه تعیین کنید.'
                  : 'دسترسی اختصاصی مدیریت محصولات، سفارش‌ها و تنظیمات درگاه'}
              </p>
            </div>
          </div>

          {authError && (
            <div className="bg-[#FDF2F2] border border-[#E5B8B8] text-[#8B3A3A] rounded-lg p-3 text-xs">
              {authError}
            </div>
          )}

          {needsBootstrap ? (
            <form onSubmit={handleAdminBootstrap} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">نام مدیر</label>
                <input
                  type="text"
                  required
                  value={claimName}
                  onChange={(e) => setClaimName(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">شماره موبایل مدیر</label>
                <input
                  type="tel"
                  required
                  dir="ltr"
                  value={claimMobile}
                  onChange={(e) => setClaimMobile(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">رمز عبور مدیریت (حداقل ۸ کاراکتر)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={claimPassword}
                  onChange={(e) => setClaimPassword(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
              >
                ثبت رمز و ورود به پنل مدیریت
              </button>
            </form>
          ) : (
            <form onSubmit={handleAdminLogin} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">رمز عبور مدیریت</label>
                <input
                  type="password"
                  required
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2.5 text-xs"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
              >
                ورود به داشبورد
              </button>
            </form>
          )}
        </div>
      </main>
    );
  }

  if (loading || !overview) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-16 text-center text-sm text-[#78716C]">
        در حال بارگذاری پنل مدیریت...
      </div>
    );
  }

  const filteredOrders = overview.orders.filter((o) => {
    if (orderStatusFilter !== 'all' && o.status !== orderStatusFilter) return false;
    if (orderSearch.trim()) {
      const q = orderSearch.trim().toLowerCase();
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerMobile.includes(q)
      );
    }
    return true;
  });

  return (
    <main className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-6 sm:py-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 sm:pb-6 border-b border-[#E8DFD2] mb-6 sm:mb-8">
        <div>
          <div className="text-xs text-[#78716C]">پنل مدیریت فروشگاه نارین</div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#292524]">مدیریت فروش، انبار و درگاه‌ها</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportOrdersCsv}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-[#E8DFD2] rounded-lg text-xs font-medium hover:border-[#292524] whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>خروجی CSV سفارش‌ها</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
        {/* Sidebar Navigation */}
        <aside className="lg:col-span-3 flex lg:flex-col gap-2 overflow-x-auto pb-2 lg:pb-0">
          {(
            [
              ['overview', 'نمای کلی، بازدید و فروش', BarChart3],
              ['inventory', 'مدیریت انبار و موجودی', Boxes],
              ['products', 'محصولات و دسته‌بندی', Layers],
              ['studio3d', 'استودیو سه‌بعدی نارین (3D)', Box],
              ['orders', 'سفارش‌ها و ارسال', Package],
              ['coupons', 'کدهای تخفیف', Tag],
              ['cms', 'محتوا و صفحات', FileText],
              ['settings', 'درگاه پرداخت و تنظیمات', Settings],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`lg:w-full flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === key
                  ? 'bg-[#292524] text-white'
                  : 'bg-white border border-[#E8DFD2] text-[#292524] hover:bg-[#FAF7F2]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </aside>

        {/* Main Content */}
        <section className="lg:col-span-9 min-w-0 space-y-6">
          {tab === 'overview' && (
            <div className="space-y-6">
              {/* Sales & Order KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                {[
                  ['فروش کل', formatToman(overview.kpis.totalSales)],
                  ['فروش امروز', formatToman(overview.kpis.todaySales)],
                  ['سفارش‌های کل / در انتظار', `${toPersianDigits(overview.kpis.totalOrders)} / ${toPersianDigits(overview.kpis.pendingOrders)}`],
                  ['مشتریان ثبت‌نامی', toPersianDigits(overview.kpis.totalCustomers)],
                ].map(([label, val]) => (
                  <div key={label} className="bg-white border border-[#E8DFD2] rounded-xl p-3.5 sm:p-4 space-y-1 min-w-0">
                    <div className="text-[11px] sm:text-xs text-[#78716C] truncate">{label}</div>
                    <div className="text-sm sm:text-lg font-bold text-[#292524] tabular-nums break-words">{val}</div>
                  </div>
                ))}
              </div>

              {/* Site Traffic & Conversion KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                {[
                  ['کل بازدیدهای سایت', toPersianDigits(overview.analytics?.totalVisits ?? 0)],
                  ['بازدید امروز', toPersianDigits(overview.analytics?.todayVisits ?? 0)],
                  ['بازدیدکنندگان یکتا', toPersianDigits(overview.analytics?.uniqueVisitors ?? 0)],
                  ['نرخ تبدیل خرید', `${toPersianDigits(overview.analytics?.conversionRatePercent ?? 0)}٪`],
                ].map(([label, val]) => (
                  <div key={label} className="bg-white border border-[#E8DFD2] rounded-xl p-3.5 sm:p-4 space-y-1 min-w-0">
                    <div className="text-[11px] sm:text-xs text-[#78716C] truncate">{label}</div>
                    <div className="text-sm sm:text-lg font-bold text-[#292524] tabular-nums">{val}</div>
                  </div>
                ))}
              </div>

              {/* 7-Day Site Visits & Sales Trend */}
              {overview.analytics?.dailySeries && (
                <div className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-[#292524]">روند ۷ روزه بازدید سایت و سفارش‌ها</h2>
                    <div className="flex items-center gap-4 text-[11px] text-[#78716C]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#C89B9B]" />
                        بازدید سایت
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-sm bg-[#292524]" />
                        سفارش ثبت‌شده
                      </span>
                    </div>
                  </div>

                  {(() => {
                    const maxVisits = Math.max(
                      1,
                      ...overview.analytics.dailySeries.map((d) => d.visits),
                    );
                    const maxOrders = Math.max(
                      1,
                      ...overview.analytics.dailySeries.map((d) => d.orders),
                    );
                    return (
                      <div className="overflow-x-auto pb-1">
                        <div className="grid grid-cols-7 gap-2 sm:gap-3 pt-2 min-w-[460px]">
                          {overview.analytics.dailySeries.map((day) => {
                            const visitPct = Math.round((day.visits / maxVisits) * 100);
                            const orderPct = Math.round((day.orders / maxOrders) * 100);
                            return (
                              <div
                                key={day.date}
                                className="flex flex-col items-center gap-2 bg-[#FAF7F2] border border-[#F3EDE3] rounded-lg p-2.5"
                              >
                                <div className="w-full h-24 flex items-end justify-center gap-1.5">
                                  <div
                                    className="w-3 bg-[#C89B9B] rounded-t-sm transition-all"
                                    style={{ height: `${Math.max(4, visitPct)}%` }}
                                    title={`بازدید: ${day.visits}`}
                                  />
                                  <div
                                    className="w-3 bg-[#292524] rounded-t-sm transition-all"
                                    style={{ height: `${Math.max(4, orderPct)}%` }}
                                    title={`سفارش: ${day.orders}`}
                                  />
                                </div>
                                <div className="text-center space-y-0.5">
                                  <div className="text-[11px] font-semibold text-[#292524] tabular-nums">
                                    {toPersianDigits(day.visits)} / {toPersianDigits(day.orders)}
                                  </div>
                                  <div className="text-[10px] text-[#78716C] tabular-nums">
                                    {formatJalaliDate(`${day.date}T12:00:00Z`).split(' ').slice(0, 2).join(' ')}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Top Viewed Products & Best Sellers */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[#292524] flex items-center gap-2">
                    <Eye className="w-4 h-4 text-[#C89B9B]" />
                    <span>پربازدیدترین محصولات</span>
                  </h2>
                  {!overview.analytics?.topViewedProducts?.length ? (
                    <p className="text-xs text-[#78716C]">
                      با مشاهده صفحات محصول توسط کاربران، آمار بازدید هر کالا در این بخش ثبت می‌شود.
                    </p>
                  ) : (
                    <div className="divide-y divide-[#F3EDE3] text-xs">
                      {overview.analytics.topViewedProducts.map((tv) => (
                        <div key={tv.productId} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-medium text-[#292524] truncate">{tv.productTitle}</div>
                            <div className="text-[11px] text-[#78716C]">
                              {tv.totalStock === 0 ? (
                                <span className="text-[#9E5A5A] font-medium">اتمام موجودی</span>
                              ) : (
                                `موجودی فعلی: ${toPersianDigits(tv.totalStock)} عدد`
                              )}
                            </div>
                          </div>
                          <span className="tabular-nums font-semibold text-[#292524] shrink-0">
                            {toPersianDigits(tv.views)} بازدید
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[#292524]">پرفروش‌ترین محصولات</h2>
                  {overview.bestSellers.length === 0 ? (
                    <p className="text-xs text-[#78716C]">هنوز فروشی ثبت نشده است.</p>
                  ) : (
                    <div className="divide-y divide-[#F3EDE3] text-xs">
                      {overview.bestSellers.map((bs) => (
                        <div key={bs.id} className="py-2.5 flex justify-between gap-2">
                          <span className="font-medium text-[#292524] truncate">{bs.title}</span>
                          <span className="tabular-nums text-[#57534E] shrink-0">
                            {toPersianDigits(bs.qty)} عدد · {formatToman(bs.revenue)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Low Stock & Audit Logs */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-[#292524]">وضعیت هشدار و اتمام موجودی انبار</h2>
                    <button
                      type="button"
                      onClick={() => setTab('inventory')}
                      className="text-xs text-[#9E5A5A] hover:underline"
                    >
                      مدیریت انبار
                    </button>
                  </div>
                  {overview.lowStockVariants.length === 0 ? (
                    <p className="text-xs text-[#78716C]">تمام سایزها و رنگ‌ها موجودی کافی دارند.</p>
                  ) : (
                    <div className="divide-y divide-[#F3EDE3] text-xs max-h-56 overflow-y-auto">
                      {overview.lowStockVariants.map((lv) => (
                        <div key={lv.sku} className="py-2 flex justify-between gap-2">
                          <div>
                            <div className="font-medium text-[#292524]">{lv.productTitle}</div>
                            <div className="text-[11px] text-[#78716C]">
                              سایز {lv.size} · {lv.colorName} ({lv.sku})
                            </div>
                          </div>
                          <span className="font-semibold text-[#9E5A5A] tabular-nums shrink-0">
                            {lv.stock === 0 ? 'اتمام موجودی' : `${toPersianDigits(lv.stock)} عدد`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3">
                  <h2 className="text-sm font-bold text-[#292524] flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#C89B9B]" />
                    <span>گزارش رویدادهای اخیر سیستم</span>
                  </h2>
                  <div className="divide-y divide-[#F3EDE3] text-xs max-h-56 overflow-y-auto">
                    {overview.auditLogs.slice(0, 10).map((log) => (
                      <div key={log.id} className="py-2 flex items-center justify-between gap-3">
                        <div>
                          <span className="font-medium text-[#292524]">{log.actorLabel}: </span>
                          <span className="text-[#57534E]">{log.details}</span>
                        </div>
                        <span className="text-[11px] text-[#78716C] tabular-nums shrink-0">
                          {formatJalaliDateTime(log.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'inventory' && (() => {
            const allRows = overview.products.flatMap((prod) =>
              prod.variants.map((v) => ({
                productId: prod.id,
                productTitle: prod.titleFa,
                isPublished: prod.isPublished,
                variant: v,
              })),
            );
            const inStockCount = allRows.filter((r) => r.variant.stock > 3).length;
            const lowStockCount = allRows.filter((r) => r.variant.stock > 0 && r.variant.stock <= 3).length;
            const outOfStockCount = allRows.filter((r) => r.variant.stock === 0).length;

            const filteredRows = allRows.filter((r) => {
              if (invFilter === 'in_stock' && r.variant.stock <= 0) return false;
              if (invFilter === 'low' && (r.variant.stock === 0 || r.variant.stock > 3)) return false;
              if (invFilter === 'out' && r.variant.stock > 0) return false;
              if (invSearch.trim()) {
                const q = invSearch.trim().toLowerCase();
                return (
                  r.productTitle.toLowerCase().includes(q) ||
                  r.variant.sku.toLowerCase().includes(q) ||
                  r.variant.colorName.toLowerCase().includes(q) ||
                  r.variant.size.toLowerCase().includes(q)
                );
              }
              return true;
            });

            return (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-[#292524]">مدیریت انبار و موجودی تنوع‌ها</h2>
                    <p className="text-xs text-[#78716C]">
                      افزایش یا کاهش موجودی بلافاصله در فروشگاه اعمال می‌شود و با صفر شدن موجودی، وضعیت «اتمام موجودی» نمایش داده می‌شود.
                    </p>
                  </div>
                </div>

                {/* Inventory Summary */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  {[
                    ['کل تنوع‌های کالا', toPersianDigits(allRows.length)],
                    ['موجود و آماده فروش', toPersianDigits(inStockCount)],
                    ['کمبود موجودی (۱ تا ۳)', toPersianDigits(lowStockCount)],
                    ['اتمام موجودی (صفر)', toPersianDigits(outOfStockCount)],
                  ].map(([label, val]) => (
                    <div key={label} className="bg-white border border-[#E8DFD2] rounded-xl p-4 space-y-1">
                      <div className="text-xs text-[#78716C]">{label}</div>
                      <div className="text-lg font-bold text-[#292524] tabular-nums">{val}</div>
                    </div>
                  ))}
                </div>

                {/* Filters & Optional Reason */}
                <div className="bg-white border border-[#E8DFD2] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="search"
                      value={invSearch}
                      onChange={(e) => setInvSearch(e.target.value)}
                      placeholder="جستجوی نام کالا، کد SKU، رنگ یا سایز..."
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs min-w-[220px]"
                    />
                    <div className="flex flex-wrap items-center gap-1 p-1 bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg">
                      {(
                        [
                          ['all', 'همه'],
                          ['in_stock', 'موجود'],
                          ['low', 'کمبود موجودی'],
                          ['out', 'اتمام موجودی'],
                        ] as const
                      ).map(([fKey, fLabel]) => (
                        <button
                          key={fKey}
                          type="button"
                          onClick={() => setInvFilter(fKey)}
                          className={`px-3 py-1 text-xs rounded-md transition-colors cursor-pointer ${
                            invFilter === fKey
                              ? 'bg-[#292524] text-white'
                              : 'text-[#57534E] hover:text-[#292524]'
                          }`}
                        >
                          {fLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  <input
                    type="text"
                    value={invReason}
                    onChange={(e) => setInvReason(e.target.value)}
                    placeholder="توضیح تغییر (مثلاً: شارژ پارت جدید)"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs lg:w-64"
                  />
                </div>

                {/* Variant Inventory Table */}
                <div className="bg-white border border-[#E8DFD2] rounded-xl overflow-x-auto">
                  <table className="w-full min-w-[640px] text-xs text-right">
                    <thead className="border-b border-[#E8DFD2] text-[#78716C]">
                      <tr>
                        <th className="p-3">محصول و تنوع</th>
                        <th className="p-3">کد SKU</th>
                        <th className="p-3">وضعیت انبار</th>
                        <th className="p-3">موجودی فعلی</th>
                        <th className="p-3">تغییر سریع و دستی</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F3EDE3] tabular-nums">
                      {filteredRows.map(({ productTitle, variant }) => {
                        const busy = adjustingVariantId === variant.id;
                        const draftVal = stockDrafts[variant.id] ?? String(variant.stock);
                        return (
                          <tr key={variant.id} className="hover:bg-[#FAF7F2]">
                            <td className="p-3">
                              <div className="font-semibold text-[#292524]">{productTitle}</div>
                              <div className="flex items-center gap-1.5 text-[11px] text-[#78716C] mt-0.5">
                                <span
                                  className="w-2.5 h-2.5 rounded-full border border-[#D6CFC5]"
                                  style={{ backgroundColor: variant.colorHex }}
                                />
                                <span>
                                  سایز {variant.size} · {variant.colorName}
                                </span>
                              </div>
                            </td>
                            <td className="p-3 font-mono text-[11px] text-[#57534E]">{variant.sku}</td>
                            <td className="p-3">
                              {variant.stock === 0 ? (
                                <span className="font-semibold text-[#8B3A3A]">اتمام موجودی</span>
                              ) : variant.stock <= 3 ? (
                                <span className="font-semibold text-[#B45309]">کمبود موجودی</span>
                              ) : (
                                <span className="font-medium text-[#15803D]">موجود</span>
                              )}
                            </td>
                            <td className="p-3 font-bold text-[#292524]">
                              {toPersianDigits(variant.stock)} عدد
                            </td>
                            <td className="p-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy || variant.stock <= 0}
                                  onClick={() => handleInventoryAdjust(variant.id, 'delta', -1)}
                                  className="inline-flex items-center gap-0.5 px-2 py-1 bg-[#FAF7F2] border border-[#E8DFD2] rounded hover:border-[#292524] disabled:opacity-35 cursor-pointer"
                                  title="کاهش ۱ عدد"
                                >
                                  <Minus className="w-3 h-3" />
                                  <span>۱</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleInventoryAdjust(variant.id, 'delta', 1)}
                                  className="inline-flex items-center gap-0.5 px-2 py-1 bg-[#FAF7F2] border border-[#E8DFD2] rounded hover:border-[#292524] disabled:opacity-35 cursor-pointer"
                                  title="افزایش ۱ عدد"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>۱</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleInventoryAdjust(variant.id, 'delta', 5)}
                                  className="inline-flex items-center gap-0.5 px-2 py-1 bg-[#FAF7F2] border border-[#E8DFD2] rounded hover:border-[#292524] disabled:opacity-35 cursor-pointer"
                                  title="افزایش ۵ عدد"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>۵</span>
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  value={draftVal}
                                  onChange={(e) =>
                                    setStockDrafts((prev) => ({
                                      ...prev,
                                      [variant.id]: e.target.value,
                                    }))
                                  }
                                  className="w-16 bg-white border border-[#E8DFD2] rounded px-2 py-1 text-xs text-center tabular-nums"
                                  aria-label={`موجودی جدید ${variant.sku}`}
                                />
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    handleInventoryAdjust(
                                      variant.id,
                                      'set',
                                      Math.max(0, Number(draftVal) || 0),
                                    )
                                  }
                                  className="px-2.5 py-1 bg-[#292524] text-white rounded text-[11px] hover:bg-[#44403C] disabled:opacity-40 cursor-pointer"
                                >
                                  ثبت
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Recent Inventory Movement Ledger */}
                <div className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3">
                  <h3 className="text-sm font-bold text-[#292524]">تاریخچه گردش انبار</h3>
                  {!overview.inventoryMovements?.length ? (
                    <p className="text-xs text-[#78716C]">هنوز تغییری در موجودی تنوع‌ها ثبت نشده است.</p>
                  ) : (
                    <div className="divide-y divide-[#F3EDE3] text-xs max-h-64 overflow-y-auto">
                      {overview.inventoryMovements.slice(0, 20).map((mov) => (
                        <div key={mov.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-[#292524]">{mov.productTitle}</span>
                            <span className="text-[#78716C] mr-1.5">
                              ({mov.variantLabel}) · {mov.reason}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 tabular-nums shrink-0">
                            <span
                              className={
                                mov.delta > 0
                                  ? 'text-[#15803D] font-bold'
                                  : mov.delta < 0
                                    ? 'text-[#8B3A3A] font-bold'
                                    : 'text-[#57534E]'
                              }
                            >
                              {mov.delta > 0 ? `+${toPersianDigits(mov.delta)}` : toPersianDigits(mov.delta)}
                            </span>
                            <span className="text-[#292524]">مانده: {toPersianDigits(mov.stockAfter)}</span>
                            <span className="text-[11px] text-[#78716C]">{formatJalaliDateTime(mov.createdAt)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {tab === 'products' && (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-[#292524]">مدیریت محصولات و موجودی تنوع‌ها</h2>
                <button
                  type="button"
                  onClick={() => setShowNewProd((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#292524] text-white text-xs font-medium rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>افزودن محصول جدید</span>
                </button>
              </div>

              {showNewProd && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await api.adminCreateProduct({
                      titleFa: npTitle,
                      categoryId: npCat,
                      brandId: npBrand,
                      basePriceToman: Number(npPrice),
                      discountPriceToman: npDiscount ? Number(npDiscount) : null,
                      description: npDesc,
                      variants: [
                        {
                          id: '',
                          productId: '',
                          sku: `NRN-${Date.now().toString().slice(-4)}`,
                          barcode: '62600099911',
                          size: npSize,
                          colorName: npColor,
                          colorHex: '#C89B9B',
                          stock: Number(npStock) || 5,
                        },
                      ],
                    });
                    setShowNewProd(false);
                    setNpTitle('');
                    setNpPrice('');
                    await Promise.all([loadOverview(), refreshHome()]);
                    showToast('محصول جدید ایجاد شد.');
                  }}
                  className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      type="text"
                      required
                      value={npTitle}
                      onChange={(e) => setNpTitle(e.target.value)}
                      placeholder="نام فارسی محصول"
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                    />
                    <select
                      value={npCat}
                      onChange={(e) => setNpCat(e.target.value)}
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                    >
                      {overview.categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nameFa}
                        </option>
                      ))}
                    </select>
                    <select
                      value={npBrand}
                      onChange={(e) => setNpBrand(e.target.value)}
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                    >
                      {overview.brands.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.nameFa}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <input
                      type="number"
                      required
                      value={npPrice}
                      onChange={(e) => setNpPrice(e.target.value)}
                      placeholder="قیمت (تومان)"
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs tabular-nums"
                    />
                    <input
                      type="number"
                      value={npDiscount}
                      onChange={(e) => setNpDiscount(e.target.value)}
                      placeholder="قیمت با تخفیف"
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs tabular-nums"
                    />
                    <input
                      type="text"
                      value={npSize}
                      onChange={(e) => setNpSize(e.target.value)}
                      placeholder="سایز"
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      value={npColor}
                      onChange={(e) => setNpColor(e.target.value)}
                      placeholder="رنگ"
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                    />
                    <input
                      type="number"
                      value={npStock}
                      onChange={(e) => setNpStock(e.target.value)}
                      placeholder="موجودی"
                      className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs tabular-nums"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={npDesc}
                    onChange={(e) => setNpDesc(e.target.value)}
                    placeholder="توضیحات محصول..."
                    className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    className="px-5 py-2 bg-[#292524] text-white text-xs font-medium rounded-lg"
                  >
                    ذخیره محصول
                  </button>
                </form>
              )}

              <div className="bg-white border border-[#E8DFD2] rounded-xl overflow-x-auto">
                <table className="w-full min-w-[540px] text-xs text-right">
                  <thead className="border-b border-[#E8DFD2] text-[#78716C]">
                    <tr>
                      <th className="p-3">محصول</th>
                      <th className="p-3">قیمت</th>
                      <th className="p-3">موجودی کل</th>
                      <th className="p-3">وضعیت</th>
                      <th className="p-3">عملیات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F3EDE3] tabular-nums">
                    {overview.products.map((prod) => {
                      const totalStock = prod.variants.reduce((s, v) => s + v.stock, 0);
                      return (
                        <tr key={prod.id} className="hover:bg-[#FAF7F2]">
                          <td className="p-3">
                            <div className="font-semibold text-[#292524]">{prod.titleFa}</div>
                            <div className="text-[11px] text-[#78716C]">{prod.sku}</div>
                          </td>
                          <td className="p-3">
                            {formatToman(prod.discountPriceToman ?? prod.basePriceToman)}
                          </td>
                          <td className="p-3">
                            {totalStock === 0 ? (
                              <span className="text-[#8B3A3A] font-semibold">اتمام موجودی</span>
                            ) : (
                              <span>{toPersianDigits(totalStock)} عدد</span>
                            )}
                          </td>
                          <td className="p-3">
                            <button
                              type="button"
                              onClick={async () => {
                                await api.adminUpdateProduct(prod.id, {
                                  isPublished: !prod.isPublished,
                                });
                                await Promise.all([loadOverview(), refreshHome()]);
                              }}
                              className="underline text-[#292524]"
                            >
                              {prod.isPublished ? 'منتشر شده' : 'پیش‌نویس'}
                            </button>
                          </td>
                          <td className="p-3">
                            <button
                              type="button"
                              onClick={async () => {
                                await api.adminDeleteProduct(prod.id);
                                await Promise.all([loadOverview(), refreshHome()]);
                                showToast('محصول حذف شد.');
                              }}
                              className="text-[#9E5A5A] hover:underline"
                            >
                              حذف
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Categories Manager */}
              <div className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-[#292524]">دسته‌بندی‌ها</h3>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await api.adminCreateCategory({ nameFa: ncName, nameEn: ncNameEn });
                    setNcName('');
                    setNcNameEn('');
                    await Promise.all([loadOverview(), refreshHome()]);
                    showToast('دسته‌بندی جدید اضافه شد.');
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    type="text"
                    required
                    value={ncName}
                    onChange={(e) => setNcName(e.target.value)}
                    placeholder="نام فارسی دسته"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    value={ncNameEn}
                    onChange={(e) => setNcNameEn(e.target.value)}
                    placeholder="نام انگلیسی"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#292524] text-white text-xs rounded-lg"
                  >
                    افزودن دسته
                  </button>
                </form>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {overview.categories.map((cat) => (
                    <div
                      key={cat.id}
                      className="border border-[#E8DFD2] rounded-lg p-2.5 flex items-center justify-between"
                    >
                      <span>{cat.nameFa}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.adminDeleteCategory(cat.id);
                          await Promise.all([loadOverview(), refreshHome()]);
                        }}
                        className="text-[#A8A29E] hover:text-[#9E5A5A]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'orders' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-base font-bold text-[#292524]">مدیریت سفارش‌ها و کد رهگیری</h2>
                <div className="flex gap-2">
                  <input
                    type="search"
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="جستجوی کد سفارش یا موبایل..."
                    className="bg-white border border-[#E8DFD2] rounded-lg px-3 py-1.5 text-xs"
                  />
                  <select
                    value={orderStatusFilter}
                    onChange={(e) => setOrderStatusFilter(e.target.value)}
                    className="bg-white border border-[#E8DFD2] rounded-lg px-3 py-1.5 text-xs"
                  >
                    <option value="all">همه وضعیت‌ها</option>
                    {Object.entries(ORDER_STATUS_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                {filteredOrders.map((ord) => (
                  <div
                    key={ord.id}
                    className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-[#292524] tabular-nums">
                          {ord.orderNumber}
                        </span>
                        <span className="text-[#78716C] mr-2">
                          {ord.customerName} ({ord.customerMobile}) · {ord.shippingAddress.city}
                        </span>
                      </div>
                      <span className="font-bold tabular-nums">{formatToman(ord.totalToman)}</span>
                    </div>

                    <div className="text-[#57534E]">
                      اقلام: {ord.items.map((i) => `${i.titleFa} [${i.size}] × ${i.quantity}`).join('، ')}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#F3EDE3]">
                      <select
                        value={ord.status}
                        onChange={async (e) => {
                          await api.adminUpdateOrder(ord.id, {
                            status: e.target.value as OrderStatus,
                          });
                          await loadOverview();
                          showToast('وضعیت سفارش به‌روزرسانی شد.');
                        }}
                        className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-2.5 py-1.5 text-xs"
                      >
                        {Object.entries(ORDER_STATUS_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>

                      <input
                        type="text"
                        dir="ltr"
                        value={trackingDrafts[ord.id] ?? ord.trackingCode ?? ''}
                        onChange={(e) =>
                          setTrackingDrafts((prev) => ({ ...prev, [ord.id]: e.target.value }))
                        }
                        placeholder="کد رهگیری پستی / تیپاکس"
                        className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-1.5 text-xs text-right tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await api.adminUpdateOrder(ord.id, {
                            trackingCode: trackingDrafts[ord.id] ?? ord.trackingCode ?? '',
                          });
                          await loadOverview();
                          showToast('کد رهگیری ثبت شد.');
                        }}
                        className="px-3 py-1.5 bg-[#292524] text-white rounded-lg text-xs"
                      >
                        ثبت رهگیری
                      </button>

                      <span className="text-[#78716C] mr-auto">
                        پرداخت: {PAYMENT_STATUS_LABELS[ord.paymentStatus]}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'coupons' && (
            <div className="space-y-6">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  await api.adminCreateCoupon({
                    code: cpCode,
                    title: cpTitle,
                    type: cpType,
                    value: Number(cpValue),
                    minPurchaseToman: Number(cpMin),
                  });
                  setCpCode('');
                  setCpTitle('');
                  await loadOverview();
                  showToast('کد تخفیف ایجاد شد.');
                }}
                className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3"
              >
                <h2 className="text-sm font-bold text-[#292524]">ساخت کد تخفیف جدید</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={cpCode}
                    onChange={(e) => setCpCode(e.target.value)}
                    placeholder="CODE20"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs uppercase"
                  />
                  <input
                    type="text"
                    required
                    value={cpTitle}
                    onChange={(e) => setCpTitle(e.target.value)}
                    placeholder="عنوان تخفیف"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  />
                  <select
                    value={cpType}
                    onChange={(e) => setCpType(e.target.value as 'percent' | 'fixed')}
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  >
                    <option value="percent">درصدی (٪)</option>
                    <option value="fixed">مبلغ ثابت (تومان)</option>
                  </select>
                  <input
                    type="number"
                    required
                    value={cpValue}
                    onChange={(e) => setCpValue(e.target.value)}
                    placeholder="مقدار"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs tabular-nums"
                  />
                  <input
                    type="number"
                    value={cpMin}
                    onChange={(e) => setCpMin(e.target.value)}
                    placeholder="حداقل خرید"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 bg-[#292524] text-white text-xs rounded-lg"
                >
                  افزودن کد تخفیف
                </button>
              </form>

              <div className="bg-white border border-[#E8DFD2] rounded-xl divide-y divide-[#F3EDE3]">
                {overview.coupons.map((c) => (
                  <div key={c.id} className="p-4 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-[#292524] font-mono">{c.code}</span>
                      <span className="text-[#57534E] mr-2">
                        {c.title} · حداقل خرید: {formatToman(c.minPurchaseToman)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.adminDeleteCoupon(c.id);
                        await loadOverview();
                      }}
                      className="text-[#9E5A5A] hover:underline"
                    >
                      حذف
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'cms' && (
            <div className="bg-white border border-[#E8DFD2] rounded-xl p-6 space-y-4">
              <h2 className="text-sm font-bold text-[#292524]">ویرایش صفحات محتوایی و راهنماها</h2>
              <div className="flex flex-wrap gap-2">
                {overview.cmsPages.map((p) => (
                  <button
                    key={p.slug}
                    type="button"
                    onClick={() => {
                      setEditingCmsSlug(p.slug);
                      setCmsTitle(p.titleFa);
                      setCmsContent(p.content);
                    }}
                    className={`px-3 py-1.5 text-xs rounded-lg border ${
                      editingCmsSlug === p.slug
                        ? 'bg-[#292524] text-white border-[#292524]'
                        : 'bg-[#FAF7F2] border-[#E8DFD2]'
                    }`}
                  >
                    {p.titleFa}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={cmsTitle}
                onChange={(e) => setCmsTitle(e.target.value)}
                className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
              />
              <textarea
                rows={6}
                value={cmsContent}
                onChange={(e) => setCmsContent(e.target.value)}
                className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs leading-relaxed"
              />
              <button
                type="button"
                onClick={async () => {
                  await api.adminUpdateCmsPage(editingCmsSlug, {
                    titleFa: cmsTitle,
                    content: cmsContent,
                  });
                  await Promise.all([loadOverview(), refreshHome()]);
                  showToast('صفحه با موفقیت ذخیره شد.');
                }}
                className="px-5 py-2 bg-[#292524] text-white text-xs rounded-lg"
              >
                ذخیره محتوا
              </button>
            </div>
          )}

          {tab === 'settings' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-2 border-b border-[#E8DFD2] pb-3">
                <button
                  type="button"
                  onClick={() => setSettingsSection('gateways')}
                  className={`px-4 py-2 rounded-lg text-xs font-medium border transition-colors ${
                    settingsSection === 'gateways'
                      ? 'bg-[#292524] text-white border-[#292524]'
                      : 'bg-white text-[#292524] border-[#E8DFD2] hover:bg-[#FAF7F2]'
                  }`}
                >
                  درگاه‌های پرداخت و BNPL
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsSection('system_updates')}
                  className={`px-4 py-2 rounded-lg text-xs font-medium border transition-colors ${
                    settingsSection === 'system_updates'
                      ? 'bg-[#292524] text-white border-[#292524]'
                      : 'bg-white text-[#292524] border-[#E8DFD2] hover:bg-[#FAF7F2]'
                  }`}
                >
                  سیستم ← به‌روزرسانی‌ها
                </button>
              </div>

              {settingsSection === 'gateways' && (
                <div className="bg-white border border-[#E8DFD2] rounded-xl p-6 space-y-4">
                  <h2 className="text-sm font-bold text-[#292524]">وضعیت درگاه‌های پرداخت و BNPL</h2>
                  <div className="divide-y divide-[#F3EDE3] text-xs">
                    {overview.gatewayConfigs.map((gw) => (
                      <div key={gw.provider} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="font-semibold text-[#292524]">{gw.titleFa}</div>
                          <div className="text-[11px] text-[#78716C] mt-0.5">{gw.statusNote}</div>
                          {gw.missingEnvVars.length > 0 && (
                            <div className="text-[11px] text-[#9E5A5A] mt-0.5 font-mono" dir="ltr">
                              Missing env: {gw.missingEnvVars.join(', ')}
                            </div>
                          )}
                        </div>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={gw.enabledByAdmin}
                            onChange={async (e) => {
                              const keyMap = {
                                cod: 'codEnabled',
                                zarinpal: 'zarinpalEnabled',
                                snapppay: 'snapppayEnabled',
                                digipay: 'digipayEnabled',
                              } as const;
                              await api.adminUpdateSettings({
                                [keyMap[gw.provider]]: e.target.checked,
                              });
                              await Promise.all([loadOverview(), refreshHome()]);
                            }}
                            className="accent-[#292524]"
                          />
                          <span>فعال‌سازی توسط مدیر</span>
                        </label>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {settingsSection === 'system_updates' && (
                <AdminSystemUpdatesPanel showToast={showToast} />
              )}
            </div>
          )}

          {tab === 'studio3d' && (
            <Narin3dStudioPanel products={overview.products} showToast={showToast} />
          )}
        </section>
      </div>
    </main>
  );
}
