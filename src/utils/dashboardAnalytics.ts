import type {
  Category,
  Coupon,
  CustomerRecord,
  DeliveryZone,
  InventoryMovement,
  Order,
  OrderStatus,
  PaymentRecord,
  Product,
  RefundRecord,
  StoreSettings,
} from '../types/commerce';
import { roundMoney } from './pricing';

export type DashboardDateRange = 'today' | 'yesterday' | '7d' | '30d' | 'all' | 'custom';

export interface DashboardAnalyticsInput {
  orders: Order[];
  products: Product[];
  categories: Category[];
  payments: PaymentRecord[];
  refunds: RefundRecord[];
  customers: CustomerRecord[];
  deliveryZones: DeliveryZone[];
  coupons: Coupon[];
  movements: InventoryMovement[];
  storeSettings: StoreSettings;
  range: DashboardDateRange;
  customStart: string;
  customEnd: string;
  now?: Date;
}

export interface DashboardKpis {
  revenue: number;
  previousRevenue: number;
  revenueDeltaPct: number | null;
  estimatedProfit: number;
  grossMarginPct: number;
  totalOrders: number;
  activeOrdersCount: number;
  pendingOrders: number;
  needsActionOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  fulfillmentRatePct: number;
  aov: number;
  avgItemsPerOrder: number;
  totalUnitsSold: number;
  avgDeliveryMins: number;
  pendingCollectionAmount: number;
  unreconciledCount: number;
  couponDiscountTotal: number;
  couponOrdersCount: number;
  refundedTotal: number;
  totalCustomers: number;
  repeatCustomersCount: number;
}

export interface RevenueTrendPoint {
  key: string;
  label: string;
  shortLabel: string;
  revenue: number;
  profit: number;
  orders: number;
}

export interface OrderPipelineStage {
  id: 'placed' | 'preparing' | 'transit' | 'delivered' | 'cancelled';
  label: string;
  shortLabel: string;
  count: number;
  amount: number;
  sharePct: number;
  urgent?: boolean;
  tone: 'orange' | 'amber' | 'blue' | 'green' | 'neutral';
}

export interface CategorySalesMetric {
  categoryId: string;
  name: string;
  revenue: number;
  profit: number;
  units: number;
  sharePct: number;
  color: string;
}

export interface TopProductMetric {
  productId: string;
  name: string;
  brand: string;
  categoryName: string;
  revenue: number;
  profit: number;
  units: number;
  currentStock: number;
  minStockThreshold: number;
}

export interface PaymentMixMetric {
  method: 'UPI' | 'UPI_QR' | 'COD';
  label: string;
  count: number;
  amount: number;
  settledAmount: number;
  pendingAmount: number;
  sharePct: number;
  color: string;
}

export interface ZoneDemandMetric {
  pincode: string;
  areaName: string;
  orders: number;
  revenue: number;
  estimatedMins: number;
  sharePct: number;
}

export interface CouponUsageMetric {
  code: string;
  title: string;
  uses: number;
  discountGiven: number;
  revenueDriven: number;
}

export interface InventoryHealthSummary {
  totalActiveSkus: number;
  healthyCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  totalUnits: number;
  costValuation: number;
  retailValuation: number;
  potentialProfit: number;
  lowStockItems: Product[];
}

export interface DashboardAnalyticsResult {
  windowLabel: string;
  filteredOrders: Order[];
  filteredPayments: PaymentRecord[];
  kpis: DashboardKpis;
  revenueSeries: RevenueTrendPoint[];
  orderPipeline: OrderPipelineStage[];
  categoryBreakdown: CategorySalesMetric[];
  topProducts: TopProductMetric[];
  paymentBreakdown: PaymentMixMetric[];
  zoneBreakdown: ZoneDemandMetric[];
  couponUsage: CouponUsageMetric[];
  inventoryHealth: InventoryHealthSummary;
  topCustomers: CustomerRecord[];
  recentMovements: InventoryMovement[];
}

const CATEGORY_COLORS = [
  '#0C831F',
  '#2563EB',
  '#D97706',
  '#0891B2',
  '#7C3AED',
  '#16A34A',
  '#DB2777',
  '#64748B',
];

