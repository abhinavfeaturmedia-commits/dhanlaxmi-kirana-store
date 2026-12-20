import React, { useMemo } from 'react';
import { ArrowLeft, Bookmark, Search } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { ProductCard } from './ProductCard';
import type { Product } from '../../types/commerce';

interface WishlistViewProps {
  onBack: () => void;
  onOpenSearch: () => void;
  onInspectProduct: (product: Product) => void;
  onBrowseCatalog: () => void;
}

export const WishlistView: React.FC<WishlistViewProps> = ({
  onBack,
  onOpenSearch,
  onInspectProduct,
  onBrowseCatalog,
}) => {
  const { products, wishlistIds, deliveryZones, selectedPincode, storeSettings, vegOnlyPreference } =
    useStore();

  const activeZone =
    deliveryZones.find((z) => z.pincode === selectedPincode && z.active) || deliveryZones[0];
  const etaMins = activeZone?.estimatedMins ?? storeSettings.estimatedDeliveryMins;

  const wishlistedProducts = useMemo(() => {
    return wishlistIds
      .map((id) => products.find((p) => p.id === id && p.active && !p.archived))
      .filter((p): p is Product => Boolean(p))
      .filter((p) => !vegOnlyPreference || p.dietaryType !== 'non_veg');
  }, [wishlistIds, products, vegOnlyPreference]);

  return (
    <div className="space-y-4 pb-8">
      {/* Blinkit Screen 9 Wishlist Header */}
      <div className="blinkit-surface rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="w-9 h-9 rounded-full hover:bg-neutral-100 flex items-center justify-center text-neutral-800 shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="text-base font-extrabold text-neutral-950 truncate">
              Your wishlist ({wishlistedProducts.length})
            </h1>
            <p className="text-[11px] font-medium text-[#0C831F] truncate">
              Delivering to Home: {activeZone ? activeZone.areaName : selectedPincode}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenSearch}
          aria-label="Search groceries"
          className="w-9 h-9 rounded-full bg-[#F4F6FB] hover:bg-neutral-200 flex items-center justify-center text-neutral-800 shrink-0 cursor-pointer"
        >
          <Search className="w-4 h-4" />
        </button>
      </div>

      {wishlistedProducts.length === 0 ? (
        <div className="blinkit-surface rounded-2xl p-10 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-full bg-[#F0F9F1] text-[#0C831F] flex items-center justify-center">
            <Bookmark className="w-6 h-6" />
          </div>
          <h2 className="text-base font-extrabold text-neutral-950">Your wishlist is empty</h2>
          <p className="text-xs text-neutral-500 max-w-xs mx-auto leading-relaxed">
            Tap the bookmark icon on any grocery item to save it here for instant reorders and price-drop checks.
          </p>
          <button
            type="button"
            onClick={onBrowseCatalog}
            className="blinkit-btn-primary rounded-xl px-6 py-2.5 text-xs font-extrabold cursor-pointer"
          >
            Explore Groceries
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
          {wishlistedProducts.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              onInspect={onInspectProduct}
              showRemoveFromWishlist
              etaMins={etaMins}
            />
          ))}
        </div>
      )}
    </div>
  );
};
