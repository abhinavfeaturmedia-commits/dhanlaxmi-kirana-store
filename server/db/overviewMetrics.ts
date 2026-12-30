import type { Client } from '@libsql/client/web';
import { roundMoney } from '../../src/utils/pricing.ts';
import type {
  DashboardAnalyticsResult,
  DashboardDateRange,
  OrderPipelineStage,
  PaymentMixMetric,
  RevenueTrendPoint,
  TopProductMetric,
  ZoneDemandMetric,
} from '../../src/utils/dashboardAnalytics.ts';
import type { Order, OrderStatus, StoreSettings } from '../../src/types/commerce.ts';
import { DEFAULT_STORE_SETTINGS } from '../../src/data/storeConfig.ts';
import { rowToCustomer, rowToMovement, rowToOrder, rowToPayment, rowToProduct, safeJsonParse } from './mappers.ts';
import { ensureDatabaseReady } from './seedAndBootstrap.ts';

const DAY_MS = 86_400_000;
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

function toShiftedDate(utcMs: number, tzOffsetMins: number): Date {
  return new Date(utcMs + tzOffsetMins * 60_000);
}

function toDayKey(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortMonthDay(dt: Date): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${dt.getUTCDate()} ${months[dt.getUTCMonth()] || 'Jan'}`;
}

function resolveRangeBounds(
  range: DashboardDateRange,
  customStart: string,
  customEnd: string,
  tzOffsetMins: number,
  allMinIso?: string | null,
  allMaxIso?: string | null
) {
  const nowUtc = Date.now();
  const shiftedNow = toShiftedDate(nowUtc, tzOffsetMins);
  const offsetMs = tzOffsetMins * 60_000;
  const shiftedMidnight = Date.UTC(
    shiftedNow.getUTCFullYear(),
    shiftedNow.getUTCMonth(),
    shiftedNow.getUTCDate(),
    0,
    0,
    0,
    0
  );
  const startOfTodayMs = shiftedMidnight - offsetMs;
  const endOfTodayMs = startOfTodayMs + DAY_MS - 1;

  if (range === 'today') {
    return {
      startMs: startOfTodayMs,
      endMs: endOfTodayMs,
      prevStartMs: startOfTodayMs - DAY_MS,
      prevEndMs: startOfTodayMs - 1,
      label: 'Today',
    };
  }
  if (range === 'yesterday') {
    const startMs = startOfTodayMs - DAY_MS;
    const endMs = startOfTodayMs - 1;
    return {
      startMs,
      endMs,
      prevStartMs: startMs - DAY_MS,
      prevEndMs: startMs - 1,
      label: 'Yesterday',
    };
  }
  if (range === '7d') {
    const startMs = startOfTodayMs - DAY_MS * 6;
    const span = endOfTodayMs - startMs;
    return {
      startMs,
      endMs: endOfTodayMs,
      prevStartMs: startMs - span - 1,
      prevEndMs: startMs - 1,
      label: 'Last 7 Days',
    };
  }
  if (range === '30d') {
    const startMs = startOfTodayMs - DAY_MS * 29;
    const span = endOfTodayMs - startMs;
    return {
      startMs,
      endMs: endOfTodayMs,
      prevStartMs: startMs - span - 1,
      prevEndMs: startMs - 1,
      label: 'Last 30 Days',
    };
  }
  if (range === 'all') {
    const parsedMin = allMinIso ? new Date(allMinIso).getTime() : NaN;
    const minMs = Number.isNaN(parsedMin) ? startOfTodayMs - DAY_MS * 6 : parsedMin;
    const shiftedMin = toShiftedDate(minMs, tzOffsetMins);
    const startMs =
      Date.UTC(shiftedMin.getUTCFullYear(), shiftedMin.getUTCMonth(), shiftedMin.getUTCDate(), 0, 0, 0, 0) -
      offsetMs;
    const parsedMax = allMaxIso ? new Date(allMaxIso).getTime() : NaN;
    const endMs = Number.isNaN(parsedMax) ? endOfTodayMs : Math.max(parsedMax, endOfTodayMs);
    return {
      startMs,
      endMs,
      prevStartMs: startMs - DAY_MS,
      prevEndMs: startMs - 1,
      label: 'All Time',
    };
  }

  const parsedStart = new Date(`${customStart}T00:00:00Z`).getTime() - offsetMs;
  const parsedEnd = new Date(`${customEnd}T23:59:59.999Z`).getTime() - offsetMs;
  const startMs = Number.isNaN(parsedStart) ? startOfTodayMs - DAY_MS * 6 : parsedStart;
  const endMs = Number.isNaN(parsedEnd) ? endOfTodayMs : Math.max(startMs + DAY_MS - 1, parsedEnd);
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

export async function queryAdminOverviewMetrics(
  db: Client,
  params: {
    range?: DashboardDateRange;
    customStart?: string;
    customEnd?: string;
    tzOffsetMins?: number;
  }
): Promise<DashboardAnalyticsResult> {
  await ensureDatabaseReady(db);
  const range: DashboardDateRange =
    params.range && ['today', 'yesterday', '7d', '30d', 'all', 'custom'].includes(params.range)
      ? params.range
      : '7d';
  const tzOffsetMins = Number.isFinite(Number(params.tzOffsetMins))
    ? Math.max(-720, Math.min(840, Number(params.tzOffsetMins)))
    : 330; // Default IST (UTC+05:30)

  let minMaxRes: { min_ts?: unknown; max_ts?: unknown } | undefined;
  if (range === 'all') {
    const r = await db.execute({
      sql: `SELECT MIN(created_at) AS min_ts, MAX(created_at) AS max_ts FROM orders`,
      args: [],
    });
    minMaxRes = r.rows[0] as unknown as { min_ts?: unknown; max_ts?: unknown } | undefined;
  }

  const todayFallback = toDayKey(toShiftedDate(Date.now(), tzOffsetMins));
  const bounds = resolveRangeBounds(
    range,
    params.customStart || todayFallback,
    params.customEnd || todayFallback,
    tzOffsetMins,
    minMaxRes?.min_ts ? String(minMaxRes.min_ts) : null,
    minMaxRes?.max_ts ? String(minMaxRes.max_ts) : null
  );

  const startIso = new Date(bounds.startMs).toISOString();
  const endIso = new Date(bounds.endMs).toISOString();
  const prevStartIso = new Date(bounds.prevStartMs).toISOString();
  const prevEndIso = new Date(bounds.prevEndMs).toISOString();

  const [
    settingsRes,
    catsRes,
    zonesRes,
    couponsRes,
    prodPriceRes,
    invSummaryRes,
    lowStockRes,
    custAggRes,
    topCustRes,
    movesRes,
    prevRevRes,
    refundSumRes,
    pipelineRes,
    paymentAggRes,
    recentPayRes,
    windowOrdersRes,
  ] = await Promise.all([
    db.execute({ sql: `SELECT data_json FROM store_settings WHERE id = 'default' LIMIT 1`, args: [] }),
    db.execute({ sql: `SELECT id, name FROM categories`, args: [] }),
    db.execute({ sql: `SELECT pincode, area_name, estimated_mins FROM delivery_zones`, args: [] }),
    db.execute({ sql: `SELECT code, title FROM coupons`, args: [] }),
    db.execute({
      sql: `SELECT id, category_id, selling_price, purchase_price, stock_qty, min_stock_threshold, variants_json, active, archived FROM products`,
      args: [],
    }),
    db.execute({
      sql: `SELECT COUNT(*) AS total_skus,
                   COALESCE(SUM(CASE WHEN stock_qty <= min_stock_threshold THEN 1 ELSE 0 END), 0) AS low_cnt,
                   COALESCE(SUM(CASE WHEN stock_qty = 0 THEN 1 ELSE 0 END), 0) AS oos_cnt
            FROM products WHERE active = 1 AND archived = 0`,
      args: [],
    }),
    db.execute({
      sql: `SELECT * FROM products WHERE active = 1 AND archived = 0 AND stock_qty <= min_stock_threshold ORDER BY stock_qty ASC LIMIT 25`,
      args: [],
    }),
    db.execute({
      sql: `SELECT COUNT(*) AS total_cnt, COALESCE(SUM(CASE WHEN total_orders > 1 THEN 1 ELSE 0 END), 0) AS repeat_cnt FROM customers`,
      args: [],
    }),
    db.execute({
      sql: `SELECT * FROM customers ORDER BY total_spent DESC LIMIT 5`,
      args: [],
    }),
    db.execute({
      sql: `SELECT * FROM inventory_movements ORDER BY created_at DESC LIMIT 5`,
      args: [],
    }),
    db.execute({
      sql: `SELECT COALESCE(SUM(
              CASE
                WHEN (grand_total - COALESCE(rider_tip, 0)) > COALESCE(refunded_amount, 0)
                  THEN (grand_total - COALESCE(rider_tip, 0)) - COALESCE(refunded_amount, 0)
                ELSE 0
              END
            ), 0) AS prev_rev
            FROM orders
            WHERE status != 'Cancelled' AND payment_status != 'refunded'
              AND created_at >= ? AND created_at <= ?`,
      args: [prevStartIso, prevEndIso],
    }),
    db.execute({
      sql: `SELECT COALESCE(SUM(amount), 0) AS refunded_total FROM refunds WHERE created_at >= ? AND created_at <= ?`,
      args: [startIso, endIso],
    }),
    db.execute({
      sql: `SELECT status, COUNT(*) AS cnt, COALESCE(SUM(grand_total), 0) AS total_amt
            FROM orders WHERE created_at >= ? AND created_at <= ? GROUP BY status`,
      args: [startIso, endIso],
    }),
    db.execute({
      sql: `SELECT p.method,
                   COUNT(*) AS cnt,
                   COALESCE(SUM(p.amount), 0) AS total_amt,
                   COALESCE(SUM(CASE WHEN p.status = 'success' AND p.reconciled = 1 THEN p.amount ELSE 0 END), 0) AS settled_amt,
                   COALESCE(SUM(CASE WHEN p.status = 'pending' AND COALESCE(o.status, '') != 'Cancelled' THEN p.amount ELSE 0 END), 0) AS pending_amt,
                   COALESCE(SUM(CASE WHEN p.status = 'pending' AND COALESCE(o.status, '') != 'Cancelled' THEN 1 ELSE 0 END), 0) AS pending_cnt
            FROM payments p
            LEFT JOIN orders o ON o.id = p.order_id
            WHERE p.created_at >= ? AND p.created_at <= ?
            GROUP BY p.method`,
      args: [startIso, endIso],
    }),
    db.execute({
      sql: `SELECT * FROM payments WHERE created_at >= ? AND created_at <= ? ORDER BY created_at DESC LIMIT 25`,
      args: [startIso, endIso],
    }),
    db.execute({
      sql: `SELECT * FROM orders WHERE created_at >= ? AND created_at <= ? ORDER BY created_at DESC LIMIT 20000`,
      args: [startIso, endIso],
    }),
  ]);

  const storeSettings =
    settingsRes.rows.length > 0
      ? safeJsonParse<StoreSettings>(settingsRes.rows[0].data_json, DEFAULT_STORE_SETTINGS)
      : DEFAULT_STORE_SETTINGS;
  const categoryMap = new Map(catsRes.rows.map((r) => [String(r.id), String(r.name)]));
  const zoneMap = new Map(
    zonesRes.rows.map((r) => [
      String(r.pincode),
      { areaName: String(r.area_name), estimatedMins: Number(r.estimated_mins ?? storeSettings.estimatedDeliveryMins) },
    ])
  );
  const couponMap = new Map(couponsRes.rows.map((r) => [String(r.code).toUpperCase(), String(r.title)]));
  const prodMetaMap = new Map(
    prodPriceRes.rows.map((r) => [
      String(r.id),
      {
        categoryId: String(r.category_id),
        sellingPrice: Number(r.selling_price ?? 0),
        purchasePrice: Number(r.purchase_price ?? 0),
        stockQty: Number(r.stock_qty ?? 0),
        minStockThreshold: Number(r.min_stock_threshold ?? 8),
      },
    ])
  );

  const windowOrders = windowOrdersRes.rows.map(rowToOrder);
  const activeOrders = windowOrders.filter((o) => o.status !== 'Cancelled' && getOrderNetRevenue(o) > 0);

  const estimateProfit = (o: Order): number => {
    const netRev = getOrderNetRevenue(o);
    const storeTotal = Math.max(0, o.grandTotal - (Number(o.riderTip) || 0));
    if (netRev <= 0 || storeTotal <= 0) return 0;
    let cogs = 0;
    for (const item of o.itemsSnapshot) {
      const prod = prodMetaMap.get(item.productId);
      const unitCost =
        typeof item.unitCost === 'number' && Number.isFinite(item.unitCost)
          ? item.unitCost
          : prod && prod.sellingPrice > 0
            ? (item.unitPrice / prod.sellingPrice) * prod.purchasePrice
            : item.unitPrice * 0.78;
      cogs += unitCost * item.quantity;
    }
    const netRatio = Math.min(1, netRev / storeTotal);
    const merch = Math.max(0, (o.subtotal - o.discountTotal) * netRatio);
    return roundMoney(Math.max(0, merch - cogs * netRatio));
  };

  const revenue = roundMoney(activeOrders.reduce((s, o) => s + getOrderNetRevenue(o), 0));
  const previousRevenue = roundMoney(Number(prevRevRes.rows[0]?.prev_rev ?? 0));
  const revenueDeltaPct =
    previousRevenue > 0 ? roundMoney(((revenue - previousRevenue) / previousRevenue) * 100) : null;
  const estimatedProfit = roundMoney(activeOrders.reduce((s, o) => s + estimateProfit(o), 0));
  const merchandiseTotal = roundMoney(
    activeOrders.reduce((s, o) => {
      const ratio = o.grandTotal > 0 ? Math.min(1, getOrderNetRevenue(o) / o.grandTotal) : 1;
      return s + Math.max(0, (o.subtotal - o.discountTotal) * ratio);
    }, 0)
  );
  const grossMarginPct = merchandiseTotal > 0 ? roundMoney((estimatedProfit / merchandiseTotal) * 100) : 0;

  // SQL pipeline metrics
  const statusMap = new Map<string, { count: number; amount: number }>();
  let totalOrdersSql = 0;
  for (const r of pipelineRes.rows) {
    const cnt = Number(r.cnt ?? 0);
    totalOrdersSql += cnt;
    statusMap.set(String(r.status), { count: cnt, amount: Number(r.total_amt ?? 0) });
  }
  const sumStatuses = (statuses: OrderStatus[]) =>
    statuses.reduce(
      (acc, st) => {
        const hit = statusMap.get(st);
        return hit ? { count: acc.count + hit.count, amount: acc.amount + hit.amount } : acc;
      },
      { count: 0, amount: 0 }
    );

  const completedOrders = statusMap.get('Delivered')?.count ?? 0;
  const cancelledOrders = statusMap.get('Cancelled')?.count ?? 0;
  const pendingOrders = Math.max(0, totalOrdersSql - completedOrders - cancelledOrders);
  const needsActionOrders = statusMap.get('Order Placed')?.count ?? 0;
  const fulfillmentRatePct = totalOrdersSql > 0 ? Math.round((completedOrders / totalOrdersSql) * 100) : 0;

  const pipelineDefs: Array<{
    id: OrderPipelineStage['id'];
    label: string;
    shortLabel: string;
    statuses: OrderStatus[];
    tone: OrderPipelineStage['tone'];
    urgent?: boolean;
  }> = [
    { id: 'placed', label: 'New Placed (Accept)', shortLabel: 'Placed', statuses: ['Order Placed'], tone: 'orange', urgent: true },
    { id: 'preparing', label: 'Accepted & Packing', shortLabel: 'Packing', statuses: ['Order Accepted', 'Processing', 'Packed', 'Ready for Delivery'], tone: 'amber' },
    { id: 'transit', label: 'Out for Delivery', shortLabel: 'In Transit', statuses: ['Out for Delivery'], tone: 'blue' },
    { id: 'delivered', label: 'Delivered', shortLabel: 'Delivered', statuses: ['Delivered'], tone: 'green' },
    { id: 'cancelled', label: 'Cancelled', shortLabel: 'Cancelled', statuses: ['Cancelled'], tone: 'neutral' },
  ];
  const orderPipeline: OrderPipelineStage[] = pipelineDefs.map((def) => {
    const s = sumStatuses(def.statuses);
    return {
      id: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      count: s.count,
      amount: roundMoney(s.amount),
      sharePct: totalOrdersSql > 0 ? Math.round((s.count / totalOrdersSql) * 100) : 0,
      tone: def.tone,
      urgent: Boolean(def.urgent && s.count > 0),
    };
  });

  const aov = activeOrders.length > 0 ? roundMoney(revenue / activeOrders.length) : 0;
  const totalUnitsSold = activeOrders.reduce(
    (s, o) => s + o.itemsSnapshot.reduce((a, it) => a + it.quantity, 0),
    0
  );
  const avgItemsPerOrder = activeOrders.length > 0 ? roundMoney(totalUnitsSold / activeOrders.length) : 0;

  const durations: number[] = [];
  for (const o of windowOrders) {
    if (o.status !== 'Delivered') continue;
    const del = o.statusHistory.find((h) => h.status === 'Delivered');
    const start = o.statusHistory.find((h) => h.status === 'Out for Delivery') || o.statusHistory.find((h) => h.status === 'Order Placed');
    if (del && start) {
      const mins = Math.round((new Date(del.timestamp).getTime() - new Date(start.timestamp).getTime()) / 60_000);
      if (mins > 0 && mins <= 360) durations.push(mins);
    }
  }
  const avgDeliveryMins =
    durations.length > 0
      ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
      : storeSettings.estimatedDeliveryMins;

  // Trend series
  let revenueSeries: RevenueTrendPoint[] = [];
  if (range === 'today' || range === 'yesterday') {
    const slots = [
      { startHr: 0, endHr: 8, label: '12–9 AM', shortLabel: '12–9a' },
      { startHr: 9, endHr: 11, label: '9–12 PM', shortLabel: '9–12p' },
      { startHr: 12, endHr: 14, label: '12–3 PM', shortLabel: '12–3p' },
      { startHr: 15, endHr: 17, label: '3–6 PM', shortLabel: '3–6p' },
      { startHr: 18, endHr: 20, label: '6–9 PM', shortLabel: '6–9p' },
      { startHr: 21, endHr: 23, label: '9 PM+', shortLabel: '9p+' },
    ];
    revenueSeries = slots.map((s) => ({
      key: `hr-${s.startHr}`,
      label: s.label,
      shortLabel: s.shortLabel,
      revenue: 0,
      profit: 0,
      orders: 0,
    }));
    for (const o of activeOrders) {
      const hr = toShiftedDate(new Date(o.createdAt).getTime(), tzOffsetMins).getUTCHours();
      const idx = slots.findIndex((s) => hr >= s.startHr && hr <= s.endHr);
      const b = revenueSeries[idx >= 0 ? idx : 0];
      b.revenue = roundMoney(b.revenue + getOrderNetRevenue(o));
      b.profit = roundMoney(b.profit + estimateProfit(o));
      b.orders += 1;
    }
  } else {
    const startDay = toShiftedDate(bounds.startMs, tzOffsetMins);
    const endDay = toShiftedDate(bounds.endMs, tzOffsetMins);
    const startDayMs = Date.UTC(startDay.getUTCFullYear(), startDay.getUTCMonth(), startDay.getUTCDate());
    const endDayMs = Date.UTC(endDay.getUTCFullYear(), endDay.getUTCMonth(), endDay.getUTCDate());
    const rawDays = Math.max(1, Math.round((endDayMs - startDayMs) / DAY_MS) + 1);
    const byBucket = new Map<string, RevenueTrendPoint>();

    if (rawDays > 45) {
      const weekStartMsFor = (ms: number) => {
        const d = new Date(ms);
        const day = d.getUTCDay();
        const diff = day === 0 ? -6 : 1 - day;
        return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff);
      };
      let wkMs = weekStartMsFor(startDayMs);
      while (wkMs <= endDayMs) {
        const dt = new Date(wkMs);
        const key = toDayKey(dt);
        const label = formatShortMonthDay(dt);
        byBucket.set(key, { key, label: `Wk ${label}`, shortLabel: label, revenue: 0, profit: 0, orders: 0 });
        wkMs += DAY_MS * 7;
      }
      for (const o of activeOrders) {
        const ts = new Date(o.createdAt).getTime();
        if (Number.isNaN(ts)) continue;
        const shiftedMs = toShiftedDate(ts, tzOffsetMins).getTime();
        const b = byBucket.get(toDayKey(new Date(weekStartMsFor(shiftedMs))));
        if (b) {
          b.revenue = roundMoney(b.revenue + getOrderNetRevenue(o));
          b.profit = roundMoney(b.profit + estimateProfit(o));
          b.orders += 1;
        }
      }
    } else {
      for (let i = 0; i < rawDays; i++) {
        const dt = new Date(startDayMs + i * DAY_MS);
        const key = toDayKey(dt);
        const label = formatShortMonthDay(dt);
        byBucket.set(key, {
          key,
          label,
          shortLabel: rawDays > 14 ? String(dt.getUTCDate()) : label,
          revenue: 0,
          profit: 0,
          orders: 0,
        });
      }
      for (const o of activeOrders) {
        const ts = new Date(o.createdAt).getTime();
        if (Number.isNaN(ts)) continue;
        const b = byBucket.get(toDayKey(toShiftedDate(ts, tzOffsetMins)));
        if (b) {
          b.revenue = roundMoney(b.revenue + getOrderNetRevenue(o));
          b.profit = roundMoney(b.profit + estimateProfit(o));
          b.orders += 1;
        }
      }
    }
    revenueSeries = Array.from(byBucket.values());
  }

  // Category, top products, zones, coupons
  const catAccum = new Map<string, { categoryId: string; name: string; revenue: number; profit: number; units: number }>();
  const prodAccum = new Map<string, TopProductMetric>();
  const zoneAccum = new Map<string, ZoneDemandMetric>();
  const couponAccum = new Map<string, { code: string; title: string; uses: number; discountGiven: number; revenueDriven: number }>();

  let couponOrdersCount = 0;
  let couponDiscountTotal = 0;

  for (const o of activeOrders) {
    if (o.discountTotal > 0) {
      couponOrdersCount += 1;
      couponDiscountTotal = roundMoney(couponDiscountTotal + o.discountTotal);
    }
    if (o.couponCode) {
      const code = o.couponCode.toUpperCase();
      const cur = couponAccum.get(code) || {
        code,
        title: couponMap.get(code) || 'Store Promo',
        uses: 0,
        discountGiven: 0,
        revenueDriven: 0,
      };
      cur.uses += 1;
      cur.discountGiven = roundMoney(cur.discountGiven + o.discountTotal);
      cur.revenueDriven = roundMoney(cur.revenueDriven + getOrderNetRevenue(o));
      couponAccum.set(code, cur);
    }
    const pin = o.deliveryAddress.pincode || 'Unknown';
    const knownZone = zoneMap.get(pin);
    const zCur = zoneAccum.get(pin) || {
      pincode: pin,
      areaName: knownZone?.areaName || o.deliveryAddress.area || pin,
      orders: 0,
      revenue: 0,
      estimatedMins: knownZone?.estimatedMins ?? o.estimatedDeliveryMins,
      sharePct: 0,
    };
    zCur.orders += 1;
    zCur.revenue = roundMoney(zCur.revenue + getOrderNetRevenue(o));
    zoneAccum.set(pin, zCur);

    const orderDiscountRatio = o.subtotal > 0 ? Math.max(0, o.subtotal - o.discountTotal) / o.subtotal : 1;
    for (const item of o.itemsSnapshot) {
      const prod = prodMetaMap.get(item.productId);
      const catId = prod?.categoryId || 'uncategorized';
      const catName = categoryMap.get(catId) || 'General Groceries';
      const netLineRev = roundMoney(item.lineTotal * orderDiscountRatio);
      const unitCost =
        typeof item.unitCost === 'number' && Number.isFinite(item.unitCost)
          ? item.unitCost
          : prod && prod.sellingPrice > 0
            ? (item.unitPrice / prod.sellingPrice) * prod.purchasePrice
            : item.unitPrice * 0.78;
      const lineProfit = roundMoney(Math.max(0, netLineRev - unitCost * item.quantity));

      const catCur = catAccum.get(catId) || { categoryId: catId, name: catName, revenue: 0, profit: 0, units: 0 };
      catCur.revenue = roundMoney(catCur.revenue + item.lineTotal);
      catCur.profit = roundMoney(catCur.profit + lineProfit);
      catCur.units += item.quantity;
      catAccum.set(catId, catCur);

      const pCur = prodAccum.get(item.productId) || {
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
      pCur.revenue = roundMoney(pCur.revenue + item.lineTotal);
      pCur.profit = roundMoney(pCur.profit + lineProfit);
      pCur.units += item.quantity;
      prodAccum.set(item.productId, pCur);
    }
  }

  const totalCatRev = Array.from(catAccum.values()).reduce((s, c) => s + c.revenue, 0);
  const categoryBreakdown = Array.from(catAccum.values())
    .sort((a, b) => b.revenue - a.revenue)
    .map((c, idx) => ({
      ...c,
      sharePct: totalCatRev > 0 ? Math.round((c.revenue / totalCatRev) * 100) : 0,
      color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
    }));

  // Payment SQL breakdown
  const methodMeta: Record<'UPI' | 'UPI_QR' | 'COD', { label: string; color: string }> = {
    UPI: { label: 'UPI App', color: '#0C831F' },
    UPI_QR: { label: 'UPI QR Scan', color: '#2563EB' },
    COD: { label: 'Cash on Delivery', color: '#D97706' },
  };
  const payByMethod = new Map<string, { count: number; amount: number; settled: number; pending: number; pendingCnt: number }>();
  let totalPayAmt = 0;
  let pendingCollectionAmount = 0;
  let unreconciledCount = 0;

  for (const r of paymentAggRes.rows) {
    const method = String(r.method);
    const amount = Number(r.total_amt ?? 0);
    const pendingAmt = Number(r.pending_amt ?? 0);
    const pendingCnt = Number(r.pending_cnt ?? 0);
    totalPayAmt += amount;
    pendingCollectionAmount = roundMoney(pendingCollectionAmount + pendingAmt);
    unreconciledCount += pendingCnt;
    payByMethod.set(method, {
      count: Number(r.cnt ?? 0),
      amount: roundMoney(amount),
      settled: roundMoney(Number(r.settled_amt ?? 0)),
      pending: roundMoney(pendingAmt),
      pendingCnt,
    });
  }

  const paymentBreakdown: PaymentMixMetric[] = (['UPI', 'UPI_QR', 'COD'] as const)
    .map((method) => {
      const m = payByMethod.get(method) || { count: 0, amount: 0, settled: 0, pending: 0, pendingCnt: 0 };
      return {
        method,
        label: methodMeta[method].label,
        count: m.count,
        amount: m.amount,
        settledAmount: m.settled,
        pendingAmount: m.pending,
        sharePct: totalPayAmt > 0 ? Math.round((m.amount / totalPayAmt) * 100) : 0,
        color: methodMeta[method].color,
      };
    })
    .filter((entry) => entry.count > 0);

  const invRow = invSummaryRes.rows[0];
  const totalActiveSkus = Number(invRow?.total_skus ?? 0);
  const lowStockCount = Number(invRow?.low_cnt ?? 0);
  let totalVariantUnits = 0;
  let variantCostVal = 0;
  let variantRetailVal = 0;
  for (const r of prodPriceRes.rows) {
    if (!Number(r.active ?? 1) || Number(r.archived ?? 0)) continue;
    const baseSelling = Number(r.selling_price ?? 0);
    const baseCost = Number(r.purchase_price ?? 0);
    const variants = safeJsonParse<Array<{ stockQty?: number; sellingPrice?: number }>>(r.variants_json, []);
    if (variants.length > 0) {
      for (const v of variants) {
        const q = Math.max(0, Number(v.stockQty) || 0);
        const sp = Number(v.sellingPrice) || baseSelling;
        totalVariantUnits += q;
        variantRetailVal += q * sp;
        variantCostVal += q * (baseSelling > 0 ? (sp / baseSelling) * baseCost : baseCost);
      }
    } else {
      const q = Math.max(0, Number(r.stock_qty) || 0);
      totalVariantUnits += q;
      variantRetailVal += q * baseSelling;
      variantCostVal += q * baseCost;
    }
  }
  const costValuation = roundMoney(variantCostVal);
  const retailValuation = roundMoney(variantRetailVal);

  return {
    windowLabel: bounds.label,
    filteredOrders: windowOrders.slice(0, 25),
    filteredPayments: recentPayRes.rows.map(rowToPayment),
    kpis: {
      revenue,
      previousRevenue,
      revenueDeltaPct,
      estimatedProfit,
      grossMarginPct,
      totalOrders: totalOrdersSql,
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
      couponOrdersCount,
      refundedTotal: roundMoney(Number(refundSumRes.rows[0]?.refunded_total ?? 0)),
      totalCustomers: Number(custAggRes.rows[0]?.total_cnt ?? 0),
      repeatCustomersCount: Number(custAggRes.rows[0]?.repeat_cnt ?? 0),
    },
    revenueSeries,
    orderPipeline,
    categoryBreakdown,
    topProducts: Array.from(prodAccum.values()).sort((a, b) => b.revenue - a.revenue).slice(0, 15),
    paymentBreakdown,
    zoneBreakdown: Array.from(zoneAccum.values())
      .sort((a, b) => b.revenue - a.revenue)
      .map((z) => ({ ...z, sharePct: revenue > 0 ? Math.round((z.revenue / revenue) * 100) : 0 })),
    couponUsage: Array.from(couponAccum.values()).sort((a, b) => b.uses - a.uses),
    inventoryHealth: {
      totalActiveSkus,
      healthyCount: Math.max(0, totalActiveSkus - lowStockCount),
      lowStockCount,
      outOfStockCount: Number(invRow?.oos_cnt ?? 0),
      totalUnits: totalVariantUnits,
      costValuation,
      retailValuation,
      potentialProfit: roundMoney(Math.max(0, retailValuation - costValuation)),
      lowStockItems: lowStockRes.rows.map(rowToProduct),
    },
    topCustomers: topCustRes.rows.map(rowToCustomer),
    recentMovements: movesRes.rows.map(rowToMovement),
  };
}