const DAY_MS = 86_400_000;

function toLocalDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseRangeBounds(
  range: DashboardDateRange,
  customStart: string,
  customEnd: string,
  orders: Order[],
  now: Date
): { startMs: number; endMs: number; prevStartMs: number; prevEndMs: number; label: string } {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const endOfToday = startOfToday + DAY_MS - 1;

  if (range === 'today') {
    return {
      startMs: startOfToday,
      endMs: endOfToday,
      prevStartMs: startOfToday - DAY_MS,
      prevEndMs: startOfToday - 1,
      label: 'Today',
    };
  }

  if (range === 'yesterday') {
    const start = startOfToday - DAY_MS;
    const end = startOfToday - 1;
    return {
      startMs: start,
      endMs: end,
      prevStartMs: start - DAY_MS,
      prevEndMs: start - 1,
      label: 'Yesterday',
    };
  }

  if (range === '7d') {
    const start = startOfToday - DAY_MS * 6;
    const span = endOfToday - start;
    return {
      startMs: start,
      endMs: endOfToday,
      prevStartMs: start - span - 1,
      prevEndMs: start - 1,
      label: 'Last 7 Days',
    };
  }

  if (range === '30d') {
    const start = startOfToday - DAY_MS * 29;
    const span = endOfToday - start;
    return {
      startMs: start,
      endMs: endOfToday,
      prevStartMs: start - span - 1,
      prevEndMs: start - 1,
      label: 'Last 30 Days',
    };
  }

  if (range === 'all') {
    const timestamps = orders
      .map((o) => new Date(o.createdAt).getTime())
      .filter((t) => !Number.isNaN(t));
    const minTs = timestamps.length > 0 ? Math.min(...timestamps) : startOfToday - DAY_MS * 6;
    const minDate = new Date(minTs);
    const start = new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate()).getTime();
    const maxTs = timestamps.length > 0 ? Math.max(...timestamps, endOfToday) : endOfToday;
    return {
      startMs: start,
      endMs: maxTs,
      prevStartMs: start - DAY_MS,
      prevEndMs: start - 1,
      label: 'All Time',
    };
  }

  // Custom range
  const parsedStart = new Date(`${customStart}T00:00:00`).getTime();
  const parsedEnd = new Date(`${customEnd}T23:59:59.999`).getTime();
  const startMs = Number.isNaN(parsedStart) ? startOfToday - DAY_MS * 6 : parsedStart;
  const endMs = Number.isNaN(parsedEnd) ? endOfToday : Math.max(startMs + DAY_MS - 1, parsedEnd);
  const span = endMs - startMs;
  return {
    startMs,
    endMs,
    prevStartMs: startMs - span - 1,
    prevEndMs: startMs - 1,
    label: `${customStart} to ${customEnd}`,
  };
}

function getOrderNetRevenue(order: Order): number {
  if (order.status === 'Cancelled' || order.paymentStatus === 'refunded') return 0;
  const refunded = Math.max(0, Number(order.refundedAmount) || 0);
  const storeTotal = Math.max(0, order.grandTotal - (Number(order.riderTip) || 0));
  return roundMoney(Math.max(0, storeTotal - refunded));
}

function estimateOrderProfit(order: Order, productMap: Map<string, Product>): number {
  const netRev = getOrderNetRevenue(order);
  const storeTotal = Math.max(0, order.grandTotal - (Number(order.riderTip) || 0));
  if (netRev <= 0 || storeTotal <= 0) return 0;
  let cogs = 0;
  for (const item of order.itemsSnapshot) {
    const prod = productMap.get(item.productId);
    const estimatedUnitCost =
      typeof item.unitCost === 'number' && Number.isFinite(item.unitCost)
        ? item.unitCost
        : prod && prod.sellingPrice > 0
          ? (item.unitPrice / prod.sellingPrice) * prod.purchasePrice
          : item.unitPrice * 0.78;
    cogs += estimatedUnitCost * item.quantity;
  }
  const netRatio = Math.min(1, netRev / storeTotal);
  const merchandiseRevenue = Math.max(0, (order.subtotal - order.discountTotal) * netRatio);
  return roundMoney(Math.max(0, merchandiseRevenue - cogs * netRatio));
}

