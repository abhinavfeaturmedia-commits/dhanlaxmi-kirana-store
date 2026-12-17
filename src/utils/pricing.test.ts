import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCartTotals,
  calculateDiscountPercent,
  canTransitionOrderStatus,
  findBestEligibleCoupon,
  generateUpiUri,
  hasRolePermission,
  makeCategorySlug,
  matchesProductSearch,
  normalizeProductPricingAndStock,
  parseProductsCsv,
  validateIndianPhone,
  validateIndianPincode,
} from './pricing';
import {
  SEED_COUPONS,
  SEED_DELIVERY_ZONES,
  SEED_PRODUCTS,
  SEED_STORE_SETTINGS,
} from '../data/seedCatalog';

test('calculates discount percentage accurately', () => {
  assert.equal(calculateDiscountPercent(100, 80), 20);
  assert.equal(calculateDiscountPercent(60, 60), 0);
  assert.equal(calculateDiscountPercent(0, 50), 0);
});

test('calculates cart totals, coupon discounts, and free delivery threshold', () => {
  const atta = SEED_PRODUCTS.find((p) => p.id === 'prod-atta-5kg')!;
  const milk = SEED_PRODUCTS.find((p) => p.id === 'prod-milk-1l')!;

  const result = calculateCartTotals({
    cartItems: [
      { productId: atta.id, variantId: atta.variants[0].id, variantLabel: atta.variants[0].label, quantity: 1 },
      { productId: milk.id, variantId: milk.variants[0].id, variantLabel: milk.variants[0].label, quantity: 2 },
    ],
    products: SEED_PRODUCTS,
    coupons: SEED_COUPONS,
    storeSettings: SEED_STORE_SETTINGS,
    deliveryZones: SEED_DELIVERY_ZONES,
    pincode: '416012',
    couponCode: 'DHAN10',
  });

  assert.equal(result.itemCount, 3);
  assert.equal(result.stockErrors.length, 0);
  assert.ok(result.subtotal > 0);
  assert.ok(result.couponDiscount > 0);
  assert.equal(result.appliedCoupon?.code, 'DHAN10');
  assert.equal(result.grandTotal, Math.round((result.subtotal - result.couponDiscount + result.deliveryFee) * 100) / 100);
});

test('flags stock errors when requested quantity exceeds available inventory', () => {
  const paneer = SEED_PRODUCTS.find((p) => p.id === 'prod-paneer-200g')!;
  const result = calculateCartTotals({
    cartItems: [
      {
        productId: paneer.id,
        variantId: paneer.variants[0].id,
        variantLabel: paneer.variants[0].label,
        quantity: paneer.stockQty + 25,
      },
    ],
    products: SEED_PRODUCTS,
    coupons: SEED_COUPONS,
    storeSettings: SEED_STORE_SETTINGS,
    deliveryZones: SEED_DELIVERY_ZONES,
  });

  assert.equal(result.stockErrors.length, 1);
  assert.match(result.stockErrors[0], /left in stock/i);
});

test('enforces terminal order state locking except for owner override', () => {
  assert.equal(canTransitionOrderStatus('Order Placed', 'Order Accepted', false), true);
  assert.equal(canTransitionOrderStatus('Packed', 'Order Placed', false), false);
  assert.equal(canTransitionOrderStatus('Delivered', 'Processing', false), false);
  assert.equal(canTransitionOrderStatus('Delivered', 'Processing', true), true);
  assert.equal(canTransitionOrderStatus('Cancelled', 'Order Accepted', false), false);
});

test('enforces RBAC role permissions accurately', () => {
  assert.equal(hasRolePermission('owner', 'staff'), true);
  assert.equal(hasRolePermission('manager', 'staff'), false);
  assert.equal(hasRolePermission('manager', 'settings'), true);
  assert.equal(hasRolePermission('inventory_manager', 'inventory'), true);
  assert.equal(hasRolePermission('inventory_manager', 'orders'), false);
  assert.equal(hasRolePermission('order_manager', 'orders'), true);
  assert.equal(hasRolePermission('order_manager', 'products'), false);
});

test('generates valid UPI payment deep-link URI', () => {
  const uri = generateUpiUri({
    upiId: '9665335269@ybl',
    payeeName: 'KARANDE AVDHUT DHANAJI',
    amount: 249.5,
    transactionRef: 'DK-1001',
  });
  assert.ok(uri.startsWith('upi://pay?'));
  assert.match(uri, /pa=9665335269%40ybl/);
  assert.match(uri, /am=249\.50/);
  assert.match(uri, /cu=INR/);
});

