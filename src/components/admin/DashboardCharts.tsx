import React, { useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, CreditCard, MapPin, Package, Tag, TrendingUp } from 'lucide-react';
import { formatINR } from '../../utils/pricing';
import type {
  CategorySalesMetric,
  CouponUsageMetric,
  PaymentMixMetric,
  RevenueTrendPoint,
  TopProductMetric,
  ZoneDemandMetric,
} from '../../utils/dashboardAnalytics';

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
  payload?: Record<string, unknown>;
}

const ChartTooltipCard: React.FC<{
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
  mode?: 'currency' | 'orders' | 'zone';
}> = ({ active, payload, label, mode = 'currency' }) => {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload as Partial<RevenueTrendPoint & ZoneDemandMetric> | undefined;

  return (
    <div className="rounded-2xl bg-neutral-950/95 text-white px-3.5 py-2.5 shadow-xl border border-white/10 text-xs space-y-1 min-w-[150px]">
      <p className="font-bold text-neutral-200">{label || (row?.areaName as string) || ''}</p>
      {mode === 'zone' && row ? (
        <div className="space-y-0.5 tabular-nums">
          <div className="flex justify-between gap-4">
            <span className="text-neutral-400">Revenue</span>
            <span className="font-bold text-emerald-300">{formatINR(Number(row.revenue || 0))}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-neutral-400">Orders</span>
            <span className="font-semibold">{row.orders}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-neutral-400">Same-Day Lead</span>
            <span className="font-semibold text-emerald-300">
              {Number(row.estimatedMins || 0) >= 60
                ? `${Math.round((Number(row.estimatedMins) / 60) * 10) / 10}h (${row.estimatedMins}m)`
                : `${row.estimatedMins} mins`}
            </span>
          </div>
        </div>
      ) : (
        <div className="space-y-0.5 tabular-nums">
          {payload.map((entry) => {
            const key = String(entry.dataKey || entry.name);
            const val = Number(entry.value || 0);
            const isOrders = key === 'orders' || mode === 'orders';
            return (
              <div key={key} className="flex items-center justify-between gap-4">
                <span className="inline-flex items-center gap-1.5 text-neutral-300">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: entry.color || '#0C831F' }}
                  />
                  {entry.name}
                </span>
                <span className="font-bold text-white">
                  {isOrders ? `${val} order${val === 1 ? '' : 's'}` : formatINR(val)}
                </span>
              </div>
            );
          })}
          {row?.orders !== undefined && mode !== 'orders' && (
            <div className="pt-1 mt-1 border-t border-white/10 flex justify-between text-[11px] text-neutral-400">
              <span>Orders</span>
              <span className="font-semibold text-neutral-200">{row.orders}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const RevenueTrendChart: React.FC<{
  series: RevenueTrendPoint[];
  windowLabel: string;
  hasAnyRevenue: boolean;
  onQuickResetRange: () => void;
}> = ({ series, windowLabel, hasAnyRevenue, onQuickResetRange }) => {
  const [metricView, setMetricView] = useState<'financials' | 'orders'>('financials');

  return (
    <section className="dashboard-chart-card apple-surface rounded-2xl p-4 sm:p-5 flex flex-col">
      <div className="chart-header-cq mb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-extrabold text-neutral-950">Revenue &amp; Gross Margin Trend</h2>
            <span className="inline-flex items-center rounded-full bg-[#F0F9F1] border border-[#0C831F]/20 px-2 py-0.5 text-[10px] font-bold text-[#0A6B19]">
              {windowLabel}
            </span>
          </div>
          <p className="text-xs text-neutral-500 mt-0.5">
            {metricView === 'financials'
              ? 'Net store turnover vs estimated merchandise profit'
              : 'Order volume velocity across the selected period'}
          </p>
        </div>

        <div className="apple-segmented inline-flex self-start sm:self-auto" role="group" aria-label="Chart metric view">
          <button
            type="button"
            data-active={metricView === 'financials'}
            onClick={() => setMetricView('financials')}
            className={`apple-segmented-item px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
              metricView === 'financials' ? 'text-neutral-950' : 'text-neutral-600'
            }`}
          >
            Revenue &amp; Profit
          </button>
          <button
            type="button"
            data-active={metricView === 'orders'}
            onClick={() => setMetricView('orders')}
            className={`apple-segmented-item px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
              metricView === 'orders' ? 'text-neutral-950' : 'text-neutral-600'
            }`}
          >
            Orders
          </button>
        </div>
      </div>

      {!hasAnyRevenue ? (
        <div className="flex-1 min-h-[220px] rounded-2xl bg-neutral-50/80 border border-dashed border-neutral-200 flex flex-col items-center justify-center p-6 text-center">
          <TrendingUp className="w-7 h-7 text-neutral-400 mb-2" />
          <p className="text-sm font-bold text-neutral-800">No orders recorded in {windowLabel}</p>
          <p className="text-xs text-neutral-500 mt-1 max-w-xs">
            Switch back to the 7-day or all-time window to inspect recent store turnover and profit trends.
          </p>
          <button
            type="button"
            onClick={onQuickResetRange}
            className="apple-btn-primary mt-3.5 rounded-full px-4 py-2 text-xs font-bold cursor-pointer"
          >
            View Last 7 Days
          </button>
        </div>
      ) : (
        <>
          <div className="h-56 sm:h-64 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              {metricView === 'financials' ? (
                <ComposedChart data={series} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dkRevFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0C831F" stopOpacity={0.26} />
                      <stop offset="95%" stopColor="#0C831F" stopOpacity={0.01} />
                    </linearGradient>
                    <linearGradient id="dkProfitFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => (v >= 1000 ? `₹${(Number(v) / 1000).toFixed(1)}k` : `₹${v}`)}
                  />
                  <Tooltip content={<ChartTooltipCard mode="currency" />} />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    name="Revenue"
                    stroke="#0C831F"
                    strokeWidth={2.5}
                    fill="url(#dkRevFill)"
                    activeDot={{ r: 5, strokeWidth: 2, stroke: '#fff' }}
                  />
                  <Area
                    type="monotone"
                    dataKey="profit"
                    name="Est. Profit"
                    stroke="#2563EB"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    fill="url(#dkProfitFill)"
                    activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff' }}
                  />
                </ComposedChart>
              ) : (
                <BarChart data={series} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip content={<ChartTooltipCard mode="orders" />} />
                  <Bar
                    dataKey="orders"
                    name="Orders"
                    fill="#0C831F"
                    radius={[8, 8, 2, 2]}
                    maxBarSize={38}
                  />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          <div className="mt-3 pt-3 border-t border-black/[0.05] flex flex-wrap items-center gap-4 text-[11px] text-neutral-600">
            {metricView === 'financials' ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#0C831F]" />
                  Net Revenue (₹)
                </span>
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                  Est. Gross Profit (after purchase cost)
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0C831F]" />
                Confirmed &amp; active customer orders
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
};

export const CategorySalesChart: React.FC<{
  categories: CategorySalesMetric[];
  totalRevenue: number;
}> = ({ categories, totalRevenue }) => {
  const topCategories = categories.slice(0, 6);

  return (
    <section className="dashboard-chart-card apple-surface rounded-2xl p-4 sm:p-5 flex flex-col">
      <div className="chart-header-cq mb-3">
        <div>
          <h2 className="text-sm font-extrabold text-neutral-950">Sales by Grocery Aisle</h2>
          <p className="text-xs text-neutral-500 mt-0.5">Category share &amp; item velocity</p>
        </div>
        <span className="text-[11px] font-bold text-neutral-500 self-start sm:self-center">
          {categories.length} active aisle{categories.length === 1 ? '' : 's'}
        </span>
      </div>

      {topCategories.length === 0 ? (
        <div className="flex-1 min-h-[200px] flex items-center justify-center text-xs text-neutral-500 text-center py-8">
          Category distribution will appear once orders arrive in this period.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr] items-center gap-4 flex-1">
          <div className="relative h-40 w-full max-w-[170px] mx-auto">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={topCategories}
                  dataKey="revenue"
                  nameKey="name"
                  innerRadius="58%"
                  outerRadius="88%"
                  paddingAngle={3}
                  cornerRadius={5}
                  stroke="none"
                >
                  {topCategories.map((entry) => (
                    <Cell key={entry.categoryId} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(v) => [formatINR(Number(v)), 'Revenue']}
                  contentStyle={{
                    borderRadius: 12,
                    borderColor: 'rgba(15,23,42,0.08)',
                    fontSize: 12,
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                Top Aisle
              </span>
              <span className="text-xs font-extrabold text-neutral-950 truncate max-w-[82px]">
                {topCategories[0].sharePct}%
              </span>
              <span className="text-[10px] text-neutral-500 tabular-nums">
                {formatINR(totalRevenue)}
              </span>
            </div>
          </div>

          <ul className="space-y-2 min-w-0">
            {topCategories.map((cat) => (
              <li key={cat.categoryId} className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: cat.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-semibold text-neutral-800">{cat.name}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <span className="font-mono-num font-bold text-neutral-950">
                    {formatINR(cat.revenue)}
                  </span>
                  <span className="text-[11px] font-semibold text-neutral-500 w-8 text-right">
                    {cat.sharePct}%
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};

export const PaymentMixChart: React.FC<{
  payments: PaymentMixMetric[];
  pendingCollectionAmount: number;
  unreconciledCount: number;
  canViewPayments: boolean;
  onOpenPayments: () => void;
}> = ({
  payments,
  pendingCollectionAmount,
  unreconciledCount,
  canViewPayments,
  onOpenPayments,
}) => {
  const totalAmount = payments.reduce((s, p) => s + p.amount, 0);

  return (
    <section className="dashboard-chart-card apple-surface rounded-2xl p-4 sm:p-5 flex flex-col">
      <div className="chart-header-cq mb-3">
        <div>
          <h2 className="text-sm font-extrabold text-neutral-950">Payment Mix &amp; Collections</h2>
          <p className="text-xs text-neutral-500 mt-0.5">UPI digital vs Cash on Delivery ledger</p>
        </div>
        {canViewPayments && (
          <button
            type="button"
            onClick={onOpenPayments}
            className="apple-btn inline-flex items-center gap-1 text-xs font-bold text-[#0A6B19] hover:text-[#0C831F] rounded-full px-2.5 py-1 hover:bg-[#F0F9F1] cursor-pointer self-start sm:self-center"
          >
            Ledger
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {payments.length === 0 ? (
        <div className="flex-1 min-h-[200px] flex flex-col items-center justify-center text-xs text-neutral-500 py-8 text-center">
          <CreditCard className="w-6 h-6 text-neutral-300 mb-2" />
          No payment transactions in this period.
        </div>
      ) : (
        <div className="space-y-4 flex-1 flex flex-col justify-between">
          {/* Proportional Stacked Distribution Bar */}
          <div>
            <div className="flex items-baseline justify-between text-xs mb-1.5">
              <span className="font-semibold text-neutral-600">Collection Split</span>
              <span className="font-mono-num font-extrabold text-neutral-950">
                {formatINR(totalAmount)}
              </span>
            </div>
            <div
              className="h-3.5 w-full rounded-full bg-neutral-100 overflow-hidden flex gap-0.5"
              role="img"
              aria-label={payments.map((p) => `${p.label} ${p.sharePct}%`).join(', ')}
            >
              {payments.map((p) => (
                <div
                  key={p.method}
                  style={{
                    width: `${Math.max(4, p.sharePct)}%`,
                    backgroundColor: p.color,
                  }}
                  className="h-full transition-all duration-300"
                  title={`${p.label}: ${formatINR(p.amount)} (${p.sharePct}%)`}
                />
              ))}
            </div>
          </div>

          {/* Method Rows */}
          <div className="space-y-2.5">
            {payments.map((p) => (
              <div
                key={p.method}
                className="rounded-xl bg-neutral-50/90 border border-black/[0.045] px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: p.color }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="font-bold text-neutral-900 truncate">{p.label}</p>
                    <p className="text-[11px] text-neutral-500">
                      {p.count} txn{p.count === 1 ? '' : 's'} · {p.sharePct}% share
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <p className="font-mono-num font-extrabold text-neutral-950">
                    {formatINR(p.amount)}
                  </p>
                  <p
                    className={`text-[11px] font-semibold ${
                      p.pendingAmount > 0 ? 'text-[#B45309]' : 'text-[#0C831F]'
                    }`}
                  >
                    {p.pendingAmount > 0
                      ? `${formatINR(p.pendingAmount)} pending`
                      : 'All settled'}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {pendingCollectionAmount > 0 && (
            <div className="rounded-xl bg-amber-50/90 border border-amber-200/70 px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-amber-900">
                {unreconciledCount} unsettled COD / pending receipt{unreconciledCount === 1 ? '' : 's'}
              </span>
              <span className="font-mono-num font-extrabold text-amber-950">
                {formatINR(pendingCollectionAmount)}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export const TopProductsWidget: React.FC<{
  products: TopProductMetric[];
}> = ({ products }) => {
  const [sortMetric, setSortMetric] = useState<'revenue' | 'units'>('revenue');

  const ranked = [...products]
    .sort((a, b) => (sortMetric === 'revenue' ? b.revenue - a.revenue : b.units - a.units))
    .slice(0, 6);
  const maxVal =
    ranked.length > 0
      ? Math.max(...ranked.map((r) => (sortMetric === 'revenue' ? r.revenue : r.units)), 1)
      : 1;

  return (
    <section className="dashboard-chart-card apple-surface rounded-2xl p-4 sm:p-5 flex flex-col">
      <div className="chart-header-cq mb-4">
        <div>
          <h2 className="text-sm font-extrabold text-neutral-950">Top-Selling Products</h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Full SKU names, profit earned &amp; live stock check
          </p>
        </div>
        <div className="apple-segmented inline-flex self-start sm:self-auto" role="group" aria-label="Sort top products by">
          <button
            type="button"
            data-active={sortMetric === 'revenue'}
            onClick={() => setSortMetric('revenue')}
            className={`apple-segmented-item px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
              sortMetric === 'revenue' ? 'text-neutral-950' : 'text-neutral-600'
            }`}
          >
            By Revenue
          </button>
          <button
            type="button"
            data-active={sortMetric === 'units'}
            onClick={() => setSortMetric('units')}
            className={`apple-segmented-item px-3 py-1.5 text-[11px] font-semibold cursor-pointer ${
              sortMetric === 'units' ? 'text-neutral-950' : 'text-neutral-600'
            }`}
          >
            By Units
          </button>
        </div>
      </div>

      {ranked.length === 0 ? (
        <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center text-xs text-neutral-500 py-8 text-center">
          <Package className="w-6 h-6 text-neutral-300 mb-2" />
          No product sales recorded in this date window.
        </div>
      ) : (
        <ol className="space-y-3 flex-1">
          {ranked.map((item, idx) => {
            const val = sortMetric === 'revenue' ? item.revenue : item.units;
            const pct = Math.max(8, Math.round((val / maxVal) * 100));
            const isLowStock = item.currentStock <= item.minStockThreshold;

            return (
              <li key={item.productId} className="space-y-1.5">
                <div className="flex items-start justify-between gap-2 text-xs">
                  <div className="flex items-start gap-2 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full text-[10px] font-extrabold flex items-center justify-center shrink-0 mt-0.5 tabular-nums ${
                        idx === 0
                          ? 'bg-[#0C831F] text-white'
                          : 'bg-neutral-100 text-neutral-700'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="font-bold text-neutral-900 leading-snug">{item.name}</p>
                      <p className="text-[11px] text-neutral-500">
                        {item.brand} · {item.units} sold ·{' '}
                        <span className={isLowStock ? 'text-[#B45309] font-bold' : 'text-neutral-500'}>
                          {item.currentStock} left
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="font-mono-num font-extrabold text-neutral-950">
                      {sortMetric === 'revenue' ? formatINR(item.revenue) : `${item.units} units`}
                    </p>
                    <p className="text-[11px] font-semibold text-[#15803D]">
                      +{formatINR(item.profit)} profit
                    </p>
                  </div>
                </div>

                <div className="h-2 w-full rounded-full bg-neutral-100 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    style={{
                      width: `${pct}%`,
                      background:
                        idx === 0
                          ? 'linear-gradient(90deg, #0C831F 0%, #16A34A 100%)'
                          : 'linear-gradient(90deg, #FB923C 0%, #FDBA74 100%)',
                    }}
                  />
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
};

export const ZonesAndCouponsWidget: React.FC<{
  zones: ZoneDemandMetric[];
  coupons: CouponUsageMetric[];
  couponDiscountTotal: number;
}> = ({ zones, coupons, couponDiscountTotal }) => {
  return (
    <section className="dashboard-chart-card apple-surface rounded-2xl p-4 sm:p-5 flex flex-col">
      <div className="chart-header-cq mb-3">
        <div>
          <h2 className="text-sm font-extrabold text-neutral-950">Delivery Zones &amp; Coupon ROI</h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            Local PIN demand, delivery speed &amp; promo redemptions
          </p>
        </div>
        {couponDiscountTotal > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200/70 px-2.5 py-1 text-[11px] font-bold text-[#15803D] self-start sm:self-center">
            <Tag className="w-3 h-3" />
            {formatINR(couponDiscountTotal)} saved
          </span>
        )}
      </div>

      {zones.length === 0 ? (
        <div className="flex-1 min-h-[200px] flex flex-col items-center justify-center text-xs text-neutral-500 py-8 text-center">
          <MapPin className="w-6 h-6 text-neutral-300 mb-2" />
          Zone demand will appear once orders arrive in this period.
        </div>
      ) : (
        <div className="space-y-4 flex-1 flex flex-col justify-between">
          <div className="h-36 w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={zones.slice(0, 5)} margin={{ top: 6, right: 6, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis
                  dataKey="pincode"
                  tick={{ fontSize: 11, fill: '#525252' }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#737373' }}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `₹${v}`}
                />
                <Tooltip content={<ChartTooltipCard mode="zone" />} />
                <Bar dataKey="revenue" name="Zone Revenue" fill="#2563EB" radius={[8, 8, 2, 2]} maxBarSize={40} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="space-y-2">
            {zones.slice(0, 3).map((z) => (
              <div
                key={z.pincode}
                className="flex items-center justify-between gap-2 text-xs rounded-xl bg-neutral-50/90 px-3 py-2 border border-black/[0.04]"
              >
                <div className="min-w-0">
                  <p className="font-bold text-neutral-900 truncate">
                    <span className="font-mono-num text-[#2563EB]">{z.pincode}</span> · {z.areaName}
                  </p>
                  <p className="text-[11px] text-neutral-500">
                    {z.orders} order{z.orders === 1 ? '' : 's'} · Same-Day lead ~
                    {z.estimatedMins >= 60
                      ? `${Math.round((z.estimatedMins / 60) * 10) / 10}h`
                      : `${z.estimatedMins}m`}
                  </p>
                </div>
                <span className="font-mono-num font-extrabold text-neutral-950 shrink-0">
                  {formatINR(z.revenue)}
                </span>
              </div>
            ))}
          </div>

          {coupons.length > 0 && (
            <div className="pt-2 border-t border-black/[0.05]">
              <p className="text-[11px] font-bold text-neutral-500 mb-1.5">Active Coupons Used</p>
              <div className="flex flex-wrap gap-1.5">
                {coupons.map((c) => (
                  <span
                    key={c.code}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#F0F9F1] border border-[#0C831F]/20 px-2.5 py-1 text-[11px] font-semibold text-neutral-800"
                  >
                    <span className="font-mono-num font-extrabold text-[#0A6B19]">{c.code}</span>
                    <span>{c.uses}×</span>
                    <span className="text-neutral-500">(-{formatINR(c.discountGiven)})</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