function buildTrendSeries(
  range: DashboardDateRange,
  startMs: number,
  endMs: number,
  activeOrders: Order[],
  productMap: Map<string, Product>
): RevenueTrendPoint[] {
  // Hourly 3-hour slot breakdown when looking at a single day (Today or Yesterday)
  if (range === 'today' || range === 'yesterday') {
    const slots = [
      { startHr: 0, endHr: 8, label: '12–9 AM', shortLabel: '12–9a' },
      { startHr: 9, endHr: 11, label: '9–12 PM', shortLabel: '9–12p' },
      { startHr: 12, endHr: 14, label: '12–3 PM', shortLabel: '12–3p' },
      { startHr: 15, endHr: 17, label: '3–6 PM', shortLabel: '3–6p' },
      { startHr: 18, endHr: 20, label: '6–9 PM', shortLabel: '6–9p' },
      { startHr: 21, endHr: 23, label: '9 PM+', shortLabel: '9p+' },
    ];
    const buckets: RevenueTrendPoint[] = slots.map((s) => ({
      key: `hr-${s.startHr}`,
      label: s.label,
      shortLabel: s.shortLabel,
      revenue: 0,
      profit: 0,
      orders: 0,
    }));

    for (const o of activeOrders) {
      const hr = new Date(o.createdAt).getHours();
      const idx = slots.findIndex((s) => hr >= s.startHr && hr <= s.endHr);
      const target = buckets[idx >= 0 ? idx : 0];
      target.revenue = roundMoney(target.revenue + getOrderNetRevenue(o));
      target.profit = roundMoney(target.profit + estimateOrderProfit(o, productMap));
      target.orders += 1;
    }
    return buckets;
  }

  // Daily or weekly continuous series across local calendar days
  const cursor = new Date(startMs);
  cursor.setHours(0, 0, 0, 0);
  const endDay = new Date(endMs);
  endDay.setHours(0, 0, 0, 0);
  const rawDays = Math.max(1, Math.round((endDay.getTime() - cursor.getTime()) / DAY_MS) + 1);

  if (rawDays > 45) {
    // Group into weekly buckets so long custom/all ranges remain clean on mobile and sum 100% of revenue
    const byWeek = new Map<string, RevenueTrendPoint>();
    const weekStartFor = (dt: Date) => {
      const day = dt.getDay();
      const diff = day === 0 ? -6 : 1 - day; // Monday start
      return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + diff);
    };
    let wk = weekStartFor(cursor);
    while (wk.getTime() <= endDay.getTime()) {
      const key = toLocalDayKey(wk);
      const label = wk.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
      byWeek.set(key, {
        key,
        label: `Wk ${label}`,
        shortLabel: label,
        revenue: 0,
        profit: 0,
        orders: 0,
      });
      wk = new Date(wk.getFullYear(), wk.getMonth(), wk.getDate() + 7);
    }
    for (const o of activeOrders) {
      const dt = new Date(o.createdAt);
      if (Number.isNaN(dt.getTime())) continue;
      const key = toLocalDayKey(weekStartFor(dt));
      const bucket = byWeek.get(key);
      if (bucket) {
        bucket.revenue = roundMoney(bucket.revenue + getOrderNetRevenue(o));
        bucket.profit = roundMoney(bucket.profit + estimateOrderProfit(o, productMap));
        bucket.orders += 1;
      }
    }
    return Array.from(byWeek.values());
  }

  const byDay = new Map<string, RevenueTrendPoint>();

  for (let i = 0; i < rawDays; i++) {
    const d = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + i);
    const key = toLocalDayKey(d);
    const label = d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
    const shortLabel = rawDays > 14 ? String(d.getDate()) : label;
    byDay.set(key, {
      key,
      label,
      shortLabel,
      revenue: 0,
      profit: 0,
      orders: 0,
    });
  }

  for (const o of activeOrders) {
    const dt = new Date(o.createdAt);
    if (Number.isNaN(dt.getTime())) continue;
    const key = toLocalDayKey(dt);
    const bucket = byDay.get(key);
    if (bucket) {
      bucket.revenue = roundMoney(bucket.revenue + getOrderNetRevenue(o));
      bucket.profit = roundMoney(bucket.profit + estimateOrderProfit(o, productMap));
      bucket.orders += 1;
    }
  }

  return Array.from(byDay.values());
}

