import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, Filter, Search, Sparkles } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { ProductVisual } from '../ProductVisual';
import { PaginationBar } from '../ui/PaginationBar';
import { ProductCard } from './ProductCard';
import type { Product } from '../../types/commerce';

interface CategoryViewProps {
  selectedCategoryId: string;
  onSelectCategory: (categoryId: string) => void;
  onInspectProduct: (product: Product) => void;
  onOpenSearch?: () => void;
}

export const CategoryView: React.FC<CategoryViewProps> = ({
  selectedCategoryId,
  onSelectCategory,
  onInspectProduct,
  onOpenSearch,
}) => {
  const {
    categories,
    products,
    deliveryZones,
    selectedPincode,
    storeSettings,
    vegOnlyPreference,
    setVegOnlyPreference,
    syncVersions,
    fetchProductsPage,
  } = useStore();

  const [sortBy, setSortBy] = useState<'popular' | 'price_asc' | 'price_desc' | 'discount'>('popular');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [selectedBrand, setSelectedBrand] = useState<string>('all');
  const [selectedSubcategory, setSelectedSubcategory] = useState<string>('all');
  const [page, setPage] = useState(1);
  const [serverPage, setServerPage] = useState<{
    items: Product[];
    total: number;
    totalPages: number;
    brands: string[];
    subcategories: string[];
  } | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const lastStatusRef = useRef('');

  useEffect(() => {
    setPage(1);
  }, [selectedCategoryId, sortBy, inStockOnly, selectedBrand, selectedSubcategory, vegOnlyPreference]);

  useEffect(() => {
    let active = true;
    setLoadingPage(true);
    const timer = window.setTimeout(() => {
      const msg = 'Loading groceries...';
      lastStatusRef.current = msg === lastStatusRef.current ? `${msg}\u00A0` : msg;
      if (active) setStatusMessage(lastStatusRef.current);
    }, 100);

    void fetchProductsPage({
      category: isDealsVirtual ? 'deals' : isAllVirtual ? 'all' : activeCategory?.id || selectedCategoryId,
      dietary: vegOnlyPreference ? 'veg' : 'all',
      inStock: inStockOnly,
      onlyDeals: isDealsVirtual,
      brand: selectedBrand,
      subcategory: selectedSubcategory,
      sort: sortBy,
      page,
      limit: 24,
    })
      .then((res) => {
        if (!active) return;
        setServerPage({
          items: res.items,
          total: res.total,
          totalPages: res.totalPages,
          brands: res.brands || [],
          subcategories: res.subcategories || [],
        });
      })
      .catch(() => {
        if (active) setServerPage(null);
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (active) {
          setLoadingPage(false);
          setStatusMessage('');
        }
      });

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    fetchProductsPage,
    selectedCategoryId,
    vegOnlyPreference,
    inStockOnly,
    selectedBrand,
    selectedSubcategory,
    sortBy,
    page,
    syncVersions.catalogVersion,
  ]);

  const activeZone =
    deliveryZones.find((z) => z.pincode === selectedPincode && z.active) || deliveryZones[0];
  const etaMins = activeZone?.estimatedMins ?? storeSettings.estimatedDeliveryMins;

  const activeCategories = useMemo(
    () => categories.filter((c) => c.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [categories]
  );

  const isAllVirtual = selectedCategoryId === 'all';
  const isDealsVirtual = selectedCategoryId === 'deals';

  const activeCategory =
    isAllVirtual || isDealsVirtual
      ? null
      : activeCategories.find((c) => c.id === selectedCategoryId) || activeCategories[0];

  const categoryBaseProducts = useMemo(
    () =>
      products.filter((p) => {
        if (!p.active || p.archived) return false;
        if (vegOnlyPreference && p.dietaryType === 'non_veg') return false;
        if (isDealsVirtual) return Boolean(p.isFeaturedOffer || p.sellingPrice < p.mrp);
        if (isAllVirtual) return true;
        return !activeCategory || p.categoryId === activeCategory.id;
      }),
    [products, activeCategory, vegOnlyPreference, isAllVirtual, isDealsVirtual]
  );

  const availableBrands = useMemo(
    () =>
      serverPage?.brands?.length
        ? serverPage.brands
        : Array.from(new Set(categoryBaseProducts.map((p) => p.brand))).sort(),
    [serverPage, categoryBaseProducts]
  );

  const availableSubcategories = useMemo(
    () =>
      serverPage?.subcategories?.length
        ? serverPage.subcategories
        : Array.from(
            new Set(
              categoryBaseProducts
                .map((p) => p.subcategory)
                .filter((s): s is string => Boolean(s))
            )
          ),
    [serverPage, categoryBaseProducts]
  );

  const localFilteredProducts = useMemo(() => {
    const base = categoryBaseProducts.filter(
      (p) =>
        (!inStockOnly || p.stockQty > 0) &&
        (selectedBrand === 'all' || p.brand === selectedBrand) &&
        (selectedSubcategory === 'all' || p.subcategory === selectedSubcategory)
    );

    return [...base].sort((a, b) => {
      if (sortBy === 'price_asc') return a.sellingPrice - b.sellingPrice;
      if (sortBy === 'price_desc') return b.sellingPrice - a.sellingPrice;
      if (sortBy === 'discount') {
        const dA = a.mrp > 0 ? (a.mrp - a.sellingPrice) / a.mrp : 0;
        const dB = b.mrp > 0 ? (b.mrp - b.sellingPrice) / b.mrp : 0;
        return dB - dA;
      }
      return Number(b.isBestSeller) - Number(a.isBestSeller);
    });
  }, [categoryBaseProducts, inStockOnly, selectedBrand, selectedSubcategory, sortBy]);

  const filteredProducts = serverPage
    ? serverPage.items
    : localFilteredProducts.slice((page - 1) * 24, page * 24);
  const totalCategoryProducts = serverPage ? serverPage.total : localFilteredProducts.length;
  const totalPages = serverPage
    ? serverPage.totalPages
    : Math.max(1, Math.ceil(localFilteredProducts.length / 24));

  const firstSlice = filteredProducts.slice(0, 4);
  const remainingSlice = filteredProducts.slice(4);

  const handleCategorySwitch = (catId: string) => {
    onSelectCategory(catId);
    setSelectedBrand('all');
    setSelectedSubcategory('all');
  };

  const cycleSort = () => {
    const order: Array<typeof sortBy> = ['popular', 'discount', 'price_asc', 'price_desc'];
    const idx = order.indexOf(sortBy);
    setSortBy(order[(idx + 1) % order.length]);
  };

  const sortLabelMap: Record<typeof sortBy, string> = {
    popular: 'Sort: Popular',
    discount: 'Sort: Best Offers',
    price_asc: 'Price: Low-High',
    price_desc: 'Price: High-Low',
  };

  return (
    <div className="blinkit-surface rounded-2xl overflow-x-clip mb-4">
      {/* Aisle Title Strip */}
      <div className="px-3.5 sm:px-5 py-3 border-b border-[#EAECEF] bg-white flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-sm sm:text-lg font-extrabold text-neutral-950 truncate">
            {isDealsVirtual
              ? 'Best Deals & Value Offers'
              : isAllVirtual
                ? 'All Groceries'
                : activeCategory?.name || 'All Groceries'}
          </h1>
          <p className="text-[11px] text-neutral-500 truncate">
            {totalCategoryProducts} item{totalCategoryProducts === 1 ? '' : 's'} · Same-day ({storeSettings.deliveryRadiusKm} km) · 7-day slots
          </p>
        </div>
        {onOpenSearch && (
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search in groceries"
            className="w-8 h-8 rounded-full bg-[#F4F6FB] hover:bg-neutral-200 flex items-center justify-center text-neutral-700 shrink-0 cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Blinkit Screen 11 Split-Pane Layout on Mobile & Desktop */}
      <div className="grid grid-cols-[76px_1fr] sm:grid-cols-[120px_1fr] md:grid-cols-[200px_1fr] items-start min-h-[calc(100dvh-11rem)] bg-[#F4F6FB]">
        {/* Left Sticky Vertical Thumbnail Rail */}
        <aside
          aria-label="Grocery Aisles"
          className="sticky top-[3.6rem] self-start max-h-[calc(100dvh-7rem)] overflow-y-auto no-scrollbar bg-white border-r border-[#EAECEF] pt-1 pb-28 sm:pb-8"
        >
          {(
            [
              { id: 'all', name: 'All Items', badge: 'ALL' },
              { id: 'deals', name: 'Value Deals', badge: '% OFF' },
            ] as const
          ).map((virtualCat) => {
            const isSelected = selectedCategoryId === virtualCat.id;
            return (
              <button
                key={virtualCat.id}
                type="button"
                aria-current={isSelected ? 'true' : undefined}
                onClick={() => handleCategorySwitch(virtualCat.id)}
                className={`relative w-full px-1.5 sm:px-3 py-2 flex flex-col md:flex-row items-center gap-1 md:gap-2.5 text-center md:text-left transition-colors cursor-pointer ${
                  isSelected ? 'bg-[#F0F9F1]' : 'hover:bg-neutral-50'
                }`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-[#0C831F]"
                  />
                )}
                <span
                  className={`w-10 h-10 md:w-9 md:h-9 rounded-full shrink-0 border flex items-center justify-center text-[9px] font-extrabold ${
                    isSelected
                      ? 'border-[#0C831F] bg-[#0C831F] text-white'
                      : 'border-[#EAECEF] bg-[#F4F6FB] text-[#0C831F]'
                  }`}
                >
                  {virtualCat.badge}
                </span>
                <span
                  className={`text-[10px] md:text-xs leading-tight line-clamp-2 ${
                    isSelected ? 'font-extrabold text-[#0C831F]' : 'font-semibold text-neutral-700'
                  }`}
                >
                  {virtualCat.name}
                </span>
              </button>
            );
          })}
          {activeCategories.map((cat) => {
            const isSelected = activeCategory?.id === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                aria-current={isSelected ? 'true' : undefined}
                onClick={() => handleCategorySwitch(cat.id)}
                className={`relative w-full px-1.5 sm:px-3 py-2 flex flex-col md:flex-row items-center gap-1 md:gap-2.5 text-center md:text-left transition-colors cursor-pointer ${
                  isSelected ? 'bg-[#F0F9F1]' : 'hover:bg-neutral-50'
                }`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r-full bg-[#0C831F]"
                  />
                )}
                <span
                  className={`w-10 h-10 md:w-9 md:h-9 rounded-full overflow-hidden shrink-0 border ${
                    isSelected ? 'border-[#0C831F] bg-white' : 'border-[#EAECEF] bg-[#F4F6FB]'
                  } p-1`}
                >
                  <ProductVisual
                    src={cat.imageUrl}
                    alt=""
                    categoryId={cat.id}
                    compact
                    className="w-full h-full rounded-full"
                  />
                </span>
                <span
                  className={`text-[10px] md:text-xs leading-tight line-clamp-2 ${
                    isSelected ? 'font-extrabold text-[#0C831F]' : 'font-semibold text-neutral-700'
                  }`}
                >
                  {cat.name}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Right Product Grid + Filter Chips + Mid-Feed Merchandising Breaks */}
        <div className="min-w-0 p-2 sm:p-4 pb-20 sm:pb-8 space-y-3">
          {/* Lightweight Filter & Sort Chip Strip */}
          <div className="blinkit-carousel-track gap-1.5 pb-1">
            <button
              type="button"
              onClick={cycleSort}
              className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-white border border-[#DCE1EA] px-2.5 py-1.5 text-[11px] font-bold text-neutral-800 hover:border-[#0C831F] cursor-pointer min-h-[32px]"
            >
              <ArrowUpDown className="w-3 h-3 text-[#0C831F]" />
              <span>{sortLabelMap[sortBy]}</span>
            </button>

            <button
              type="button"
              aria-pressed={inStockOnly}
              onClick={() => setInStockOnly((v) => !v)}
              className={`shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer min-h-[32px] ${
                inStockOnly
                  ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                  : 'bg-white border-[#DCE1EA] text-neutral-700'
              }`}
            >
              <Filter className="w-3 h-3" />
              <span>In stock</span>
            </button>

            <button
              type="button"
              aria-pressed={vegOnlyPreference}
              onClick={() => setVegOnlyPreference(!vegOnlyPreference)}
              className={`shrink-0 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer min-h-[32px] ${
                vegOnlyPreference
                  ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                  : 'bg-white border-[#DCE1EA] text-neutral-700'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              <span>Pure Veg</span>
            </button>

            {selectedBrand !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedBrand('all')}
                className="shrink-0 rounded-lg bg-[#0C831F] px-2.5 py-1.5 text-[11px] font-bold text-white cursor-pointer min-h-[32px]"
              >
                {selectedBrand} ✕
              </button>
            )}
            {selectedSubcategory !== 'all' && (
              <button
                type="button"
                onClick={() => setSelectedSubcategory('all')}
                className="shrink-0 rounded-lg bg-[#0C831F] px-2.5 py-1.5 text-[11px] font-bold text-white cursor-pointer min-h-[32px]"
              >
                {selectedSubcategory} ✕
              </button>
            )}
          </div>

          <p role="status" className="sr-only">
            {statusMessage}
          </p>

          {loadingPage && !serverPage ? (
            <section
              className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3 skeleton"
              aria-busy="true"
              inert
              aria-hidden="true"
            >
              {Array.from({ length: 8 }).map((_, idx) => (
                <article
                  key={idx}
                  className="bg-white rounded-2xl border border-[#EAECEF] p-3 space-y-2.5"
                >
                  <div className="aspect-square rounded-xl skeleton-block" />
                  <div className="h-3.5 w-3/4 rounded skeleton-block" />
                  <div className="h-3 w-1/2 rounded skeleton-block" />
                  <div className="h-7 w-full rounded-lg skeleton-block" />
                </article>
              ))}
            </section>
          ) : filteredProducts.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#EAECEF] p-8 text-center space-y-2">
              <p className="text-sm font-extrabold text-neutral-900">No items match your filters</p>
              <p className="text-xs text-neutral-500">
                Try clearing brand or stock filters to see all groceries in this aisle.
              </p>
              <button
                type="button"
                onClick={() => {
                  setInStockOnly(false);
                  setSelectedBrand('all');
                  setSelectedSubcategory('all');
                }}
                className="blinkit-add-btn rounded-lg px-4 py-1.5 text-xs font-extrabold cursor-pointer"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {/* First 4 Products (2-col on mobile, 3-4 on wider screens) */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3">
                {firstSlice.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    onInspect={onInspectProduct}
                    etaMins={etaMins}
                  />
                ))}
              </div>

              {/* Mid-Feed Break 1: Shop by Brands */}
              {availableBrands.length > 1 && (
                <section className="bg-white rounded-2xl border border-[#EAECEF] p-3 space-y-2">
                  <p className="text-xs font-extrabold text-neutral-900">Shop by brands</p>
                  <div className="blinkit-carousel-track gap-2 pb-0.5">
                    <button
                      type="button"
                      onClick={() => setSelectedBrand('all')}
                      className={`shrink-0 rounded-xl border px-3 py-2 text-[11px] font-extrabold cursor-pointer ${
                        selectedBrand === 'all'
                          ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                          : 'bg-[#F8FAFC] border-[#EAECEF] text-neutral-700'
                      }`}
                    >
                      All Brands
                    </button>
                    {availableBrands.map((brand) => {
                      const active = selectedBrand === brand;
                      return (
                        <button
                          key={brand}
                          type="button"
                          onClick={() => setSelectedBrand(active ? 'all' : brand)}
                          className={`shrink-0 rounded-xl border px-3 py-2 text-[11px] font-extrabold cursor-pointer ${
                            active
                              ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                              : 'bg-[#F8FAFC] border-[#EAECEF] text-neutral-800 hover:border-[#0C831F]/40'
                          }`}
                        >
                          {brand}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Mid-Feed Break 2: Filter by Product Type */}
              {availableSubcategories.length > 1 && (
                <section className="bg-white rounded-2xl border border-[#EAECEF] p-3 space-y-2">
                  <p className="text-xs font-extrabold text-neutral-900">
                    Filter by {activeCategory?.name.split(' ')[0] || 'Product'} Type
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {availableSubcategories.map((sub) => {
                      const active = selectedSubcategory === sub;
                      return (
                        <button
                          key={sub}
                          type="button"
                          onClick={() => setSelectedSubcategory(active ? 'all' : sub)}
                          className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer ${
                            active
                              ? 'bg-[#0C831F] border-[#0C831F] text-white'
                              : 'bg-[#F4F6FB] border-[#EAECEF] text-neutral-800 hover:border-[#0C831F]'
                          }`}
                        >
                          {sub}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Remaining Products */}
              {remainingSlice.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-3">
                  {remainingSlice.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      onInspect={onInspectProduct}
                      etaMins={etaMins}
                    />
                  ))}
                </div>
              )}

              {totalPages > 1 && (
                <div className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
                  <PaginationBar
                    page={page}
                    totalPages={totalPages}
                    totalItems={totalCategoryProducts}
                    itemLabel="groceries"
                    disabled={loadingPage}
                    onPageChange={(next) => {
                      setPage(next);
                      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
