import React, { useEffect, useMemo, useState } from 'react';
import { Archive, Edit2, Loader2, Plus, Trash2, Upload, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { GENERATED_IMAGES } from '../../data/seedCatalog';
import {
  calculateDiscountPercent,
  formatINR,
  normalizeProductPricingAndStock,
  parseProductsCsv,
} from '../../utils/pricing';
import { ProductVisual } from '../ProductVisual';
import { AppleSwitch } from '../ui/AppleSwitch';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { PaginationBar } from '../ui/PaginationBar';
import { SelectDropdown } from '../ui/SelectDropdown';
import { ImageUploadControl } from './ImageUploadControl';
import type { Product, ProductVariant } from '../../types/commerce';

const UNIT_PRESETS = ['100g', '250g', '500g', '1kg', '2kg', '5kg', '500ml', '1 litre', '1 piece', '1 pack'];

const SAMPLE_CSV = `name,brand,categoryId,sku,unit,mrp,purchasePrice,sellingPrice,stockQty,minStockThreshold,taxPercent
Organic Jaggery Powder,Dhanlaxmi Harvest,cat-staples,DK-ST-099,500g,125,88,108,35,8,5
Roasted Makhana Fox Nuts,Haldiram's,cat-snacks,DK-SN-099,100g,140,98,119,24,6,12`;

const IMAGE_PRESETS = [
  { label: 'No Photo (Category Icon)', url: '' },
  { label: 'Fruits & Vegetables', url: GENERATED_IMAGES.fruitsVeg },
  { label: 'Dairy & Bakery', url: GENERATED_IMAGES.dairyBakery },
  { label: 'Staples & Pantry', url: GENERATED_IMAGES.heroStaples },
  { label: 'Snacks & Beverages', url: GENERATED_IMAGES.snacksBeverages },
  { label: 'Spices & Masalas', url: GENERATED_IMAGES.spicesMasalas },
  { label: 'Morning Produce', url: GENERATED_IMAGES.heroProduce },
  { label: 'Biscuits & Chocolates', url: GENERATED_IMAGES.biscuitsChocolates },
  { label: 'Personal Care', url: GENERATED_IMAGES.personalCare },
  { label: 'Cleaning & Laundry', url: GENERATED_IMAGES.cleaningProducts },
  { label: 'Beverages', url: GENERATED_IMAGES.beverages },
  { label: 'Frozen Foods', url: GENERATED_IMAGES.frozenFoods },
  { label: 'Baby Care', url: GENERATED_IMAGES.babyCare },
  { label: 'Household & Tissue', url: GENERATED_IMAGES.householdTissue },
  { label: 'Potatoes (Batata)', url: GENERATED_IMAGES.kolhapurBatata },
  { label: 'Coriander (Kothimbir)', url: GENERATED_IMAGES.kolhapurKothimbir },
  { label: 'Yelakki Bananas', url: GENERATED_IMAGES.kolhapurBanana },
  { label: 'Kolhapuri Gul & Poha', url: GENERATED_IMAGES.kolhapurGulPoha },
];

export const AdminProducts: React.FC = () => {
  const {
    products,
    categories,
    dbCounts,
    syncVersions,
    fetchProductsPage,
    upsertProduct,
    deleteOrArchiveProduct,
    bulkImportProducts,
    showToast,
  } = useStore();

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [serverPage, setServerPage] = useState<{
    items: Product[];
    total: number;
    totalPages: number;
  } | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);

  const [editing, setEditing] = useState<Product | null>(null);
  const [productError, setProductError] = useState<string | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<Product | null>(null);
  const [deletingProduct, setDeletingProduct] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [importingCsv, setImportingCsv] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [csvError, setCsvError] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 220);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [catFilter, showArchived]);

  useEffect(() => {
    let active = true;
    setLoadingPage(true);
    void fetchProductsPage({
      category: catFilter,
      search: debouncedSearch,
      includeArchived: showArchived,
      activeOnly: false,
      page,
      limit: 25,
    })
      .then((res) => {
        if (!active) return;
        setServerPage({
          items: res.items,
          total: res.total,
          totalPages: res.totalPages,
        });
      })
      .catch(() => {
        if (active) setServerPage(null);
      })
      .finally(() => {
        if (active) setLoadingPage(false);
      });
    return () => {
      active = false;
    };
  }, [
    fetchProductsPage,
    catFilter,
    debouncedSearch,
    showArchived,
    page,
    syncVersions.catalogVersion,
  ]);

  useEffect(() => {
    if (!editing && !showBulkModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editing) setEditing(null);
        else if (showBulkModal) setShowBulkModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editing, showBulkModal]);

  const localFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!showArchived && p.archived) return false;
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q)
      );
    });
  }, [products, search, catFilter, showArchived]);

  const filtered = serverPage ? serverPage.items : localFiltered.slice((page - 1) * 25, page * 25);
  const totalProductsCount = serverPage ? serverPage.total : localFiltered.length;
  const totalPages = serverPage
    ? serverPage.totalPages
    : Math.max(1, Math.ceil(localFiltered.length / 25));

  const startNewProduct = () => {
    const now = new Date().toISOString();
    setEditing({
      id: '',
      name: '',
      description: '',
      categoryId: categories[0]?.id || 'cat-fruits-veg',
      brand: 'Dhanlaxmi Harvest',
      sku: `DK-${Math.floor(1000 + Math.random() * 9000)}`,
      barcode: '',
      imageUrl: GENERATED_IMAGES.fruitsVeg,
      unit: '500g',
      mrp: 100,
      purchasePrice: 75,
      sellingPrice: 90,
      taxPercent: 5,
      stockQty: 25,
      minStockThreshold: 8,
      variants: [{ id: 'v-1', label: '500g', mrp: 100, sellingPrice: 90, stockQty: 25 }],
      tags: [],
      dietaryType: 'veg',
      attributeBadges: [],
      searchAliases: [],
      subcategory: '',
      isPopular: false,
      isBestSeller: false,
      isFeaturedOffer: false,
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || savingProduct) return;
    setProductError(null);
    const skuKey = editing.sku.trim().toLowerCase();
    const duplicateSku = products.find(
      (p) => p.id !== editing.id && p.sku.trim().toLowerCase() === skuKey
    );
    if (duplicateSku) {
      setProductError(`SKU "${editing.sku}" is already used by ${duplicateSku.name}. Choose a unique SKU.`);
      return;
    }
    if (editing.sellingPrice > editing.mrp) {
      setProductError('Selling price cannot be greater than MRP.');
      return;
    }
    const invalidVariant = editing.variants.find((v) => v.sellingPrice > v.mrp || v.stockQty < 0);
    if (invalidVariant) {
      setProductError(`Variant "${invalidVariant.label}" has selling price > MRP or negative stock.`);
      return;
    }

    setSavingProduct(true);
    try {
      const syncedVariants: ProductVariant[] =
        editing.variants.length > 0
          ? editing.variants
          : [
              {
                id: 'v-default',
                label: editing.unit,
                mrp: editing.mrp,
                sellingPrice: editing.sellingPrice,
                stockQty: editing.stockQty,
              },
            ];
      const normalized = normalizeProductPricingAndStock({
        ...editing,
        variants: syncedVariants,
      });
      await upsertProduct(normalized);
      setEditing(null);
    } finally {
      setSavingProduct(false);
    }
  };

  const handleBulkImport = async () => {
    if (importingCsv) return;
    setCsvError(null);
    const parsed = parseProductsCsv(csvText);
    if (parsed.errors.length > 0 && parsed.rows.length === 0) {
      setCsvError(parsed.errors.join(' '));
      return;
    }
    const existingSkus = new Set(products.map((p) => p.sku.trim().toLowerCase()));
    const validRows = parsed.rows.filter((r) => !existingSkus.has(r.sku.trim().toLowerCase()));
    const skippedCount = parsed.errors.length + (parsed.rows.length - validRows.length);
    if (validRows.length === 0) {
      setCsvError(
        parsed.errors.length > 0
          ? parsed.errors.join(' ')
          : 'All CSV SKUs already exist in the catalog.'
      );
      return;
    }
    setImportingCsv(true);
    try {
      await bulkImportProducts(validRows);
      if (skippedCount > 0) {
        showToast(`Imported ${validRows.length} rows (${skippedCount} duplicate/invalid rows skipped)`);
      }
      setShowBulkModal(false);
    } finally {
      setImportingCsv(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-neutral-950">Product Catalog</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            {Math.max(dbCounts.totalProducts, products.filter((p) => !p.archived).length)} active SKUs &middot; Manage pricing, R2 photos, pack variants &amp; CSV imports
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBulkModal(true)}
            className="apple-btn-secondary inline-flex items-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold min-h-[40px] cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Bulk CSV Import
          </button>
          <button
            type="button"
            onClick={startNewProduct}
            className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold min-h-[40px] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, brand, or SKU..."
          aria-label="Filter products"
          className="apple-input rounded-full px-4 py-2 text-xs sm:text-sm w-full sm:w-auto sm:min-w-[230px] flex-1 sm:flex-none min-h-[40px]"
        />
        <SelectDropdown
          value={catFilter}
          onChange={(val) => setCatFilter(val)}
          ariaLabel="Filter by category"
          rounded="full"
          surface="white"
          className="w-full sm:w-auto sm:min-w-[190px]"
          options={[
            { value: 'all', label: 'All Categories' },
            ...categories.map((c) => ({ value: c.id, label: c.name })),
          ]}
        />
        <div className="rounded-full bg-white border border-black/[0.08] px-3.5 py-2 shadow-2xs">
          <AppleSwitch
            checked={showArchived}
            onChange={setShowArchived}
            label="Show archived"
            size="sm"
          />
        </div>
      </div>

      {/* Products Table */}
      <div className="apple-surface rounded-2xl overflow-hidden p-2 sm:p-0">
        <div
          tabIndex={0}
          role="region"
          aria-label="Product catalog table"
          className="responsive-table-region"
        >
          <table
            className="responsive-table text-xs"
            style={
              {
                '--col-2': '"SKU / Unit"',
                '--col-3': '"MRP"',
                '--col-4': '"Selling"',
                '--col-5': '"Stock"',
                '--col-6': '"Status"',
                '--col-7': '"Actions"',
              } as React.CSSProperties
            }
          >
            <caption className="sr-only">Product catalog inventory and pricing</caption>
            <thead className="bg-neutral-50/95 border-b border-neutral-200/80 text-neutral-500">
              <tr>
                <th scope="col" className="px-4 py-3.5 font-semibold">Product</th>
                <th scope="col" className="px-4 py-3.5 font-semibold">SKU / Unit</th>
                <th scope="col" className="px-4 py-3.5 font-semibold text-right">MRP</th>
                <th scope="col" className="px-4 py-3.5 font-semibold text-right">Selling</th>
                <th scope="col" className="px-4 py-3.5 font-semibold text-right">Stock</th>
                <th scope="col" className="px-4 py-3.5 font-semibold">Status</th>
                <th scope="col" className="px-4 py-3.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filtered.map((p) => {
                const catName = categories.find((c) => c.id === p.categoryId)?.name || 'General';
                const disc = calculateDiscountPercent(p.mrp, p.sellingPrice);
                return (
                  <tr key={p.id} className="transition-colors duration-150 hover:bg-neutral-50/80">
                    <th scope="row" className="px-4 py-3.5 font-normal">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-9 rounded-xl overflow-hidden shrink-0 border border-neutral-100 bg-neutral-50">
                          <ProductVisual
                            src={p.imageUrl}
                            alt={p.name}
                            categoryId={p.categoryId}
                            compact
                            className="w-full h-full"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-neutral-900 truncate">{p.name}</p>
                          <p className="text-[11px] text-neutral-500 truncate">
                            {p.brand} · {catName}
                          </p>
                        </div>
                      </div>
                    </th>
                    <td className="px-4 py-3.5 font-mono-num text-neutral-600">
                      <div>
                        <div>{p.sku}</div>
                        <div className="text-[11px] text-neutral-400">
                          {p.variants.map((v) => v.label).join(', ')}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono-num text-neutral-500">
                      {formatINR(p.mrp)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono-num">
                      <span>
                        <span className="font-bold text-neutral-950">{formatINR(p.sellingPrice)}</span>
                        {disc > 0 && (
                          <span className="ml-1 text-[11px] font-semibold text-[#15803D]">({disc}%)</span>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono-num">
                      <span
                        className={`font-semibold ${
                          p.stockQty <= p.minStockThreshold ? 'text-[#B45309]' : 'text-neutral-900'
                        }`}
                      >
                        {p.stockQty}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          p.archived
                            ? 'bg-neutral-100 text-neutral-500'
                            : p.active
                              ? 'bg-emerald-50 text-[#15803D]'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {p.archived ? 'Archived' : p.active ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          aria-label={`Edit ${p.name}`}
                          onClick={() => {
                            setProductError(null);
                            setEditing(p);
                          }}
                          className="apple-btn p-2 rounded-full text-neutral-600 hover:text-[#0C831F] hover:bg-[#F0F9F1] cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Archive ${p.name}`}
                          onClick={() => void deleteOrArchiveProduct(p.id, true)}
                          className="apple-btn p-2 rounded-full text-neutral-600 hover:bg-neutral-100 cursor-pointer"
                        >
                          <Archive className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Delete ${p.name}`}
                          onClick={() => setConfirmDeleteTarget(p)}
                          className="apple-btn p-2 rounded-full text-neutral-500 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr className="empty-row">
                  <td colSpan={7} className="empty-cell px-6 py-10 text-center text-xs text-neutral-500">
                    No products matched your current search or category filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={totalProductsCount}
          itemLabel="products"
          disabled={loadingPage}
          onPageChange={setPage}
        />
      </div>

      {/* Add/Edit Product Dialog */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop-in"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Product"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditing(null);
          }}
        >
          <form
            onSubmit={handleSaveProduct}
            className="apple-modal-panel rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-modal-in"
          >
            <div className="apple-glass px-6 py-4 border-b border-neutral-200/80 flex items-center justify-between">
              <h2 className="text-base font-bold tracking-tight text-neutral-950">
                {editing.id ? 'Edit Product' : 'Add New Product'}
              </h2>
              <button
                type="button"
                aria-label="Close product dialog"
                onClick={() => setEditing(null)}
                className="apple-btn w-8 h-8 rounded-full bg-neutral-100/90 text-neutral-600 hover:bg-neutral-200/80 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {productError && (
                <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800 font-semibold">
                  {productError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Product Name *</label>
                  <input
                    type="text"
                    required
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Brand *</label>
                  <input
                    type="text"
                    required
                    value={editing.brand}
                    onChange={(e) => setEditing({ ...editing, brand: e.target.value })}
                    className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-neutral-700 mb-1.5">Description</label>
                <textarea
                  rows={2}
                  value={editing.description}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Category *</label>
                  <SelectDropdown
                    value={editing.categoryId}
                    onChange={(val) => setEditing({ ...editing, categoryId: val })}
                    ariaLabel="Product category"
                    className="w-full"
                    options={categories.map((c) => ({ value: c.id, label: c.name }))}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">SKU *</label>
                  <input
                    type="text"
                    required
                    value={editing.sku}
                    onChange={(e) => setEditing({ ...editing, sku: e.target.value })}
                    className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Barcode</label>
                  <input
                    type="text"
                    value={editing.barcode || ''}
                    onChange={(e) => setEditing({ ...editing, barcode: e.target.value })}
                    className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Base Unit</label>
                  <SelectDropdown
                    value={editing.unit}
                    onChange={(val) =>
                      setEditing((prev) =>
                        prev
                          ? {
                              ...prev,
                              unit: val,
                              variants:
                                prev.variants.length === 1
                                  ? [{ ...prev.variants[0], label: val }]
                                  : prev.variants,
                            }
                          : prev
                      )
                    }
                    disabled={editing.variants.length > 1}
                    ariaLabel="Base unit"
                    className="w-full"
                    options={UNIT_PRESETS.map((u) => ({ value: u, label: u }))}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">
                    MRP (₹) *{editing.variants.length > 1 ? ' (per pack below)' : ''}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    required
                    disabled={editing.variants.length > 1}
                    value={editing.mrp}
                    onChange={(e) => {
                      const mrpVal = Number(e.target.value);
                      setEditing((prev) =>
                        prev
                          ? {
                              ...prev,
                              mrp: mrpVal,
                              variants:
                                prev.variants.length === 1
                                  ? [{ ...prev.variants[0], mrp: mrpVal }]
                                  : prev.variants,
                            }
                          : prev
                      );
                    }}
                    className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Purchase (₹)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={editing.purchasePrice}
                    onChange={(e) => setEditing({ ...editing, purchasePrice: Number(e.target.value) })}
                    className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">
                    Selling (₹) *{editing.variants.length > 1 ? ' (per pack below)' : ''}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={editing.mrp}
                    step="0.5"
                    required
                    disabled={editing.variants.length > 1}
                    value={editing.sellingPrice}
                    onChange={(e) => {
                      const spVal = Number(e.target.value);
                      setEditing((prev) =>
                        prev
                          ? {
                              ...prev,
                              sellingPrice: spVal,
                              variants:
                                prev.variants.length === 1
                                  ? [{ ...prev.variants[0], sellingPrice: spVal }]
                                  : prev.variants,
                            }
                          : prev
                      );
                    }}
                    className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>
              </div>

              {editing.variants.length > 1 && (
                <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                  This product has {editing.variants.length} pack sizes. Edit Unit, MRP, Selling Price, and Stock directly inside each pack row below so changes are never overwritten.
                </p>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">
                    Stock Qty{editing.variants.length > 1 ? ' (edit below)' : ''}
                  </label>
                  <input
                    type="number"
                    min={0}
                    disabled={editing.variants.length > 1}
                    value={editing.stockQty}
                    onChange={(e) => {
                      const qtyVal = Math.max(0, Number(e.target.value));
                      setEditing((prev) =>
                        prev
                          ? {
                              ...prev,
                              stockQty: qtyVal,
                              variants:
                                prev.variants.length === 1
                                  ? [{ ...prev.variants[0], stockQty: qtyVal }]
                                  : prev.variants,
                            }
                          : prev
                      );
                    }}
                    className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Min Threshold</label>
                  <input
                    type="number"
                    min={0}
                    value={editing.minStockThreshold}
                    onChange={(e) => setEditing({ ...editing, minStockThreshold: Number(e.target.value) })}
                    className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">GST %</label>
                  <input
                    type="number"
                    min={0}
                    max={28}
                    value={editing.taxPercent}
                    onChange={(e) => setEditing({ ...editing, taxPercent: Number(e.target.value) })}
                    className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num"
                  />
                </div>
              </div>

              <ImageUploadControl
                label="Product Photo (Cloudflare R2 CDN or Preset)"
                value={editing.imageUrl}
                onChange={(val) => setEditing({ ...editing, imageUrl: val })}
                folder="products"
                presets={IMAGE_PRESETS}
                maxDimension={1000}
                targetMaxBytes={140 * 1024}
              />

              {/* Blinkit Storefront Discovery & Dietary Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3.5">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Dietary Mark</label>
                  <SelectDropdown
                    value={editing.dietaryType || 'veg'}
                    onChange={(val) =>
                      setEditing({
                        ...editing,
                        dietaryType: val as Product['dietaryType'],
                      })
                    }
                    ariaLabel="Dietary preference badge"
                    className="w-full"
                    options={[
                      { value: 'veg', label: 'Pure Veg (Green Dot)' },
                      { value: 'non_veg', label: 'Non-Veg (Brown Dot)' },
                      { value: 'na', label: 'Not Applicable (Household/Care)' },
                    ]}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">Subcategory Filter</label>
                  <input
                    type="text"
                    value={editing.subcategory || ''}
                    onChange={(e) => setEditing({ ...editing, subcategory: e.target.value })}
                    placeholder="e.g., Fresh Vegetables, Cold Pressed"
                    className="apple-input w-full rounded-xl px-3 py-2 bg-white text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">
                    Highlight Badges (comma separated)
                  </label>
                  <input
                    type="text"
                    value={(editing.attributeBadges || []).join(', ')}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        attributeBadges: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean)
                          .slice(0, 8),
                      })
                    }
                    placeholder="e.g., Kolhapur Special, Stone Ground"
                    className="apple-input w-full rounded-xl px-3 py-2 bg-white text-xs"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1.5">
                    Marathi / Search Aliases (comma separated)
                  </label>
                  <input
                    type="text"
                    value={(editing.searchAliases || []).join(', ')}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        searchAliases: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean)
                          .slice(0, 20),
                      })
                    }
                    placeholder="e.g., kanda, batata, pohe"
                    className="apple-input w-full rounded-xl px-3 py-2 bg-white text-xs"
                  />
                </div>
              </div>

              {/* Variants Editor */}
              <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-neutral-800">Pack Variants</span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditing({
                        ...editing,
                        variants: [
                          ...editing.variants,
                          {
                            id: `v-${Date.now()}`,
                            label: '1kg',
                            mrp: editing.mrp * 2,
                            sellingPrice: editing.sellingPrice * 2,
                            stockQty: 15,
                          },
                        ],
                      })
                    }
                    className="text-[#0C831F] font-semibold hover:underline cursor-pointer"
                  >
                    + Add Variant
                  </button>
                </div>
                {editing.variants.map((v, idx) => (
                  <div key={v.id} className="grid grid-cols-[1fr_0.9fr_0.9fr_0.8fr_auto] gap-2 items-center">
                    <input
                      type="text"
                      value={v.label}
                      onChange={(e) => {
                        const next = editing.variants.map((item, i) =>
                          i === idx ? { ...item, label: e.target.value } : item
                        );
                        setEditing(normalizeProductPricingAndStock({ ...editing, variants: next }));
                      }}
                      placeholder="Unit"
                      className="apple-input rounded-xl px-3 py-2 bg-white"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={v.mrp}
                      onChange={(e) => {
                        const next = editing.variants.map((item, i) =>
                          i === idx ? { ...item, mrp: Number(e.target.value) } : item
                        );
                        setEditing(normalizeProductPricingAndStock({ ...editing, variants: next }));
                      }}
                      placeholder="MRP"
                      className="apple-input rounded-xl px-3 py-2 bg-white font-mono-num"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={v.sellingPrice}
                      onChange={(e) => {
                        const next = editing.variants.map((item, i) =>
                          i === idx ? { ...item, sellingPrice: Number(e.target.value) } : item
                        );
                        setEditing(normalizeProductPricingAndStock({ ...editing, variants: next }));
                      }}
                      placeholder="Price"
                      className="apple-input rounded-xl px-3 py-2 bg-white font-mono-num"
                    />
                    <input
                      type="number"
                      min={0}
                      value={v.stockQty}
                      onChange={(e) => {
                        const next = editing.variants.map((item, i) =>
                          i === idx ? { ...item, stockQty: Math.max(0, Number(e.target.value)) } : item
                        );
                        setEditing(normalizeProductPricingAndStock({ ...editing, variants: next }));
                      }}
                      placeholder="Stock"
                      className="apple-input rounded-xl px-3 py-2 bg-white font-mono-num"
                    />
                    <button
                      type="button"
                      disabled={editing.variants.length <= 1}
                      aria-label={`Remove variant ${v.label}`}
                      onClick={() => {
                        const next = editing.variants.filter((_, i) => i !== idx);
                        setEditing(normalizeProductPricingAndStock({ ...editing, variants: next }));
                      }}
                      className="p-2 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] divide-y divide-black/[0.05] px-4">
                {(
                  [
                    ['active', 'Enabled in storefront', 'Show this product to neighbourhood shoppers', 'green'],
                    ['isPopular', 'Popular', 'Feature in the Popular Near You aisle', 'orange'],
                    ['isBestSeller', 'Best Seller', 'Include in Best-Selling Groceries', 'orange'],
                    ['isFeaturedOffer', 'Special Offer', 'Highlight in Value Savings & Deals', 'orange'],
                  ] as const
                ).map(([field, label, desc, accent]) => (
                  <div key={field} className="py-3">
                    <AppleSwitch
                      checked={Boolean(editing[field])}
                      onChange={(checked) => setEditing({ ...editing, [field]: checked })}
                      label={label}
                      description={desc}
                      accent={accent}
                      size="sm"
                      labelPosition="left"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="apple-glass px-6 py-4 border-t border-neutral-200/80 flex justify-end gap-2">
              <button
                type="button"
                disabled={savingProduct}
                onClick={() => setEditing(null)}
                className="apple-btn-secondary rounded-full px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProduct}
                className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-6 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingProduct && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {savingProduct ? 'Saving...' : 'Save Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk CSV Upload Modal */}
      {showBulkModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop-in"
          role="dialog"
          aria-modal="true"
          aria-label="Bulk Product CSV Import"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowBulkModal(false);
          }}
        >
          <div className="apple-modal-panel rounded-3xl max-w-xl w-full p-6 space-y-4 animate-modal-in">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold tracking-tight text-neutral-950">Bulk Product Upload (CSV)</h2>
              <button
                type="button"
                aria-label="Close bulk import modal"
                onClick={() => setShowBulkModal(false)}
                className="apple-btn w-8 h-8 rounded-full bg-neutral-100/90 text-neutral-600 hover:bg-neutral-200/80 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Upload a CSV file or paste rows with columns:{' '}
              <code className="font-mono-num rounded-md bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-800">
                name,brand,categoryId,sku,unit,mrp,purchasePrice,sellingPrice,stockQty
              </code>
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                void file.text().then((txt) => setCsvText(txt));
              }}
              className="block w-full text-xs text-neutral-600 file:mr-3 file:rounded-full file:border-0 file:bg-[#F0F9F1] file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-[#0A6B19] hover:file:bg-emerald-100 file:cursor-pointer"
            />
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="apple-input w-full rounded-2xl p-3.5 text-xs font-mono-num"
            />
            {csvError && <p className="text-xs font-medium text-red-600">{csvError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={importingCsv}
                onClick={() => setShowBulkModal(false)}
                className="apple-btn-secondary rounded-full px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importingCsv}
                onClick={() => void handleBulkImport()}
                className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {importingCsv && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {importingCsv ? 'Importing...' : 'Import Products'}
              </button>
            </div>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        title={`Delete "${confirmDeleteTarget?.name}"?`}
        description="Permanently deleting removes this SKU from catalog listings (consider archiving instead if past orders still reference it)."
        confirmLabel="Delete Permanently"
        cancelLabel="Cancel"
        tone="danger"
        busy={deletingProduct}
        onCancel={() => setConfirmDeleteTarget(null)}
        onConfirm={async () => {
          if (!confirmDeleteTarget) return;
          setDeletingProduct(true);
          try {
            await deleteOrArchiveProduct(confirmDeleteTarget.id, false);
            setConfirmDeleteTarget(null);
          } finally {
            setDeletingProduct(false);
          }
        }}
      />
    </div>
  );
};
