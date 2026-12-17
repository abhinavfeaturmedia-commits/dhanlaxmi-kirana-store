import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  Boxes,
  Check,
  CheckCircle2,
  Clock,
  IndianRupee,
  Loader2,
  PackageCheck,
  Plus,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  Truck,
  Users,
  XCircle,
} from 'lucide-react';
import { formatINR } from '../../utils/pricing';
import type {
  CustomerRecord,
  InventoryMovement,
  PaymentRecord,
  StoreSettings,
} from '../../types/commerce';
import type {
  DashboardKpis,
  InventoryHealthSummary,
  OrderPipelineStage,
} from '../../utils/dashboardAnalytics';

export type OverviewNavTarget =
  | 'orders'
  | 'inventory'
  | 'products'
  | 'payments'
  | 'customers'
  | 'delivery'
  | 'offers';

export const StorePulseBanner: React.FC<{
  storeSettings: StoreSettings;
  kpis: DashboardKpis;
  inventoryHealth: InventoryHealthSummary;
  activeZonesCount: number;
  activeCouponsCount: number;
  canViewOrders: boolean;
  canViewInventory: boolean;
  canViewPayments: boolean;
  onNavigate: (target: OverviewNavTarget) => void;
}> = ({
  storeSettings,
  kpis,
  inventoryHealth,
  activeZonesCount,
  activeCouponsCount,
  canViewOrders,
  canViewInventory,
  canViewPayments,
  onNavigate,
}) => {
  const isOpen = storeSettings.deliveryEnabled && !storeSettings.holidayMode;

  return (
    <section
      aria-label="Live store pulse and quick actions"
      className="apple-surface rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
    >
      <div className="flex flex-wrap items-center gap-2.5 text-xs">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-bold border ${
            isOpen
              ? 'bg-emerald-50 text-[#15803D] border-emerald-200/80'
              : 'bg-amber-50 text-amber-900 border-amber-200/80'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${isOpen ? 'bg-[#16A34A]' : 'bg-amber-500'}`}
            aria-hidden="true"
          />
          {isOpen ? 'Store Live' : storeSettings.holidayMode ? 'Holiday Mode' : 'Delivery Paused'}
        </span>
        <span className="text-neutral-600 font-medium">
          {storeSettings.openTime}–{storeSettings.closeTime} · {activeZonesCount} PIN zone
          {activeZonesCount === 1 ? '' : 's'} · {activeCouponsCount} active coupon
          {activeCouponsCount === 1 ? '' : 's'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {canViewOrders && kpis.needsActionOrders > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('orders')}
            className="apple-btn touch-target inline-flex items-center gap-1.5 rounded-full bg-[#0C831F] text-white px-3.5 py-1.5 text-xs font-bold shadow-sm shadow-[#0C831F]/25 hover:bg-[#0A6B19] cursor-pointer"
          >
            <ShoppingBag className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {kpis.needsActionOrders} new order{kpis.needsActionOrders === 1 ? '' : 's'} to accept
            </span>
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}

        {canViewInventory && inventoryHealth.lowStockCount > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="apple-btn touch-target inline-flex items-center gap-1.5 rounded-full bg-[#FFF8DB] border border-amber-200/80 text-[#B45309] px-3 py-1.5 text-xs font-bold hover:bg-amber-100/80 cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{inventoryHealth.lowStockCount} low stock</span>
          </button>
        )}

        {canViewPayments && kpis.pendingCollectionAmount > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('payments')}
            className="apple-btn touch-target inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200/80 text-blue-800 px-3 py-1.5 text-xs font-bold hover:bg-blue-100/70 cursor-pointer"
          >
            <Banknote className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="tabular-nums">{formatINR(kpis.pendingCollectionAmount)} COD due</span>
          </button>
        )}
      </div>
    </section>
  );
};

export const KpiBentoGrid: React.FC<{
  kpis: DashboardKpis;
  canViewFinance?: boolean;
}> = ({ kpis, canViewFinance = true }) => {
  const cards = [
    ...(canViewFinance
      ? [
          {
            label: 'Net Revenue',
            value: formatINR(kpis.revenue),
            sub:
              kpis.revenueDeltaPct !== null
                ? `${kpis.revenueDeltaPct >= 0 ? '+' : ''}${kpis.revenueDeltaPct}% vs prev period`
                : `${kpis.activeOrdersCount} active order${kpis.activeOrdersCount === 1 ? '' : 's'}`,
            badge:
              kpis.revenueDeltaPct !== null
                ? kpis.revenueDeltaPct >= 0
                  ? ('up' as const)
                  : ('down' as const)
                : ('neutral' as const),
            Icon: IndianRupee,
            iconBg: 'bg-[#F0F9F1] text-[#0C831F]',
          },
          {
            label: 'Est. Gross Profit',
            value: formatINR(kpis.estimatedProfit),
            sub: `${kpis.grossMarginPct}% margin after cost`,
            badge: 'good' as const,
            Icon: TrendingUp,
            iconBg: 'bg-emerald-50 text-[#15803D]',
          },
        ]
      : []),
    {
      label: 'Pending Orders',
      value: String(kpis.pendingOrders),
      sub:
        kpis.needsActionOrders > 0
          ? `${kpis.needsActionOrders} waiting for accept`
          : 'Packing or out for delivery',
      badge: kpis.needsActionOrders > 0 ? ('warn' as const) : ('neutral' as const),
      Icon: Clock,
      iconBg: 'bg-amber-50 text-amber-800',
    },
    {
      label: 'Fulfillment Speed',
      value: `${kpis.fulfillmentRatePct}%`,
      sub: `${kpis.completedOrders} delivered · ~${kpis.avgDeliveryMins}m dispatch`,
      badge: 'neutral' as const,
      Icon: Truck,
      iconBg: 'bg-blue-50 text-blue-700',
    },
    ...(canViewFinance
      ? [
          {
            label: 'Avg Order Value',
            value: formatINR(kpis.aov),
            sub: `${kpis.avgItemsPerOrder} items · ${kpis.totalUnitsSold} units`,
            badge: 'neutral' as const,
            Icon: ShoppingBag,
            iconBg: 'bg-violet-50 text-violet-700',
          },
          {
            label: 'Unsettled Cash / COD',
            value: formatINR(kpis.pendingCollectionAmount),
            sub:
              kpis.unreconciledCount > 0
                ? `${kpis.unreconciledCount} receipt${kpis.unreconciledCount === 1 ? '' : 's'} to settle`
                : 'All payments reconciled',
            badge: kpis.unreconciledCount > 0 ? ('warn' as const) : ('good' as const),
            Icon: Banknote,
            iconBg: 'bg-sky-50 text-sky-700',
          },
        ]
      : []),
  ];

  return (
    <section aria-label="Key store performance indicators" className="dashboard-kpi-grid">
      {cards.map(({ label, value, sub, Icon, iconBg, badge }) => (
        <article
          key={label}
          className="dashboard-kpi-card apple-surface apple-surface-interactive rounded-2xl p-3.5 sm:p-4 min-w-0"
        >
          {/* Track 1: Header label + icon */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <span className="text-[11px] sm:text-xs font-semibold text-neutral-600 truncate">
              {label}
            </span>
            <span
              className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${iconBg}`}
              aria-hidden="true"
            >
              <Icon className="w-3.5 h-3.5" />
            </span>
          </div>

          {/* Track 2: Primary metric value */}
          <p className="text-xl sm:text-2xl font-extrabold text-neutral-950 tabular-nums tracking-tight self-center">
            {value}
          </p>

          {/* Track 3: Subtitle / delta */}
          <p
            className={`text-[11px] font-medium leading-snug ${
              badge === 'good' || badge === 'up'
                ? 'text-[#15803D]'
                : badge === 'warn' || badge === 'down'
                  ? 'text-[#B45309] font-semibold'
                  : 'text-neutral-500'
            }`}
          >
            {sub}
          </p>
        </article>
      ))}
    </section>
  );
};

