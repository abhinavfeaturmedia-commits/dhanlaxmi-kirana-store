import type {
  CartItem,
  Category,
  Coupon,
  DeliveryZone,
  Order,
  OrderStatus,
  Product,
  ProductVariant,
  StaffRole,
  StoreSettings,
} from '../types/commerce';

export const ORDER_STATUS_SEQUENCE: OrderStatus[] = [
  'Order Placed',
  'Order Accepted',
  'Processing',
  'Packed',
  'Ready for Delivery',
  'Out for Delivery',
  'Delivered',
];

export interface PricedLineItem {
  productId: string;
  productName: string;
  brand: string;
  categoryId: string;
  variantId: string;
  variantLabel: string;
  imageUrl: string;
  quantity: number;
  mrp: number;
  unitPrice: number;
  taxPercent: number;
  lineTotal: number;
  lineMrpTotal: number;
  lineTax: number;
  availableStock: number;
}

export interface CartCalculationResult {
  items: PricedLineItem[];
  itemCount: number;
  mrpTotal: number;
  subtotal: number;
  productSavings: number;
  couponDiscount: number;
  appliedCoupon: Coupon | null;
  couponError: string | null;
  deliveryFee: number;
  freeDeliveryRemaining: number;
  taxTotal: number;
  grandTotal: number;
  estimatedDeliveryMins: number;
  minOrderValue: number;
  meetsMinOrder: boolean;
  stockErrors: string[];
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Generates a Firestore-safe ASCII category slug even when the category name
 * is typed in Marathi / Devanagari or another non-Latin script.
 */
export function makeCategorySlug(name: string, explicitSlug?: string, fallbackId = 'category'): string {
  const base = (explicitSlug || name)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  if (base.length >= 2) return base.slice(0, 80);
  const safeFallback = fallbackId
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return (safeFallback.length >= 2 ? safeFallback : `cat-${Date.now().toString(36)}`).slice(0, 80);
}

/**
 * Keeps top-level product price/MRP/unit/stockQty synchronized with pack variants
 * so Shopper cards, Cart totals, and Admin tables always show one consistent truth.
 */
export function normalizeProductPricingAndStock(product: Product): Product {
  const rawVariants = Array.isArray(product.variants) ? product.variants : [];
  if (rawVariants.length === 0) {
    const safeMrp = Math.max(0, roundMoney(Number(product.mrp) || 0));
    const safeSelling = Math.min(safeMrp, Math.max(0, roundMoney(Number(product.sellingPrice) || 0)));
    const safeStock = Math.max(0, Math.floor(Number(product.stockQty) || 0));
    return {
      ...product,
      mrp: safeMrp,
      sellingPrice: safeSelling,
      stockQty: safeStock,
      variants: [
        {
          id: 'v-default',
          label: product.unit || '1 pack',
          mrp: safeMrp,
          sellingPrice: safeSelling,
          stockQty: safeStock,
        },
      ],
    };
  }

  const cleanVariants: ProductVariant[] = rawVariants.map((v, idx) => {
    const mrp = Math.max(0, roundMoney(Number(v.mrp) || 0));
    const sellingPrice = Math.min(mrp, Math.max(0, roundMoney(Number(v.sellingPrice) || 0)));
    const stockQty = Math.max(0, Math.floor(Number(v.stockQty) || 0));
    return {
      ...v,
      id: v.id || `v-${idx + 1}`,
      label: (v.label || product.unit || '1 pack').trim(),
      mrp,
      sellingPrice,
      stockQty,
    };
  });

  const primary = cleanVariants[0];
  const syncedStockQty = cleanVariants.reduce((maxQty, v) => Math.max(maxQty, v.stockQty), 0);

  return {
    ...product,
    unit: primary.label || product.unit,
    mrp: primary.mrp,
    sellingPrice: primary.sellingPrice,
    stockQty: syncedStockQty,
    variants: cleanVariants,
  };
}

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: safe % 1 === 0 ? 0 : 2,
  }).format(safe);
}

export function calculateDiscountPercent(mrp: number, sellingPrice: number): number {
  if (mrp <= 0 || sellingPrice >= mrp) return 0;
  return Math.round(((mrp - sellingPrice) / mrp) * 100);
}

export function getProductVariant(product: Product, variantId?: string): ProductVariant {
  if (variantId && product.variants?.length) {
    const found = product.variants.find((v) => v.id === variantId);
    if (found) return found;
  }
  if (product.variants?.length) {
    return product.variants[0];
  }
  return {
    id: 'default',
    label: product.unit,
    mrp: product.mrp,
    sellingPrice: product.sellingPrice,
    stockQty: product.stockQty,
  };
}

