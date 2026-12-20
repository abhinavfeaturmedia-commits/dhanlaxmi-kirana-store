import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Bike, CheckCircle, ExternalLink, Loader2, MapPin, Phone, Printer, RefreshCw, ShieldCheck, X, XCircle } from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { extractDeliverySlotNote, stripDeliverySlotTag } from '../../utils/calendar';
import {
  buildGoogleMapsDirectionsUrl,
  formatDistanceLabel,
  getAddressCoords,
  getAddressDistanceKm,
  getLocationSourceBadge,
  getStoreCoords,
} from '../../utils/location';
import { canTransitionOrderStatus, formatINR, ORDER_STATUS_SEQUENCE } from '../../utils/pricing';
import { PaginationBar } from '../ui/PaginationBar';
import { SelectDropdown } from '../ui/SelectDropdown';
import { StoreLogo } from '../StoreLogo';
import type { Order, OrderStatus } from '../../types/commerce';

const AdminOrdersMap = React.lazy(() => import('../maps/AdminOrdersMap'));

const STATUS_TABS: Array<{ key: 'all' | OrderStatus; label: string }> = [
  { key: 'all', label: 'All Orders' },
  { key: 'Order Placed', label: 'New' },
  { key: 'Order Accepted', label: 'Accepted' },
  { key: 'Processing', label: 'Processing' },
  { key: 'Packed', label: 'Packed' },
  { key: 'Ready for Delivery', label: 'Ready' },
  { key: 'Out for Delivery', label: 'Out for Delivery' },
  { key: 'Delivered', label: 'Delivered' },
  { key: 'Cancelled', label: 'Cancelled' },
];

