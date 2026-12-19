import React, { useEffect, useId, useRef, useState } from 'react';
import { Bell, BellRing, Bookmark, ChevronDown, Clock, Minus, Plus, Star, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { calculateDiscountPercent, formatINR } from '../../utils/pricing';
import { ProductVisual } from '../ProductVisual';
import type { Product } from '../../types/commerce';

interface ProductCardProps {
  product: Product;
  onInspect?: (product: Product) => void;
  compact?: boolean;
  showRemoveFromWishlist?: boolean;
  etaMins?: number;
}

function formatReviewCount(count?: number): string {
  if (!count) return '1.2k';
  if (count >= 1000) return `${(count / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(count);
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  onInspect,
  compact = false,
  showRemoveFromWishlist = false,
  etaMins = 180,
}) => {
  const {
    cart,
    addToCart,
    updateCartQty,
    wishlistIds,
    toggleWishlist,
    notifyOutOfStockIds,
    toggleNotifyOutOfStock,
  } = useStore();

  const variants = product.variants?.length
    ? product.variants
    : [
        {
          id: 'default',
          label: product.unit,
          mrp: product.mrp,
          sellingPrice: product.sellingPrice,
          stockQty: product.stockQty,
        },
      ];

  const [selectedVariantId, setSelectedVariantId] = useState(variants[0].id);
  const [packSheetOpen, setPackSheetOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const dialogTitleId = useId();

  const activeVariant = variants.find((v) => v.id === selectedVariantId) || variants[0];
  const availableStock = Math.min(product.stockQty, activeVariant.stockQty);
  const isOutOfStock = availableStock <= 0;
  const discountPct = calculateDiscountPercent(activeVariant.mrp, activeVariant.sellingPrice);

  const cartEntry = cart.find(
    (item) => item.productId === product.id && item.variantId === activeVariant.id
  );
  const qtyInCart = cartEntry?.quantity || 0;
  const isWishlisted = wishlistIds.includes(product.id);
  const isNotified = notifyOutOfStockIds.includes(product.id);

  // Sync native <dialog> pack selector sheet (modern-web-guidance: dialog)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (packSheetOpen && !dialog.open) {
      dialog.showModal();
    } else if (!packSheetOpen && dialog.open) {
      dialog.close();
    }
  }, [packSheetOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      setPackSheetOpen(false);
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, []);

  // Fallback light dismiss where dialog closedby="any" is unsupported
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dialog.close();
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [packSheetOpen]);

  return (
    <>
      <article className="blinkit-card flex flex-col min-w-0 overflow-hidden">
        {/* Product Image Stage (single crisp photo with Veg dot, Bookmark, and bottom-right ADD/Stepper) */}
        <div className="relative p-1.5 pb-1">
          <div className="relative aspect-square w-full rounded-xl bg-[#F6F7FB] overflow-hidden p-2">
            <ProductVisual
              src={product.imageUrl}
              alt={product.name}
              categoryId={product.categoryId}
              className="w-full h-full object-contain transition-transform duration-300 group-hover:scale-105"
            />

            {/* Top-left: Out of Stock OR Veg Square Marker */}
            {isOutOfStock ? (
              <span className="absolute top-1.5 left-1.5 rounded-md bg-neutral-900/85 px-1.5 py-0.5 text-[9px] font-bold text-white shadow-xs">
                Out of stock
              </span>
            ) : (
              product.dietaryType !== 'na' && (
                <span
                  title={product.dietaryType === 'non_veg' ? 'Non-Vegetarian' : 'Pure Vegetarian'}
                  className={`absolute top-1.5 left-1.5 w-3.5 h-3.5 rounded-[3px] bg-white/95 border flex items-center justify-center shadow-2xs ${
                    product.dietaryType === 'non_veg' ? 'border-red-600' : 'border-[#0C831F]'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      product.dietaryType === 'non_veg' ? 'bg-red-600' : 'bg-[#0C831F]'
                    }`}
                  />
                </span>
              )
            )}

            {/* Top-right: Independent Wishlist Bookmark Toggle */}
            <button
              type="button"
              onClick={() => toggleWishlist(product.id)}
              aria-label={isWishlisted ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
              aria-pressed={isWishlisted}
              className={`z-10 absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center shadow-xs transition-colors cursor-pointer ${
                isWishlisted
                  ? 'bg-[#0C831F] text-white'
                  : 'bg-white/90 text-neutral-600 hover:text-[#0C831F]'
              }`}
            >
              <Bookmark className="w-3.5 h-3.5" fill={isWishlisted ? 'currentColor' : 'none'} />
            </button>

            {isOutOfStock && (
              <div className="absolute inset-0 bg-white/45 pointer-events-none" />
            )}
          </div>

          {/* Bottom-right overlapping ADD / Stepper / Notify */}
          <div className="relative z-10 flex justify-end px-1 -mt-5 mb-1">
            {isOutOfStock ? (
              <button
                type="button"
                onClick={() => toggleNotifyOutOfStock(product.id)}
                className={`h-[28px] sm:h-[30px] rounded-lg px-2.5 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                  isNotified
                    ? 'bg-[#F0F9F1] text-[#0C831F] border-[1.5px] border-[#0C831F]'
                    : 'blinkit-add-btn'
                }`}
              >
                {isNotified ? <BellRing className="w-3 h-3" /> : <Bell className="w-3 h-3" />}
                {isNotified ? 'Notified' : 'Notify'}
              </button>
            ) : qtyInCart === 0 ? (
              <button
                type="button"
                onClick={() => addToCart(product.id, activeVariant.id, 1)}
                aria-label={`Add ${product.name} ${activeVariant.label} to cart`}
                className="blinkit-add-btn min-w-[56px] sm:min-w-[64px] h-[28px] sm:h-[32px] rounded-lg px-2.5 text-[11px] sm:text-xs font-extrabold tracking-wide cursor-pointer shadow-xs"
              >
                ADD
              </button>
            ) : (
              <div
                className="blinkit-stepper animate-pop inline-flex items-center justify-between rounded-lg h-[28px] sm:h-[32px] min-w-[68px] sm:min-w-[74px] overflow-hidden shadow-xs"
                role="group"
                aria-label={`Quantity controls for ${product.name}`}
              >
                <button
                  type="button"
                  aria-label={`Decrease quantity of ${product.name}`}
                  onClick={() => updateCartQty(product.id, activeVariant.id, qtyInCart - 1)}
                  className="w-6 sm:w-7 h-full flex items-center justify-center hover:bg-[#0A6B19] cursor-pointer"
                >
                  <Minus className="w-3 h-3 stroke-[2.8]" />
                </button>
                <span
                  key={qtyInCart}
                  className="animate-pop px-1 text-center text-[11px] sm:text-xs font-extrabold tabular-nums"
                >
                  {qtyInCart}
                </span>
                <button
                  type="button"
                  aria-label={`Increase quantity of ${product.name}`}
                  disabled={qtyInCart >= availableStock}
                  onClick={() => updateCartQty(product.id, activeVariant.id, qtyInCart + 1)}
                  className="w-6 sm:w-7 h-full flex items-center justify-center hover:bg-[#0A6B19] disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3 h-3 stroke-[2.8]" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Card Body: Strict Blinkit Visual Scan Order (Non-overlapping Pack Row + Aligned Body) */}
        <div className="flex flex-col flex-1 min-w-0 px-2 pb-2.5 pt-0.5">
          {/* Row 0: Dedicated Weight / Pack Selector (Zero Collision With ADD / Stepper) */}
          <div className="flex items-center justify-between gap-1 min-h-[22px] mb-0.5">
            {variants.length > 1 ? (
              <button
                type="button"
                onClick={() => setPackSheetOpen(true)}
                aria-label={`Choose pack size for ${product.name}, current ${activeVariant.label}`}
                className="relative z-10 inline-flex items-center gap-0.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] px-1.5 py-0.5 text-[10px] font-bold text-neutral-800 hover:border-[#0C831F] cursor-pointer max-w-full"
              >
                <span className="truncate">{activeVariant.label}</span>
                <ChevronDown className="w-3 h-3 text-[#0C831F] shrink-0" />
              </button>
            ) : (
              <span className="inline-flex items-center rounded-md bg-[#F8FAFC] border border-[#ECEFF4] px-1.5 py-0.5 text-[10px] font-semibold text-neutral-600 truncate max-w-full">
                {activeVariant.label}
              </span>
            )}
          </div>

          {/* Row 1: Delivery Speed + Scarcity */}
          <div className="flex items-center gap-1 text-[10px] font-semibold text-neutral-500 min-h-[14px]">
            <Clock className="w-2.5 h-2.5 text-[#0C831F] shrink-0" />
            <span className="whitespace-nowrap">
              {etaMins > 0 && etaMins <= 90 ? `${etaMins} mins` : 'Same-Day'}
            </span>
            {!isOutOfStock && availableStock <= product.minStockThreshold && (
              <span className="text-[#D97706] font-bold truncate">· {availableStock} left</span>
            )}
          </div>

          {/* Row 2: Clickable Title (Stretched Overlay Trigger) */}
          <button
            type="button"
            onClick={() => onInspect?.(product)}
            className="blinkit-card-trigger mt-0.5 text-left text-[12px] sm:text-[13px] font-bold text-neutral-900 leading-[1.28] line-clamp-2 min-h-[2.05rem] hover:text-[#0C831F] transition-colors cursor-pointer focus-visible:outline-none"
          >
            {product.name}
          </button>

          {/* Row 3: Nutrition / Quality Attribute Pills (Uniform 1-row max height) */}
          {!compact && (
            <div className="mt-1 min-h-[18px] flex items-center gap-1 overflow-hidden">
              {(product.attributeBadges || []).slice(0, 1).map((badge) => (
                <span
                  key={badge}
                  className="inline-block truncate rounded bg-[#FEF7E0] px-1.5 py-0.5 text-[9.5px] font-bold text-[#785200] leading-none"
                >
                  {badge}
                </span>
              ))}
              {product.attributeBadges && product.attributeBadges.length > 1 && (
                <span className="hidden sm:inline-block truncate rounded bg-[#FEF7E0] px-1.5 py-0.5 text-[9.5px] font-bold text-[#785200] leading-none">
                  {product.attributeBadges[1]}
                </span>
              )}
            </div>
          )}

          {/* Row 4: Ratings */}
          {!compact && (
            <div className="mt-1 flex items-center gap-1 text-[10px] text-neutral-500 min-h-[14px]">
              <span className="inline-flex items-center gap-0.5 text-amber-500 font-bold">
                <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                {(product.rating ?? 4.8).toFixed(1)}
              </span>
              <span className="tabular-nums">({formatReviewCount(product.reviewCount)})</span>
            </div>
          )}

          {/* Row 5: Price + MRP + Blue Savings Tag */}
          <div className="mt-auto pt-1.5">
            {discountPct > 0 && (
              <p className="text-[10px] font-extrabold text-[#2563EB] leading-none mb-0.5 tabular-nums">
                {discountPct}% OFF on MRP
              </p>
            )}
            <div className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
              <span className="text-[13.5px] sm:text-[15px] font-extrabold text-neutral-950">
                {formatINR(activeVariant.sellingPrice)}
              </span>
              {activeVariant.mrp > activeVariant.sellingPrice && (
                <span className="text-[10.5px] text-neutral-400 line-through">
                  {formatINR(activeVariant.mrp)}
                </span>
              )}
            </div>

            {product.isLowestPrice30d && (
              <span className="mt-1 inline-block rounded bg-[#FACC15] px-1.5 py-0.5 text-[9px] font-extrabold text-neutral-950 leading-none">
                Lowest in 30 days
              </span>
            )}

            {showRemoveFromWishlist && (
              <button
                type="button"
                onClick={() => toggleWishlist(product.id)}
                className="mt-1.5 text-[10px] font-semibold text-neutral-500 underline decoration-dashed underline-offset-2 hover:text-red-600 cursor-pointer block"
              >
                Remove
              </button>
            )}
          </div>
        </div>
      </article>

      {/* Blinkit-Style Pack Size Picker Native <dialog> Sheet */}
      {variants.length > 1 && (
        <dialog
          ref={dialogRef}
          aria-labelledby={dialogTitleId}
          {...({ closedby: 'any' } as Record<string, string>)}
          className="blinkit-dialog blinkit-dialog-sheet"
        >
          <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-[#EAECEF] p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#0C831F]">
                  Choose Pack Size
                </p>
                <h1 id={dialogTitleId} className="text-base font-extrabold text-neutral-950 truncate mt-0.5">
                  {product.name}
                </h1>
              </div>
              <button
                type="button"
                onClick={() => setPackSheetOpen(false)}
                aria-label="Close pack selector"
                className="w-9 h-9 rounded-full bg-neutral-100 text-neutral-600 hover:bg-neutral-200 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 max-h-[55dvh] overflow-y-auto">
              {variants.map((v) => {
                const vStock = Math.min(product.stockQty, v.stockQty);
                const vQty =
                  cart.find((c) => c.productId === product.id && c.variantId === v.id)?.quantity || 0;
                const vPct = calculateDiscountPercent(v.mrp, v.sellingPrice);
                const isActive = v.id === activeVariant.id;

                return (
                  <div
                    key={v.id}
                    className={`rounded-2xl border p-3 flex items-center justify-between gap-3 ${
                      isActive ? 'border-[#0C831F] bg-[#F0F9F1]/60' : 'border-[#EAECEF] bg-white'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedVariantId(v.id)}
                      className="flex-1 text-left cursor-pointer min-w-0"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold text-neutral-950">{v.label}</span>
                        {vPct > 0 && (
                          <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2563EB]">
                            {vPct}% OFF
                          </span>
                        )}
                      </div>
                      <div className="flex items-baseline gap-2 mt-0.5 tabular-nums">
                        <span className="text-sm font-extrabold text-neutral-900">
                          {formatINR(v.sellingPrice)}
                        </span>
                        {v.mrp > v.sellingPrice && (
                          <span className="text-xs text-neutral-400 line-through">
                            {formatINR(v.mrp)}
                          </span>
                        )}
                      </div>
                    </button>

                    {vStock <= 0 ? (
                      <span className="text-xs font-bold text-neutral-400 px-2">Out of stock</span>
                    ) : vQty === 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedVariantId(v.id);
                          addToCart(product.id, v.id, 1);
                        }}
                        className="blinkit-add-btn rounded-lg px-4 py-1.5 text-xs font-extrabold cursor-pointer"
                      >
                        ADD
                      </button>
                    ) : (
                      <div className="blinkit-stepper inline-flex items-center rounded-lg h-8 min-w-[76px] overflow-hidden">
                        <button
                          type="button"
                          aria-label={`Decrease ${v.label}`}
                          onClick={() => updateCartQty(product.id, v.id, vQty - 1)}
                          className="w-7 h-full flex items-center justify-center hover:bg-[#0A6B19] cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="flex-1 text-center text-xs font-extrabold tabular-nums">
                          {vQty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Increase ${v.label}`}
                          disabled={vQty >= vStock}
                          onClick={() => updateCartQty(product.id, v.id, vQty + 1)}
                          className="w-7 h-full flex items-center justify-center hover:bg-[#0A6B19] disabled:opacity-40 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </dialog>
      )}
    </>
  );
};
