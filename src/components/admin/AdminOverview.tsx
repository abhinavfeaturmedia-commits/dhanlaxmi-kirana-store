import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../../context/StoreContext';
import { formatIsoDate, getTodayIso } from '../../utils/calendar';
import {
  computeDashboardAnalytics,
  type DashboardAnalyticsResult,
  type DashboardDateRange,
} from '../../utils/dashboardAnalytics';
import { hasRolePermission } from '../../utils/pricing';
import { DatePicker } from '../ui/DatePicker';
import {
  CategorySalesChart,
  PaymentMixChart,
  RevenueTrendChart,
  TopProductsWidget,
  ZonesAndCouponsWidget,
} from './DashboardCharts';
import {
  CustomersAndMovementsWidget,
  InventoryHealthWidget,
  KpiBentoGrid,
  OrderPipelineWidget,
  RecentTransactionsWidget,
  StorePulseBanner,
  type OverviewNavTarget,
} from './DashboardWidgets';

interface AdminOverviewProps {
  onNavigate: (section: OverviewNavTarget) => void;
}

const DATE_RANGE_OPTIONS: Array<{ key: DashboardDateRange; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: '7d', label: '7 Days' },
  { key: '30d', label: '30 Days' },
  { key: 'all', label: 'All Time' },
  { key: 'custom', label: 'Custom' },
];

