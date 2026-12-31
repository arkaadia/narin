import React from 'react';
import { Heart, ShoppingBag } from 'lucide-react';
import type { Product } from '../types/ecommerce.ts';
import { useStore } from '../context/StoreContext.tsx';
import { calculateDiscountPercent, formatToman, toPersianDigits } from '../lib/formatters.ts';
import { ProductImage } from './ProductImage.tsx';

interface ProductCardProps {
  product: Product;
}

export function ProductCard({ product }: ProductCardProps) {
  const { brands, navigate, wishlistIds, toggleWishlist, addToCart, showToast } = useStore();
  const brand = brands.find((b) => b.id === product.brandId);
  const inWishlist = wishlistIds.includes(product.id);

  const firstAvailableVariant = product.variants.find((v) => v.stock > 0);
  const totalStock = product.variants.reduce((sum, v) => sum + v.stock, 0);
  const discountPct = calculateDiscountPercent(product.basePriceToman, product.discountPriceToman);
  const effectivePrice = product.discountPriceToman ?? product.basePriceToman;

  const uniqueColors = Array.from(
    new Map(product.variants.map((v) => [v.colorName, v.colorHex])).entries(),
  );

  const handleQuickAdd = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!firstAvailableVariant) {
      showToast('این محصول در حال حاضر ناموجود است.');
      return;
    }
    try {
      await addToCart(product.id, firstAvailableVariant.id, 1);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'خطا در افزودن به سبد خرید');
    }
  };

  return (
    <article
      onClick={() => navigate({ view: 'product', slug: product.slug })}
      className="group cursor-pointer bg-white border border-[#E8DFD2] rounded-xl overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md flex flex-col"
    >
      {/* Image Canvas (~70% card visual focus) */}
      <div className="relative aspect-[4/3] bg-[#F3EDE3] overflow-hidden">
        <ProductImage
          src={product.images[0]}
          alt={product.titleFa}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleWishlist(product.id);
          }}
          aria-label={inWishlist ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}
          className="absolute top-2.5 left-2.5 p-2.5 sm:p-2 bg-white/90 backdrop-blur-sm rounded-lg text-[#292524] hover:bg-white transition-colors"
        >
          <Heart className={`w-4 h-4 ${inWishlist ? 'fill-[#C89B9B] text-[#C89B9B]' : 'text-[#57534E]'}`} />
        </button>

        {totalStock === 0 && (
          <div className="absolute inset-0 bg-[#FAF7F2]/75 flex items-center justify-center">
            <span className="text-xs font-semibold text-[#8B3A3A] bg-white px-3.5 py-1.5 rounded-md border border-[#E5B8B8]">
              اتمام موجودی
            </span>
          </div>
        )}
      </div>

      {/* Product Metadata & Pricing */}
      <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between gap-3">
        <div className="space-y-1.5">
          {/* Unboxed typographic metadata separator */}
          <div className="flex items-center gap-1.5 text-xs text-[#78716C] truncate">
            <span>{brand?.nameFa || 'نارین'}</span>
            {discountPct > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#9E5A5A] font-medium tabular-nums">
                  {toPersianDigits(discountPct)}٪ تخفیف
                </span>
              </>
            )}
            {discountPct === 0 && product.badgeText && (
              <>
                <span aria-hidden="true">·</span>
                <span>{product.badgeText}</span>
              </>
            )}
          </div>

          <h3 className="text-base font-semibold text-[#292524] leading-snug line-clamp-1">
            {product.titleFa}
          </h3>
          <p className="text-xs text-[#78716C] line-clamp-1">{product.shortSubtitle}</p>
        </div>

        <div className="pt-2 border-t border-[#F3EDE3] flex items-center justify-between gap-2">
          <div className="flex flex-col">
            <span className="text-sm font-semibold text-[#292524] tabular-nums">
              {formatToman(effectivePrice)}
            </span>
            {product.discountPriceToman && product.discountPriceToman < product.basePriceToman && (
              <span className="text-xs text-[#A8A29E] line-through tabular-nums">
                {formatToman(product.basePriceToman)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1" title="رنگ‌های موجود">
              {uniqueColors.slice(0, 3).map(([name, hex]) => (
                <span
                  key={name}
                  className="w-3 h-3 rounded-full border border-[#D6CFC5]"
                  style={{ backgroundColor: hex }}
                  aria-label={name}
                />
              ))}
            </div>
            {firstAvailableVariant ? (
              <button
                type="button"
                onClick={handleQuickAdd}
                aria-label={`افزودن سریع ${product.titleFa}`}
                className="p-2.5 sm:p-2 bg-[#FAF7F2] hover:bg-[#292524] text-[#292524] hover:text-white border border-[#E8DFD2] rounded-lg transition-colors shrink-0"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
              </button>
            ) : (
              <span className="text-[11px] font-medium text-[#9E5A5A]">اتمام موجودی</span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