export function evaluateCoupon(
  couponCode: string | undefined,
  items: PricedLineItem[],
  subtotal: number,
  coupons: Coupon[],
  now: Date = new Date()
): { coupon: Coupon | null; discount: number; error: string | null } {
  const normalized = (couponCode || '').trim().toUpperCase();
  if (!normalized) {
    return { coupon: null, discount: 0, error: null };
  }

  const coupon = coupons.find((c) => c.code.toUpperCase() === normalized);
  if (!coupon || !coupon.active) {
    return { coupon: null, discount: 0, error: `Coupon "${normalized}" is invalid or inactive.` };
  }

  if (coupon.expiresAt) {
    const expiry = new Date(coupon.expiresAt);
    if (!Number.isNaN(expiry.getTime()) && expiry.getTime() < now.getTime()) {
      return { coupon: null, discount: 0, error: `Coupon "${normalized}" has expired.` };
    }
  }

  if (subtotal < coupon.minOrderValue) {
    return {
      coupon: null,
      discount: 0,
      error: `Add ${formatINR(coupon.minOrderValue - subtotal)} more to use ${coupon.code}.`,
    };
  }

  let eligibleBase = subtotal;
  if (coupon.scopeType === 'category' && coupon.scopeId) {
    eligibleBase = items
      .filter((item) => item.categoryId === coupon.scopeId)
      .reduce((acc, item) => acc + item.lineTotal, 0);
  } else if (coupon.scopeType === 'product' && coupon.scopeId) {
    eligibleBase = items
      .filter((item) => item.productId === coupon.scopeId)
      .reduce((acc, item) => acc + item.lineTotal, 0);
  }

  if (eligibleBase <= 0) {
    return {
      coupon: null,
      discount: 0,
      error: `Coupon "${coupon.code}" does not apply to items currently in your cart.`,
    };
  }

  let rawDiscount =
    coupon.discountType === 'percentage'
      ? (eligibleBase * coupon.discountValue) / 100
      : coupon.discountValue;

  if (coupon.maxDiscount && coupon.maxDiscount > 0) {
    rawDiscount = Math.min(rawDiscount, coupon.maxDiscount);
  }

  const discount = roundMoney(Math.min(rawDiscount, eligibleBase));
  return { coupon, discount, error: null };
}