export const AdminOverview: React.FC<AdminOverviewProps> = ({ onNavigate }) => {
  const {
    orders,
    products,
    categories,
    payments,
    refunds,
    customers,
    deliveryZones,
    coupons,
    movements,
    storeSettings,
    activeStaffRole,
    syncVersions,
    fetchAdminOverviewMetrics,
    adjustInventory,
    togglePaymentReconciled,
  } = useStore();

  const [range, setRange] = useState<DashboardDateRange>('7d');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return formatIsoDate(d.getFullYear(), d.getMonth(), d.getDate());
  });
  const [customEnd, setCustomEnd] = useState(() => getTodayIso());
  const [serverAnalytics, setServerAnalytics] = useState<DashboardAnalyticsResult | null>(null);

  useEffect(() => {
    let active = true;
    void fetchAdminOverviewMetrics({ range, customStart, customEnd })
      .then((res) => {
        if (active && res) setServerAnalytics(res);
      })
      .catch(() => {
        if (active) setServerAnalytics(null);
      });
    return () => {
      active = false;
    };
  }, [
    fetchAdminOverviewMetrics,
    range,
    customStart,
    customEnd,
    syncVersions.ordersVersion,
    syncVersions.catalogVersion,
  ]);

  const rangeScrollerRef = useRef<HTMLDivElement>(null);

  // Fallback scrollability fade classes when scroll-driven animations are unsupported (tabs guide)
  useEffect(() => {
    const scroller = rangeScrollerRef.current;
    if (!scroller) return;
    if (typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline', 'scroll()')) {
      return;
    }

    const first = scroller.firstElementChild;
    const last = scroller.lastElementChild;
    if (!first || !last) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, intersectionRatio } of entries) {
          scroller.classList.toggle(
            target === first ? 'more-start' : 'more-end',
            intersectionRatio < 1
          );
        }
      },
      { root: scroller, threshold: 1, rootMargin: '1px' }
    );

    observer.observe(first);
    observer.observe(last);
    return () => observer.disconnect();
  }, []);

  const handleSelectRange = (nextRange: DashboardDateRange, btn: HTMLButtonElement) => {
    setRange(nextRange);
    btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const localAnalytics = useMemo(
    () =>
      computeDashboardAnalytics({
        orders,
        products,
        categories,
        payments,
        refunds,
        customers,
        deliveryZones,
        coupons,
        movements,
        storeSettings,
        range,
        customStart,
        customEnd,
      }),
    [
      orders,
      products,
      categories,
      payments,
      refunds,
      customers,
      deliveryZones,
      coupons,
      movements,
      storeSettings,
      range,
      customStart,
      customEnd,
    ]
  );

  const analytics = serverAnalytics || localAnalytics;

  const canViewOrders = hasRolePermission(activeStaffRole, 'orders');
  const canViewInventory = hasRolePermission(activeStaffRole, 'inventory');
  const canViewPayments = hasRolePermission(activeStaffRole, 'payments');
  const canViewCustomers = hasRolePermission(activeStaffRole, 'customers');

  const activeZonesCount = deliveryZones.filter((z) => z.active).length;
  const activeCouponsCount = coupons.filter((c) => c.active).length;

  const handleQuickRestock = async (productId: string, productName: string) => {
    await adjustInventory({
      productId,
      type: 'stock_in',
      quantity: 10,
      reason: `Quick +10 restock for ${productName} from Overview`,
    });
  };

  return (
    <div className="dashboard-shell space-y-5 sm:space-y-6">
      {/* Header & Mobile-First Scrollable Date Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-extrabold text-neutral-950 tracking-tight">
            Store Overview
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Live revenue, profit margins, order pipeline, aisle performance &amp; inventory health
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0">
          <div
            ref={rangeScrollerRef}
            role="group"
            aria-label="Dashboard date range"
            className="tabs-fade-scroller apple-segmented inline-flex max-w-full"
          >
            {DATE_RANGE_OPTIONS.map(({ key, label }) => {
              const active = range === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-active={active}
                  aria-pressed={active}
                  onClick={(e) => handleSelectRange(key, e.currentTarget)}
                  className={`apple-segmented-item touch-target px-3 sm:px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    active ? 'text-neutral-950' : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {range === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 text-xs animate-fade-up w-full sm:w-auto">
              <DatePicker
                value={customStart}
                onChange={(val) => {
                  setCustomStart(val);
                  if (val > customEnd) setCustomEnd(val);
                }}
                ariaLabel="Start date"
                surface="white"
                size="sm"
                align="left"
                className="flex-1 min-w-[132px] sm:flex-none sm:min-w-[148px]"
              />
              <span className="text-neutral-400 font-medium">to</span>
              <DatePicker
                value={customEnd}
                onChange={(val) => {
                  setCustomEnd(val);
                  if (val < customStart) setCustomStart(val);
                }}
                ariaLabel="End date"
                surface="white"
                size="sm"
                align="right"
                className="flex-1 min-w-[132px] sm:flex-none sm:min-w-[148px]"
              />
            </div>
          )}
        </div>
      </div>

      {/* Live Store Pulse & Quick Actions */}
      <StorePulseBanner
        storeSettings={storeSettings}
        kpis={analytics.kpis}
        inventoryHealth={analytics.inventoryHealth}
        activeZonesCount={activeZonesCount}
        activeCouponsCount={activeCouponsCount}
        canViewOrders={canViewOrders}
        canViewInventory={canViewInventory}
        canViewPayments={canViewPayments}
        onNavigate={onNavigate}
      />

      {/* 6-Metric Subgrid KPI Bento Grid */}
      <KpiBentoGrid kpis={analytics.kpis} canViewFinance={canViewOrders || canViewPayments} />

      {/* Primary Charts Row: Revenue & Profit Trend + Order Pipeline */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {(canViewOrders || canViewPayments) && (
          <div className="lg:col-span-2 min-w-0">
            <RevenueTrendChart
              series={analytics.revenueSeries}
              windowLabel={analytics.windowLabel}
              hasAnyRevenue={analytics.kpis.activeOrdersCount > 0}
              onQuickResetRange={() => setRange('7d')}
            />
          </div>
        )}
        <div className="min-w-0">
          <OrderPipelineWidget
            stages={analytics.orderPipeline}
            totalOrders={analytics.kpis.totalOrders}
            canViewOrders={canViewOrders}
            onOpenOrders={() => onNavigate('orders')}
          />
        </div>
      </div>

      {/* Secondary Analytics Grid: Category Donut, Payment Mix, Top Products, Delivery Zones & Coupons */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <TopProductsWidget products={analytics.topProducts} />
        {(canViewOrders || canViewPayments) && (
          <CategorySalesChart
            categories={analytics.categoryBreakdown}
            totalRevenue={analytics.kpis.revenue}
          />
        )}
        {canViewPayments && (
          <PaymentMixChart
            payments={analytics.paymentBreakdown}
            pendingCollectionAmount={analytics.kpis.pendingCollectionAmount}
            unreconciledCount={analytics.kpis.unreconciledCount}
            canViewPayments={canViewPayments}
            onOpenPayments={() => onNavigate('payments')}
          />
        )}
        {(canViewOrders || canViewPayments) && (
          <ZonesAndCouponsWidget
            zones={analytics.zoneBreakdown}
            coupons={analytics.couponUsage}
            couponDiscountTotal={analytics.kpis.couponDiscountTotal}
          />
        )}
      </div>

      {/* Actionable Operations Row: Inventory Health (+10 Restock) + Date-Filtered Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {canViewInventory && (
          <InventoryHealthWidget
            health={analytics.inventoryHealth}
            canManageInventory={canViewInventory}
            onQuickRestock={handleQuickRestock}
            onOpenInventory={() => onNavigate('inventory')}
          />
        )}
        {canViewPayments && (
          <RecentTransactionsWidget
            payments={analytics.filteredPayments}
            canManagePayments={canViewPayments}
            onToggleReconcile={togglePaymentReconciled}
            onOpenPayments={() => onNavigate('payments')}
          />
        )}
      </div>

      {/* Neighbourhood Loyalty & Stock Movement Feed */}
      <CustomersAndMovementsWidget
        topCustomers={analytics.topCustomers}
        recentMovements={analytics.recentMovements}
        canViewCustomers={canViewCustomers}
        canViewInventory={canViewInventory}
        onNavigate={onNavigate}
      />
    </div>
  );
};
