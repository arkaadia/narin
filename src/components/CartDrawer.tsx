import { Minus, Plus, ShieldCheck, ShoppingBag, Trash2, X } from 'lucide-react';
import { useStore } from '../context/StoreContext.tsx';
import { formatToman, toPersianDigits } from '../lib/formatters.ts';
import { ProductImage } from './ProductImage.tsx';

export function CartDrawer() {
  const {
    cart,
    cartDrawerOpen,
    setCartDrawerOpen,
    updateCartQty,
    removeCartItem,
    updateCartPrefs,
    navigate,
    settings,
  } = useStore();

  if (!cartDrawerOpen) return null;

  const freeThreshold = settings?.freeShippingThresholdToman || 3500000;
  const remainingForFree = Math.max(0, freeThreshold - cart.subtotalToman);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex justify-start" onClick={() => setCartDrawerOpen(false)}>
      <aside
        className="w-[min(28rem,100vw)] bg-[#FAF7F2] h-[100dvh] flex flex-col border-l border-[#E8DFD2] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        aria-label="سبد خرید"
      >
        <div className="px-4 sm:px-6 py-4 bg-white border-b border-[#E8DFD2] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-[#292524]" />
            <h2 className="text-sm font-bold text-[#292524]">
              سبد خرید ({toPersianDigits(cart.totalCount)})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setCartDrawerOpen(false)}
            className="p-2 text-[#78716C] hover:text-[#292524] rounded-lg"
            aria-label="بستن سبد خرید"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Free Shipping Progress */}
        {cart.items.length > 0 && (
          <div className="px-4 sm:px-6 py-3 bg-[#F3EDE3] border-b border-[#E8DFD2] text-xs text-[#292524] shrink-0">
            {remainingForFree === 0 ? (
              <span>سفارش شما شامل ارسال رایگان و محرمانه شده است.</span>
            ) : (
              <span className="tabular-nums">
                با افزودن {formatToman(remainingForFree)} دیگر از ارسال رایگان بهره‌مند شوید.
              </span>
            )}
          </div>
        )}

        {/* Items */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3.5 sm:space-y-4">
          {cart.items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-4 py-12">
              <ShoppingBag className="w-10 h-10 text-[#C89B9B]" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#292524]">سبد خرید شما هنوز خالی است</p>
                <p className="text-xs text-[#78716C]">
                  کلکسیون لباس زیر، ابریشم و پوشاک راحتی نارین را ببینید.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCartDrawerOpen(false);
                  navigate({ view: 'catalog' });
                }}
                className="px-5 py-2.5 bg-[#292524] text-white text-xs font-medium rounded-lg"
              >
                مشاهده محصولات
              </button>
            </div>
          ) : (
            <>
              {cart.items.map((item) => (
                <div
                  key={item.variantId}
                  className="bg-white border border-[#E8DFD2] rounded-xl p-3.5 flex gap-3.5"
                >
                  <div className="w-20 h-20 rounded-lg overflow-hidden bg-[#F3EDE3] shrink-0">
                    <ProductImage
                      src={item.imageUrl}
                      alt={item.titleFa}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col justify-between">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-[#292524] line-clamp-1">
                          {item.titleFa}
                        </h3>
                        <div className="text-[11px] text-[#78716C] mt-0.5">
                          سایز {item.size} · {item.colorName}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeCartItem(item.variantId)}
                        className="text-[#A8A29E] hover:text-[#9E5A5A] p-1"
                        aria-label="حذف کالا"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <div className="flex items-center border border-[#E8DFD2] rounded-md bg-[#FAF7F2]">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.variantId, item.quantity - 1)}
                          className="p-2 sm:p-1.5 text-[#292524] hover:bg-[#EFE8DC]"
                          aria-label="کاهش"
                        >
                          <Minus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                        </button>
                        <span className="w-7 text-center text-xs font-medium tabular-nums">
                          {toPersianDigits(item.quantity)}
                        </span>
                        <button
                          type="button"
                          disabled={item.quantity >= item.availableStock}
                          onClick={() => updateCartQty(item.variantId, item.quantity + 1)}
                          className="p-2 sm:p-1.5 text-[#292524] hover:bg-[#EFE8DC] disabled:opacity-30"
                          aria-label="افزایش"
                        >
                          <Plus className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                        </button>
                      </div>
                      <span className="text-xs font-semibold text-[#292524] tabular-nums">
                        {formatToman(item.lineTotalToman)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}

              {/* Discreet Privacy Options */}
              <div className="bg-white border border-[#E8DFD2] rounded-xl p-4 space-y-2.5 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-[#292524]">
                  <ShieldCheck className="w-4 h-4 text-[#9E5A5A]" />
                  <span>تنظیمات بسته‌بندی محرمانه</span>
                </div>
                <label className="flex items-center gap-2 text-[#57534E] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cart.discreetPackaging}
                    onChange={(e) => updateCartPrefs({ discreetPackaging: e.target.checked })}
                    className="accent-[#292524]"
                  />
                  <span>جعبه ساده بدون درج نام محصول یا لوگوی لباس زیر</span>
                </label>
                <label className="flex items-center gap-2 text-[#57534E] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cart.neutralSenderLabel}
                    onChange={(e) => updateCartPrefs({ neutralSenderLabel: e.target.checked })}
                    className="accent-[#292524]"
                  />
                  <span>برچسب فرستنده خنثی (گالری نارین)</span>
                </label>
              </div>
            </>
          )}
        </div>

        {/* Footer Totals */}
        {cart.items.length > 0 && (
          <div className="p-4 sm:p-6 bg-white border-t border-[#E8DFD2] space-y-3.5 sm:space-y-4 shrink-0">
            <div className="space-y-1.5 text-xs">
              {cart.productSavingsToman > 0 && (
                <div className="flex items-center justify-between text-[#9E5A5A]">
                  <span>سود شما از تخفیف کالاها</span>
                  <span className="tabular-nums">{formatToman(cart.productSavingsToman)}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-sm font-bold text-[#292524]">
                <span>جمع کل سبد خرید</span>
                <span className="tabular-nums">{formatToman(cart.subtotalToman)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setCartDrawerOpen(false);
                navigate({ view: 'checkout' });
              }}
              className="w-full py-3 bg-[#292524] text-white text-sm font-medium rounded-lg hover:bg-[#44403C] transition-colors cursor-pointer"
            >
              ادامه و تکمیل خرید
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