export function calculateCartTotals(params: {
  cartItems: CartItem[];
  products: Product[];
  coupons: Coupon[];
  storeSettings: StoreSettings;
  deliveryZones: DeliveryZone[];
  pincode?: string;
  couponCode?: string;
  now?: Date;
}): CartCalculationResult {
  const { cartItems, products, coupons, storeSettings, deliveryZones, pincode, couponCode, now } = params;
  const stockErrors: string[] = [];
  const pricedItems: PricedLineItem[] = [];

  for (const ci of cartItems) {
    if (ci.quantity <= 0) continue;
    const product = products.find((p) => p.id === ci.productId && p.active && !p.archived);
    if (!product) {
      stockErrors.push(`Item "${ci.productId}" is no longer available.`);
      continue;
    }

    const variant = getProductVariant(product, ci.variantId);
    const availableStock = Math.min(product.stockQty, variant.stockQty);
    if (availableStock <= 0) {
      stockErrors.push(`${product.name} (${variant.label}) is out of stock.`);
    } else if (ci.quantity > availableStock) {
      stockErrors.push(
        `Only ${availableStock} unit(s) of ${product.name} (${variant.label}) left in stock.`
      );
    }

    const lineTotal = roundMoney(variant.sellingPrice * ci.quantity);
    const lineMrpTotal = roundMoney(variant.mrp * ci.quantity);
    const taxRate = product.taxPercent ?? storeSettings.taxRatePercent ?? 0;
    const lineTax = roundMoney((lineTotal * taxRate) / (100 + taxRate));

    pricedItems.push({
      productId: product.id,
      productName: product.name,
      brand: product.brand,
      categoryId: product.categoryId,
      variantId: variant.id,
      variantLabel: variant.label,
      imageUrl: product.imageUrl,
      quantity: ci.quantity,
      mrp: variant.mrp,
      unitPrice: variant.sellingPrice,
      taxPercent: taxRate,
      lineTotal,
      lineMrpTotal,
      lineTax,
      availableStock,
    });
  }

  const itemCount = pricedItems.reduce((sum, item) => sum + item.quantity, 0);
  const mrpTotal = roundMoney(pricedItems.reduce((sum, item) => sum + item.lineMrpTotal, 0));
  const subtotal = roundMoney(pricedItems.reduce((sum, item) => sum + item.lineTotal, 0));
  const productSavings = roundMoney(Math.max(0, mrpTotal - subtotal));

  const { coupon, discount, error: couponError } = evaluateCoupon(
    couponCode,
    pricedItems,
    subtotal,
    coupons,
    now
  );

  const matchedZone = pincode
    ? deliveryZones.find((z) => z.pincode === pincode.trim() && z.active)
    : undefined;

  const baseDeliveryFee = matchedZone?.deliveryFee ?? storeSettings.defaultDeliveryFee;
  const freeThreshold = matchedZone?.freeDeliveryThreshold ?? storeSettings.freeDeliveryThreshold;
  const minOrderValue = matchedZone?.minOrderValue ?? storeSettings.minOrderValue;
  const estimatedDeliveryMins = matchedZone?.estimatedMins ?? storeSettings.estimatedDeliveryMins;

  const afterDiscount = Math.max(0, roundMoney(subtotal - discount));
  const deliveryFee =
    itemCount === 0 ? 0 : afterDiscount >= freeThreshold ? 0 : roundMoney(baseDeliveryFee);
  const freeDeliveryRemaining =
    itemCount === 0 ? freeThreshold : roundMoney(Math.max(0, freeThreshold - afterDiscount));

  const taxTotal = roundMoney(pricedItems.reduce((sum, item) => sum + item.lineTax, 0));
  const grandTotal = roundMoney(afterDiscount + deliveryFee);
  const meetsMinOrder = itemCount > 0 && subtotal >= minOrderValue;

  return {
    items: pricedItems,
    itemCount,
    mrpTotal,
    subtotal,
    productSavings,
    couponDiscount: discount,
    appliedCoupon: coupon,
    couponError,
    deliveryFee,
    freeDeliveryRemaining,
    taxTotal,
    grandTotal,
    estimatedDeliveryMins,
    minOrderValue,
    meetsMinOrder,
    stockErrors,
  };
}

export function canTransitionOrderStatus(
  currentStatus: OrderStatus,
  nextStatus: OrderStatus,
  isOwnerOverride = false
): boolean {
  if (currentStatus === nextStatus) return true;
  if (currentStatus === 'Delivered' || currentStatus === 'Cancelled') {
    return isOwnerOverride;
  }
  if (nextStatus === 'Cancelled') {
    return true;
  }
  const currentIdx = ORDER_STATUS_SEQUENCE.indexOf(currentStatus);
  const nextIdx = ORDER_STATUS_SEQUENCE.indexOf(nextStatus);
  if (currentIdx === -1 || nextIdx === -1) return false;
  return nextIdx > currentIdx || isOwnerOverride;
}

export function generateUpiUri(params: {
  upiId: string;
  payeeName: string;
  amount: number;
  transactionRef: string;
  note?: string;
}): string {
  const qs = new URLSearchParams({
    pa: params.upiId,
    pn: params.payeeName,
    am: params.amount.toFixed(2),
    cu: 'INR',
    tr: params.transactionRef,
    tn: params.note || `Order ${params.transactionRef}`,
  });
  return `upi://pay?${qs.toString()}`;
}

export function hasRolePermission(
  role: StaffRole | null,
  area:
    | 'overview'
    | 'products'
    | 'categories'
    | 'inventory'
    | 'orders'
    | 'customers'
    | 'payments'
    | 'delivery'
    | 'offers'
    | 'settings'
    | 'staff'
): boolean {
  if (!role) return false;
  if (role === 'owner') return true;
  if (role === 'manager') return area !== 'staff';
  if (role === 'inventory_manager') {
    return area === 'overview' || area === 'products' || area === 'categories' || area === 'inventory';
  }
  if (role === 'order_manager') {
    return area === 'overview' || area === 'orders' || area === 'customers' || area === 'payments';
  }
  return false;
}

export interface BulkCsvProductRow {
  name: string;
  brand: string;
  categoryId: string;
  sku: string;
  unit: string;
  mrp: number;
  purchasePrice: number;
  sellingPrice: number;
  stockQty: number;
  minStockThreshold: number;
  taxPercent: number;
}