export const OrderPipelineWidget: React.FC<{
  stages: OrderPipelineStage[];
  totalOrders: number;
  canViewOrders: boolean;
  onOpenOrders: () => void;
}> = ({ stages, totalOrders, canViewOrders, onOpenOrders }) => {
  const toneStyles: Record<OrderPipelineStage['tone'], { bar: string; pill: string }> = {
    orange: { bar: 'bg-[#0C831F]', pill: 'bg-[#F0F9F1] text-[#0A6B19]' },
    amber: { bar: 'bg-amber-500', pill: 'bg-amber-50 text-amber-800' },
    blue: { bar: 'bg-blue-600', pill: 'bg-blue-50 text-blue-700' },
    green: { bar: 'bg-[#16A34A]', pill: 'bg-emerald-50 text-[#15803D]' },
    neutral: { bar: 'bg-neutral-400', pill: 'bg-neutral-100 text-neutral-600' },
  };

  return (
    <section className="dashboard-chart-card apple-surface rounded-2xl p-4 sm:p-5 flex flex-col">
      <div className="chart-header-cq mb-4">
        <div>
          <h2 className="text-sm font-extrabold text-neutral-950">Order Fulfillment Pipeline</h2>
          <p className="text-xs text-neutral-500 mt-0.5">
            {totalOrders} order{totalOrders === 1 ? '' : 's'} by live packing &amp; dispatch stage
          </p>
        </div>
        {canViewOrders && (
          <button
            type="button"
            onClick={onOpenOrders}
            className="apple-btn inline-flex items-center gap-1 text-xs font-bold text-[#0A6B19] hover:text-[#0C831F] rounded-full px-2.5 py-1 hover:bg-[#F0F9F1] cursor-pointer self-start sm:self-center"
          >
            Manage orders
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="space-y-3 flex-1 flex flex-col justify-center">
        {stages.map((st) => {
          const style = toneStyles[st.tone];
          return (
            <div key={st.id} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-neutral-800 truncate">{st.label}</span>
                  {st.urgent && (
                    <span className="inline-flex items-center rounded-full bg-[#FFF8DB] border border-amber-200/70 text-[#B45309] px-2 py-0.5 text-[10px] font-extrabold shrink-0">
                      Action needed
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <span className="text-[11px] text-neutral-500">{formatINR(st.amount)}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${style.pill}`}>
                    {st.count}
                  </span>
                </div>
              </div>
              <div className="h-2 rounded-full bg-neutral-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${style.bar}`}
                  style={{ width: `${st.count > 0 ? Math.max(8, st.sharePct) : 0}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export const InventoryHealthWidget: React.FC<{
  health: InventoryHealthSummary;
  canManageInventory: boolean;
  onQuickRestock: (productId: string, productName: string) => Promise<void>;
  onOpenInventory: () => void;
}> = ({ health, canManageInventory, onQuickRestock, onOpenInventory }) => {
  const [restockingId, setRestockingId] = useState<string | null>(null);

  const healthyPct =
    health.totalActiveSkus > 0
      ? Math.round((health.healthyCount / health.totalActiveSkus) * 100)
      : 100;
  const lowPct =
    health.totalActiveSkus > 0
      ? Math.round(((health.lowStockCount - health.outOfStockCount) / health.totalActiveSkus) * 100)
      : 0;
  const outPct =
    health.totalActiveSkus > 0
      ? Math.round((health.outOfStockCount / health.totalActiveSkus) * 100)
      : 0;

  const handleRestock = async (productId: string, productName: string) => {
    if (restockingId) return;
    setRestockingId(productId);
    try {
      await onQuickRestock(productId, productName);
    } finally {
      setRestockingId(null);
    }
  };

  return (
    <section className="dashboard-ops-panel apple-surface rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Boxes className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-extrabold text-neutral-950">
              Inventory Health &amp; Stock Alerts ({health.lowStockCount})
            </h2>
            <p className="text-[11px] text-neutral-500">
              {health.totalActiveSkus} active SKUs · {health.totalUnits} total units on shelf
            </p>
          </div>
        </div>
        {canManageInventory && (
          <button
            type="button"
            onClick={onOpenInventory}
            className="apple-btn touch-target inline-flex items-center gap-1 text-xs font-bold text-[#0A6B19] hover:text-[#0C831F] rounded-full px-3 py-1 hover:bg-[#F0F9F1] cursor-pointer"
          >
            Manage stock
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Stock Valuation Summary Trio (Inventory-authorized roles only) */}
      {canManageInventory && (
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="rounded-xl bg-neutral-50/90 border border-black/[0.045] p-2.5">
            <p className="text-[11px] text-neutral-500">Stock Cost</p>
            <p className="mt-0.5 font-mono-num font-extrabold text-neutral-900 tabular-nums">
              {formatINR(health.costValuation)}
            </p>
          </div>
          <div className="rounded-xl bg-neutral-50/90 border border-black/[0.045] p-2.5">
            <p className="text-[11px] text-neutral-500">Retail Value</p>
            <p className="mt-0.5 font-mono-num font-extrabold text-neutral-950 tabular-nums">
              {formatINR(health.retailValuation)}
            </p>
          </div>
          <div className="rounded-xl bg-emerald-50/80 border border-emerald-200/60 p-2.5">
            <p className="text-[11px] text-[#15803D]">Est. Margin</p>
            <p className="mt-0.5 font-mono-num font-extrabold text-[#15803D] tabular-nums">
              +{formatINR(health.potentialProfit)}
            </p>
          </div>
        </div>
      )}

      {/* Multi-segment Stock Health Bar */}
      <div className="space-y-1.5">
        <div
          className="h-2.5 w-full rounded-full bg-neutral-100 overflow-hidden flex gap-0.5"
          role="img"
          aria-label={`${health.healthyCount} healthy, ${health.lowStockCount} low stock, ${health.outOfStockCount} out of stock`}
        >
          <div className="h-full bg-[#16A34A]" style={{ width: `${healthyPct}%` }} />
          {lowPct > 0 && <div className="h-full bg-[#F59E0B]" style={{ width: `${lowPct}%` }} />}
          {outPct > 0 && <div className="h-full bg-red-600" style={{ width: `${outPct}%` }} />}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-600">
          <span className="inline-flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3 text-[#16A34A]" aria-hidden="true" />
            {health.healthyCount} healthy
          </span>
          <span className="inline-flex items-center gap-1">
            <AlertTriangle className="w-3 h-3 text-[#B45309]" aria-hidden="true" />
            {health.lowStockCount} low stock
          </span>
          {health.outOfStockCount > 0 && (
            <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
              <XCircle className="w-3 h-3" aria-hidden="true" />
              {health.outOfStockCount} out of stock
            </span>
          )}
        </div>
      </div>

      {/* Low Stock Urgent List with Quick +10 Restock */}
      {health.lowStockItems.length === 0 ? (
        <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/60 p-4 text-center text-xs text-[#15803D] font-semibold">
          All active grocery SKUs are comfortably above their minimum stock thresholds.
        </div>
      ) : (
        <div className="divide-y divide-neutral-100">
          {health.lowStockItems.slice(0, 5).map((p) => {
            const busy = restockingId === p.id;
            return (
              <div
                key={p.id}
                className="py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-neutral-900 truncate">{p.name}</p>
                  <p className="text-[11px] text-neutral-500 truncate">
                    {p.brand} · SKU {p.sku} · Min {p.minStockThreshold}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`font-bold tabular-nums whitespace-nowrap ${
                      p.stockQty === 0 ? 'text-red-700' : 'text-[#B45309]'
                    }`}
                  >
                    {p.stockQty} left
                  </span>
                  {canManageInventory && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRestock(p.id, p.name)}
                      aria-label={`Quick add 10 units to ${p.name}`}
                      className="apple-btn touch-target inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/25 px-2.5 py-1 text-[11px] font-bold text-[#0A6B19] hover:bg-emerald-100/70 disabled:opacity-50 cursor-pointer"
                    >
                      {busy ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Plus className="w-3 h-3" />
                      )}
                      10
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export const RecentTransactionsWidget: React.FC<{
  payments: PaymentRecord[];
  canManagePayments: boolean;
  onToggleReconcile: (paymentId: string) => Promise<void>;
  onOpenPayments: () => void;
}> = ({ payments, canManagePayments, onToggleReconcile, onOpenPayments }) => {
  return (
    <section className="dashboard-ops-panel apple-surface rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 id="recent-txns-heading" className="text-sm font-extrabold text-neutral-950">
            Recent Transactions
          </h2>
          <p className="text-[11px] text-neutral-500">
            Latest UPI, QR &amp; Cash on Delivery settlement ledger
          </p>
        </div>
        {canManagePayments && (
          <button
            type="button"
            onClick={onOpenPayments}
            className="apple-btn touch-target inline-flex items-center gap-1 text-xs font-bold text-[#0A6B19] hover:text-[#0C831F] rounded-full px-3 py-1 hover:bg-[#F0F9F1] cursor-pointer"
          >
            All payments
            <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-labelledby="recent-txns-heading"
        className="responsive-table-region"
      >
        <table
          className="responsive-table text-xs"
          style={
            {
              '--col-2': '"Customer"',
              '--col-3': '"Method"',
              '--col-4': '"Status"',
              '--col-5': '"Amount"',
            } as React.CSSProperties
          }
        >
          <caption className="sr-only">Recent store payment transactions</caption>
          <thead className="bg-neutral-50/90 text-neutral-500 border-b border-black/[0.06]">
            <tr>
              <th scope="col" className="py-2.5 px-2 font-semibold">
                Order
              </th>
              <th scope="col" className="py-2.5 px-2 font-semibold">
                Customer
              </th>
              <th scope="col" className="py-2.5 px-2 font-semibold">
                Method
              </th>
              <th scope="col" className="py-2.5 px-2 font-semibold">
                Status
              </th>
              <th scope="col" className="py-2.5 px-2 font-semibold text-right">
                Amount
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {payments.slice(0, 6).map((pay) => (
              <tr key={pay.id} className="hover:bg-neutral-50/90 transition-colors">
                <th scope="row" className="py-2.5 px-2 font-mono-num font-bold text-neutral-900">
                  <div className="flex items-center justify-between gap-2">
                    <span>#{pay.orderNumber}</span>
                    {canManagePayments && (
                      <button
                        type="button"
                        onClick={() => void onToggleReconcile(pay.id)}
                        className={`lg:hidden inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                          pay.reconciled
                            ? 'bg-emerald-50 text-[#15803D]'
                            : 'bg-[#FFF8DB] text-[#B45309]'
                        }`}
                      >
                        {pay.reconciled ? <Check className="w-2.5 h-2.5" /> : null}
                        {pay.reconciled ? 'Settled' : 'Mark Settled'}
                      </button>
                    )}
                  </div>
                </th>
                <td className="py-2.5 px-2 text-neutral-700 font-medium">{pay.customerName}</td>
                <td className="py-2.5 px-2 text-neutral-600">{pay.method.replace('_', ' ')}</td>
                <td className="py-2.5 px-2">
                  <span
                    className={`inline-flex items-center gap-1 font-semibold capitalize ${
                      pay.status === 'success'
                        ? 'text-[#15803D]'
                        : pay.status === 'failed'
                          ? 'text-red-700'
                          : 'text-[#B45309]'
                    }`}
                  >
                    {pay.status === 'success' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : pay.status === 'failed' ? (
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    {pay.status}
                  </span>
                </td>
                <td className="py-2.5 px-2 text-right font-mono-num font-bold text-neutral-950">
                  {formatINR(pay.amount)}
                </td>
              </tr>
            ))}
            {payments.length === 0 && (
              <tr className="empty-row">
                <td colSpan={5} className="empty-cell py-8 text-center text-xs text-neutral-500">
                  No recent transactions available yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export const CustomersAndMovementsWidget: React.FC<{
  topCustomers: CustomerRecord[];
  recentMovements: InventoryMovement[];
  canViewCustomers: boolean;
  canViewInventory: boolean;
  onNavigate: (target: OverviewNavTarget) => void;
}> = ({
  topCustomers,
  recentMovements,
  canViewCustomers,
  canViewInventory,
  onNavigate,
}) => {
  if (!canViewCustomers && !canViewInventory) {
    return null;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Top Neighbourhood Customers (Strictly gated by customer role permission) */}
      {canViewCustomers && (
        <section className="dashboard-ops-panel apple-surface rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-extrabold text-neutral-950">Top Repeat Customers</h2>
                <p className="text-[11px] text-neutral-500">Loyal neighbourhood shoppers by spend</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('customers')}
              className="apple-btn touch-target inline-flex items-center gap-1 text-xs font-bold text-[#0A6B19] hover:text-[#0C831F] rounded-full px-3 py-1 hover:bg-[#F0F9F1] cursor-pointer"
            >
              Directory
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="divide-y divide-neutral-100">
            {topCustomers.map((c) => {
              const initials = c.name
                .split(/\s+/)
                .slice(0, 2)
                .map((w) => w[0]?.toUpperCase() || '')
                .join('');
              return (
                <div key={c.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-[#F0F9F1] border border-[#0C831F]/20 text-[#0A6B19] font-extrabold text-[11px] flex items-center justify-center shrink-0">
                      {initials || 'DK'}
                    </span>
                    <div className="min-w-0">
                      <p className="font-bold text-neutral-900 truncate">{c.name}</p>
                      <p className="text-[11px] text-neutral-500 truncate">
                        {c.addresses[0]?.area || 'Local'} · {c.totalOrders} order
                        {c.totalOrders === 1 ? '' : 's'}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="font-mono-num font-extrabold text-neutral-950">
                      {formatINR(c.totalSpent)}
                    </p>
                    {c.totalOrders > 1 && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#15803D]">
                        <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                        Repeat
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Recent Stock Movements Feed (Strictly gated by inventory permission) */}
      {canViewInventory && (
        <section className="dashboard-ops-panel apple-surface rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-extrabold text-neutral-950">Latest Stock Activity</h2>
              <p className="text-[11px] text-neutral-500">Recent restocks, deductions &amp; audits</p>
            </div>
          </div>
          {canViewInventory && (
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="apple-btn touch-target inline-flex items-center gap-1 text-xs font-bold text-[#0A6B19] hover:text-[#0C831F] rounded-full px-3 py-1 hover:bg-[#F0F9F1] cursor-pointer"
            >
              Stock ledger
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="divide-y divide-neutral-100">
          {recentMovements.map((m) => {
            const positive = m.quantityDelta >= 0;
            return (
              <div key={m.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-neutral-900 truncate">{m.productName}</p>
                  <p className="text-[11px] text-neutral-500 truncate">
                    <span className="capitalize font-semibold">{m.type.replace('_', ' ')}</span> ·{' '}
                    {m.reason}
                  </p>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <p
                    className={`font-mono-num font-extrabold ${
                      positive ? 'text-[#15803D]' : 'text-red-700'
                    }`}
                  >
                    {positive ? `+${m.quantityDelta}` : m.quantityDelta}
                  </p>
                  <p className="text-[11px] text-neutral-500">Bal: {m.newStock}</p>
                </div>
              </div>
            );
          })}
          {recentMovements.length === 0 && (
            <p className="text-xs text-neutral-500 py-6 text-center">No stock movements logged yet.</p>
          )}
        </div>
      </section>
      )}
    </div>
  );
};
