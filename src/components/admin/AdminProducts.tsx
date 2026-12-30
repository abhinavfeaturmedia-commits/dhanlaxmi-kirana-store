import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Archive, Edit2, Loader2, Plus, ScanBarcode, Search, Trash2, Upload, X } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { ARTWORK_PRESETS } from '../../data/storeConfig';
import {
  makeSkuFromBarcode,
  type BarcodeProductSuggestion,
} from '../../utils/barcode';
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

const BarcodeScannerDialog = React.lazy(() => import('./BarcodeScannerDialog'));

const UNIT_PRESETS = ['100g', '250g', '500g', '1kg', '2kg', '5kg', '500ml', '1 litre', '1 piece', '1 pack'];

const CSV_TEMPLATE = 'name,brand,categoryId,sku,unit,mrp,purchasePrice,sellingPrice,stockQty,minStockThreshold,taxPercent\n';

const IMAGE_PRESETS = [
  { label: 'No Photo (Category Icon)', url: '' },
  { label: 'Fruits & Vegetables', url: ARTWORK_PRESETS.fruitsVeg },
  { label: 'Dairy & Bakery', url: ARTWORK_PRESETS.dairyBakery },
  { label: 'Staples & Pantry', url: ARTWORK_PRESETS.heroStaples },
  { label: 'Snacks & Beverages', url: ARTWORK_PRESETS.snacksBeverages },
  { label: 'Spices & Masalas', url: ARTWORK_PRESETS.spicesMasalas },
  { label: 'Morning Produce', url: ARTWORK_PRESETS.heroProduce },
  { label: 'Biscuits & Chocolates', url: ARTWORK_PRESETS.biscuitsChocolates },
  { label: 'Personal Care', url: ARTWORK_PRESETS.personalCare },
  { label: 'Cleaning & Laundry', url: ARTWORK_PRESETS.cleaningProducts },
  { label: 'Beverages', url: ARTWORK_PRESETS.beverages },
  { label: 'Frozen Foods', url: ARTWORK_PRESETS.frozenFoods },
  { label: 'Baby Care', url: ARTWORK_PRESETS.babyCare },
  { label: 'Household & Tissue', url: ARTWORK_PRESETS.householdTissue },
  { label: 'Potatoes (Batata)', url: ARTWORK_PRESETS.kolhapurBatata },
  { label: 'Coriander (Kothimbir)', url: ARTWORK_PRESETS.kolhapurKothimbir },
  { label: 'Yelakki Bananas', url: ARTWORK_PRESETS.kolhapurBanana },
  { label: 'Kolhapuri Gul & Poha', url: ARTWORK_PRESETS.kolhapurGulPoha },
  { label: 'Roasted Almonds', url: ARTWORK_PRESETS.roastedAlmonds },
  { label: 'Gokul Malai Dahi', url: ARTWORK_PRESETS.gokulDahi },
  { label: 'Mustard Oil', url: ARTWORK_PRESETS.mustardOil },
  { label: 'Yelakki Bananas Photo', url: ARTWORK_PRESETS.yelakkiBananas },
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
  const editDialogRef = useRef<HTMLDialogElement>(null);
  const editTitleId = useId();
  const [productError, setProductError] = useState<string | null>(null);
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerInitialCode, setScannerInitialCode] = useState<string | null>(null);
  const [scannerTarget, setScannerTarget] = useState<'toolbar' | 'editing'>('toolbar');
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<Product | null>(null);
  const [deletingProduct, setDeletingProduct] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [importingCsv, setImportingCsv] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [csvText, setCsvText] = useState(CSV_TEMPLATE);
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

  // Native <dialog> sync & light dismiss fallback for Edit Product modal (modern-web-guidance: dialog)
  useEffect(() => {
    const dlg = editDialogRef.current;
    if (!dlg) return;
    if (editing && !dlg.open) {
      dlg.showModal();
    } else if (!editing && dlg.open) {
      dlg.close();
    }
  }, [editing]);

  useEffect(() => {
    const dlg = editDialogRef.current;
    if (!dlg) return;
    const onClose = () => {
      dlg.returnValue = '';
      setEditing(null);
      setScanNotice(null);
    };
    dlg.addEventListener('close', onClose);
    return () => dlg.removeEventListener('close', onClose);
  }, []);

  useEffect(() => {
    const dlg = editDialogRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dlg.close();
    };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, [editing]);

  useEffect(() => {
    if (!showBulkModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowBulkModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showBulkModal]);

  const localFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!showArchived && p.archived) return false;
      if (catFilter !== 'all' && p.categoryId !== catFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        Boolean(p.barcode?.toLowerCase().includes(q))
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
    setProductError(null);
    setScanNotice(null);
    setEditing({
      id: '',
      name: '',
      description: '',
      categoryId: categories[0]?.id || 'cat-fruits-veg',
      brand: 'Dhanlaxmi Harvest',
      sku: `DK-${Math.floor(1000 + Math.random() * 9000)}`,
      barcode: '',
      imageUrl: ARTWORK_PRESETS.fruitsVeg,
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

  const openScanner = (target: 'toolbar' | 'editing', initialCode: string | null = null) => {
    setScannerTarget(target);
    setScannerInitialCode(initialCode);
    setScannerOpen(true);
  };

  const handleApplyBarcodeSuggestion = (
    suggestion: BarcodeProductSuggestion,
    usePhoto: boolean
  ) => {
    const mergeAliases = (existing?: string[], incoming?: string[]) =>
      Array.from(new Set([...(existing || []), ...(incoming || [])])).slice(0, 20);

    setProductError(null);

    if (scannerTarget === 'editing' && editing) {
      setEditing((prev) => {
        if (!prev) return prev;
        const nextUnit = suggestion.unit || prev.unit;
        const nextMrp =
          typeof suggestion.mrp === 'number' && suggestion.mrp > 0 ? suggestion.mrp : prev.mrp;
        const nextSelling =
          typeof suggestion.mrp === 'number' &&
          suggestion.mrp > 0 &&
          (prev.sellingPrice === 0 || prev.sellingPrice > suggestion.mrp)
            ? suggestion.mrp
            : prev.sellingPrice;
        const nextSku =
          !prev.id && suggestion.barcode && /^DK-\d{4}$/.test(prev.sku)
            ? makeSkuFromBarcode(suggestion.barcode)
            : prev.sku;
        const nextVariants =
          prev.variants.length === 1
            ? [
                {
                  ...prev.variants[0],
                  label: nextUnit,
                  mrp: nextMrp,
                  sellingPrice: nextSelling,
                },
              ]
            : prev.variants;

        return {
          ...prev,
          barcode: suggestion.barcode || prev.barcode,
          sku: nextSku,
          name: suggestion.name || prev.name,
          brand: suggestion.brand || prev.brand,
          description: suggestion.description || prev.description,
          categoryId: suggestion.categoryId || prev.categoryId,
          dietaryType: suggestion.dietaryType || prev.dietaryType,
          unit: nextUnit,
          mrp: nextMrp,
          sellingPrice: nextSelling,
          imageUrl: usePhoto && suggestion.imageUrl ? suggestion.imageUrl : prev.imageUrl,
          searchAliases: mergeAliases(prev.searchAliases, suggestion.searchAliases),
          variants: nextVariants,
        };
      });
      setScanNotice(
        suggestion.name
          ? `Auto-filled from barcode ${suggestion.barcode}. Double-check printed MRP, Selling Price & Stock before saving.`
          : `Barcode ${suggestion.barcode} saved! Enter any missing name, printed MRP & Stock below.`
      );
      return;
    }

    const now = new Date().toISOString();
    const unit = suggestion.unit || '1 pack';
    const mrp = typeof suggestion.mrp === 'number' && suggestion.mrp > 0 ? suggestion.mrp : 0;
    setEditing({
      id: '',
      name: suggestion.name || '',
      description: suggestion.description || '',
      categoryId: suggestion.categoryId || categories[0]?.id || 'cat-fruits-veg',
      brand: suggestion.brand || '',
      sku: makeSkuFromBarcode(suggestion.barcode),
      barcode: suggestion.barcode,
      imageUrl: usePhoto && suggestion.imageUrl ? suggestion.imageUrl : '',
      unit,
      mrp,
      purchasePrice: 0,
      sellingPrice: mrp,
      taxPercent: 5,
      stockQty: 10,
      minStockThreshold: 5,
      variants: [{ id: 'v-1', label: unit, mrp, sellingPrice: mrp, stockQty: 10 }],
      tags: [],
      dietaryType: suggestion.dietaryType || 'veg',
      attributeBadges: [],
      searchAliases: suggestion.searchAliases || [],
      subcategory: '',
      isPopular: false,
      isBestSeller: false,
      isFeaturedOffer: false,
      active: true,
      archived: false,
      createdAt: now,
      updatedAt: now,
    });
    setScanNotice(
      suggestion.name
        ? `Scanned ${suggestion.name} (${suggestion.barcode})! Verify printed MRP, Selling Price, Purchase Price & Stock, then save.`
        : `Barcode ${suggestion.barcode} filled! Enter Name, Brand, printed MRP & Stock once — future scans will load instantly from your store.`
    );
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
            onClick={() => openScanner('toolbar', null)}
            className="apple-btn-secondary inline-flex items-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-bold min-h-[40px] cursor-pointer border-[#0C831F]/35 text-[#0A6B19] hover:bg-[#F0F9F1]"
          >
            <ScanBarcode className="w-4 h-4" aria-hidden="true" />
            Scan Barcode / QR
          </button>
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

      {/* Add/Edit Product Native <dialog> Modal */}
      <dialog
        ref={editDialogRef}
        aria-labelledby={editTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="blinkit-dialog blinkit-dialog-sheet blinkit-dialog-lg"
      >
        {editing && (
          <form
            onSubmit={handleSaveProduct}
            className="bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAECEF] shadow-2xl w-full max-h-[92dvh] flex flex-col overflow-hidden"
          >
            <div className="bg-white px-5 sm:px-6 py-4 border-b border-[#EAECEF] flex items-center justify-between gap-3 shrink-0">
              <h1 id={editTitleId} className="text-base font-extrabold tracking-tight text-neutral-950">
                {editing.id ? 'Edit Product' : 'Add New Product'}
              </h1>
              <button
                type="button"
                aria-label="Close product dialog"
                onClick={() => setEditing(null)}
                className="apple-btn w-9 h-9 rounded-full bg-neutral-100 text-neutral-600 hover:bg-neutral-200 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto space-y-5 text-xs bg-[#F8FAFC]/60">
              {scanNotice && (
                <div
                  role="status"
                  className="rounded-xl bg-[#EFF6FF] border border-[#2563EB]/25 p-3 text-blue-950 font-semibold flex items-start justify-between gap-2"
                >
                  <span>{scanNotice}</span>
                  <button
                    type="button"
                    aria-label="Dismiss scan notice"
                    onClick={() => setScanNotice(null)}
                    className="p-0.5 text-blue-900 hover:text-blue-950 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
              {productError && (
                <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-3 text-red-800 font-semibold">
                  {productError}
                </div>
              )}

              {/* Section 1: Basic Details */}
              <fieldset className="rounded-2xl border border-[#EAECEF] bg-white p-4 space-y-4">
                <legend className="px-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                  Basic Details
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="prod-edit-name" className="block font-semibold text-neutral-700 mb-1.5">
                      Product Name *
                    </label>
                    <input
                      id="prod-edit-name"
                      type="text"
                      required
                      value={editing.name}
                      onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                      className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-edit-brand" className="block font-semibold text-neutral-700 mb-1.5">
                      Brand *
                    </label>
                    <input
                      id="prod-edit-brand"
                      type="text"
                      required
                      value={editing.brand}
                      onChange={(e) => setEditing({ ...editing, brand: e.target.value })}
                      className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="prod-edit-desc" className="block font-semibold text-neutral-700 mb-1.5">
                    Description
                  </label>
                  <textarea
                    id="prod-edit-desc"
                    rows={3}
                    value={editing.description}
                    onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                    className="apple-input auto-grow-textarea w-full rounded-xl px-3.5 py-2.5 text-sm leading-relaxed"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="prod-edit-category" className="block font-semibold text-neutral-700 mb-1.5">
                      Category *
                    </label>
                    <SelectDropdown
                      id="prod-edit-category"
                      value={editing.categoryId}
                      onChange={(val) => setEditing({ ...editing, categoryId: val })}
                      ariaLabel="Product category"
                      className="w-full"
                      options={categories.map((c) => ({ value: c.id, label: c.name }))}
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-edit-sku" className="block font-semibold text-neutral-700 mb-1.5">
                      SKU *
                    </label>
                    <input
                      id="prod-edit-sku"
                      type="text"
                      required
                      value={editing.sku}
                      onChange={(e) => setEditing({ ...editing, sku: e.target.value })}
                      className="apple-input w-full rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="prod-edit-barcode" className="block font-semibold text-neutral-700 mb-1.5">
                      Barcode / QR Code
                    </label>
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <input
                        id="prod-edit-barcode"
                        type="text"
                        placeholder="Scan or type EAN / UPC (e.g. 8903553535437)"
                        value={editing.barcode || ''}
                        onChange={(e) => setEditing({ ...editing, barcode: e.target.value })}
                        className="apple-input flex-1 min-w-[180px] rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                      />
                      <button
                        type="button"
                        onClick={() => openScanner('editing', null)}
                        className="apple-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-bold cursor-pointer min-h-[42px] border-[#0C831F]/35 text-[#0A6B19] hover:bg-[#F0F9F1] shrink-0"
                      >
                        <ScanBarcode className="w-4 h-4" aria-hidden="true" />
                        <span>Scan</span>
                      </button>
                      <button
                        type="button"
                        disabled={!editing.barcode?.trim()}
                        onClick={() => openScanner('editing', editing.barcode?.trim() || null)}
                        className="apple-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-xs font-bold cursor-pointer min-h-[42px] disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                      >
                        <Search className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Lookup</span>
                      </button>
                    </div>
                  </div>
                </div>
              </fieldset>

              {/* Section 2: Pricing & Stock (aligned uniform labels!) */}
              <fieldset className="rounded-2xl border border-[#EAECEF] bg-white p-4 space-y-3.5">
                <legend className="px-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                  Pricing &amp; Stock
                </legend>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label htmlFor="prod-edit-unit" className="block font-semibold text-neutral-700 mb-1.5">
                      Base Unit
                    </label>
                    {editing.variants.length > 1 ? (
                      <div
                        id="prod-edit-unit"
                        className="rounded-xl border border-[#EAECEF] bg-[#F4F6FB] px-3 py-2.5 text-xs font-bold text-neutral-700 truncate min-h-[42px] flex items-center"
                        title={editing.unit}
                      >
                        {editing.unit || editing.variants[0]?.label || 'Multi-pack'}
                      </div>
                    ) : (
                      <SelectDropdown
                        id="prod-edit-unit"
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
                        ariaLabel="Base unit"
                        className="w-full"
                        options={
                          editing.unit && !UNIT_PRESETS.includes(editing.unit)
                            ? [
                                { value: editing.unit, label: editing.unit },
                                ...UNIT_PRESETS.map((u) => ({ value: u, label: u })),
                              ]
                            : UNIT_PRESETS.map((u) => ({ value: u, label: u }))
                        }
                      />
                    )}
                  </div>
                  <div>
                    <label htmlFor="prod-edit-mrp" className="block font-semibold text-neutral-700 mb-1.5">
                      MRP (₹) *
                    </label>
                    <input
                      id="prod-edit-mrp"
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
                    <label htmlFor="prod-edit-purchase" className="block font-semibold text-neutral-700 mb-1.5">
                      Purchase (₹)
                    </label>
                    <input
                      id="prod-edit-purchase"
                      type="number"
                      min={0}
                      step="0.5"
                      value={editing.purchasePrice}
                      onChange={(e) => setEditing({ ...editing, purchasePrice: Number(e.target.value) })}
                      className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-edit-selling" className="block font-semibold text-neutral-700 mb-1.5">
                      Selling (₹) *
                    </label>
                    <input
                      id="prod-edit-selling"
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
                    This product has {editing.variants.length} pack sizes. Edit Unit, MRP, Selling Price, and Stock directly in <strong>Pack Variants</strong> below.
                  </p>
                )}

                <div className="grid grid-cols-3 gap-3 items-end">
                  <div>
                    <label htmlFor="prod-edit-stock" className="block font-semibold text-neutral-700 mb-1.5">
                      Stock Qty
                    </label>
                    <input
                      id="prod-edit-stock"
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
                    <label htmlFor="prod-edit-threshold" className="block font-semibold text-neutral-700 mb-1.5">
                      Min Alert
                    </label>
                    <input
                      id="prod-edit-threshold"
                      type="number"
                      min={0}
                      value={editing.minStockThreshold}
                      onChange={(e) => setEditing({ ...editing, minStockThreshold: Number(e.target.value) })}
                      className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-edit-gst" className="block font-semibold text-neutral-700 mb-1.5">
                      GST %
                    </label>
                    <input
                      id="prod-edit-gst"
                      type="number"
                      min={0}
                      max={28}
                      value={editing.taxPercent}
                      onChange={(e) => setEditing({ ...editing, taxPercent: Number(e.target.value) })}
                      className="apple-input w-full rounded-xl px-3 py-2.5 text-sm font-mono-num"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 3: Photo & Discovery */}
              <fieldset className="rounded-2xl border border-[#EAECEF] bg-white p-4 space-y-4">
                <legend className="px-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                  Photo &amp; Discovery
                </legend>
                <ImageUploadControl
                  label="Product Photo (Cloudflare R2 CDN or Preset)"
                  value={editing.imageUrl}
                  onChange={(val) => setEditing({ ...editing, imageUrl: val })}
                  folder="products"
                  presets={IMAGE_PRESETS}
                  maxDimension={1000}
                  targetMaxBytes={140 * 1024}
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3.5">
                  <div>
                    <label htmlFor="prod-edit-dietary" className="block font-semibold text-neutral-700 mb-1.5">
                      Dietary Mark
                    </label>
                    <SelectDropdown
                      id="prod-edit-dietary"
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
                    <label htmlFor="prod-edit-subcat" className="block font-semibold text-neutral-700 mb-1.5">
                      Subcategory Filter
                    </label>
                    <input
                      id="prod-edit-subcat"
                      type="text"
                      value={editing.subcategory || ''}
                      onChange={(e) => setEditing({ ...editing, subcategory: e.target.value })}
                      placeholder="e.g., Fresh Vegetables, Cold Pressed"
                      className="apple-input w-full rounded-xl px-3 py-2.5 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-edit-badges" className="block font-semibold text-neutral-700 mb-1.5">
                      Highlight Badges (comma separated)
                    </label>
                    <input
                      id="prod-edit-badges"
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
                      className="apple-input w-full rounded-xl px-3 py-2.5 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="prod-edit-aliases" className="block font-semibold text-neutral-700 mb-1.5">
                      Marathi / Search Aliases
                    </label>
                    <input
                      id="prod-edit-aliases"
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
                      className="apple-input w-full rounded-xl px-3 py-2.5 bg-white text-xs"
                    />
                  </div>
                </div>
              </fieldset>

              {/* Section 4: Pack Variants & Storefront Visibility */}
              <fieldset className="rounded-2xl border border-[#EAECEF] bg-white p-4 space-y-3">
                <legend className="px-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-500">
                  Pack Variants &amp; Visibility
                </legend>
                <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-neutral-800">Pack Sizes</span>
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
                      className="text-[#0C831F] font-extrabold hover:underline cursor-pointer"
                    >
                      + Add Pack
                    </button>
                  </div>
                  {editing.variants.map((v, idx) => (
                    <div
                      key={v.id}
                      className="rounded-xl bg-white border border-[#EAECEF] p-2.5 grid grid-cols-2 sm:grid-cols-[1.2fr_0.85fr_0.85fr_0.75fr_auto] gap-2 items-end"
                    >
                      <div className="col-span-2 sm:col-span-1">
                        <label
                          htmlFor={`var-label-${v.id}`}
                          className="block text-[10px] font-semibold text-neutral-500 mb-1"
                        >
                          Pack Size
                        </label>
                        <input
                          id={`var-label-${v.id}`}
                          type="text"
                          value={v.label}
                          onChange={(e) => {
                            const next = editing.variants.map((item, i) =>
                              i === idx ? { ...item, label: e.target.value } : item
                            );
                            setEditing(normalizeProductPricingAndStock({ ...editing, variants: next }));
                          }}
                          placeholder="e.g., 500g"
                          className="apple-input w-full rounded-xl px-3 py-2 bg-white text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`var-mrp-${v.id}`}
                          className="block text-[10px] font-semibold text-neutral-500 mb-1"
                        >
                          MRP (₹)
                        </label>
                        <input
                          id={`var-mrp-${v.id}`}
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
                          className="apple-input w-full rounded-xl px-3 py-2 bg-white font-mono-num text-xs"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor={`var-price-${v.id}`}
                          className="block text-[10px] font-semibold text-neutral-500 mb-1"
                        >
                          Selling (₹)
                        </label>
                        <input
                          id={`var-price-${v.id}`}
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
                          className="apple-input w-full rounded-xl px-3 py-2 bg-white font-mono-num text-xs"
                        />
                      </div>
                      <div className="flex items-end gap-1.5 col-span-2 sm:col-span-2">
                        <div className="flex-1 min-w-0">
                          <label
                            htmlFor={`var-stock-${v.id}`}
                            className="block text-[10px] font-semibold text-neutral-500 mb-1"
                          >
                            Stock
                          </label>
                          <input
                            id={`var-stock-${v.id}`}
                            type="number"
                            min={0}
                            value={v.stockQty}
                            onChange={(e) => {
                              const next = editing.variants.map((item, i) =>
                                i === idx ? { ...item, stockQty: Math.max(0, Number(e.target.value)) } : item
                              );
                              setEditing(normalizeProductPricingAndStock({ ...editing, variants: next }));
                            }}
                            className="apple-input w-full rounded-xl px-3 py-2 bg-white font-mono-num text-xs"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={editing.variants.length <= 1}
                          aria-label={`Remove pack variant ${v.label}`}
                          onClick={() => {
                            const next = editing.variants.filter((_, i) => i !== idx);
                            setEditing(normalizeProductPricingAndStock({ ...editing, variants: next }));
                          }}
                          className="p-2.5 rounded-xl text-neutral-500 hover:text-red-600 hover:bg-red-50 disabled:opacity-30 cursor-pointer shrink-0 min-h-[36px] min-w-[36px] flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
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
              </fieldset>
            </div>

            <div className="bg-white px-5 sm:px-6 py-3.5 border-t border-[#EAECEF] safe-sheet-bottom flex justify-end gap-2.5 shrink-0">
              <button
                type="button"
                disabled={savingProduct}
                onClick={() => setEditing(null)}
                className="apple-btn-secondary rounded-full px-5 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-50 min-h-[42px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProduct}
                className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-6 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-60 min-h-[42px]"
              >
                {savingProduct && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                {savingProduct ? 'Saving...' : 'Save Product'}
              </button>
            </div>
          </form>
        )}
      </dialog>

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
      {scannerOpen && (
        <React.Suspense fallback={null}>
          <BarcodeScannerDialog
            open={scannerOpen}
            initialCode={scannerInitialCode}
            hasExistingPhoto={Boolean(scannerTarget === 'editing' && editing?.imageUrl)}
            onClose={() => {
              setScannerOpen(false);
              setScannerInitialCode(null);
            }}
            onOpenExistingProduct={(existingProd) => {
              setProductError(null);
              setScanNotice(`Opened existing product (${existingProd.barcode || existingProd.sku}) for quick price/stock updates.`);
              setEditing(existingProd);
            }}
            onApplySuggestion={handleApplyBarcodeSuggestion}
          />
        </React.Suspense>
      )}
    </div>
  );
};
