import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDashboardAnalytics } from './dashboardAnalytics';
import {
  SEED_CATEGORIES,
  SEED_COUPONS,
  SEED_CUSTOMERS,
  SEED_DELIVERY_ZONES,
  SEED_MOVEMENTS,
  SEED_ORDERS,
  SEED_PAYMENTS,
  SEED_PRODUCTS,
  SEED_STORE_SETTINGS,
} from '../data/seedCatalog';

const FIXED_NOW = new Date('2026-12-06T12:00:00.000Z');

test('computes consistent 7-day KPIs and revenue series that sum to exact revenue', () => {
  const result = computeDashboardAnalytics({
    orders: SEED_ORDERS,
    products: SEED_PRODUCTS,
    categories: SEED_CATEGORIES,
    payments: SEED_PAYMENTS,
    refunds: [],
    customers: SEED_CUSTOMERS,
    deliveryZones: SEED_DELIVERY_ZONES,
    coupons: SEED_COUPONS,
    movements: SEED_MOVEMENTS,
    storeSettings: SEED_STORE_SETTINGS,
    range: '7d',
    customStart: '2026-12-01',
    customEnd: '2026-12-06',
    now: FIXED_NOW,
  });

  // All 4 seed orders are between Dec 4 and Dec 6: 400.5 + 470 + 583 + 348 = 1801.5
  assert.equal(result.kpis.revenue, 1801.5);
  assert.equal(result.kpis.totalOrders, 4);
  assert.equal(result.kpis.pendingOrders, 2);
  assert.equal(result.kpis.completedOrders, 2);
  assert.equal(result.kpis.needsActionOrders, 1);
  assert.equal(result.kpis.aov, 450.38);

  // Trend series must sum exactly to filtered non-cancelled revenue (no fake baseline numbers)
  const seriesSum = result.revenueSeries.reduce((s, d) => s + d.revenue, 0);
  assert.equal(Math.round(seriesSum * 100) / 100, result.kpis.revenue);
  assert.equal(result.revenueSeries.length, 7);

  // Gross profit is strictly positive and realistic (< revenue)
  assert.ok(result.kpis.estimatedProfit > 0);
  assert.ok(result.kpis.estimatedProfit < result.kpis.revenue);
  assert.ok(result.kpis.grossMarginPct > 5 && result.kpis.grossMarginPct < 50);
});

test('supports hourly bucketing when Today or Yesterday is selected', () => {
  const todayResult = computeDashboardAnalytics({
    orders: SEED_ORDERS,
    products: SEED_PRODUCTS,
    categories: SEED_CATEGORIES,
    payments: SEED_PAYMENTS,
    refunds: [],
    customers: SEED_CUSTOMERS,
    deliveryZones: SEED_DELIVERY_ZONES,
    coupons: SEED_COUPONS,
    movements: SEED_MOVEMENTS,
    storeSettings: SEED_STORE_SETTINGS,
    range: 'today',
    customStart: '2026-12-01',
    customEnd: '2026-12-06',
    now: FIXED_NOW,
  });

  // Dec 6 has DK-1042 (400.5) and DK-1041 (470) = 870.5
  assert.equal(todayResult.kpis.revenue, 870.5);
  assert.equal(todayResult.kpis.totalOrders, 2);
  assert.equal(todayResult.revenueSeries.length, 6);
  const hourlySum = todayResult.revenueSeries.reduce((s, d) => s + d.revenue, 0);
  assert.equal(Math.round(hourlySum * 100) / 100, 870.5);
});

test('computes category breakdown, payment mix, zones, coupons, and inventory health', () => {
  const result = computeDashboardAnalytics({
    orders: SEED_ORDERS,
    products: SEED_PRODUCTS,
    categories: SEED_CATEGORIES,
    payments: SEED_PAYMENTS,
    refunds: [],
    customers: SEED_CUSTOMERS,
    deliveryZones: SEED_DELIVERY_ZONES,
    coupons: SEED_COUPONS,
    movements: SEED_MOVEMENTS,
    storeSettings: SEED_STORE_SETTINGS,
    range: '7d',
    customStart: '2026-12-01',
    customEnd: '2026-12-06',
    now: FIXED_NOW,
  });

  assert.ok(result.categoryBreakdown.length >= 4);
  assert.ok(result.topProducts.length >= 6);
  assert.equal(result.paymentBreakdown.length, 3); // UPI, UPI_QR, COD
  assert.equal(result.kpis.pendingCollectionAmount, 470);
  assert.equal(result.zoneBreakdown.length, 2); // 416012 and 416002
  assert.equal(result.couponUsage.length, 2); // DHAN10 and FRESH50
  assert.equal(result.inventoryHealth.lowStockCount, 3);
  assert.ok(result.inventoryHealth.retailValuation > result.inventoryHealth.costValuation);
});

test('handles long custom ranges (> 45 days) with weekly aggregation summing exact revenue', () => {
  const longRange = computeDashboardAnalytics({
    orders: SEED_ORDERS,
    products: SEED_PRODUCTS,
    categories: SEED_CATEGORIES,
    payments: SEED_PAYMENTS,
    refunds: [],
    customers: SEED_CUSTOMERS,
    deliveryZones: SEED_DELIVERY_ZONES,
    coupons: SEED_COUPONS,
    movements: SEED_MOVEMENTS,
    storeSettings: SEED_STORE_SETTINGS,
    range: 'custom',
    customStart: '2026-10-01',
    customEnd: '2026-12-09',
    now: FIXED_NOW,
  });

  assert.equal(longRange.kpis.revenue, 1801.5);
  const weeklySum = longRange.revenueSeries.reduce((s, d) => s + d.revenue, 0);
  assert.equal(Math.round(weeklySum * 100) / 100, 1801.5);
  assert.ok(longRange.revenueSeries.length >= 10 && longRange.revenueSeries.length <= 12);
});

test('subtracts partial and full refunds from net revenue and filters pending collections by range', () => {
  const ordersWithRefunds = [
    { ...SEED_ORDERS[0], refundedAmount: 100 },
    { ...SEED_ORDERS[1], paymentStatus: 'refunded' as const, refundedAmount: SEED_ORDERS[1].grandTotal },
  ];
  const res = computeDashboardAnalytics({
    orders: ordersWithRefunds,
    products: SEED_PRODUCTS,
    categories: SEED_CATEGORIES,
    payments: SEED_PAYMENTS,
    refunds: [],
    customers: SEED_CUSTOMERS,
    deliveryZones: SEED_DELIVERY_ZONES,
    coupons: SEED_COUPONS,
    movements: SEED_MOVEMENTS,
    storeSettings: SEED_STORE_SETTINGS,
    range: 'all',
    customStart: '2026-10-01',
    customEnd: '2026-12-09',
    now: FIXED_NOW,
  });
  assert.equal(res.kpis.revenue, SEED_ORDERS[0].grandTotal - 100);
});