export function computeDashboardAnalytics(input: DashboardAnalyticsInput): DashboardAnalyticsResult {
  const now = input.now || new Date();
  const productMap = new Map(input.products.map((p) => [p.id, p]));
  const categoryMap = new Map(input.categories.map((c) => [c.id, c]));
  const couponMap = new Map(input.coupons.map((c) => [c.code.toUpperCase(), c]));
  const zoneMap = new Map(input.deliveryZones.map((z) => [z.pincode, z]));

  const bounds = parseRangeBounds(
    input.range,
    input.customStart,
    input.customEnd,
    input.orders,
    now
  );

  const inRange = (iso: string, minMs: number, maxMs: number): boolean => {
    const ts = new Date(iso).getTime();
    if (Number.isNaN(ts)) return false;
    return ts >= minMs && ts <= maxMs;
  };

  const filteredOrders = input.orders.filter((o) =>
    inRange(o.createdAt, bounds.startMs, bounds.endMs)
  );
  const previousOrders = input.orders.filter((o) =>
    inRange(o.createdAt, bounds.prevStartMs, bounds.prevEndMs)
  );
  const filteredPayments = input.payments.filter((p) =>
    inRange(p.createdAt, bounds.startMs, bounds.endMs)
  );
  const filteredRefunds = input.refunds.filter((r) =>
    inRange(r.createdAt, bounds.startMs, bounds.endMs)
  );

  const activeOrders = filteredOrders.filter(
    (o) => o.status !== 'Cancelled' && getOrderNetRevenue(o) > 0
  );
  const prevActiveOrders = previousOrders.filter(
    (o) => o.status !== 'Cancelled' && getOrderNetRevenue(o) > 0
  );

  const revenue = roundMoney(activeOrders.reduce((sum, o) => sum + getOrderNetRevenue(o), 0));
  const previousRevenue = roundMoney(
    prevActiveOrders.reduce((sum, o) => sum + getOrderNetRevenue(o), 0)
  );
  const revenueDeltaPct =
    previousRevenue > 0
      ? roundMoney(((revenue - previousRevenue) / previousRevenue) * 100)
      : null;

  const estimatedProfit = roundMoney(
    activeOrders.reduce((sum, o) => sum + estimateOrderProfit(o, productMap), 0)
  );
  const merchandiseTotal = roundMoney(
    activeOrders.reduce((sum, o) => {
      const ratio = o.grandTotal > 0 ? Math.min(1, getOrderNetRevenue(o) / o.grandTotal) : 1;
      return sum + Math.max(0, (o.subtotal - o.discountTotal) * ratio);
    }, 0)
  );
  const grossMarginPct =
    merchandiseTotal > 0 ? roundMoney((estimatedProfit / merchandiseTotal) * 100) : 0;

  const pendingOrders = filteredOrders.filter(
    (o) => !['Delivered', 'Cancelled'].includes(o.status)
  ).length;
  const needsActionOrders = filteredOrders.filter((o) => o.status === 'Order Placed').length;
  const completedOrders = filteredOrders.filter((o) => o.status === 'Delivered').length;
  const cancelledOrders = filteredOrders.filter((o) => o.status === 'Cancelled').length;
  const fulfillmentRatePct =
    filteredOrders.length > 0 ? Math.round((completedOrders / filteredOrders.length) * 100) : 0;

  const aov = activeOrders.length > 0 ? roundMoney(revenue / activeOrders.length) : 0;
  const totalUnitsSold = activeOrders.reduce(
    (sum, o) => sum + o.itemsSnapshot.reduce((acc, it) => acc + it.quantity, 0),
    0
  );
  const avgItemsPerOrder =
    activeOrders.length > 0 ? roundMoney(totalUnitsSold / activeOrders.length) : 0;

  // Measure honest dispatch-to-delivered duration when dispatched, falling back to Order Placed for immediate orders
  const deliveryDurationsMins: number[] = [];
  for (const o of filteredOrders) {
    if (o.status !== 'Delivered') continue;
    const deliveredEntry = o.statusHistory.find((h) => h.status === 'Delivered');
    const dispatchOrStartEntry =
      o.statusHistory.find((h) => h.status === 'Out for Delivery') ||
      o.statusHistory.find((h) => h.status === 'Order Placed');
    if (dispatchOrStartEntry && deliveredEntry) {
      const mins = Math.round(
        (new Date(deliveredEntry.timestamp).getTime() -
          new Date(dispatchOrStartEntry.timestamp).getTime()) /
          60_000
      );
      if (mins > 0 && mins <= 360) {
        deliveryDurationsMins.push(mins);
      }
    }
  }
  const avgDeliveryMins =
    deliveryDurationsMins.length > 0
      ? Math.round(
          deliveryDurationsMins.reduce((s, m) => s + m, 0) / deliveryDurationsMins.length
        )
      : input.storeSettings.estimatedDeliveryMins;

  const pendingCollectionPayments = filteredPayments.filter(
    (p) => p.status === 'pending' || (!p.reconciled && p.status !== 'refunded' && p.status !== 'failed')
  );
  const pendingCollectionAmount = roundMoney(
    pendingCollectionPayments.reduce((s, p) => s + p.amount, 0)
  );
  const unreconciledCount = pendingCollectionPayments.length;

  const couponOrders = activeOrders.filter((o) => o.discountTotal > 0);
  const couponDiscountTotal = roundMoney(
    couponOrders.reduce((s, o) => s + o.discountTotal, 0)
  );
  const refundedTotal = roundMoney(filteredRefunds.reduce((s, r) => s + r.amount, 0));

  const repeatCustomersCount = input.customers.filter((c) => c.totalOrders > 1).length;

  const revenueSeries = buildTrendSeries(
    input.range,
    bounds.startMs,
    bounds.endMs,
    activeOrders,
    productMap
  );

  // Order pipeline stages
  const pipelineDefs: Array<{
    id: OrderPipelineStage['id'];
    label: string;
    shortLabel: string;
    statuses: OrderStatus[];
    tone: OrderPipelineStage['tone'];
    urgent?: boolean;
  }> = [
    {
      id: 'placed',
      label: 'New Placed (Accept)',
      shortLabel: 'Placed',
      statuses: ['Order Placed'],
      tone: 'orange',
      urgent: true,
    },
    {
      id: 'preparing',
      label: 'Accepted & Packing',
      shortLabel: 'Packing',
      statuses: ['Order Accepted', 'Processing', 'Packed', 'Ready for Delivery'],
      tone: 'amber',
    },
    {
      id: 'transit',
      label: 'Out for Delivery',
      shortLabel: 'In Transit',
      statuses: ['Out for Delivery'],
      tone: 'blue',
    },
    {
      id: 'delivered',
      label: 'Delivered',
      shortLabel: 'Delivered',
      statuses: ['Delivered'],
      tone: 'green',
    },
    {
      id: 'cancelled',
      label: 'Cancelled',
      shortLabel: 'Cancelled',
      statuses: ['Cancelled'],
      tone: 'neutral',
    },
  ];

  const orderPipeline: OrderPipelineStage[] = pipelineDefs.map((def) => {
    const matched = filteredOrders.filter((o) => def.statuses.includes(o.status));
    const count = matched.length;
    const amount = roundMoney(matched.reduce((s, o) => s + o.grandTotal, 0));
    const sharePct =
      filteredOrders.length > 0 ? Math.round((count / filteredOrders.length) * 100) : 0;
    return {
      id: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      count,
      amount,
      sharePct,
      tone: def.tone,
      urgent: def.urgent && count > 0,
    };
  });

  // Category breakdown + Top products
  const catAccum = new Map<
    string,
    { categoryId: string; name: string; revenue: number; profit: number; units: number }
  >();
  const prodAccum = new Map<string, TopProductMetric>();

  for (const o of activeOrders) {
    const orderDiscountRatio = o.subtotal > 0 ? Math.max(0, o.subtotal - o.discountTotal) / o.subtotal : 1;
    for (const item of o.itemsSnapshot) {
      const prod = productMap.get(item.productId);
      const catId = prod?.categoryId || 'uncategorized';
      const catName = categoryMap.get(catId)?.name || 'General Groceries';
      const netLineRev = roundMoney(item.lineTotal * orderDiscountRatio);
      const unitCost =
        typeof item.unitCost === 'number' && Number.isFinite(item.unitCost)
          ? item.unitCost
          : prod && prod.sellingPrice > 0
            ? (item.unitPrice / prod.sellingPrice) * prod.purchasePrice
            : item.unitPrice * 0.78;
      const lineProfit = roundMoney(Math.max(0, netLineRev - unitCost * item.quantity));

      const existingCat = catAccum.get(catId) || {
        categoryId: catId,
        name: catName,
        revenue: 0,
        profit: 0,
        units: 0,
      };
      existingCat.revenue = roundMoney(existingCat.revenue + item.lineTotal);
      existingCat.profit = roundMoney(existingCat.profit + lineProfit);
      existingCat.units += item.quantity;
      catAccum.set(catId, existingCat);

      const existingProd = prodAccum.get(item.productId) || {
        productId: item.productId,
        name: item.productName,
        brand: item.brand,
        categoryName: catName,
        revenue: 0,
        profit: 0,
        units: 0,
        currentStock: prod?.stockQty ?? 0,
        minStockThreshold: prod?.minStockThreshold ?? 8,
      };
      existingProd.revenue = roundMoney(existingProd.revenue + item.lineTotal);
      existingProd.profit = roundMoney(existingProd.profit + lineProfit);
      existingProd.units += item.quantity;
      prodAccum.set(item.productId, existingProd);
    }
  }

  const totalCatRev = Array.from(catAccum.values()).reduce((s, c) => s + c.revenue, 0);
  const categoryBreakdown: CategorySalesMetric[] = Array.from(catAccum.values())
    .sort((a, b) => b.revenue - a.revenue)
    .map((c, idx) => ({
      ...c,
      sharePct: totalCatRev > 0 ? Math.round((c.revenue / totalCatRev) * 100) : 0,
      color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
    }));

  const topProducts = Array.from(prodAccum.values()).sort((a, b) => b.revenue - a.revenue);

  // Payment breakdown
  const methodMeta: Record<
    'UPI' | 'UPI_QR' | 'COD',
    { label: string; color: string }
  > = {
    UPI: { label: 'UPI App', color: '#0C831F' },
    UPI_QR: { label: 'UPI QR Scan', color: '#2563EB' },
    COD: { label: 'Cash on Delivery', color: '#D97706' },
  };
  const payAccum = new Map<
    'UPI' | 'UPI_QR' | 'COD',
    { count: number; amount: number; settledAmount: number; pendingAmount: number }
  >();

  for (const p of filteredPayments) {
    const cur = payAccum.get(p.method) || {
      count: 0,
      amount: 0,
      settledAmount: 0,
      pendingAmount: 0,
    };
    cur.count += 1;
    cur.amount = roundMoney(cur.amount + p.amount);
    if (p.status === 'success' && p.reconciled) {
      cur.settledAmount = roundMoney(cur.settledAmount + p.amount);
    } else if (p.status === 'pending' || !p.reconciled) {
      cur.pendingAmount = roundMoney(cur.pendingAmount + p.amount);
    }
    payAccum.set(p.method, cur);
  }

  const totalPayAmount = Array.from(payAccum.values()).reduce((s, p) => s + p.amount, 0);
  const paymentBreakdown: PaymentMixMetric[] = (['UPI', 'UPI_QR', 'COD'] as const)
    .map((method) => {
      const data = payAccum.get(method) || {
        count: 0,
        amount: 0,
        settledAmount: 0,
        pendingAmount: 0,
      };
      return {
        method,
        label: methodMeta[method].label,
        count: data.count,
        amount: data.amount,
        settledAmount: data.settledAmount,
        pendingAmount: data.pendingAmount,
        sharePct: totalPayAmount > 0 ? Math.round((data.amount / totalPayAmount) * 100) : 0,
        color: methodMeta[method].color,
      };
    })
    .filter((entry) => entry.count > 0);

  // Delivery Zone breakdown
  const zoneAccum = new Map<string, ZoneDemandMetric>();
  for (const o of activeOrders) {
    const pin = o.deliveryAddress.pincode || 'Unknown';
    const knownZone = zoneMap.get(pin);
    const cur = zoneAccum.get(pin) || {
      pincode: pin,
      areaName: knownZone?.areaName || o.deliveryAddress.area || pin,
      orders: 0,
      revenue: 0,
      estimatedMins: knownZone?.estimatedMins ?? o.estimatedDeliveryMins,
      sharePct: 0,
    };
    cur.orders += 1;
    cur.revenue = roundMoney(cur.revenue + o.grandTotal);
    zoneAccum.set(pin, cur);
  }
  const zoneBreakdown = Array.from(zoneAccum.values())
    .sort((a, b) => b.revenue - a.revenue)
    .map((z) => ({
      ...z,
      sharePct: revenue > 0 ? Math.round((z.revenue / revenue) * 100) : 0,
    }));

  // Coupon usage breakdown
  const cpnAccum = new Map<string, CouponUsageMetric>();
  for (const o of activeOrders) {
    if (!o.couponCode) continue;
    const code = o.couponCode.toUpperCase();
    const def = couponMap.get(code);
    const cur = cpnAccum.get(code) || {
      code,
      title: def?.title || 'Store Promo',
      uses: 0,
      discountGiven: 0,
      revenueDriven: 0,
    };
    cur.uses += 1;
    cur.discountGiven = roundMoney(cur.discountGiven + o.discountTotal);
    cur.revenueDriven = roundMoney(cur.revenueDriven + o.grandTotal);
    cpnAccum.set(code, cur);
  }
  const couponUsage = Array.from(cpnAccum.values()).sort((a, b) => b.uses - a.uses);

  // Inventory health (live catalog state)
  const activeCatalog = input.products.filter((p) => p.active && !p.archived);
  const lowStockItems = activeCatalog
    .filter((p) => p.stockQty <= p.minStockThreshold)
    .sort((a, b) => a.stockQty - b.stockQty);
  const outOfStockCount = activeCatalog.filter((p) => p.stockQty === 0).length;
  const lowStockCount = lowStockItems.length;
  const healthyCount = Math.max(0, activeCatalog.length - lowStockCount);
  const totalUnits = activeCatalog.reduce((s, p) => s + p.stockQty, 0);
  const costValuation = roundMoney(
    activeCatalog.reduce((s, p) => s + p.stockQty * p.purchasePrice, 0)
  );
  const retailValuation = roundMoney(
    activeCatalog.reduce((s, p) => s + p.stockQty * p.sellingPrice, 0)
  );
  const potentialProfit = roundMoney(Math.max(0, retailValuation - costValuation));

  const topCustomers = [...input.customers]
    .sort((a, b) => b.totalSpent - a.totalSpent)
    .slice(0, 5);

  const recentMovements = [...input.movements]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 5);

  return {
    windowLabel: bounds.label,
    filteredOrders,
    filteredPayments,
    kpis: {
      revenue,
      previousRevenue,
      revenueDeltaPct,
      estimatedProfit,
      grossMarginPct,
      totalOrders: filteredOrders.length,
      activeOrdersCount: activeOrders.length,
      pendingOrders,
      needsActionOrders,
      completedOrders,
      cancelledOrders,
      fulfillmentRatePct,
      aov,
      avgItemsPerOrder,
      totalUnitsSold,
      avgDeliveryMins,
      pendingCollectionAmount,
      unreconciledCount,
      couponDiscountTotal,
      couponOrdersCount: couponOrders.length,
      refundedTotal,
      totalCustomers: input.customers.length,
      repeatCustomersCount,
    },
    revenueSeries,
    orderPipeline,
    categoryBreakdown,
    topProducts,
    paymentBreakdown,
    zoneBreakdown,
    couponUsage,
    inventoryHealth: {
      totalActiveSkus: activeCatalog.length,
      healthyCount,
      lowStockCount,
      outOfStockCount,
      totalUnits,
      costValuation,
      retailValuation,
      potentialProfit,
      lowStockItems,
    },
    topCustomers,
    recentMovements,
  };
}
