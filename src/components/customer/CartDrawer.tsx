import React, { useEffect, useId, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, Minus, Plus, ShoppingBag, Tag, Trash2, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { findBestEligibleCoupon, formatINR } from '../../utils/pricing';
import {
  formatDistanceLabel,
  getAddressDistanceKm,
  resolveActiveDeliveryZone,
} from '../../utils/location';
import { ProductVisual } from '../ProductVisual';

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
  onProceedToCheckout: () => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  open,
  onClose,
  onProceedToCheckout,
}) => {
  const {
    cart,
    cartSummary,
    cartCouponCode,
    coupons,
    products,
    setCartCouponCode,
    addToCart,
    updateCartQty,
    removeFromCart,
    storeSettings,
    deliveryZones,
    selectedPincode,
    selectedLocation,
  } = useStore();
  const [couponInput, setCouponInput] = useState(cartCouponCode);
  const progressLabelId = useId();

  useEffect(() => {
    setCouponInput(cartCouponCode);
  }, [cartCouponCode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const activeZone = resolveActiveDeliveryZone(deliveryZones, selectedPincode);
  const isUnserviceablePin =
    /^[1-9][0-9]{5}$/.test((selectedPincode || '').trim()) && !activeZone;
  const pinnedDistKm = selectedLocation
    ? getAddressDistanceKm(selectedLocation, storeSettings)
    : null;
  const isPinnedBeyondRadius = Boolean(
    pinnedDistKm !== null &&
      storeSettings.deliveryRadiusKm > 0 &&
      pinnedDistKm > storeSettings.deliveryRadiusKm
  );

  const upsellItems = useMemo(() => {
    const inCartIds = new Set(cart.map((c) => c.productId));
    return products
      .filter(
        (p) =>
          p.active &&
          !p.archived &&
          p.stockQty > 0 &&
          !inCartIds.has(p.id) &&
          (p.categoryId === 'cat-snacks' ||
            p.categoryId === 'cat-biscuits' ||
            p.categoryId === 'cat-beverages' ||
            p.tags.includes('kolhapur'))
      )
      .slice(0, 4);
  }, [products, cart]);

  const bestAutoCoupon = useMemo(
    () => findBestEligibleCoupon(cartSummary.items, cartSummary.subtotal, coupons),
    [cartSummary.items, cartSummary.subtotal, coupons]
  );

  if (!open) return null;

  const activeCoupons = coupons.filter(
    (c) => c.active && (!c.expiresAt || new Date(c.expiresAt).getTime() > Date.now())
  );
  const freeDeliveryThreshold = Math.max(
    1,
    activeZone?.freeDeliveryThreshold ?? storeSettings.freeDeliveryThreshold ?? 299
  );
  const freeDeliveryProgress = Math.min(
    100,
    Math.round(
      ((freeDeliveryThreshold - cartSummary.freeDeliveryRemaining) / freeDeliveryThreshold) * 100
    )
  );
  const totalSavedAmount =
    cartSummary.productSavings +
    cartSummary.couponDiscount +
    (cartSummary.deliveryFee === 0 && cartSummary.itemCount > 0
      ? activeZone?.deliveryFee ?? storeSettings.defaultDeliveryFee
      : 0);

  const handleApplyCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    setCartCouponCode(couponInput);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs animate-backdrop-in"
      role="dialog"
      aria-modal="true"
      aria-label="Shopping Cart"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[#F4F6FB] h-dvh flex flex-col shadow-2xl border-l border-[#EAECEF] animate-sheet-in"
      >
        {/* Top Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 bg-white border-b border-[#EAECEF]">
          <div>
            <h2 className="text-base font-extrabold text-neutral-950">My Cart</h2>
            <p className="text-[11px] font-semibold text-[#0C831F] inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Same-Day (3h+ prior) · Schedule 7 days
            </p>
          </div>
          <button
            type="button"
            aria-label="Close cart"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-[#F4F6FB] flex items-center justify-center text-neutral-600 hover:bg-neutral-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {(isUnserviceablePin || isPinnedBeyondRadius) && (
          <div
            role="status"
            className={`px-4 py-2 text-[11px] font-bold border-b ${
              isUnserviceablePin
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            {isUnserviceablePin
              ? `PIN ${selectedPincode} is outside our delivery area. Active PINs: ${deliveryZones.filter((z) => z.active).map((z) => z.pincode).join(', ')}.`
              : `Your pinned location is ~${formatDistanceLabel(pinnedDistKm)} away (beyond ${storeSettings.deliveryRadiusKm} km radius).`}
          </div>
        )}

        {/* Body */}
        {cartSummary.items.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-white">
            <div className="w-16 h-16 rounded-full bg-[#F0F9F1] text-[#0C831F] flex items-center justify-center mb-4">
              <ShoppingBag className="w-8 h-8" />
            </div>
            <h3 className="text-base font-extrabold text-neutral-950">Your basket is empty</h3>
            <p className="mt-1 text-xs text-neutral-500 max-w-xs leading-relaxed">
              Add fresh vegetables, Gokul dairy, or Kolhapuri staples for same-day doorstep delivery (order 3+ hrs prior) or schedule up to 7 days.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="blinkit-btn-primary mt-5 rounded-xl px-6 py-2.5 text-xs font-extrabold cursor-pointer"
            >
              Start Shopping
            </button>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3">
              {/* Free Delivery Native <progress> Banner (modern-web-guidance: progress) */}
              <div className="rounded-2xl bg-white border border-[#EAECEF] px-3.5 py-3 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span id={progressLabelId} className="font-semibold text-neutral-800">
                    {cartSummary.freeDeliveryRemaining > 0 ? (
                      <>
                        Add{' '}
                        <strong className="tabular-nums text-[#2563EB]">
                          {formatINR(cartSummary.freeDeliveryRemaining)}
                        </strong>{' '}
                        more for <strong className="text-[#0C831F]">FREE delivery</strong>
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-extrabold text-[#2563EB]">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        Yay! You unlocked FREE delivery!
                      </span>
                    )}
                  </span>
                  <span className="font-mono-num text-[11px] font-extrabold text-[#0C831F]">
                    {freeDeliveryProgress}%
                  </span>
                </div>
                <progress
                  aria-labelledby={progressLabelId}
                  value={freeDeliveryProgress}
                  max={100}
                  className="blinkit-progress"
                  style={
                    {
                      '--progress-fill':
                        cartSummary.freeDeliveryRemaining === 0 ? '#2563EB' : '#0C831F',
                    } as React.CSSProperties
                  }
                />
              </div>

              {/* Stock warnings */}
              {cartSummary.stockErrors.length > 0 && (
                <div
                  role="alert"
                  className="rounded-2xl bg-red-50 border border-red-200 p-3 text-xs text-red-800 space-y-1"
                >
                  {cartSummary.stockErrors.map((err) => (
                    <p key={err}>{err}</p>
                  ))}
                </div>
              )}

              {/* Shipment Items Card */}
              <div className="bg-white rounded-2xl border border-[#EAECEF] px-3.5 divide-y divide-[#F1F3F7]">
                {cartSummary.items.map((item) => (
                  <div key={`${item.productId}-${item.variantId}`} className="py-3 flex gap-3 items-center">
                    <div className="w-14 h-14 rounded-xl bg-[#F6F7FB] overflow-hidden shrink-0 border border-[#EAECEF]">
                      <ProductVisual
                        src={item.imageUrl}
                        alt={item.productName}
                        categoryId={item.categoryId}
                        compact
                        className="w-full h-full"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-extrabold text-neutral-950 line-clamp-2">
                            {item.productName}
                          </p>
                          <p className="text-[11px] text-neutral-500 mt-0.5">{item.variantLabel}</p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Remove ${item.productName} from cart`}
                          onClick={() => removeFromCart(item.productId, item.variantId)}
                          className="p-1 text-neutral-400 hover:text-red-600 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="blinkit-stepper inline-flex items-center rounded-lg h-7 min-w-[74px] overflow-hidden">
                          <button
                            type="button"
                            aria-label={`Decrease ${item.productName} quantity`}
                            onClick={() =>
                              updateCartQty(item.productId, item.variantId, item.quantity - 1)
                            }
                            className="w-6 h-full flex items-center justify-center hover:bg-[#0A6B19] cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="flex-1 text-center text-xs font-extrabold tabular-nums">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            aria-label={`Increase ${item.productName} quantity`}
                            disabled={item.quantity >= item.availableStock}
                            onClick={() =>
                              updateCartQty(item.productId, item.variantId, item.quantity + 1)
                            }
                            className="w-6 h-full flex items-center justify-center hover:bg-[#0A6B19] disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        <div className="text-right tabular-nums">
                          <span className="text-xs font-extrabold text-neutral-950">
                            {formatINR(item.lineTotal)}
                          </span>
                          {item.lineMrpTotal > item.lineTotal && (
                            <span className="ml-1 text-[10px] text-neutral-400 line-through">
                              {formatINR(item.lineMrpTotal)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Last-Minute Impulse Upsells (Supermarket Checkout Counter) */}
              {upsellItems.length > 0 && (
                <div className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
                  <p className="text-xs font-extrabold text-neutral-950">Before you checkout</p>
                  <div className="blinkit-carousel-track gap-2">
                    {upsellItems.map((p) => {
                      const v = p.variants?.[0];
                      const price = v?.sellingPrice ?? p.sellingPrice;
                      return (
                        <div
                          key={p.id}
                          className="w-[104px] shrink-0 rounded-xl border border-[#EAECEF] p-1.5 flex flex-col bg-[#F9FAFC]"
                        >
                          <div className="aspect-square rounded-lg bg-white overflow-hidden">
                            <ProductVisual
                              src={p.imageUrl}
                              alt={p.name}
                              categoryId={p.categoryId}
                              compact
                              className="w-full h-full"
                            />
                          </div>
                          <p className="mt-1 text-[10px] font-bold text-neutral-900 line-clamp-2 leading-tight">
                            {p.name}
                          </p>
                          <div className="mt-auto pt-1.5 flex items-center justify-between gap-1">
                            <span className="text-[11px] font-extrabold text-neutral-950 tabular-nums">
                              {formatINR(price)}
                            </span>
                            <button
                              type="button"
                              onClick={() => addToCart(p.id, v?.id, 1)}
                              className="blinkit-add-btn rounded px-2 py-0.5 text-[10px] font-extrabold cursor-pointer"
                            >
                              ADD
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Coupons */}
              <div className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-extrabold text-neutral-950">Coupons &amp; Offers</p>
                  {bestAutoCoupon && !cartSummary.appliedCoupon && (
                    <button
                      type="button"
                      onClick={() => {
                        setCouponInput(bestAutoCoupon.coupon.code);
                        setCartCouponCode(bestAutoCoupon.coupon.code);
                      }}
                      className="text-[11px] font-extrabold text-[#2563EB] hover:underline cursor-pointer"
                    >
                      Apply {bestAutoCoupon.coupon.code} (-{formatINR(bestAutoCoupon.discount)})
                    </button>
                  )}
                </div>

                <form onSubmit={handleApplyCoupon} className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="Enter coupon code"
                    aria-label="Coupon code"
                    className="flex-1 rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2 text-xs font-mono-num uppercase focus:bg-white focus:border-[#0C831F] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="blinkit-btn-primary rounded-xl px-4 text-xs font-extrabold cursor-pointer"
                  >
                    Apply
                  </button>
                </form>

                {cartSummary.appliedCoupon && (
                  <div className="flex items-center justify-between rounded-xl bg-[#EFF6FF] px-3 py-2 text-xs text-[#2563EB] font-bold">
                    <span>
                      {cartSummary.appliedCoupon.code} applied (-{formatINR(cartSummary.couponDiscount)})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCouponInput('');
                        setCartCouponCode('');
                      }}
                      className="underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                )}

                {cartSummary.couponError && (
                  <p className="text-[11px] text-red-600 font-semibold">{cartSummary.couponError}</p>
                )}

                {activeCoupons.length > 0 && !cartSummary.appliedCoupon && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {activeCoupons.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setCouponInput(c.code);
                          setCartCouponCode(c.code);
                        }}
                        className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#2563EB]/40 bg-[#EFF6FF]/60 px-2.5 py-1 text-[10px] font-bold text-[#2563EB] hover:bg-[#EFF6FF] cursor-pointer"
                      >
                        <Tag className="w-2.5 h-2.5" />
                        {c.code}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Bill Details with Blue Savings Footer */}
              <div className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden text-xs tabular-nums">
                <div className="p-3.5 space-y-2">
                  <h3 className="text-xs font-extrabold text-neutral-950">Bill details</h3>
                  <div className="flex justify-between text-neutral-600">
                    <span className="inline-flex items-center gap-1.5">
                      Items total
                      {cartSummary.productSavings > 0 && (
                        <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2563EB]">
                          Saved {formatINR(cartSummary.productSavings)}
                        </span>
                      )}
                    </span>
                    <span>
                      {cartSummary.mrpTotal > cartSummary.subtotal && (
                        <span className="text-neutral-400 line-through mr-1">
                          {formatINR(cartSummary.mrpTotal)}
                        </span>
                      )}
                      <strong className="text-neutral-900">{formatINR(cartSummary.subtotal)}</strong>
                    </span>
                  </div>
                  {cartSummary.couponDiscount > 0 && (
                    <div className="flex justify-between text-[#2563EB] font-bold">
                      <span>Coupon ({cartSummary.appliedCoupon?.code})</span>
                      <span>-{formatINR(cartSummary.couponDiscount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-neutral-600">
                    <span>Delivery charge</span>
                    <span>
                      {cartSummary.deliveryFee === 0 ? (
                        <span className="font-extrabold text-[#2563EB]">FREE</span>
                      ) : (
                        formatINR(cartSummary.deliveryFee)
                      )}
                    </span>
                  </div>
                  {cartSummary.taxTotal > 0 && (
                    <div className="flex justify-between text-neutral-500 text-[11px]">
                      <span>Taxes &amp; GST (included in item prices)</span>
                      <span>{formatINR(cartSummary.taxTotal)}</span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-[#F1F3F7] flex justify-between text-sm font-extrabold text-neutral-950">
                    <span>Grand total</span>
                    <span>{formatINR(cartSummary.grandTotal)}</span>
                  </div>
                </div>

                {totalSavedAmount > 0 && (
                  <div className="bg-[#EFF6FF] px-3.5 py-2 flex items-center justify-between text-[11px] font-extrabold text-[#2563EB]">
                    <span>Your total savings</span>
                    <span>{formatINR(totalSavedAmount)}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Footer Checkout CTA */}
            <div className="border-t border-[#EAECEF] bg-white p-3.5 safe-sheet-bottom">
              {(storeSettings.holidayMode || !storeSettings.deliveryEnabled) && (
                <p className="text-[11px] font-bold text-red-700 mb-2">
                  Delivery orders are temporarily paused by the store right now. Please check back shortly.
                </p>
              )}
              {!cartSummary.meetsMinOrder && (
                <p className="text-[11px] font-bold text-[#D97706] mb-2">
                  Minimum order {formatINR(cartSummary.minOrderValue)} · Add{' '}
                  {formatINR(cartSummary.minOrderValue - cartSummary.subtotal)} more to proceed
                </p>
              )}
              <button
                type="button"
                disabled={
                  !cartSummary.meetsMinOrder ||
                  cartSummary.stockErrors.length > 0 ||
                  !storeSettings.deliveryEnabled ||
                  storeSettings.holidayMode
                }
                onClick={onProceedToCheckout}
                className="blinkit-btn-primary w-full rounded-xl px-4 py-3 text-xs sm:text-sm font-extrabold disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-between cursor-pointer"
              >
                <span className="text-left leading-tight">
                  <span className="block tabular-nums">{formatINR(cartSummary.grandTotal)}</span>
                  <span className="block text-[10px] font-semibold text-emerald-100">TOTAL</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  Proceed
                  <ArrowRight className="w-4 h-4" />
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
