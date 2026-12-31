import React, { useCallback, useEffect, useState } from 'react';
import { Heart, LogOut, MapPin, Package, Plus, Trash2, User } from 'lucide-react';
import type { Address, Order, PaymentTransaction } from '../types/ecommerce.ts';
import { useStore } from '../context/StoreContext.tsx';
import { api } from '../lib/api.ts';
import {
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  formatJalaliDate,
  formatJalaliDateTime,
  formatToman,
} from '../lib/formatters.ts';
import { ProductCard } from './ProductCard.tsx';

export function AccountPage() {
  const { user, setSessionUser, logout, products, wishlistIds, navigate, showToast } = useStore();
  const [authTab, setAuthTab] = useState<'otp' | 'password' | 'register'>('otp');

  // OTP state
  const [otpMobile, setOtpMobile] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpNotice, setOtpNotice] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpName, setOtpName] = useState('');

  // Password login/register state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [regMobile, setRegMobile] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');

  // Dashboard state
  const [accountTab, setAccountTab] = useState<'orders' | 'addresses' | 'wishlist' | 'profile'>('orders');
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<PaymentTransaction[]>([]);
  const [profileName, setProfileName] = useState('');
  const [profileEmail, setProfileEmail] = useState('');

  // New Address
  const [addrTitle, setAddrTitle] = useState('منزل');
  const [addrProvince, setAddrProvince] = useState('تهران');
  const [addrCity, setAddrCity] = useState('تهران');
  const [addrStreet, setAddrStreet] = useState('');
  const [addrPostal, setAddrPostal] = useState('');

  const [authError, setAuthError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAccountData = useCallback(async () => {
    if (!user) return;
    try {
      const data = await api.getAccount();
      setAddresses(data.addresses);
      setOrders(data.orders);
      setPayments(data.payments);
      setProfileName(data.user.fullName);
      setProfileEmail(data.user.email);
    } catch (err) {
      console.error(err);
    }
  }, [user]);

  useEffect(() => {
    loadAccountData();
  }, [loadAccountData]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBusy(true);
    try {
      const res = await api.requestOtp(otpMobile);
      setOtpRequested(true);
      setOtpNotice(
        res.sandboxCode ? `${res.notice} (کد آزمایشی: ${res.sandboxCode})` : res.notice,
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'خطا در ارسال کد');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBusy(true);
    try {
      const res = await api.verifyOtp(otpMobile, otpCode, otpName);
      await setSessionUser(res.user);
      showToast('ورود با موفقیت انجام شد و سبد خرید شما همگام‌سازی گردید.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'کد تأیید نامعتبر است');
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBusy(true);
    try {
      const res = await api.login(loginIdentifier, loginPassword);
      await setSessionUser(res.user);
      showToast(`خوش آمدید، ${res.user.fullName}`);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'خطا در ورود');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setBusy(true);
    try {
      const res = await api.register({
        fullName: regName,
        mobile: regMobile,
        email: regEmail,
        password: regPassword,
      });
      await setSessionUser(res.user);
      showToast('حساب کاربری شما با موفقیت ایجاد شد.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'خطا در ثبت‌نام');
    } finally {
      setBusy(false);
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.addAddress({
        title: addrTitle,
        recipientName: user?.fullName || 'خریدار',
        mobile: user?.mobile || '',
        province: addrProvince,
        city: addrCity,
        streetAddress: addrStreet,
        postalCode: addrPostal,
        isDefault: addresses.length === 0,
      });
      setAddrStreet('');
      setAddrPostal('');
      await loadAccountData();
      showToast('نشانی جدید ذخیره شد.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در ذخیره آدرس');
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { user: updated } = await api.updateProfile({
        fullName: profileName,
        email: profileEmail,
      });
      showToast(`اطلاعات ${updated.fullName} به‌روزرسانی شد.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در ذخیره اطلاعات');
    }
  };

  if (!user) {
    return (
      <main className="max-w-md mx-auto px-4 py-12">
        <div className="bg-white border border-[#E8DFD2] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-[#292524]">ورود یا عضویت در نارین</h1>
            <p className="text-xs text-[#78716C]">
              برای مدیریت سفارش‌ها، آدرس‌ها و همگام‌سازی سبد خرید وارد شوید.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 bg-[#EFE8DC] rounded-lg text-[11px] sm:text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setAuthTab('otp');
                setAuthError(null);
              }}
              className={`py-2 px-1 rounded-md whitespace-nowrap ${authTab === 'otp' ? 'bg-white text-[#292524]' : 'text-[#57534E]'}`}
            >
              کد یک‌بارمصرف
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('password');
                setAuthError(null);
              }}
              className={`py-2 px-1 rounded-md whitespace-nowrap ${authTab === 'password' ? 'bg-white text-[#292524]' : 'text-[#57534E]'}`}
            >
              رمز عبور
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthTab('register');
                setAuthError(null);
              }}
              className={`py-2 px-1 rounded-md whitespace-nowrap ${authTab === 'register' ? 'bg-white text-[#292524]' : 'text-[#57534E]'}`}
            >
              ثبت‌نام
            </button>
          </div>

          {authError && (
            <div className="bg-[#FDF2F2] border border-[#E5B8B8] text-[#8B3A3A] rounded-lg p-3 text-xs">
              {authError}
            </div>
          )}

          {authTab === 'otp' &&
            (!otpRequested ? (
              <form onSubmit={handleRequestOtp} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-xs text-[#57534E]">شماره موبایل</label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={otpMobile}
                    onChange={(e) => setOtpMobile(e.target.value)}
                    placeholder="09123456789"
                    className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2.5 text-sm text-right tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
                >
                  {busy ? 'در حال ارسال...' : 'درخواست کد تأیید'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                {otpNotice && (
                  <div className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg p-3 text-xs text-[#292524] leading-relaxed">
                    {otpNotice}
                  </div>
                )}
                <div className="space-y-1">
                  <label className="text-xs text-[#57534E]">کد ۶ رقمی</label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2.5 text-sm text-center tracking-widest tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-[#57534E]">نام و نام خانوادگی (برای کاربران جدید)</label>
                  <input
                    type="text"
                    value={otpName}
                    onChange={(e) => setOtpName(e.target.value)}
                    placeholder="نام شما"
                    className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex-1 py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
                  >
                    تأیید و ورود
                  </button>
                  <button
                    type="button"
                    onClick={() => setOtpRequested(false)}
                    className="px-4 py-2.5 border border-[#E8DFD2] text-xs rounded-lg"
                  >
                    ویرایش شماره
                  </button>
                </div>
              </form>
            ))}

          {authTab === 'password' && (
            <form onSubmit={handlePasswordLogin} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">شماره موبایل یا ایمیل</label>
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2.5 text-xs text-right"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">رمز عبور</label>
                <input
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2.5 text-xs"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
              >
                ورود به حساب
              </button>
            </form>
          )}

          {authTab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <input
                type="text"
                required
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder="نام و نام خانوادگی"
                className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
              />
              <input
                type="tel"
                required
                dir="ltr"
                value={regMobile}
                onChange={(e) => setRegMobile(e.target.value)}
                placeholder="09123456789"
                className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right tabular-nums"
              />
              <input
                type="email"
                dir="ltr"
                value={regEmail}
                onChange={(e) => setRegEmail(e.target.value)}
                placeholder="ایمیل (اختیاری)"
                className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right"
              />
              <input
                type="password"
                required
                minLength={6}
                value={regPassword}
                onChange={(e) => setRegPassword(e.target.value)}
                placeholder="رمز عبور (حداقل ۶ کاراکتر)"
                className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
              >
                ایجاد حساب کاربری
              </button>
            </form>
          )}
        </div>
      </main>
    );
  }

  const wishlistProducts = products.filter((p) => wishlistIds.includes(p.id));

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#E8DFD2] mb-8">
        <div>
          <h1 className="text-2xl font-bold text-[#292524]">{user.fullName}</h1>
          <p className="text-xs text-[#78716C] mt-1 tabular-nums">
            {user.mobile} · عضویت از {formatJalaliDate(user.createdAt)}
          </p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="inline-flex items-center gap-1.5 px-4 py-2 border border-[#E8DFD2] rounded-lg text-xs text-[#57534E] hover:text-[#292524] self-start"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>خروج از حساب</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
        <aside className="lg:col-span-3 flex lg:flex-col gap-2 overflow-x-auto pb-2 lg:pb-0">
          {(
            [
              ['orders', 'سفارش‌ها و تراکنش‌ها', Package],
              ['addresses', 'نشانی‌های ثبت‌شده', MapPin],
              ['wishlist', 'علاقه‌مندی‌ها', Heart],
              ['profile', 'اطلاعات حساب', User],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setAccountTab(key)}
              className={`lg:w-full flex items-center gap-2 px-3.5 sm:px-4 py-2.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                accountTab === key
                  ? 'bg-[#292524] text-white'
                  : 'bg-white border border-[#E8DFD2] text-[#292524] hover:bg-[#FAF7F2]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </aside>

        <section className="lg:col-span-9 space-y-6">
          {accountTab === 'orders' && (
            <div className="space-y-4">
              <h2 className="text-base font-bold text-[#292524]">تاریخچه سفارش‌ها</h2>
              {orders.length === 0 ? (
                <div className="bg-white border border-[#E8DFD2] rounded-xl p-8 text-center text-xs text-[#78716C]">
                  هنوز سفارشی ثبت نکرده‌اید.
                </div>
              ) : (
                orders.map((ord) => (
                  <div
                    key={ord.id}
                    className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-bold text-[#292524] tabular-nums">
                        {ord.orderNumber} · {formatJalaliDateTime(ord.createdAt)}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-[#9E5A5A] font-medium">
                          {ORDER_STATUS_LABELS[ord.status]}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            navigate({ view: 'tracking', initialOrderNumber: ord.orderNumber })
                          }
                          className="underline text-[#292524]"
                        >
                          رهگیری
                        </button>
                      </div>
                    </div>
                    <div className="text-xs text-[#57534E]">
                      {ord.items.map((i) => `${i.titleFa} (${i.size})`).join('، ')}
                    </div>
                    <div className="flex justify-between pt-2 border-t border-[#F3EDE3] text-xs">
                      <span className="text-[#78716C]">
                        وضعیت پرداخت: {PAYMENT_STATUS_LABELS[ord.paymentStatus]}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {formatToman(ord.totalToman)}
                      </span>
                    </div>
                  </div>
                ))
              )}

              {payments.length > 0 && (
                <div className="pt-4 space-y-3">
                  <h3 className="text-sm font-bold text-[#292524]">تراکنش‌های پرداخت</h3>
                  <div className="bg-white border border-[#E8DFD2] rounded-xl overflow-x-auto">
                    <table className="w-full min-w-[420px] text-xs text-right">
                      <thead className="border-b border-[#E8DFD2] text-[#78716C]">
                        <tr>
                          <th className="p-3">سفارش</th>
                          <th className="p-3">درگاه</th>
                          <th className="p-3">مبلغ</th>
                          <th className="p-3">وضعیت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F3EDE3] tabular-nums">
                        {payments.map((p) => (
                          <tr key={p.id}>
                            <td className="p-3">{p.orderNumber}</td>
                            <td className="p-3">{p.provider}</td>
                            <td className="p-3">{formatToman(p.amountToman)}</td>
                            <td className="p-3">{PAYMENT_STATUS_LABELS[p.status]}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {accountTab === 'addresses' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {addresses.map((addr) => (
                  <div
                    key={addr.id}
                    className="bg-white border border-[#E8DFD2] rounded-xl p-4 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="font-semibold text-[#292524]">{addr.title}</div>
                      <div className="text-[#57534E]">
                        {addr.province}، {addr.city} — {addr.streetAddress}
                      </div>
                      {addr.postalCode && (
                        <div className="text-[#78716C] tabular-nums">کد پستی: {addr.postalCode}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteAddress(addr.id);
                        await loadAccountData();
                      }}
                      className="text-[#A8A29E] hover:text-[#9E5A5A] p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <form
                onSubmit={handleAddAddress}
                className="bg-white border border-[#E8DFD2] rounded-xl p-5 space-y-3"
              >
                <h3 className="text-xs font-bold text-[#292524] flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5" /> افزودن نشانی جدید
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    type="text"
                    required
                    value={addrTitle}
                    onChange={(e) => setAddrTitle(e.target.value)}
                    placeholder="عنوان (منزل / محل کار)"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    required
                    value={addrProvince}
                    onChange={(e) => setAddrProvince(e.target.value)}
                    placeholder="استان"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    required
                    value={addrCity}
                    onChange={(e) => setAddrCity(e.target.value)}
                    placeholder="شهر"
                    className="bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={addrStreet}
                  onChange={(e) => setAddrStreet(e.target.value)}
                  placeholder="نشانی کامل پستی"
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                />
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    dir="ltr"
                    value={addrPostal}
                    onChange={(e) => setAddrPostal(e.target.value)}
                    placeholder="کد پستی"
                    className="w-full sm:w-48 bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right tabular-nums"
                  />
                  <button
                    type="submit"
                    className="w-full sm:w-auto px-5 py-2.5 sm:py-2 bg-[#292524] text-white text-xs font-medium rounded-lg"
                  >
                    ذخیره آدرس
                  </button>
                </div>
              </form>
            </div>
          )}

          {accountTab === 'wishlist' && (
            <div className="space-y-4">
              <h2 className="text-base font-bold text-[#292524]">علاقه‌مندی‌های شما</h2>
              {wishlistProducts.length === 0 ? (
                <div className="bg-white border border-[#E8DFD2] rounded-xl p-8 text-center text-xs text-[#78716C]">
                  لیست علاقه‌مندی‌های شما خالی است.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {wishlistProducts.map((p) => (
                    <ProductCard key={p.id} product={p} />
                  ))}
                </div>
              )}
            </div>
          )}

          {accountTab === 'profile' && (
            <form
              onSubmit={handleUpdateProfile}
              className="bg-white border border-[#E8DFD2] rounded-xl p-6 space-y-4 max-w-lg"
            >
              <h2 className="text-sm font-bold text-[#292524]">ویرایش مشخصات فردی</h2>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">نام و نام خانوادگی</label>
                <input
                  type="text"
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-[#57534E]">ایمیل</label>
                <input
                  type="email"
                  dir="ltr"
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  className="w-full bg-[#FAF7F2] border border-[#E8DFD2] rounded-lg px-3 py-2 text-xs text-right"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
              >
                ذخیره تغییرات
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