export const AdminOrders: React.FC = () => {
  const {
    orders,
    staff,
    storeSettings,
    isVerifiedOwner,
    syncVersions,
    fetchAdminOrdersPage,
    updateOrderStatus,
    assignOrderDriver,
    verifyUpiPayment,
    initiateOrderRefund,
  } = useStore();

  const activeDrivers = useMemo(
    () => staff.filter((s) => s.role === 'delivery_driver' && s.active),
    [staff]
  );

  const [statusTab, setStatusTab] = useState<'all' | OrderStatus>('all');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [serverPage, setServerPage] = useState<{
    items: Order[];
    total: number;
    totalPages: number;
  } | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 220);
    return () => window.clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [statusTab]);

  useEffect(() => {
    let active = true;
    setLoadingPage(true);
    void fetchAdminOrdersPage({
      status: statusTab,
      search: debouncedSearch,
      page,
      limit: 30,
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
    fetchAdminOrdersPage,
    statusTab,
    debouncedSearch,
    page,
    syncVersions.ordersVersion,
  ]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [showOrdersMap, setShowOrdersMap] = useState(false);
  const [invoiceOrder, setInvoiceOrder] = useState<Order | null>(null);
  const [refundDialogState, setRefundDialogState] = useState<{
    order: Order;
    amount: string;
    reason: string;
    cancelAndRestock: boolean;
    error?: string | null;
    submitting?: boolean;
  } | null>(null);

  const refundDialogRef = useRef<HTMLDialogElement>(null);
  const refundTitleId = useId();

  useEffect(() => {
    const dlg = refundDialogRef.current;
    if (!dlg) return;
    if (refundDialogState && !dlg.open) {
      dlg.showModal();
    } else if (!refundDialogState && dlg.open) {
      dlg.close();
    }
  }, [refundDialogState]);

  useEffect(() => {
    const dlg = refundDialogRef.current;
    if (!dlg) return;
    const onClose = () => {
      dlg.returnValue = '';
      setRefundDialogState(null);
    };
    dlg.addEventListener('close', onClose);
    return () => dlg.removeEventListener('close', onClose);
  }, []);

  useEffect(() => {
    if (!selectedOrderId && !invoiceOrder) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (invoiceOrder) setInvoiceOrder(null);
        else if (selectedOrderId) setSelectedOrderId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedOrderId, invoiceOrder]);

  const localFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusTab !== 'all' && o.status !== statusTab) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerPhone.includes(q)
      );
    });
  }, [orders, statusTab, search]);

  const filtered = serverPage ? serverPage.items : localFiltered.slice((page - 1) * 30, page * 30);
  const totalOrdersCount = serverPage ? serverPage.total : localFiltered.length;
  const totalPages = serverPage
    ? serverPage.totalPages
    : Math.max(1, Math.ceil(localFiltered.length / 30));

  const activeOrder =
    orders.find((o) => o.id === selectedOrderId) ||
    filtered.find((o) => o.id === selectedOrderId) ||
    null;

  const getNextStatus = (current: OrderStatus): OrderStatus | null => {
    const idx = ORDER_STATUS_SEQUENCE.indexOf(current);
    if (idx === -1 || idx >= ORDER_STATUS_SEQUENCE.length - 1) return null;
    return ORDER_STATUS_SEQUENCE[idx + 1];
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-neutral-950">Order Management</h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Accept orders, deduct inventory automatically, progress dispatch stages, refund, and print invoices
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setShowOrdersMap((v) => !v)}
            className={`apple-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold min-h-[40px] cursor-pointer border ${
              showOrdersMap
                ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                : 'bg-white border-[#EAECEF] text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            <MapPin className="w-3.5 h-3.5 text-[#0C831F]" />
            {showOrdersMap ? 'Hide Map' : 'View on Map'}
          </button>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search order #, customer, phone..."
            aria-label="Search orders"
            className="apple-input rounded-full px-4 py-2 text-xs sm:text-sm w-full sm:w-auto sm:min-w-[240px] min-h-[40px]"
          />
        </div>
      </div>

      {showOrdersMap && (
        <React.Suspense
          fallback={
            <div className="apple-surface rounded-2xl p-6 flex items-center justify-center gap-2 text-xs text-neutral-600 h-60">
              <Loader2 className="w-4 h-4 animate-spin text-[#0C831F]" />
              Loading free OpenStreetMap orders overview...
            </div>
          }
        >
          <AdminOrdersMap
            orders={filtered}
            storeSettings={storeSettings}
            onSelectOrder={(orderId) => setSelectedOrderId(orderId)}
          />
        </React.Suspense>
      )}

      {/* Status Filter Tabs */}
      <div className="tabs-fade-scroller flex items-center gap-1.5 pb-1">
        {STATUS_TABS.map((t) => {
          const count =
            t.key === 'all' ? orders.length : orders.filter((o) => o.status === t.key).length;
          const active = statusTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setStatusTab(t.key)}
              className={`apple-btn px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#0C831F] text-white shadow-[0_6px_16px_-4px_rgba(12,131,31,0.35)]'
                  : 'bg-white border border-[#EAECEF] text-neutral-700 hover:bg-[#F0F9F1]/60 hover:border-[#0C831F]/30'
              }`}
            >
              {t.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Orders Table (Responsive mobile stacked cards via @container) */}
      <div className="apple-surface rounded-2xl overflow-hidden p-2 sm:p-0">
        <div
          tabIndex={0}
          role="region"
          aria-label="Order management table"
          className="responsive-table-region"
        >
          <table
            className="responsive-table orders-compact-mobile text-xs"
            style={
              {
                '--col-2': '"Customer"',
                '--col-3': '"Items"',
                '--col-4': '"Payment"',
                '--col-5': '"Status"',
                '--col-6': '"Total"',
                '--col-7': '"Actions"',
              } as React.CSSProperties
            }
          >
            <caption className="sr-only">Store orders and fulfillment status</caption>
            <thead className="bg-neutral-50/95 border-b border-neutral-200/80 text-neutral-500">
              <tr>
                <th scope="col" className="px-4 py-3.5 font-semibold">Order</th>
                <th scope="col" className="px-4 py-3.5 font-semibold">Customer</th>
                <th scope="col" className="px-4 py-3.5 font-semibold">Items</th>
                <th scope="col" className="px-4 py-3.5 font-semibold">Payment</th>
                <th scope="col" className="px-4 py-3.5 font-semibold">Status</th>
                <th scope="col" className="px-4 py-3.5 font-semibold text-right">Total</th>
                <th scope="col" className="px-4 py-3.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filtered.map((o) => {
                const nextStatus = getNextStatus(o.status);
                const bookedSlot = extractDeliverySlotNote(o.deliveryAddress.instructions);
                return (
                  <tr key={o.id} className="transition-colors duration-150 hover:bg-neutral-50/80">
                    <th scope="row" className="px-4 py-3.5 font-normal">
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(o.id)}
                        className="font-mono-num font-bold text-[#0A6B19] hover:underline cursor-pointer"
                      >
                        #{o.orderNumber}
                      </button>
                      <div className="text-[11px] text-neutral-400">
                        {new Date(o.createdAt).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}
                      </div>
                      {(o.deliverySlot || bookedSlot) && (
                        <div className="mt-1 inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-[#15803D]">
                          {o.deliverySlot || bookedSlot?.label}
                        </div>
                      )}
                    </th>
                    <td className="px-4 py-3.5">
                      <div>
                        <p className="font-semibold text-neutral-900">{o.customerName}</p>
                        <p className="text-[11px] text-neutral-500 font-mono-num">+91 {o.customerPhone}</p>
                        {(() => {
                          const dist = getAddressDistanceKm(o.deliveryAddress, storeSettings);
                          if (dist === null) return null;
                          const beyond = storeSettings.deliveryRadiusKm > 0 && dist > storeSettings.deliveryRadiusKm;
                          return (
                            <span
                              className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                                beyond
                                  ? 'bg-red-50 border-red-200 text-red-700'
                                  : 'bg-[#F0F9F1] border-[#0C831F]/25 text-[#0C831F]'
                              }`}
                            >
                              <MapPin className="w-2.5 h-2.5" />
                              ~{formatDistanceLabel(dist)}
                            </span>
                          );
                        })()}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-neutral-600">
                      {o.itemsSnapshot.length} SKU{o.itemsSnapshot.length === 1 ? '' : 's'}
                    </td>
                    <td className="px-4 py-3.5">
                      <div>
                        <p className="font-medium text-neutral-800">{o.paymentMethod.replace('_', ' ')}</p>
                        <p
                          className={`text-[11px] font-semibold ${
                            o.paymentStatus === 'pending'
                              ? 'text-amber-700'
                              : o.paymentStatus === 'paid'
                                ? 'text-[#15803D]'
                                : o.paymentStatus === 'refunded'
                                  ? 'text-purple-700'
                                  : o.paymentStatus === 'failed'
                                    ? 'text-red-700'
                                    : 'text-neutral-500'
                          }`}
                        >
                          {o.paymentStatus === 'pending'
                            ? 'Pending UTR Verification'
                            : o.paymentStatus === 'cod_pending'
                              ? 'Pay at Doorstep'
                              : o.paymentStatus.replace('_', ' ')}
                          {o.codCollectionMethod ? ` (${o.codCollectionMethod.replace('_', ' ')})` : ''}
                        </p>
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          o.status === 'Delivered'
                            ? 'bg-emerald-50 text-[#15803D]'
                            : o.status === 'Cancelled'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {o.status}
                      </span>
                      {o.assignedDriverName && (
                        <p className="text-[11px] text-neutral-500 mt-0.5 inline-flex items-center gap-1">
                          <Bike className="w-3 h-3 text-[#0C831F]" />
                          {o.assignedDriverName}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono-num font-bold text-neutral-950">
                      {formatINR(o.grandTotal)}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                        {o.status === 'Order Placed' && (
                          <button
                            type="button"
                            onClick={() => void updateOrderStatus(o.id, 'Order Accepted', 'Accepted by store')}
                            className="apple-btn-primary rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                          >
                            Accept
                          </button>
                        )}
                        {o.status !== 'Order Placed' && nextStatus && (
                          <button
                            type="button"
                            onClick={() => void updateOrderStatus(o.id, nextStatus)}
                            className="apple-btn rounded-full border border-[#0C831F]/30 bg-[#F0F9F1] text-[#0A6B19] px-3 py-1.5 text-[11px] font-semibold hover:bg-emerald-100/80 cursor-pointer"
                          >
                            Mark {nextStatus}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(o.id)}
                          className="apple-btn-secondary rounded-full px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                        >
                          Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr className="empty-row">
                  <td colSpan={7} className="empty-cell px-6 py-10 text-center text-xs text-neutral-500">
                    No orders matched this status tab or search query.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          page={page}
          totalPages={totalPages}
          totalItems={totalOrdersCount}
          itemLabel="orders"
          disabled={loadingPage}
          onPageChange={setPage}
        />
      </div>

      {/* Order Detail Drawer */}
      {activeOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex justify-end animate-backdrop-in"
          role="dialog"
          aria-modal="true"
          aria-label={`Order ${activeOrder.orderNumber}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedOrderId(null);
          }}
        >
          <div className="bg-white w-full max-w-lg h-dvh flex flex-col border-l border-neutral-200/80 shadow-2xl animate-sheet-in">
            <div className="apple-glass px-5 py-4 border-b border-neutral-200/80 flex items-center justify-between">
              <div>
                <p className="font-mono-num text-sm font-bold text-neutral-950">
                  Order #{activeOrder.orderNumber}
                </p>
                <p className="text-xs text-neutral-500">
                  {activeOrder.status} · {activeOrder.inventoryDeducted ? 'Inventory deducted' : 'Inventory pending'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close order details"
                onClick={() => setSelectedOrderId(null)}
                className="apple-btn w-9 h-9 rounded-full bg-neutral-100/90 text-neutral-600 hover:bg-neutral-200/80 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {/* Status Action Controls */}
              <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-4 space-y-3">
                <label className="block font-semibold text-neutral-800">Update Order Status</label>
                <div className="flex gap-2">
                  <SelectDropdown
                    value={activeOrder.status}
                    onChange={(val) => void updateOrderStatus(activeOrder.id, val)}
                    ariaLabel="Update order status"
                    surface="white"
                    size="sm"
                    className="flex-1 min-h-[38px]"
                    options={[...ORDER_STATUS_SEQUENCE, 'Cancelled' as OrderStatus].map((st) => ({
                      value: st,
                      label: st,
                      disabled: !canTransitionOrderStatus(activeOrder.status, st, isVerifiedOwner),
                    }))}
                  />
                  <button
                    type="button"
                    onClick={() => setInvoiceOrder(activeOrder)}
                    className="apple-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-semibold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Invoice
                  </button>
                </div>

                {/* Assign Delivery Partner */}
                {!['Delivered', 'Cancelled'].includes(activeOrder.status) && activeDrivers.length > 0 && (
                  <div className="pt-2 border-t border-neutral-200/70 space-y-1.5">
                    <label className="block font-semibold text-neutral-800">
                      Assign Delivery Partner
                    </label>
                    <div className="flex gap-2">
                      <SelectDropdown
                        value={activeOrder.assignedDriverId || ''}
                        placeholder="Choose delivery partner..."
                        onChange={(driverId) => void assignOrderDriver(activeOrder.id, driverId)}
                        ariaLabel="Assign delivery partner"
                        surface="white"
                        size="sm"
                        className="flex-1 min-h-[38px]"
                        options={activeDrivers.map((d) => ({
                          value: d.firebaseUid || d.id,
                          label: d.phone ? `${d.name} (+91 ${d.phone})` : d.name,
                        }))}
                      />
                      {activeOrder.assignedDriverId &&
                        ['Packed', 'Ready for Delivery'].includes(activeOrder.status) && (
                        <button
                          type="button"
                          onClick={() =>
                            void updateOrderStatus(
                              activeOrder.id,
                              'Out for Delivery',
                              `Dispatched with ${activeOrder.assignedDriverName || 'delivery partner'}`
                            )
                          }
                          className="apple-btn-primary rounded-xl px-3 py-2 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                        >
                          Dispatch Now
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {activeOrder.paymentStatus === 'pending' && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-amber-950 flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 text-amber-700" />
                          UTR / Reference Awaiting Store Verification
                        </p>
                        <p className="text-[11px] font-mono-num font-semibold text-neutral-800 mt-0.5">
                          Ref: {activeOrder.paymentTransactionId || 'Pending'}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void verifyUpiPayment(activeOrder.id, 'approve')}
                        className="apple-btn-primary inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Verify UTR &amp; Mark Paid
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void verifyUpiPayment(
                            activeOrder.id,
                            'reject',
                            'UTR reference not credited in store bank statement'
                          )
                        }
                        className="apple-btn rounded-full border border-red-200 bg-white px-3 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-50 cursor-pointer"
                      >
                        Reject UTR
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {activeOrder.status === 'Order Placed' && (
                    <button
                      type="button"
                      onClick={() => void updateOrderStatus(activeOrder.id, 'Order Accepted')}
                      className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold cursor-pointer"
                    >
                      <CheckCircle className="w-3.5 h-3.5" />
                      Accept Order
                    </button>
                  )}
                  {!['Delivered', 'Cancelled'].includes(activeOrder.status) && (
                    <button
                      type="button"
                      onClick={() => void updateOrderStatus(activeOrder.id, 'Cancelled', 'Cancelled by store admin')}
                      className="apple-btn inline-flex items-center gap-1.5 rounded-full bg-red-50 border border-red-200 px-3.5 py-1.5 font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Cancel Order
                    </button>
                  )}
                  {(activeOrder.paymentStatus === 'paid' ||
                    activeOrder.paymentStatus === 'refund_pending') &&
                    Math.max(0, activeOrder.grandTotal - (activeOrder.refundedAmount || 0)) > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const maxRefundable = Math.max(
                          0,
                          Math.round(
                            (activeOrder.grandTotal - (activeOrder.refundedAmount || 0)) * 100
                          ) / 100
                        );
                        setRefundDialogState({
                          order: activeOrder,
                          amount: String(maxRefundable),
                          reason: `Bank refund for #${activeOrder.orderNumber}`,
                          cancelAndRestock: activeOrder.status !== 'Delivered' && activeOrder.status !== 'Cancelled',
                          error: null,
                          submitting: false,
                        });
                      }}
                      className="apple-btn inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1.5 font-semibold text-amber-800 hover:bg-amber-100 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {activeOrder.paymentStatus === 'refund_pending'
                        ? 'Complete Bank Refund'
                        : 'Initiate Bank Refund'}
                    </button>
                  )}
                  <a
                    href={`tel:${activeOrder.customerPhone}`}
                    className="apple-btn-secondary inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold"
                  >
                    <Phone className="w-3.5 h-3.5 text-[#0C831F]" />
                    Call Customer
                  </a>
                </div>
              </div>

              {/* Customer & Address */}
              <div className="rounded-2xl border border-neutral-200/80 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2 mb-1.5">
                  <h3 className="font-bold text-neutral-900">Customer &amp; Delivery Address</h3>
                  <a
                    href={buildGoogleMapsDirectionsUrl(
                      activeOrder.deliveryAddress,
                      getStoreCoords(storeSettings)
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/25 px-2.5 py-1 text-[11px] font-bold text-[#0C831F] hover:bg-emerald-100/70"
                  >
                    <MapPin className="w-3 h-3" />
                    <span>{getAddressCoords(activeOrder.deliveryAddress) ? 'Open Route' : 'Search Map'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
                <p className="font-semibold text-neutral-800">{activeOrder.customerName}</p>
                <p className="font-mono-num text-neutral-600">+91 {activeOrder.customerPhone}</p>
                <p className="text-neutral-600 mt-1 leading-relaxed">
                  {activeOrder.deliveryAddress.houseFlat}, {activeOrder.deliveryAddress.street},{' '}
                  {activeOrder.deliveryAddress.area}, {activeOrder.deliveryAddress.city} -{' '}
                  {activeOrder.deliveryAddress.pincode}
                </p>
                {(() => {
                  const dist = getAddressDistanceKm(activeOrder.deliveryAddress, storeSettings);
                  const hasPin = Boolean(getAddressCoords(activeOrder.deliveryAddress));
                  if (dist === null && !hasPin) return null;
                  const beyond =
                    dist !== null &&
                    storeSettings.deliveryRadiusKm > 0 &&
                    dist > storeSettings.deliveryRadiusKm;
                  return (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      {dist !== null && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 border ${
                            beyond
                              ? 'bg-red-50 border-red-200 text-red-700'
                              : 'bg-[#F0F9F1] border-[#0C831F]/25 text-[#0C831F]'
                          }`}
                        >
                          ~{formatDistanceLabel(dist)} from store
                          {beyond ? ` (beyond ${storeSettings.deliveryRadiusKm} km)` : ''}
                        </span>
                      )}
                      {hasPin && (
                        <span className="rounded-full bg-[#F4F6FB] border border-[#DCE1EA] px-2.5 py-0.5 text-neutral-700">
                          {getLocationSourceBadge(activeOrder.deliveryAddress.locationSource)}
                        </span>
                      )}
                    </div>
                  );
                })()}
                {activeOrder.deliveryAddress.instructions && (
                  (() => {
                    const bookedSlot = extractDeliverySlotNote(activeOrder.deliveryAddress.instructions);
                    const extraNote = stripDeliverySlotTag(activeOrder.deliveryAddress.instructions);
                    return (
                      <div className="mt-2 space-y-1">
                        {bookedSlot && (
                          <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-bold text-[#15803D]">
                            Booked Delivery: {bookedSlot.label}
                          </span>
                        )}
                        {extraNote && (
                          <p className="text-neutral-500">Note: {extraNote}</p>
                        )}
                      </div>
                    );
                  })()
                )}
              </div>

              {/* Snapshot Items with Full Itemized Bill Breakdown */}
              <div>
                <h3 className="font-bold text-neutral-900 mb-2">Historical Order Snapshot</h3>
                <div className="divide-y divide-neutral-100 border border-neutral-200/80 rounded-2xl px-4 bg-white">
                  {activeOrder.itemsSnapshot.map((item) => (
                    <div key={item.id} className="py-2.5 flex justify-between gap-2">
                      <span className="text-neutral-700">
                        {item.productName} · {item.variantLabel} × {item.quantity}
                      </span>
                      <span className="font-mono-num font-semibold text-neutral-900 shrink-0">{formatINR(item.lineTotal)}</span>
                    </div>
                  ))}
                  <div className="py-2.5 space-y-1 text-[11px] tabular-nums">
                    <div className="flex justify-between text-neutral-700 font-medium">
                      <span>Items Subtotal</span>
                      <span className="font-mono-num">
                        {formatINR(
                          activeOrder.subtotal > 0
                            ? activeOrder.subtotal
                            : activeOrder.itemsSnapshot.reduce((sum, it) => sum + it.lineTotal, 0)
                        )}
                      </span>
                    </div>
                    {activeOrder.discountTotal > 0 && (
                      <div className="flex justify-between text-[#0C831F] font-semibold">
                        <span>
                          Coupon Discount{activeOrder.couponCode ? ` (${activeOrder.couponCode})` : ''}
                        </span>
                        <span className="font-mono-num">-{formatINR(activeOrder.discountTotal)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-neutral-600">
                      <span>Delivery Fee</span>
                      <span className={`font-mono-num ${activeOrder.deliveryFee === 0 ? 'text-[#0C831F] font-bold' : ''}`}>
                        {activeOrder.deliveryFee === 0 ? 'FREE' : formatINR(activeOrder.deliveryFee)}
                      </span>
                    </div>
                    {Boolean(activeOrder.riderTip) && (
                      <div className="flex justify-between text-[#0C831F] font-semibold">
                        <span>Delivery Partner Tip</span>
                        <span className="font-mono-num">{formatINR(activeOrder.riderTip || 0)}</span>
                      </div>
                    )}
                    {activeOrder.taxTotal > 0 && (
                      <div className="flex justify-between text-neutral-500">
                        <span>Included GST</span>
                        <span className="font-mono-num">{formatINR(activeOrder.taxTotal)}</span>
                      </div>
                    )}
                  </div>
                  <div className="py-3 flex justify-between font-bold text-neutral-950 text-sm">
                    <span>Grand Total</span>
                    <span className="font-mono-num">{formatINR(activeOrder.grandTotal)}</span>
                  </div>
                </div>
              </div>

              {/* Status History */}
              <div>
                <h3 className="font-bold text-neutral-900 mb-2">Status Audit Trail</h3>
                <ul className="space-y-2.5 border-l-2 border-neutral-200 pl-3.5">
                  {activeOrder.statusHistory.map((h, i) => (
                    <li key={`${h.status}-${i}`}>
                      <p className="font-semibold text-neutral-900">{h.status}</p>
                      <p className="text-neutral-500">
                        {new Date(h.timestamp).toLocaleString('en-IN')}
                        {h.note ? ` · ${h.note}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Printable Invoice Modal */}
      {invoiceOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-4 animate-backdrop-in"
          role="dialog"
          aria-modal="true"
          aria-label="Tax Invoice"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInvoiceOrder(null);
          }}
        >
          <div className="apple-modal-panel rounded-3xl max-w-lg w-full p-6 space-y-4 animate-modal-in">
            <div className="flex items-start justify-between border-b border-neutral-200/80 pb-4">
              <div className="flex items-start gap-3">
                <StoreLogo size="md" decorative />
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-neutral-950">{storeSettings.storeName}</h2>
                  <p className="text-xs text-neutral-600">{storeSettings.address}</p>
                  <p className="text-xs text-neutral-500 font-mono-num">
                    GSTIN: {storeSettings.gstNumber} · {storeSettings.phone}
                  </p>
                </div>
              </div>
              <div className="text-right text-xs">
                <p className="font-bold text-neutral-900">TAX INVOICE</p>
                <p className="font-mono-num text-[#0C831F] font-semibold">#{invoiceOrder.orderNumber}</p>
                <p className="text-neutral-500">
                  {new Date(invoiceOrder.createdAt).toLocaleDateString('en-IN')}
                </p>
              </div>
            </div>

            <div className="text-xs text-neutral-700">
              <p className="font-semibold text-neutral-900">Billed To: {invoiceOrder.customerName}</p>
              <p>
                {invoiceOrder.deliveryAddress.houseFlat}, {invoiceOrder.deliveryAddress.street},{' '}
                {invoiceOrder.deliveryAddress.area}, {invoiceOrder.deliveryAddress.city} -{' '}
                {invoiceOrder.deliveryAddress.pincode}
              </p>
              <p className="font-mono-num">Mobile: +91 {invoiceOrder.customerPhone}</p>
            </div>

            <table className="w-full text-xs text-left border-t border-b border-neutral-200/80">
              <thead>
                <tr className="border-b border-neutral-100 text-neutral-500">
                  <th className="py-2">Item</th>
                  <th className="py-2 text-right">Qty</th>
                  <th className="py-2 text-right">Rate</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {invoiceOrder.itemsSnapshot.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2">
                      {item.productName} ({item.variantLabel})
                    </td>
                    <td className="py-2 text-right font-mono-num">{item.quantity}</td>
                    <td className="py-2 text-right font-mono-num">{formatINR(item.unitPrice)}</td>
                    <td className="py-2 text-right font-mono-num">{formatINR(item.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="space-y-1 text-xs tabular-nums">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatINR(invoiceOrder.subtotal)}</span>
              </div>
              {invoiceOrder.discountTotal > 0 && (
                <div className="flex justify-between text-[#16A34A] font-medium">
                  <span>Discount</span>
                  <span>-{formatINR(invoiceOrder.discountTotal)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Delivery</span>
                <span>{formatINR(invoiceOrder.deliveryFee)}</span>
              </div>
              <div className="flex justify-between text-neutral-500">
                <span>Included GST</span>
                <span>{formatINR(invoiceOrder.taxTotal)}</span>
              </div>
              {invoiceOrder.riderTip ? (
                <div className="flex justify-between text-neutral-600">
                  <span>Rider Tip</span>
                  <span>{formatINR(invoiceOrder.riderTip)}</span>
                </div>
              ) : null}
              <div className="flex justify-between font-bold text-sm pt-2 border-t border-neutral-200/80">
                <span>Total ({invoiceOrder.paymentMethod.replace('_', ' ')})</span>
                <span>{formatINR(invoiceOrder.grandTotal)}</span>
              </div>
            </div>

            <p className="text-[11px] text-neutral-500 text-center pt-2">{storeSettings.invoiceFooter}</p>

            <div className="flex justify-end gap-2 no-print pt-2">
              <button
                type="button"
                onClick={() => setInvoiceOrder(null)}
                className="apple-btn-secondary rounded-full px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="apple-btn-primary inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Print Invoice
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Native <dialog>: Confirmed Partial / Full Refund Workflow */}
      <dialog
        ref={refundDialogRef}
        aria-labelledby={refundTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="blinkit-dialog"
      >
        {refundDialogState && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const maxAllowed = Math.max(
                0,
                Math.round(
                  (refundDialogState.order.grandTotal -
                    (refundDialogState.order.refundedAmount || 0)) *
                    100
                ) / 100
              );
              const amt = Number(refundDialogState.amount);
              if (!Number.isFinite(amt) || amt <= 0 || amt > maxAllowed + 0.01) {
                setRefundDialogState((prev) =>
                  prev ? { ...prev, error: `Enter an amount between ₹1 and ${formatINR(maxAllowed)}.` } : prev
                );
                return;
              }
              setRefundDialogState((prev) => (prev ? { ...prev, submitting: true, error: null } : prev));
              try {
                await initiateOrderRefund(
                  refundDialogState.order.id,
                  amt,
                  refundDialogState.reason.trim() || `Refund for #${refundDialogState.order.orderNumber}`,
                  {
                    cancelAndRestock: refundDialogState.cancelAndRestock,
                  }
                );
                setRefundDialogState(null);
              } catch (err) {
                setRefundDialogState((prev) =>
                  prev
                    ? {
                        ...prev,
                        submitting: false,
                        error: err instanceof Error ? err.message : 'Unable to process refund.',
                      }
                    : prev
                );
              }
            }}
            className="bg-white rounded-3xl p-6 max-w-md w-[min(92vw,26rem)] shadow-2xl border border-[#EAECEF] space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 id={refundTitleId} className="text-base font-extrabold text-neutral-950">
                  Issue Refund · #{refundDialogState.order.orderNumber}
                </h2>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Max refundable:{' '}
                  <strong className="font-mono-num text-neutral-900">
                    {formatINR(
                      Math.max(
                        0,
                        refundDialogState.order.grandTotal - (refundDialogState.order.refundedAmount || 0)
                      )
                    )}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                aria-label="Close refund dialog"
                onClick={() => setRefundDialogState(null)}
                className="w-8 h-8 rounded-full bg-neutral-100 flex items-center justify-center text-neutral-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {refundDialogState.error && (
              <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-red-800 font-semibold">
                {refundDialogState.error}
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="refund-amount-input" className="block font-bold text-neutral-800">
                Refund Amount (INR) *
              </label>
              <input
                id="refund-amount-input"
                type="number"
                step="0.01"
                min="1"
                value={refundDialogState.amount}
                onChange={(e) =>
                  setRefundDialogState((prev) => (prev ? { ...prev, amount: e.target.value } : prev))
                }
                className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2 font-mono-num"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="refund-reason-input" className="block font-bold text-neutral-800">
                Refund Reason *
              </label>
              <input
                id="refund-reason-input"
                type="text"
                required
                value={refundDialogState.reason}
                onChange={(e) =>
                  setRefundDialogState((prev) => (prev ? { ...prev, reason: e.target.value } : prev))
                }
                className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2"
              />
            </div>

            <div className="space-y-2 rounded-xl bg-[#F8FAFC] border border-[#EAECEF] p-3">
              <label className="flex items-center gap-2 font-semibold text-neutral-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={refundDialogState.cancelAndRestock}
                  onChange={(e) =>
                    setRefundDialogState((prev) =>
                      prev ? { ...prev, cancelAndRestock: e.target.checked } : prev
                    )
                  }
                  className="accent-[#0C831F]"
                />
                <span>Also cancel order &amp; restock inventory</span>
              </label>
              <p className="text-[11px] text-neutral-600">
                Refunds are issued back to the customer&apos;s bank account (via Razorpay when live, or recorded as bank refund settled for manual UPI).
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                autoFocus
                onClick={() => setRefundDialogState(null)}
                className="apple-btn-secondary rounded-xl px-4 py-2 font-bold cursor-pointer"
              >
                Keep Order
              </button>
              <button
                type="submit"
                disabled={refundDialogState.submitting}
                className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 font-bold cursor-pointer disabled:opacity-60"
              >
                {refundDialogState.submitting ? 'Refunding...' : 'Confirm Refund'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
};
