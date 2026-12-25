import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Leaf,
  Plus,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { formatINR } from '../../utils/pricing';
import { resolveActiveDeliveryZone } from '../../utils/location';
import { ProductVisual } from '../ProductVisual';
import { ProductCard } from './ProductCard';
import { CATEGORY_GROUPS, type Category, type Product } from '../../types/commerce';

interface HomeViewProps {
  onSelectCategory: (categoryId: string) => void;
  onInspectProduct: (product: Product) => void;
  onOpenSearch: () => void;
}

type StoryFilter = 'all' | 'morning' | 'kolhapur' | 'ration' | 'snacks' | 'deals';

const STORY_TABS: Array<{
  id: StoryFilter;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'all', label: 'All', Icon: Sparkles },
  { id: 'kolhapur', label: 'Kolhapur', Icon: Flame },
  { id: 'morning', label: 'Morning', Icon: Clock },
  { id: 'ration', label: 'Ration', Icon: Leaf },
  { id: 'snacks', label: 'Snacks', Icon: ChefHat },
  { id: 'deals', label: 'Deals', Icon: Tag },
];

const CATEGORY_GROUP_ORDER: readonly string[] = CATEGORY_GROUPS;

export const HomeView: React.FC<HomeViewProps> = ({
  onSelectCategory,
  onInspectProduct,
}) => {
  const {
    banners,
    categories,
    products,
    coupons,
    recipes,
    storeSettings,
    deliveryZones,
    selectedPincode,
    vegOnlyPreference,
    bookmarkedRecipeIds,
    toggleBookmarkRecipe,
    addRecipeToCart,
    setCartCouponCode,
    showToast,
  } = useStore();

  const [storyTab, setStoryTab] = useState<StoryFilter>('all');
  const [bannerIdx, setBannerIdx] = useState(0);
  const [bannerAnnouncement, setBannerAnnouncement] = useState('');

  const activeZone = resolveActiveDeliveryZone(deliveryZones, selectedPincode);
  const etaMins = activeZone?.estimatedMins ?? storeSettings.estimatedDeliveryMins;

  const activeBanners = useMemo(
    () => banners.filter((b) => b.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [banners]
  );
  const safeBannerIdx = bannerIdx % Math.max(1, activeBanners.length);
  const currentBanner = activeBanners[safeBannerIdx];

  const activeCategories = useMemo(
    () => categories.filter((c) => c.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [categories]
  );

  const visibleProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          p.active &&
          !p.archived &&
          (!vegOnlyPreference || p.dietaryType !== 'non_veg')
      ),
    [products, vegOnlyPreference]
  );

  const visibleRecipes = useMemo(
    () =>
      recipes.filter(
        (r) =>
          !vegOnlyPreference ||
          r.productIds.every(
            (pid) => products.find((p) => p.id === pid)?.dietaryType !== 'non_veg'
          )
      ),
    [recipes, products, vegOnlyPreference]
  );

  const storyFilteredProducts = useMemo(() => {
    switch (storyTab) {
      case 'kolhapur':
        return visibleProducts.filter(
          (p) =>
            p.tags.includes('kolhapur') ||
            p.attributeBadges?.some((b) => b.toLowerCase().includes('kolhapur')) ||
            p.categoryId === 'cat-spices'
        );
      case 'morning':
        return visibleProducts.filter(
          (p) =>
            p.categoryId === 'cat-dairy-bakery' ||
            p.tags.includes('breakfast') ||
            p.tags.includes('morning') ||
            p.tags.includes('chai')
        );
      case 'ration':
        return visibleProducts.filter(
          (p) => p.categoryId === 'cat-staples' || p.categoryId === 'cat-fruits-veg'
        );
      case 'snacks':
        return visibleProducts.filter(
          (p) =>
            p.categoryId === 'cat-snacks' ||
            p.categoryId === 'cat-biscuits' ||
            p.categoryId === 'cat-beverages'
        );
      case 'deals':
        return visibleProducts.filter((p) => p.isFeaturedOffer || p.mrp > p.sellingPrice);
      default:
        return visibleProducts;
    }
  }, [visibleProducts, storyTab]);

  const bestsellerShowcase = useMemo(
    () =>
      activeCategories.slice(0, 6).map((cat) => {
        const items = visibleProducts.filter((p) => p.categoryId === cat.id);
        return { category: cat, items: items.slice(0, 4), totalCount: items.length };
      }),
    [activeCategories, visibleProducts]
  );

  const { popularProducts, kolhapurPicks, dealProducts } = useMemo(() => {
    const usedIds = new Set<string>();
    const pickUnique = (preferred: Product[], fallback: Product[], count: number): Product[] => {
      const result: Product[] = [];
      for (const item of preferred) {
        if (result.length >= count) break;
        if (!usedIds.has(item.id)) {
          usedIds.add(item.id);
          result.push(item);
        }
      }
      for (const item of fallback) {
        if (result.length >= count) break;
        if (!usedIds.has(item.id)) {
          usedIds.add(item.id);
          result.push(item);
        }
      }
      return result;
    };

    const popPreferred = storyFilteredProducts.filter((p) => p.isPopular || storyTab !== 'all');
    const pop = pickUnique(popPreferred, storyFilteredProducts, 6);

    const kolPreferred = visibleProducts.filter(
      (p) => p.tags.includes('kolhapur') || p.categoryId === 'cat-spices' || p.isBestSeller
    );
    const kol = pickUnique(kolPreferred, visibleProducts, 6);

    const dealPreferred = visibleProducts
      .filter((p) => p.isFeaturedOffer || p.mrp > p.sellingPrice)
      .sort((a, b) => {
        const dA = a.mrp > 0 ? (a.mrp - a.sellingPrice) / a.mrp : 0;
        const dB = b.mrp > 0 ? (b.mrp - b.sellingPrice) / b.mrp : 0;
        return dB - dA;
      });
    const deals = pickUnique(dealPreferred, visibleProducts, 6);

    return { popularProducts: pop, kolhapurPicks: kol, dealProducts: deals };
  }, [storyFilteredProducts, visibleProducts, storyTab]);

  const computeRecipeTotal = (productIds: string[]) =>
    productIds.reduce((sum, pid) => {
      const prod = products.find((p) => p.id === pid);
      if (!prod) return sum;
      return sum + (prod.variants?.[0]?.sellingPrice ?? prod.sellingPrice);
    }, 0);

  const groupedCategories = useMemo(() => {
    const groups = new Map<string, Category[]>();
    for (const g of CATEGORY_GROUP_ORDER) groups.set(g, []);
    for (const cat of activeCategories) {
      const grp = cat.group || 'Grocery & Kitchen';
      const arr = groups.get(grp) || [];
      arr.push(cat);
      groups.set(grp, arr);
    }
    return Array.from(groups.entries()).filter(([, list]) => list.length > 0);
  }, [activeCategories]);

  const activeCoupons = useMemo(
    () =>
      coupons.filter(
        (c) => c.active && (!c.expiresAt || new Date(c.expiresAt).getTime() > Date.now())
      ),
    [coupons]
  );
  const featuredCoupon = activeCoupons[0];

  const handleMoveBanner = (nextIdx: number) => {
    if (activeBanners.length === 0) return;
    const normalized = (nextIdx + activeBanners.length) % activeBanners.length;
    setBannerIdx(normalized);
    setBannerAnnouncement(
      `Slide ${normalized + 1} of ${activeBanners.length}: ${activeBanners[normalized].title}`
    );
  };

  return (
    <div className="space-y-6 pb-4">
      {/* Store holiday/paused delivery notice */}
      {(!storeSettings.deliveryEnabled || storeSettings.holidayMode) && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs sm:text-sm text-amber-950"
        >
          <strong>Store delivery is currently paused.</strong> Open {storeSettings.openTime} –{' '}
          {storeSettings.closeTime}. You can still build your cart or wishlist.
        </div>
      )}

      {/* Blinkit Screen 12 Horizontal Story / Occasion Tabs */}
      <nav aria-label="Quick shopping occasions" className="-mx-3 sm:mx-0 px-3 sm:px-0">
        <div className="blinkit-carousel-track gap-2 pb-1">
          {STORY_TABS.map(({ id, label, Icon }) => {
            const active = storyTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => setStoryTab(id)}
                className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-extrabold border transition-colors cursor-pointer min-h-[38px] ${
                  active
                    ? 'bg-[#0C831F] border-[#0C831F] text-white shadow-xs'
                    : 'bg-white border-[#EAECEF] text-neutral-700 hover:border-[#0C831F]/40'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Sunlit Blinkit Promo Banner Carousel (modern-web-guidance: carousel) */}
      {currentBanner && (
        <section
          aria-roledescription="carousel"
          aria-label="Featured Store Promotions"
          className="relative rounded-2xl overflow-hidden bg-gradient-to-r from-[#FFF7D6] via-[#FEF3C7] to-[#ECFDF5] border border-amber-200/80 shadow-xs"
        >
          <div
            role="group"
            aria-roledescription="slide"
            aria-label={`${safeBannerIdx + 1} of ${activeBanners.length}`}
            className="grid grid-cols-[1.28fr_0.72fr] md:grid-cols-[1.2fr_0.8fr] items-stretch min-h-[144px] sm:min-h-[195px] md:min-h-[225px]"
          >
            <div className="p-3.5 sm:p-6 md:p-7 flex flex-col justify-center">
              <span className="inline-flex items-center gap-1 w-fit rounded-full bg-white/95 border border-amber-300/70 px-2 py-0.5 sm:px-2.5 sm:py-1 text-[9.5px] sm:text-[10px] font-extrabold uppercase tracking-wider text-amber-900">
                <Clock className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-[#0C831F]" />
                Same-Day ({storeSettings.deliveryRadiusKm} km) · 7-Day Slots
              </span>
              <h1 className="mt-1.5 sm:mt-2 text-base sm:text-2xl md:text-3xl font-extrabold text-neutral-950 leading-[1.15] tracking-tight">
                {currentBanner.title}
              </h1>
              <p className="mt-1 text-[11px] sm:text-sm text-neutral-700 line-clamp-2 max-w-lg hidden sm:block">
                {currentBanner.subtitle}
              </p>

              <div className="mt-2.5 sm:mt-4 flex flex-wrap items-center gap-1.5 sm:gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    onSelectCategory(currentBanner.targetCategoryId || activeCategories[0]?.id || '')
                  }
                  className="blinkit-btn-primary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs font-extrabold min-h-[32px] sm:min-h-[38px] cursor-pointer"
                >
                  <span>{currentBanner.ctaLabel}</span>
                  <ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>

                {featuredCoupon && (
                  <button
                    type="button"
                    onClick={() => {
                      setCartCouponCode(featuredCoupon.code);
                      showToast(`Coupon ${featuredCoupon.code} applied to cart!`);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-white border border-[#2563EB]/30 px-2.5 py-1.5 sm:px-3 sm:py-2 text-[11px] sm:text-xs font-extrabold text-[#2563EB] hover:bg-[#EFF6FF] min-h-[32px] sm:min-h-[38px] cursor-pointer"
                  >
                    <Tag className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                    <span>{featuredCoupon.code}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="relative min-h-[144px] sm:min-h-full overflow-hidden">
              <img
                src={currentBanner.imageUrl}
                alt={currentBanner.title}
                loading="eager"
                fetchPriority="high"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#FFF7D6]/45 via-transparent to-transparent md:from-[#ECFDF5]" />
            </div>
          </div>

          {activeBanners.length > 1 && (
            <div className="bg-white/90 border-t border-amber-200/50 px-4 py-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[11px] font-semibold text-neutral-600">
                <ShieldCheck className="w-3.5 h-3.5 text-[#0C831F] shrink-0" />
                <span>
                  Free delivery above{' '}
                  <strong className="text-neutral-950 tabular-nums">
                    {formatINR(activeZone?.freeDeliveryThreshold ?? storeSettings.freeDeliveryThreshold)}
                  </strong>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1" role="group" aria-label="Choose slide">
                  {activeBanners.map((b, idx) => {
                    const isCurrent = idx === safeBannerIdx;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        aria-current={isCurrent ? 'true' : undefined}
                        aria-label={`Go to slide ${idx + 1}: ${b.title}`}
                        onClick={() => handleMoveBanner(idx)}
                        className={`h-2 rounded-full transition-all cursor-pointer ${
                          isCurrent
                            ? 'w-5 bg-[#0C831F] ring-1 ring-[#0C831F]/40'
                            : 'w-2 bg-neutral-300 hover:bg-neutral-400'
                        }`}
                      />
                    );
                  })}
                </div>
                <button
                  type="button"
                  aria-label="Previous slide"
                  onClick={() => handleMoveBanner(safeBannerIdx - 1)}
                  className="icon-hit-area w-8 h-8 rounded-full border border-[#EAECEF] bg-white text-neutral-800 flex items-center justify-center hover:border-[#0C831F] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Next slide"
                  onClick={() => handleMoveBanner(safeBannerIdx + 1)}
                  className="icon-hit-area w-8 h-8 rounded-full border border-[#EAECEF] bg-white text-neutral-800 flex items-center justify-center hover:border-[#0C831F] cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
          <p className="sr-only" role="status" aria-live="polite">
            {bannerAnnouncement}
          </p>
        </section>
      )}

      {/* Blinkit Screen 12: Bestsellers 2x2 Mosaic Bento Cards ("+X more" glass jar preview) */}
      <section aria-labelledby="heading-bestseller-aisles">
        <div className="flex items-baseline justify-between mb-2.5">
          <h2 id="heading-bestseller-aisles" className="text-base sm:text-lg font-extrabold text-neutral-950">
            Bestsellers
          </h2>
          <button
            type="button"
            onClick={() => onSelectCategory(activeCategories[0]?.id || '')}
            className="text-xs font-extrabold text-[#0C831F] hover:underline cursor-pointer"
          >
            See all
          </button>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 sm:gap-3">
          {bestsellerShowcase.map(({ category, items, totalCount }) => (
            <button
              key={category.id}
              type="button"
              onClick={() => onSelectCategory(category.id)}
              className="group blinkit-surface rounded-2xl p-2 text-center hover:border-[#0C831F]/40 transition-colors cursor-pointer flex flex-col"
            >
              <div
                className={`relative w-full aspect-square rounded-xl bg-[#EAF3F8] p-1.5 overflow-hidden ${
                  items.length <= 1
                    ? 'flex items-center justify-center'
                    : items.length === 2
                      ? 'grid grid-cols-2 gap-1'
                      : 'grid grid-cols-2 grid-rows-2 gap-1'
                }`}
              >
                {items.length === 0 ? (
                  <div className="w-full h-full rounded-lg bg-white overflow-hidden">
                    <ProductVisual
                      src={category.imageUrl}
                      alt=""
                      categoryId={category.id}
                      compact
                      className="w-full h-full"
                    />
                  </div>
                ) : (
                  items.slice(0, 4).map((p) => (
                    <div key={p.id} className="w-full h-full rounded-lg bg-white overflow-hidden">
                      <ProductVisual
                        src={p.imageUrl}
                        alt=""
                        categoryId={p.categoryId}
                        compact
                        className="w-full h-full"
                      />
                    </div>
                  ))
                )}
                {items.length === 3 && (
                  <div className="rounded-lg bg-white/95 border border-[#E2E8F0] flex flex-col items-center justify-center text-[9px] font-extrabold text-[#0C831F]">
                    <span>+Explore</span>
                    <span className="text-neutral-500 font-semibold">Aisle</span>
                  </div>
                )}
                {totalCount > 4 && (
                  <span className="absolute bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-white/95 border border-[#EAECEF] px-2 py-0.5 text-[9px] font-extrabold text-neutral-800 whitespace-nowrap shadow-xs">
                    +{totalCount - 4} more
                  </span>
                )}
                {totalCount > 0 && totalCount <= 4 && (
                  <span className="absolute bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-white/95 border border-[#EAECEF] px-2 py-0.5 text-[9px] font-extrabold text-neutral-800 whitespace-nowrap shadow-xs">
                    {totalCount} {totalCount === 1 ? 'item' : 'items'}
                  </span>
                )}
              </div>
              <span className="mt-2 text-[11px] font-extrabold text-neutral-900 leading-tight line-clamp-2 group-hover:text-[#0C831F]">
                {category.name}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Primary 3-Column Mobile Product Shelf (Changes with Story Tab) */}
      <section aria-labelledby="heading-popular-shelf" className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h2 id="heading-popular-shelf" className="text-base sm:text-lg font-extrabold text-neutral-950">
            {storyTab === 'all'
              ? 'Popular in Kolhapur'
              : `${STORY_TABS.find((s) => s.id === storyTab)?.label || 'Curated'} Picks`}
          </h2>
          <span className="text-[11px] font-semibold text-neutral-500">
            Same-day (3h+ prior) · Schedule 7 days
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
          {popularProducts.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              onInspect={onInspectProduct}
              etaMins={etaMins}
            />
          ))}
        </div>

        {/* Blinkit "See all products >" Strip Button with Mini Thumbnails */}
        <button
          type="button"
          onClick={() => onSelectCategory(storyTab === 'deals' ? 'deals' : 'all')}
          className="w-full rounded-xl bg-white border border-[#EAECEF] py-2.5 px-4 flex items-center justify-center gap-2.5 text-xs font-extrabold text-[#0C831F] hover:bg-[#F0F9F1] transition-colors cursor-pointer"
        >
          <span className="flex items-center -space-x-1.5">
            {popularProducts.slice(0, 3).map((p) => (
              <span
                key={p.id}
                className="w-5 h-5 rounded-full border border-white bg-[#F4F6FB] overflow-hidden"
              >
                <ProductVisual
                  src={p.imageUrl}
                  alt=""
                  categoryId={p.categoryId}
                  compact
                  className="w-full h-full"
                />
              </span>
            ))}
          </span>
          <span>See all products</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </section>

      {/* Blinkit Screen 6: Grouped 4-Column Category Directory */}
      <section aria-label="Shop by Category Groups" className="space-y-5">
        {groupedCategories.map(([groupTitle, catList]) => (
          <div key={groupTitle} className="space-y-2.5">
            <h2 className="text-base sm:text-lg font-extrabold text-neutral-950">{groupTitle}</h2>
            {catList.length <= 2 ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
                {catList.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onSelectCategory(cat.id)}
                    className="group blinkit-surface rounded-2xl p-2.5 flex items-center gap-3 text-left hover:border-[#0C831F]/40 transition-colors cursor-pointer"
                  >
                    <div className="w-14 h-14 sm:w-16 sm:h-16 shrink-0 rounded-xl bg-[#EAF3F8] border border-white p-1.5 overflow-hidden">
                      <ProductVisual
                        src={cat.imageUrl}
                        alt=""
                        categoryId={cat.id}
                        compact
                        className="w-full h-full rounded-lg"
                      />
                    </div>
                    <span className="text-xs font-extrabold text-neutral-900 leading-snug line-clamp-2 group-hover:text-[#0C831F]">
                      {cat.name}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-4 sm:grid-cols-6 lg:grid-cols-8 gap-2 sm:gap-3">
                {catList.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => onSelectCategory(cat.id)}
                    className="group flex flex-col items-center text-center cursor-pointer"
                  >
                    <div className="w-full aspect-square rounded-2xl bg-[#EAF3F8] border border-white p-2 overflow-hidden shadow-2xs group-hover:border-[#0C831F]/40 transition-colors">
                      <ProductVisual
                        src={cat.imageUrl}
                        alt=""
                        categoryId={cat.id}
                        compact
                        className="w-full h-full rounded-xl"
                      />
                    </div>
                    <span className="mt-1.5 text-[11px] font-bold text-neutral-800 leading-tight line-clamp-2 group-hover:text-[#0C831F]">
                      {cat.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </section>

      {/* Kolhapur Pantry & Specials 3-Col Shelf */}
      <section aria-labelledby="heading-kolhapur-specials" className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <h2 id="heading-kolhapur-specials" className="text-base sm:text-lg font-extrabold text-neutral-950">
            Kolhapur Kitchen Favorites
          </h2>
          <button
            type="button"
            onClick={() => onSelectCategory('cat-spices')}
            className="text-xs font-extrabold text-[#0C831F] hover:underline cursor-pointer"
          >
            Explore
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
          {kolhapurPicks.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              onInspect={onInspectProduct}
              etaMins={etaMins}
            />
          ))}
        </div>
      </section>

      {/* Blinkit Screen 7: Shoppable Cooking Ideas (Meals -> Full Cart!) */}
      <section aria-labelledby="heading-cooking-ideas" className="space-y-2.5">
        <div className="flex items-baseline justify-between">
          <div>
            <h2 id="heading-cooking-ideas" className="text-base sm:text-lg font-extrabold text-neutral-950">
              Cooking ideas for Kolhapur homes
            </h2>
            <p className="text-[11px] text-neutral-500">
              Tap once to add all ingredients straight to your basket
            </p>
          </div>
        </div>

        <div className="blinkit-carousel-track gap-3 pb-1">
          {visibleRecipes.map((recipe) => {
            const bookmarked = bookmarkedRecipeIds.includes(recipe.id);
            return (
              <article
                key={recipe.id}
                className="blinkit-surface rounded-2xl w-[178px] sm:w-[210px] shrink-0 overflow-hidden flex flex-col"
              >
                <div className="relative aspect-[4/3] bg-[#F4F6FB]">
                  <img
                    src={recipe.imageUrl}
                    alt={recipe.title}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => toggleBookmarkRecipe(recipe.id)}
                    aria-label={bookmarked ? `Remove ${recipe.title} bookmark` : `Bookmark ${recipe.title}`}
                    aria-pressed={bookmarked}
                    className={`absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center shadow-sm cursor-pointer ${
                      bookmarked ? 'bg-[#0C831F] text-white' : 'bg-white/95 text-neutral-700'
                    }`}
                  >
                    <Bookmark className="w-3.5 h-3.5" fill={bookmarked ? 'currentColor' : 'none'} />
                  </button>
                  <span className="absolute bottom-2 left-2 rounded-md bg-white/95 px-2 py-0.5 text-[10px] font-extrabold text-neutral-900 shadow-2xs">
                    {recipe.prepMins} mins
                  </span>
                </div>
                <div className="p-2.5 flex flex-col flex-1">
                  <span className="inline-block w-fit rounded bg-[#FEF7E0] px-1.5 py-0.5 text-[9.5px] font-bold text-[#785200]">
                    {recipe.cuisine}
                  </span>
                  <h3 className="mt-1 text-xs font-extrabold text-neutral-950 leading-snug line-clamp-2">
                    {recipe.title}
                  </h3>
                  <button
                    type="button"
                    onClick={() => addRecipeToCart(recipe.id)}
                    className="mt-auto pt-2 w-full cursor-pointer"
                  >
                    <span className="blinkit-add-btn w-full min-h-[36px] rounded-lg px-2 text-[11px] font-extrabold inline-flex items-center justify-center gap-1 tabular-nums">
                      <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      Add {recipe.productIds.length} items · {formatINR(computeRecipeTotal(recipe.productIds))}
                    </span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Value Savings & Special Deals */}
      {dealProducts.length > 0 && (
        <section aria-labelledby="heading-value-deals" className="space-y-2.5">
          <div className="flex items-baseline justify-between">
            <h2 id="heading-value-deals" className="text-base sm:text-lg font-extrabold text-neutral-950">
              Lowest Price &amp; Value Deals
            </h2>
            <span className="text-[11px] font-bold text-[#2563EB]">Save more on MRP</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
            {dealProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                onInspect={onInspectProduct}
                etaMins={etaMins}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
