import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  ChevronDown,
  Clock,
  Minus,
  Plus,
  Search,
  Share2,
  Star,
  Store,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { calculateDiscountPercent, formatINR } from '../../utils/pricing';
import { resolveActiveDeliveryZone } from '../../utils/location';
import { ProductVisual } from '../ProductVisual';
import { ProductCard } from './ProductCard';
import type { Product } from '../../types/commerce';

interface ProductDetailModalProps {
  product: Product | null;
  onClose: () => void;
  onInspectProduct?: (product: Product) => void;
  onOpenSearch?: () => void;
}

export const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  product,
  onClose,
  onInspectProduct,
  onOpenSearch,
}) => {
  const {
    cart,
    products,
    categories,
    recipes,
    wishlistIds,
    deliveryZones,
    selectedPincode,
    storeSettings,
    addToCart,
    updateCartQty,
    toggleWishlist,
    addRecipeToCart,
    showToast,
  } = useStore();

  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    setSelectedVariantId('');
  }, [product?.id]);

  // Native <dialog> open/close synchronization (modern-web-guidance: dialog)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (product && !dialog.open) {
      dialog.showModal();
    } else if (!product && dialog.open) {
      dialog.close();
    }
  }, [product]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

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
  }, [product]);

  const activeZone = resolveActiveDeliveryZone(deliveryZones, selectedPincode);
  const etaMins = activeZone?.estimatedMins ?? storeSettings.estimatedDeliveryMins;

  const similarProducts = useMemo(() => {
    if (!product) return [];
    return products
      .filter(
        (p) =>
          p.active &&
          !p.archived &&
          p.id !== product.id &&
          p.categoryId === product.categoryId
      )
      .slice(0, 3);
  }, [products, product]);

  const peopleAlsoBought = useMemo(() => {
    if (!product) return [];
    return products
      .filter(
        (p) =>
          p.active &&
          !p.archived &&
          p.id !== product.id &&
          p.categoryId !== product.categoryId &&
          (p.isBestSeller || p.isPopular)
      )
      .slice(0, 3);
  }, [products, product]);

  const contextualRecipes = useMemo(() => {
    if (!product) return [];
    return recipes.filter((r) => r.productIds.includes(product.id)).slice(0, 3);
  }, [recipes, product]);

  const computeRecipeTotal = (productIds: string[]) =>
    productIds.reduce((sum, pid) => {
      const prod = products.find((p) => p.id === pid);
      if (!prod) return sum;
      return sum + (prod.variants?.[0]?.sellingPrice ?? prod.sellingPrice);
    }, 0);

  const variants = product
    ? product.variants?.length
      ? product.variants
      : [
          {
            id: 'default',
            label: product.unit,
            mrp: product.mrp,
            sellingPrice: product.sellingPrice,
            stockQty: product.stockQty,
          },
        ]
    : [];

  const activeVariant =
    variants.find((v) => v.id === selectedVariantId) || variants[0];
  const availableStock = product && activeVariant ? Math.min(product.stockQty, activeVariant.stockQty) : 0;
  const discountPct = activeVariant
    ? calculateDiscountPercent(activeVariant.mrp, activeVariant.sellingPrice)
    : 0;
  const categoryName = product
    ? categories.find((c) => c.id === product.categoryId)?.name || 'Groceries'
    : 'Groceries';

  const cartItem =
    product && activeVariant
      ? cart.find((c) => c.productId === product.id && c.variantId === activeVariant.id)
      : undefined;
  const qty = cartItem?.quantity || 0;
  const isWishlisted = product ? wishlistIds.includes(product.id) : false;

  const handleShareProduct = async () => {
    if (!product || !activeVariant) return;
    const text = `Check out ${product.name} (${activeVariant.label}) for ${formatINR(activeVariant.sellingPrice)} at ${storeSettings.storeName}, Kolhapur!`;
    try {
      if (navigator.share) {
        await navigator.share({ title: product.name, text });
      } else {
        await navigator.clipboard?.writeText(text);
        showToast('Product link copied to share!');
      }
    } catch {
      // User cancelled share dialog
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="blinkit-dialog blinkit-dialog-sheet"
    >
      {product && activeVariant && (
        <div className="w-full bg-[#F4F6FB] rounded-t-3xl sm:rounded-3xl overflow-hidden max-h-[92dvh] flex flex-col shadow-2xl border border-[#EAECEF]">
          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto">
            {/* Full-Bleed Hero Image with Floating Circular Top Actions (Blinkit Screen 10) */}
            <div className="relative bg-white">
              <div className="aspect-[4/3] sm:aspect-[16/10] w-full bg-[#F6F7FB] overflow-hidden p-5 sm:p-7 flex items-center justify-center">
                <ProductVisual
                  key={product.id}
                  src={product.imageUrl}
                  alt={product.name}
                  categoryId={product.categoryId}
                  eager
                  fetchPriority="high"
                  className="w-full h-full object-contain"
                />
              </div>

              <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close product details"
                  className="w-9 h-9 rounded-full bg-white/95 border border-[#EAECEF] shadow-md flex items-center justify-center text-neutral-900 hover:bg-white cursor-pointer"
                >
                  <ChevronDown className="w-5 h-5" />
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => toggleWishlist(product.id)}
                    aria-label={isWishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
                    className={`w-9 h-9 rounded-full border shadow-md flex items-center justify-center cursor-pointer ${
                      isWishlisted
                        ? 'bg-[#0C831F] border-[#0C831F] text-white'
                        : 'bg-white/95 border-[#EAECEF] text-neutral-900'
                    }`}
                  >
                    <Bookmark className="w-4 h-4" fill={isWishlisted ? 'currentColor' : 'none'} />
                  </button>
                  {onOpenSearch && (
                    <button
                      type="button"
                      onClick={onOpenSearch}
                      aria-label="Search groceries"
                      className="w-9 h-9 rounded-full bg-white/95 border border-[#EAECEF] shadow-md flex items-center justify-center text-neutral-900 cursor-pointer"
                    >
                      <Search className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleShareProduct()}
                    aria-label="Share product"
                    className="w-9 h-9 rounded-full bg-white/95 border border-[#EAECEF] shadow-md flex items-center justify-center text-neutral-900 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Dismiss modal"
                    className="hidden sm:flex w-9 h-9 rounded-full bg-white/95 border border-[#EAECEF] shadow-md items-center justify-center text-neutral-700 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            <div className="p-4 space-y-3.5">
              {/* Side-by-Side Variant Pack Cards */}
              <div className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#F4F6FB] px-2.5 py-1 text-[11px] font-bold text-neutral-700">
                    <Clock className="w-3 h-3 text-[#0C831F]" />
                    Same-Day (3h+ prior) · 7-day slots
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-600">
                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                    {(product.rating ?? 4.8).toFixed(1)} ({product.reviewCount ?? 1200})
                  </span>
                </div>

                <div>
                  <h1 id={titleId} className="text-lg font-extrabold text-neutral-950 leading-snug">
                    {product.name}
                  </h1>
                  {product.attributeBadges && product.attributeBadges.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {product.attributeBadges.map((b) => (
                        <span
                          key={b}
                          className="rounded bg-[#FEF7E0] px-2 py-0.5 text-[10px] font-bold text-[#785200]"
                        >
                          {b}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Pack Comparison Selector */}
                <div>
                  <p className="text-[11px] font-bold text-neutral-500 mb-2">Select Unit</p>
                  <div
                    className={`grid gap-2 ${
                      variants.length === 1
                        ? 'grid-cols-1 max-w-[180px]'
                        : variants.length === 2
                          ? 'grid-cols-2 max-w-xs'
                          : 'grid-cols-3'
                    }`}
                  >
                    {variants.map((v) => {
                      const selected = v.id === activeVariant.id;
                      const vPct = calculateDiscountPercent(v.mrp, v.sellingPrice);
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setSelectedVariantId(v.id)}
                          className={`rounded-xl border p-2.5 text-left transition-colors cursor-pointer flex flex-col justify-between gap-1 ${
                            selected
                              ? 'border-[#0C831F] bg-[#F0F9F1] ring-1 ring-[#0C831F]/25'
                              : 'border-[#EAECEF] bg-white hover:border-neutral-300'
                          }`}
                        >
                          <div className="space-y-1">
                            <span className="block text-xs font-extrabold text-neutral-900 leading-tight">
                              {v.label}
                            </span>
                            <div className="min-h-[16px]">
                              {vPct > 0 && (
                                <span className="inline-block rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[9px] font-extrabold text-[#2563EB] leading-none">
                                  {vPct}% OFF
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="pt-0.5 flex items-baseline gap-1 tabular-nums">
                            <span className="text-xs font-extrabold text-neutral-950">
                              {formatINR(v.sellingPrice)}
                            </span>
                            {v.mrp > v.sellingPrice && (
                              <span className="text-[10px] text-neutral-400 line-through">
                                {formatINR(v.mrp)}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Brand Strip & Collapsible <details> Specs (modern-web-guidance: content-first-noise-reduction) */}
                <div className="pt-2 border-t border-[#F1F3F7] space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-bold text-neutral-800">
                      <Store className="w-3.5 h-3.5 text-[#0C831F]" />
                      {product.brand} · {categoryName}
                    </span>
                    <span className="text-[11px] text-neutral-500 font-mono-num">
                      {product.sku}
                    </span>
                  </div>

                  <details className="group rounded-xl bg-[#F8FAFC] border border-[#EAECEF] px-3 py-2.5 text-xs">
                    <summary className="list-none [&::-webkit-details-marker]:hidden flex items-center justify-between font-bold text-[#0C831F] cursor-pointer">
                      <span>View product details</span>
                      <ChevronDown className="w-4 h-4 text-[#0C831F] transition-transform duration-200 group-open:rotate-180" />
                    </summary>
                    <div className="mt-2 space-y-1 text-neutral-600 leading-relaxed">
                      <p>{product.description}</p>
                      <p className="text-[11px] text-neutral-500">
                        {product.taxPercent > 0
                          ? `Inclusive of ${product.taxPercent}% GST`
                          : '0% GST daily essential'}{' '}
                        · Freshly packed at {storeSettings.storeName}, Kolhapur.
                      </p>
                    </div>
                  </details>
                </div>
              </div>

              {/* Similar Products */}
              {similarProducts.length > 0 && (
                <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
                  <h2 className="text-sm font-extrabold text-neutral-950">Similar products</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {similarProducts.map((item) => (
                      <ProductCard
                        key={item.id}
                        product={item}
                        compact
                        etaMins={etaMins}
                        onInspect={(next) => onInspectProduct?.(next)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {/* People Also Bought */}
              {peopleAlsoBought.length > 0 && (
                <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
                  <h2 className="text-sm font-extrabold text-neutral-950">People also bought</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {peopleAlsoBought.map((item) => (
                      <ProductCard
                        key={item.id}
                        product={item}
                        compact
                        etaMins={etaMins}
                        onInspect={(next) => onInspectProduct?.(next)}
                      />
                    ))}
                  </div>
                </section>
              )}

              {/* Contextual Recipes */}
              {contextualRecipes.length > 0 && (
                <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
                  <h2 className="text-sm font-extrabold text-neutral-950">
                    Recipes with {product.name.split(' ')[0]}
                  </h2>
                  {contextualRecipes.length === 1 ? (
                    <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] overflow-hidden grid grid-cols-[96px_1fr] items-stretch">
                      <img
                        src={contextualRecipes[0].imageUrl}
                        alt={contextualRecipes[0].title}
                        className="w-full h-full object-cover min-h-[88px]"
                      />
                      <div className="p-3 flex flex-col justify-between gap-2">
                        <div>
                          <span className="inline-block rounded bg-[#F0F9F1] px-1.5 py-0.5 text-[9.5px] font-extrabold text-[#0C831F]">
                            {contextualRecipes[0].tag}
                          </span>
                          <p className="text-xs font-extrabold text-neutral-950 mt-1 line-clamp-2">
                            {contextualRecipes[0].title}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => addRecipeToCart(contextualRecipes[0].id)}
                          className="blinkit-btn-primary w-fit rounded-lg px-3 py-2 text-[11px] font-extrabold cursor-pointer tabular-nums"
                        >
                          + Add {contextualRecipes[0].productIds.length} items · {formatINR(computeRecipeTotal(contextualRecipes[0].productIds))}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="blinkit-carousel-track gap-2.5 pb-1">
                      {contextualRecipes.map((rec) => (
                        <div
                          key={rec.id}
                          className="w-[148px] shrink-0 rounded-xl border border-[#EAECEF] overflow-hidden flex flex-col bg-[#F8FAFC]"
                        >
                          <div className="aspect-square">
                            <img
                              src={rec.imageUrl}
                              alt={rec.title}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="p-2 flex flex-col flex-1">
                            <p className="text-[11px] font-bold text-neutral-900 line-clamp-2">
                              {rec.title}
                            </p>
                            <button
                              type="button"
                              onClick={() => addRecipeToCart(rec.id)}
                              className="mt-auto pt-1.5 text-[10.5px] font-extrabold text-[#0C831F] text-left cursor-pointer tabular-nums"
                            >
                              + Add {rec.productIds.length} items · {formatINR(computeRecipeTotal(rec.productIds))}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          </div>

          {/* Sticky Emerald Purchase Dock */}
          <div className="border-t border-[#EAECEF] bg-white px-4 py-3 safe-sheet-bottom flex items-center justify-between gap-4">
            <div className="tabular-nums">
              <p className="text-[11px] font-bold text-neutral-600">{activeVariant.label}</p>
              <div className="flex items-baseline gap-1.5">
                <span className="text-base font-extrabold text-neutral-950">
                  {formatINR(activeVariant.sellingPrice)}
                </span>
                {activeVariant.mrp > activeVariant.sellingPrice && (
                  <span className="text-xs text-neutral-400 line-through">
                    {formatINR(activeVariant.mrp)}
                  </span>
                )}
                {discountPct > 0 && (
                  <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2563EB]">
                    {discountPct}% OFF
                  </span>
                )}
              </div>
              <p className="text-[10px] text-neutral-400">(Inclusive of all taxes)</p>
            </div>

            {qty === 0 ? (
              <button
                type="button"
                disabled={availableStock <= 0}
                onClick={() => addToCart(product.id, activeVariant.id, 1)}
                className="blinkit-btn-primary rounded-xl px-7 h-[44px] text-sm font-extrabold disabled:opacity-40 cursor-pointer"
              >
                {availableStock <= 0 ? 'Out of stock' : 'Add to cart'}
              </button>
            ) : (
              <div className="blinkit-stepper animate-pop inline-flex items-center rounded-xl h-[44px] px-1 overflow-hidden">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  onClick={() => updateCartQty(product.id, activeVariant.id, qty - 1)}
                  className="w-10 h-10 flex items-center justify-center hover:bg-[#0A6B19] cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span key={qty} className="animate-pop min-w-[30px] text-center text-sm font-extrabold tabular-nums">
                  {qty}
                </span>
                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={qty >= availableStock}
                  onClick={() => updateCartQty(product.id, activeVariant.id, qty + 1)}
                  className="w-10 h-10 flex items-center justify-center hover:bg-[#0A6B19] disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
};