function parseCsvRow(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseProductsCsv(csvText: string): {
  rows: BulkCsvProductRow[];
  errors: string[];
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { rows: [], errors: ['CSV must include a header row and at least one product row.'] };
  }

  const headers = parseCsvRow(lines[0]).map((h) => h.toLowerCase());
  const rows: BulkCsvProductRow[] = [];
  const errors: string[] = [];
  const seenSkus = new Set<string>();

  const idx = (key: string) => headers.indexOf(key);
  const requiredCols = ['name', 'brand', 'categoryid', 'sku', 'unit', 'mrp', 'sellingprice', 'stockqty'];
  for (const col of requiredCols) {
    if (idx(col) === -1) {
      errors.push(`Missing required CSV column: "${col}"`);
    }
  }
  if (errors.length > 0) return { rows, errors };

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvRow(lines[i]);
    const name = cols[idx('name')] || '';
    const brand = cols[idx('brand')] || '';
    const categoryId = cols[idx('categoryid')] || '';
    const sku = cols[idx('sku')] || '';
    const unit = cols[idx('unit')] || '1 pack';
    const mrp = Number(cols[idx('mrp')]);
    const sellingPrice = Number(cols[idx('sellingprice')]);
    const purchasePrice = idx('purchaseprice') >= 0 ? Number(cols[idx('purchaseprice')]) : roundMoney(sellingPrice * 0.78);
    const stockQty = Number(cols[idx('stockqty')]);
    const minStockThreshold = idx('minstockthreshold') >= 0 ? Number(cols[idx('minstockthreshold')]) : 8;
    const taxPercent = idx('taxpercent') >= 0 ? Number(cols[idx('taxpercent')]) : 5;

    if (!name || !sku || Number.isNaN(mrp) || Number.isNaN(sellingPrice) || Number.isNaN(stockQty)) {
      errors.push(`Row ${i + 1}: invalid name, SKU, price, or stock value.`);
      continue;
    }
    const skuKey = sku.toLowerCase();
    if (seenSkus.has(skuKey)) {
      errors.push(`Row ${i + 1} (${name}): duplicate SKU "${sku}".`);
      continue;
    }
    if (sellingPrice < 0 || mrp < sellingPrice || stockQty < 0) {
      errors.push(`Row ${i + 1} (${name}): selling price must be <= MRP and >= 0, stock >= 0.`);
      continue;
    }
    seenSkus.add(skuKey);
    rows.push({
      name,
      brand: brand || 'Dhanlaxmi Select',
      categoryId: categoryId || 'cat-staples',
      sku,
      unit,
      mrp,
      purchasePrice: Number.isNaN(purchasePrice) ? roundMoney(sellingPrice * 0.78) : purchasePrice,
      sellingPrice,
      stockQty,
      minStockThreshold: Number.isNaN(minStockThreshold) ? 8 : minStockThreshold,
      taxPercent: Number.isNaN(taxPercent) ? 5 : taxPercent,
    });
  }

  return { rows, errors };
}

export function validateIndianPhone(phone: string): boolean {
  const digits = phone.replace(/\D/g, '');
  return /^[6-9][0-9]{9}$/.test(digits);
}

export function validateIndianPincode(pincode: string): boolean {
  return /^[1-9][0-9]{5}$/.test(pincode.trim());
}

/**
 * Finds the active coupon that yields the highest discount for the current cart.
 */
export function findBestEligibleCoupon(
  items: PricedLineItem[],
  subtotal: number,
  coupons: Coupon[],
  now: Date = new Date()
): { coupon: Coupon; discount: number } | null {
  if (items.length === 0 || subtotal <= 0) return null;
  let best: { coupon: Coupon; discount: number } | null = null;
  for (const c of coupons) {
    if (!c.active) continue;
    const result = evaluateCoupon(c.code, items, subtotal, coupons, now);
    if (result.coupon && result.discount > 0) {
      if (!best || result.discount > best.discount) {
        best = { coupon: result.coupon, discount: result.discount };
      }
    }
  }
  return best;
}

/**
 * Matches product name, brand, category, tags, or Kolhapuri/Marathi search aliases.
 */
export function matchesProductSearch(
  product: Product,
  normalizedQuery: string,
  categoryName = ''
): boolean {
  if (!normalizedQuery) return true;
  if (product.name.toLowerCase().includes(normalizedQuery)) return true;
  if (product.brand.toLowerCase().includes(normalizedQuery)) return true;
  if (categoryName.toLowerCase().includes(normalizedQuery)) return true;
  if (product.subcategory?.toLowerCase().includes(normalizedQuery)) return true;
  if (product.tags.some((t) => t.toLowerCase().includes(normalizedQuery))) return true;
  if (product.searchAliases?.some((a) => a.toLowerCase().includes(normalizedQuery))) return true;
  return false;
}