test('parses bulk product CSV and catches invalid pricing rows', () => {
  const csv = [
    'name,brand,categoryId,sku,unit,mrp,purchasePrice,sellingPrice,stockQty',
    'Organic Jaggery Powder,24 Mantra,cat-staples,SKU-JAG-500,500g,120,85,105,30',
    'Invalid Item,Test,cat-staples,SKU-BAD,1kg,50,40,80,10',
  ].join('\n');

  const parsed = parseProductsCsv(csv);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].name, 'Organic Jaggery Powder');
  assert.equal(parsed.errors.length, 1);
});

test('validates Indian phone numbers and 6-digit PIN codes', () => {
  assert.equal(validateIndianPhone('9665335269'), true);
  assert.equal(validateIndianPhone('12345'), false);
  assert.equal(validateIndianPincode('416012'), true);
  assert.equal(validateIndianPincode('000123'), false);
});

test('selects best eligible auto-apply coupon and matches Marathi search aliases', () => {
  const atta = SEED_PRODUCTS.find((p) => p.id === 'prod-atta-5kg')!;
  const cartItems = [
    { productId: atta.id, variantId: atta.variants[0].id, variantLabel: atta.variants[0].label, quantity: 2 },
  ];
  const calc = calculateCartTotals({
    cartItems,
    products: SEED_PRODUCTS,
    coupons: SEED_COUPONS,
    storeSettings: SEED_STORE_SETTINGS,
    deliveryZones: SEED_DELIVERY_ZONES,
  });
  const best = findBestEligibleCoupon(calc.items, calc.subtotal, SEED_COUPONS);
  assert.ok(best);
  assert.equal(best?.coupon.code, 'DHAN10');

  const onions = SEED_PRODUCTS.find((p) => p.id === 'prod-onion-1kg')!;
  assert.equal(matchesProductSearch(onions, 'kanda', 'Fruits and Vegetables'), true);
  assert.equal(matchesProductSearch(onions, 'chocolate', 'Fruits and Vegetables'), false);
});

test('isolates fresh guests from Admin seeded orders and merges cloud catalog with Kolhapur metadata', async () => {
  const { getCustomerVisibleOrders, mergeProductsWithSeed } = await import('./pricing');
  const { SEED_ORDERS } = await import('../data/seedCatalog');
  assert.equal(getCustomerVisibleOrders(SEED_ORDERS, SEED_ORDERS, null, null).length, 0);

  const guestPlaced = { ...SEED_ORDERS[0], id: 'ord-guest-local-1', userId: 'guest', customerPhone: '9876543210' };
  const visibleToGuest = getCustomerVisibleOrders([guestPlaced, ...SEED_ORDERS], SEED_ORDERS, null, null);
  assert.equal(visibleToGuest.length, 1);
  assert.equal(visibleToGuest[0].id, 'ord-guest-local-1');

  const cloudLegacyProd = {
    ...SEED_PRODUCTS[0],
    sellingPrice: 31,
    searchAliases: undefined,
    attributeBadges: undefined,
  };
  const merged = mergeProductsWithSeed([cloudLegacyProd], SEED_PRODUCTS);
  assert.equal(merged[0].sellingPrice, 31);
  assert.ok((merged[0].searchAliases?.length || 0) > 0);
  assert.equal(merged.length, SEED_PRODUCTS.length);
});

test('supports quoted RFC-4180 CSV fields, Marathi-safe slugs, and variant stock/price normalization', () => {
  const csvWithQuotes = `name,brand,categoryId,sku,unit,mrp,sellingPrice,stockQty\n"Kolhapur Tomato, Vine","Sahyadri, Farm",cat-fruits-veg,DK-Q-1,500g,45,38,15\nDup Name,Brand,cat-fruits-veg,DK-Q-1,1kg,80,70,5`;
  const parsed = parseProductsCsv(csvWithQuotes);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].name, 'Kolhapur Tomato, Vine');
  assert.equal(parsed.errors.length, 1); // duplicate SKU rejected

  assert.equal(makeCategorySlug('ताज्या भाज्या', '', 'cat-veg-marathi'), 'cat-veg-marathi');
  assert.equal(makeCategorySlug('Dairy & Bakery!'), 'dairy-bakery');

  const base = SEED_PRODUCTS[0];
  const synced = normalizeProductPricingAndStock({
    ...base,
    variants: [
      { id: 'v1', label: '500g', mrp: 50, sellingPrice: 40, stockQty: 4 },
      { id: 'v2', label: '1kg', mrp: 95, sellingPrice: 78, stockQty: 6 },
    ],
  });
  assert.equal(synced.stockQty, 6);
  assert.equal(synced.sellingPrice, 40);
  assert.equal(synced.unit, '500g');
});
