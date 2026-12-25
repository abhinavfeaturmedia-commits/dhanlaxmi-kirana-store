import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bookmark, ChevronRight, Mic, Plus, Search, Sparkles, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { resolveActiveDeliveryZone } from '../../utils/location';
import { formatINR, matchesProductSearch } from '../../utils/pricing';
import { ProductVisual } from '../ProductVisual';
import { PaginationBar } from '../ui/PaginationBar';
import { ProductCard } from './ProductCard';
import type { Product } from '../../types/commerce';

interface SearchViewProps {
  query: string;
  onChangeQuery: (q: string) => void;
  onInspectProduct: (product: Product) => void;
  onSelectCategory: (categoryId: string) => void;
  onOpenWishlist?: () => void;
  onBack?: () => void;
}

const POPULAR_SEARCH_CHIPS = [
  'Atta',
  'Kanda',
  'Gokul Dahi',
  'Gul',
  'Tel',
  'Masala',
  'Haldi',
  'Milk',
];

export const SearchView: React.FC<SearchViewProps> = ({
  query,
  onChangeQuery,
  onInspectProduct,
  onSelectCategory,
  onOpenWishlist,
  onBack,
}) => {
  const {
    products,
    categories,
    recipes,
    recentSearches,
    wishlistIds,
    vegOnlyPreference,
    deliveryZones,
    selectedPincode,
    storeSettings,
    syncVersions,
    fetchProductsPage,
    addRecentSearch,
    clearRecentSearches,
    addRecipeToCart,
    showToast,
  } = useStore();

  const normalized = query.trim().toLowerCase();
  const [debouncedQuery, setDebouncedQuery] = useState(query.trim());
  const [page, setPage] = useState(1);
  const [serverSearchPage, setServerSearchPage] = useState<{
    items: Product[];
    total: number;
    totalPages: number;
  } | null>(null);
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [searchStatusMessage, setSearchStatusMessage] = useState('');
  const lastStatusRef = useRef('');

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 220);
    return () => window.clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!debouncedQuery) {
      setServerSearchPage(null);
      setLoadingSearch(false);
      setSearchStatusMessage('');
      return;
    }
    let active = true;
    setLoadingSearch(true);
    const statusTimer = window.setTimeout(() => {
      const msg = `Searching catalog for ${debouncedQuery}...`;
      lastStatusRef.current = msg === lastStatusRef.current ? `${msg}\u00A0` : msg;
      if (active) setSearchStatusMessage(lastStatusRef.current);
    }, 100);

    void fetchProductsPage({
      search: debouncedQuery,
      dietary: vegOnlyPreference ? 'veg' : 'all',
      page,
      limit: 24,
    })
      .then((res) => {
        if (!active) return;
        setServerSearchPage({
          items: res.items,
          total: res.total,
          totalPages: res.totalPages,
        });
      })
      .catch(() => {
        if (active) setServerSearchPage(null);
      })
      .finally(() => {
        window.clearTimeout(statusTimer);
        if (active) {
          setLoadingSearch(false);
          setSearchStatusMessage('');
        }
      });

    return () => {
      active = false;
      window.clearTimeout(statusTimer);
    };
  }, [fetchProductsPage, debouncedQuery, vegOnlyPreference, page, syncVersions.catalogVersion]);
  const activeZone = resolveActiveDeliveryZone(deliveryZones, selectedPincode);
  const etaMins = activeZone?.estimatedMins ?? storeSettings.estimatedDeliveryMins;

  const categoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of categories) map.set(c.id, c.name);
    return map;
  }, [categories]);

  const activeProducts = useMemo(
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

  const localMatchingProducts = useMemo(() => {
    if (!normalized) return [];
    return activeProducts.filter((p) =>
      matchesProductSearch(p, normalized, categoryNameMap.get(p.categoryId) || '')
    );
  }, [activeProducts, categoryNameMap, normalized]);

  const matchingProducts = serverSearchPage
    ? serverSearchPage.items
    : localMatchingProducts.slice((page - 1) * 24, page * 24);
  const totalSearchMatches = serverSearchPage
    ? serverSearchPage.total
    : localMatchingProducts.length;
  const totalSearchPages = serverSearchPage
    ? serverSearchPage.totalPages
    : Math.max(1, Math.ceil(localMatchingProducts.length / 24));

  const trendingProducts = useMemo(
    () =>
      activeProducts
        .filter((p) => p.tags.includes('kolhapur') || p.isBestSeller)
        .slice(0, 6),
    [activeProducts]
  );

  const wishlistPreview = useMemo(
    () =>
      wishlistIds
        .map((id) => activeProducts.find((p) => p.id === id))
        .filter((p): p is Product => Boolean(p))
        .slice(0, 3),
    [wishlistIds, activeProducts]
  );

  const quickShelfSnacks = useMemo(
    () =>
      activeProducts
        .filter((p) => p.categoryId === 'cat-snacks' || p.categoryId === 'cat-biscuits' || p.categoryId === 'cat-beverages')
        .slice(0, 3),
    [activeProducts]
  );

  const quickShelfDairy = useMemo(
    () => activeProducts.filter((p) => p.categoryId === 'cat-dairy-bakery').slice(0, 3),
    [activeProducts]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim().length >= 2) {
      addRecentSearch(query.trim());
    }
  };

  const computeRecipeTotal = (productIds: string[]) =>
    productIds.reduce((sum, pid) => {
      const prod = products.find((p) => p.id === pid);
      if (!prod) return sum;
      return sum + (prod.variants?.[0]?.sellingPrice ?? prod.sellingPrice);
    }, 0);

  const handleVoiceInput = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => any }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Try searching English or Marathi names like "kanda", "gul", "halad", "dahi"!');
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = 'en-IN';
      rec.onresult = (evt: { results?: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
        const spoken = evt.results?.[0]?.[0]?.transcript?.trim();
        if (spoken) {
          onChangeQuery(spoken);
          addRecentSearch(spoken);
        }
      };
      rec.start();
    } catch {
      showToast('Type any grocery item name to search.');
    }
  };

  return (
    <div className="space-y-5 pb-8">
      {/* Mobile Search Bar with Back & Mic (Desktop uses shared sticky header search bar cleanly) */}
      <form onSubmit={handleSubmit} className="md:hidden sticky top-2 z-20 flex items-center gap-2 bg-white rounded-2xl border border-[#DCE1EA] px-2.5 py-1.5 shadow-sm">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to home"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-neutral-700 hover:bg-neutral-100 shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        )}
        <label htmlFor="store-search-input" className="sr-only">
          Search groceries by English or Kolhapuri Marathi name
        </label>
        <input
          id="store-search-input"
          type="search"
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
          placeholder='Search "kanda", "gul", "atta", "gokul dahi"...'
          autoFocus
          className="flex-1 bg-transparent py-2 text-sm font-medium text-neutral-950 placeholder:text-neutral-400 focus:outline-none min-w-0"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search query"
            onClick={() => onChangeQuery('')}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-500 hover:bg-neutral-100 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleVoiceInput}
            aria-label="Voice search"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-neutral-600 hover:text-[#0C831F] hover:bg-neutral-100 cursor-pointer shrink-0"
          >
            <Mic className="w-4 h-4" />
          </button>
        )}
      </form>

      <p role="status" className="sr-only">
        {searchStatusMessage}
      </p>

      {/* When search input is empty: Blinkit Screen 7 Discovery Feed */}
      {!normalized ? (
        <div className="space-y-6">
          {/* Popular Kolhapuri Quick Search Chips (always 1-tap away!) */}
          <section className="space-y-2">
            <h2 className="text-sm font-extrabold text-neutral-950">Popular searches</h2>
            <div className="flex flex-wrap gap-2">
              {POPULAR_SEARCH_CHIPS.map((term) => (
                <button
                  key={term}
                  type="button"
                  onClick={() => {
                    onChangeQuery(term);
                    addRecentSearch(term);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[#DCE1EA] px-3.5 py-2 text-xs font-bold text-neutral-800 hover:border-[#0C831F] hover:text-[#0C831F] cursor-pointer min-h-[36px]"
                >
                  <Search className="w-3 h-3 text-[#0C831F]" aria-hidden="true" />
                  <span>{term}</span>
                </button>
              ))}
            </div>
          </section>

          {/* Recent Searches Chips */}
          {recentSearches.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-neutral-950">Recent searches</h2>
                <button
                  type="button"
                  onClick={clearRecentSearches}
                  className="text-xs font-extrabold text-[#0C831F] hover:underline cursor-pointer"
                >
                  clear
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => onChangeQuery(term)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-[#EAECEF] px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:border-[#0C831F] cursor-pointer"
                  >
                    <Search className="w-3 h-3 text-neutral-400" />
                    <span>{term}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Trending in Kolhapur */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-[#0C831F]" />
              <h2 className="text-sm sm:text-base font-extrabold text-neutral-950">
                Trending in Kolhapur
              </h2>
            </div>
            <div className="blinkit-carousel-track gap-2.5 pb-1">
              {trendingProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onInspectProduct(p)}
                  className="w-[94px] sm:w-[110px] shrink-0 flex flex-col items-center text-center group cursor-pointer"
                >
                  <div className="w-full aspect-square rounded-2xl bg-white border border-[#EAECEF] p-2 overflow-hidden group-hover:border-[#0C831F]/50">
                    <ProductVisual
                      src={p.imageUrl}
                      alt={p.name}
                      categoryId={p.categoryId}
                      compact
                      className="w-full h-full rounded-xl"
                    />
                  </div>
                  <span className="mt-1.5 text-[11px] font-bold text-neutral-800 leading-tight line-clamp-2 group-hover:text-[#0C831F]">
                    {p.name}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* Your Wishlist Shelf inside Search */}
          {wishlistPreview.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-sm sm:text-base font-extrabold text-neutral-950">
                Your wishlist
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
                {wishlistPreview.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    onInspect={onInspectProduct}
                    etaMins={etaMins}
                  />
                ))}
              </div>
              {onOpenWishlist && (
                <button
                  type="button"
                  onClick={onOpenWishlist}
                  className="w-full rounded-xl bg-white border border-[#EAECEF] py-2.5 px-4 flex items-center justify-center gap-2 text-xs font-extrabold text-[#0C831F] hover:bg-[#F0F9F1] cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  <span>See your wishlist</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </section>
          )}

          {/* Quick Shelf 1: Dairy & Morning */}
          <section className="space-y-2.5">
            <h2 className="text-sm sm:text-base font-extrabold text-neutral-950">
              Dairy &amp; Morning Breads
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
              {quickShelfDairy.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onInspect={onInspectProduct}
                  etaMins={etaMins}
                />
              ))}
            </div>
          </section>

          {/* Quick Shelf 2: Snacks & Drinks */}
          <section className="space-y-2.5">
            <h2 className="text-sm sm:text-base font-extrabold text-neutral-950">
              Chips, Chai &amp; Crisps
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
              {quickShelfSnacks.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  onInspect={onInspectProduct}
                  etaMins={etaMins}
                />
              ))}
            </div>
          </section>

          {/* Cooking Ideas inside Search */}
          <section className="space-y-2.5">
            <h2 className="text-sm sm:text-base font-extrabold text-neutral-950">
              Cooking ideas
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
              {visibleRecipes.slice(0, 6).map((recipe) => (
                <article
                  key={recipe.id}
                  className="blinkit-surface rounded-2xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-[4/3] relative bg-[#F4F6FB]">
                    <img
                      src={recipe.imageUrl}
                      alt={recipe.title}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-1.5 left-1.5 rounded bg-white/95 px-1.5 py-0.5 text-[10px] font-extrabold text-neutral-900">
                      {recipe.prepMins} mins
                    </span>
                  </div>
                  <div className="p-2.5 flex flex-col flex-1">
                    <span className="inline-block w-fit rounded bg-[#FEF7E0] px-1.5 py-0.5 text-[9.5px] font-bold text-[#785200]">
                      {recipe.tag}
                    </span>
                    <h3 className="mt-1 text-xs font-extrabold text-neutral-900 leading-tight line-clamp-2">
                      {recipe.title}
                    </h3>
                    <button
                      type="button"
                      onClick={() => addRecipeToCart(recipe.id)}
                      className="mt-auto pt-2 w-full cursor-pointer"
                    >
                      <span className="blinkit-add-btn w-full min-h-[34px] px-2 rounded-lg text-[10.5px] font-extrabold inline-flex items-center justify-center gap-1 tabular-nums">
                        <Plus className="w-3 h-3 shrink-0" aria-hidden="true" />
                        Add {recipe.productIds.length} · {formatINR(computeRecipeTotal(recipe.productIds))}
                      </span>
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </div>
      ) : loadingSearch && !serverSearchPage && localMatchingProducts.length === 0 ? (
        <section
          className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3 skeleton"
          aria-busy="true"
          inert
          aria-hidden="true"
        >
          {Array.from({ length: 6 }).map((_, idx) => (
            <article key={idx} className="bg-white rounded-2xl border border-[#EAECEF] p-2.5 space-y-2">
              <div className="aspect-square rounded-xl skeleton-block" />
              <div className="h-3 w-3/4 rounded skeleton-block" />
              <div className="h-6 w-full rounded-lg skeleton-block" />
            </article>
          ))}
        </section>
      ) : matchingProducts.length > 0 ? (
        <section className="space-y-3 animate-fade-up">
          <p className="text-xs sm:text-sm text-neutral-600">
            Showing <strong className="text-neutral-950 tabular-nums">{totalSearchMatches}</strong> result{totalSearchMatches === 1 ? '' : 's'} for &ldquo;{query.trim()}&rdquo;
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
            {matchingProducts.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                onInspect={onInspectProduct}
                etaMins={etaMins}
              />
            ))}
          </div>
          {totalSearchPages > 1 && (
            <div className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
              <PaginationBar
                page={page}
                totalPages={totalSearchPages}
                totalItems={totalSearchMatches}
                itemLabel="results"
                disabled={loadingSearch}
                onPageChange={(next) => {
                  setPage(next);
                  if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
            </div>
          )}
        </section>
      ) : (
        <div className="blinkit-surface rounded-2xl p-8 text-center space-y-3 animate-fade-up">
          <p className="text-base font-extrabold text-neutral-950">
            No groceries matched &ldquo;{query.trim()}&rdquo;
          </p>
          <p className="text-xs text-neutral-500 max-w-md mx-auto">
            Try searching English or Marathi names like &ldquo;kanda&rdquo;, &ldquo;gul&rdquo;, &ldquo;pohe&rdquo;, &ldquo;halad&rdquo;, or browse our aisles below.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            {categories.slice(0, 4).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => onSelectCategory(cat.id)}
                className="blinkit-add-btn rounded-full px-3.5 py-1.5 text-xs font-extrabold cursor-pointer"
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