/**
 * Filter store orders down to those visible to the active customer session so
 * fresh guest visitors never see seeded Admin demo orders or other shoppers' history.
 */
export function getCustomerVisibleOrders(
  orders: Order[],
  seedOrders: Pick<Order, 'id'>[],
  userId?: string | null,
  customerPhone?: string | null
): Order[] {
  const seedIds = new Set(seedOrders.map((o) => o.id));
  const cleanPhone = (customerPhone || '').replace(/\D/g, '').slice(-10);

  return orders.filter((order) => {
    if (!seedIds.has(order.id)) return true;
    if (userId && order.userId === userId) return true;
    if (cleanPhone.length === 10) {
      const orderPhone = (order.customerPhone || '').replace(/\D/g, '').slice(-10);
      if (orderPhone === cleanPhone) return true;
    }
    return false;
  });
}

/**
 * Merge persisted or cloud categories with Kolhapur seed metadata so newly added
 * group labels, freshly generated category artwork, and missing aisles always appear.
 */
export function mergeCategoriesWithSeed(
  incomingCats: Category[],
  seedCategories: Category[]
): Category[] {
  if (incomingCats.length === 0) return seedCategories;
  const seedMap = new Map(seedCategories.map((c) => [c.id, c]));
  const merged = incomingCats.map((cat) => {
    const seed = seedMap.get(cat.id);
    if (!seed) return cat;
    return {
      ...seed,
      ...cat,
      group: cat.group || seed.group,
      imageUrl: cat.imageUrl || seed.imageUrl,
    };
  });
  const presentIds = new Set(merged.map((c) => c.id));
  return [...merged, ...seedCategories.filter((s) => !presentIds.has(s.id))].sort(
    (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  );
}

const LEGACY_SHARED_IMAGES = new Set([
  '/src/assets/images/hero_fresh_produce_1796572212487.jpg',
  '/src/assets/images/hero_staples_pantry_1796572213492.jpg',
  '/src/assets/images/prod_fruits_veg_1796572215047.jpg',
  '/src/assets/images/prod_snacks_beverages_1796572214947.jpg',
]);

/**
 * Merge persisted or cloud products with Kolhapur enrichment metadata (dietaryType,
 * searchAliases, attributeBadges, rating, and specific studio artwork) without
 * overriding Admin price, stock, or active/archived overrides.
 */
export function mergeProductsWithSeed(
  incomingProducts: Product[],
  seedProducts: Product[]
): Product[] {
  if (incomingProducts.length === 0) return seedProducts;
  const seedMap = new Map(seedProducts.map((p) => [p.id, p]));
  const merged = incomingProducts.map((rawProd) => {
    const brand =
      rawProd.brand === 'Taaza Harvest' ? 'Dhanlaxmi Harvest' : rawProd.brand;
    const seed = seedMap.get(rawProd.id);
    if (!seed) return { ...rawProd, brand };
    const shouldUpgradeImage =
      !rawProd.imageUrl ||
      (LEGACY_SHARED_IMAGES.has(rawProd.imageUrl) && seed.imageUrl !== rawProd.imageUrl);
    return {
      ...seed,
      ...rawProd,
      brand,
      imageUrl: shouldUpgradeImage ? seed.imageUrl : rawProd.imageUrl,
      dietaryType: rawProd.dietaryType ?? seed.dietaryType,
      rating: rawProd.rating ?? seed.rating,
      reviewCount: rawProd.reviewCount ?? seed.reviewCount,
      attributeBadges:
        rawProd.attributeBadges && rawProd.attributeBadges.length > 0
          ? rawProd.attributeBadges
          : seed.attributeBadges,
      isLowestPrice30d: rawProd.isLowestPrice30d ?? seed.isLowestPrice30d,
      searchAliases:
        rawProd.searchAliases && rawProd.searchAliases.length > 0
          ? rawProd.searchAliases
          : seed.searchAliases,
      subcategory: rawProd.subcategory || seed.subcategory,
    };
  });
  const presentIds = new Set(merged.map((p) => p.id));
  return [...merged, ...seedProducts.filter((s) => !presentIds.has(s.id))];
}
