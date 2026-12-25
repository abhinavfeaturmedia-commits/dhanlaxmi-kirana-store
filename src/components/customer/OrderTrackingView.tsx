import React, { useMemo, useState } from 'react';
import {
  Bike,
  Check,
  Clock,
  ExternalLink,
  MapPin,
  MessageCircle,
  Phone,
  RotateCcw,
  Search,
  ShieldCheck,
  Store,
  XCircle,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { SEED_ORDERS } from '../../data/seedCatalog';
import { extractDeliverySlotNote, stripDeliverySlotTag } from '../../utils/calendar';
import {
  buildGoogleMapsDirectionsUrl,
  formatDistanceLabel,
  getAddressCoords,
  getAddressDistanceKm,
  getLocationSourceBadge,
  getStoreCoords,
} from '../../utils/location';
import {
  formatINR,
  getCustomerVisibleOrders,
  ORDER_STATUS_SEQUENCE,
} from '../../utils/pricing';
import type { Order, OrderStatus } from '../../types/commerce';

interface OrderTrackingViewProps {
  selectedOrderId: string | null;
  onSelectOrder: (orderId: string) => void;
  onContinueShopping: () => void;
}

const COMPACT_MILESTONES: Array<{
  key: string;
  label: string;
  minIndex: number;
  matchStatuses: OrderStatus[];
}> = [
  {
    key: 'confirmed',
    label: 'Accepted',
    minIndex: 0,
    matchStatuses: ['Order Placed', 'Order Accepted'],
  },
  {
    key: 'preparing',
    label: 'Packing',
    minIndex: 2,
    matchStatuses: ['Processing', 'Packed', 'Ready for Delivery'],
  },
  {
    key: 'on_the_way',
    label: 'Out for Delivery',
    minIndex: 5,
    matchStatuses: ['Out for Delivery'],
  },
  {
    key: 'delivered',
    label: 'Delivered',
    minIndex: 6,
    matchStatuses: ['Delivered'],
  },
];

export const OrderTrackingView: React.FC<OrderTrackingViewProps> = ({
  selectedOrderId,
  onSelectOrder,
  onContinueShopping,
}) => {
  const {
    user,
    orders,
    storeSettings,
    reorderFromOrder,
    cancelCustomerOrder,
  } = useStore();
  const [lookupInput, setLookupInput] = useState('');

  const customerOrders = useMemo(
    () => getCustomerVisibleOrders(orders, SEED_ORDERS, user?.uid, null),
    [orders, user?.uid]
  );

  const filteredOrders = useMemo(() => {
    const q = lookupInput.trim().toLowerCase();
    if (!q) return customerOrders;
    // Strictly search within the customer's own visible orders — never leak other customers' orders
    return customerOrders.filter(
      (o) =>
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerPhone.includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.itemsSnapshot.some((it) => it.productName.toLowerCase().includes(q))
    );
  }, [customerOrders, lookupInput]);

  const activeOrder: Order | undefined =
    filteredOrders.find((o) => o.id === selectedOrderId) || filteredOrders[0];

  const activeIndex = activeOrder
    ? ORDER_STATUS_SEQUENCE.indexOf(activeOrder.status)
    : -1;

  // Honest rider marker position: stays parked at the Store until Out for Delivery
  const riderCoords = useMemo(() => {
    if (!activeOrder || activeOrder.status === 'Cancelled') return { x: 80, y: 150 };
    if (activeIndex >= 6) return { x: 318, y: 54 }; // Delivered -> Doorstep
    if (activeIndex >= 5) return { x: 222, y: 108 }; // Out for Delivery -> En route
    return { x: 80, y: 150 }; // Placed / Accepted / Processing / Packed / Ready -> At Store
  }, [activeOrder, activeIndex]);

  const activeCompactStage = useMemo(() => {
    if (!activeOrder || activeOrder.status === 'Cancelled') return -1;
    if (activeIndex >= 6) return 3;
    if (activeIndex >= 5) return 2;
    if (activeIndex >= 2) return 1;
    return 0;
  }, [activeOrder, activeIndex]);

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">
            Track Your Order
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Live doorstep delivery updates, packing milestones, and quick reorders
          </p>
        </div>
        <div className="relative w-full sm:w-auto sm:min-w-[260px]">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Search your order ID..."
            aria-label="Search orders by ID or phone"
            className="apple-input bg-white w-full rounded-2xl pl-10 pr-3.5 py-2 text-xs sm:text-sm min-h-[42px] shadow-2xs"
          />
        </div>
      </div>

      {filteredOrders.length === 0 ? (
        <div className="apple-surface rounded-3xl p-10 text-center">
          <p className="text-base font-bold text-neutral-900">No matching orders found</p>
          <p className="mt-1 text-sm text-neutral-500">
            Place your first neighbourhood grocery order to track it here in real time.
          </p>
          <button
            type="button"
            onClick={onContinueShopping}
            className="apple-btn-primary mt-5 rounded-full px-6 py-2.5 text-sm font-bold min-h-[44px] cursor-pointer"
          >
            Start Shopping
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[310px_1fr] gap-5 items-start">
          {/* Orders Switcher: hidden on mobile when only 1 order, compact horizontal strip above map when > 1 */}
          <div
            className={`${
              filteredOrders.length <= 1 ? 'hidden lg:flex' : 'flex'
            } order-1 flex-row lg:flex-col gap-2.5 overflow-x-auto no-scrollbar pb-1 lg:pb-0`}
          >
            {filteredOrders.map((order) => {
              const selected = activeOrder?.id === order.id;
              const isDelivered = order.status === 'Delivered';
              const isCancelled = order.status === 'Cancelled';
              return (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => onSelectOrder(order.id)}
                  className={`shrink-0 w-[235px] lg:w-full text-left rounded-2xl border p-3.5 lg:p-4 cursor-pointer transition-colors ${
                    selected
                      ? 'border-[#0C831F] bg-[#F0F9F1] ring-2 ring-[#0C831F]/15 shadow-xs'
                      : 'bg-white border-[#EAECEF] hover:border-[#0C831F]/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-num text-sm font-extrabold text-neutral-950">
                      #{order.orderNumber}
                    </span>
                    <span
                      className={`text-xs font-bold ${
                        isDelivered
                          ? 'text-[#0C831F]'
                          : isCancelled
                            ? 'text-red-600'
                            : 'text-[#2563EB]'
                      }`}
                    >
                      {order.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-neutral-600 tabular-nums">
                    {order.itemsSnapshot.length} items · {formatINR(order.grandTotal)} ·{' '}
                    {order.paymentMethod.replace('_', ' ')}
                  </p>
                  <p className="mt-1 text-[11px] text-neutral-400">
                    {new Date(order.createdAt).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active Order Live Tracking Column */}
          {activeOrder && (
            <div key={activeOrder.id} className="order-2 space-y-5 animate-fade-up">
              {/* Screen 8 Inspired Dark Slate Live Delivery Map Hero Card */}
              <section className="rounded-3xl bg-[#121A24] text-white overflow-hidden shadow-[0_18px_42px_-12px_rgba(15,23,42,0.28)] ring-1 ring-black/[0.08]">
                {/* Top Status Header */}
                <div className="px-5 sm:px-6 pt-5 pb-3 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-400 font-mono-num">
                      Order #{activeOrder.orderNumber}
                    </p>
                    <h2 className="mt-0.5 text-lg sm:text-xl font-extrabold tracking-tight text-white">
                      {activeOrder.status === 'Delivered' ? (
                        <span className="text-[#22C55E]">Delivered to your doorstep</span>
                      ) : activeOrder.status === 'Cancelled' ? (
                        <span className="text-red-400">Order Cancelled</span>
                      ) : (
                        (() => {
                          const slot = extractDeliverySlotNote(activeOrder.deliveryAddress.instructions);
                          return slot ? (
                            <>
                              Slot: <span className="text-[#F8CB46]">{slot.label}</span>
                            </>
                          ) : (
                            <>
                              Same-Day Delivery <span className="text-[#F8CB46]">(3h+ prior)</span>
                            </>
                          );
                        })()
                      )}
                    </h2>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] text-slate-400">Current Stage</p>
                    <p className="text-xs font-bold text-white mt-0.5">{activeOrder.status}</p>
                  </div>
                </div>

                {/* Stylized Neighbourhood Dark Map + Glowing Orange Route SVG */}
                <div className="relative mx-4 sm:mx-6 rounded-2xl overflow-hidden bg-[#182330] border border-white/10">
                  <svg
                    viewBox="0 0 400 190"
                    className="w-full h-44 sm:h-56 block"
                    role="img"
                    aria-label={`Live neighbourhood delivery route from ${storeSettings.storeName} to your address`}
                  >
                    <defs>
                      <linearGradient id="routeGlow" x1="0%" y1="100%" x2="100%" y2="0%">
                        <stop offset="0%" stopColor="#0C831F" />
                        <stop offset="100%" stopColor="#22C55E" />
                      </linearGradient>
                      <filter id="softGlow" x="-20%" y="-20%" width="140%" height="140%">
                        <feGaussianBlur stdDeviation="3" result="blur" />
                        <feComposite in="SourceGraphic" in2="blur" operator="over" />
                      </filter>
                    </defs>

                    {/* Dark City Blocks */}
                    <rect x="0" y="0" width="400" height="190" fill="#17222F" />
                    <path
                      d="M-10 42 L410 18 M-10 96 L410 74 M-10 152 L410 132 M68 -10 L48 200 M164 -10 L146 200 M264 -10 L248 200 M352 -10 L338 200"
                      stroke="#233244"
                      strokeWidth="9"
                      fill="none"
                    />
                    <path
                      d="M-10 42 L410 18 M-10 96 L410 74 M-10 152 L410 132 M68 -10 L48 200 M164 -10 L146 200 M264 -10 L248 200 M352 -10 L338 200"
                      stroke="#2B3D52"
                      strokeWidth="1.2"
                      strokeDasharray="4 6"
                      fill="none"
                    />
                    {/* Secondary Neighbourhood Lanes */}
                    <rect x="78" y="44" width="62" height="34" rx="6" fill="#1D2B3B" />
                    <rect x="174" y="34" width="66" height="36" rx="6" fill="#1D2B3B" />
                    <rect x="272" y="88" width="62" height="36" rx="6" fill="#1D2B3B" />
                    <rect x="86" y="102" width="54" height="34" rx="6" fill="#1D2B3B" />

                    {/* Glowing Delivery Route Polyline */}
                    <path
                      d="M 80 150 L 146 134 L 154 114 L 222 108 L 246 74 L 318 54"
                      stroke="#22C55E"
                      strokeOpacity="0.28"
                      strokeWidth="10"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                    <path
                      d="M 80 150 L 146 134 L 154 114 L 222 108 L 246 74 L 318 54"
                      stroke="url(#routeGlow)"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                      filter="url(#softGlow)"
                    />

                    {/* Store Origin Pin */}
                    <g transform="translate(80, 150)">
                      <circle r="11" fill="#121A24" stroke="#22C55E" strokeWidth="2.5" />
                      <circle r="4" fill="#22C55E" />
                    </g>

                    {/* Destination Doorstep Pin */}
                    <g transform="translate(318, 54)">
                      <circle r="14" fill="#F8CB46" fillOpacity="0.28" />
                      <path
                        d="M0 -14 C-6.5 -14 -11 -9.5 -11 -3.5 C-11 4 0 13 0 13 C0 13 11 4 11 -3.5 C11 -9.5 6.5 -14 0 -14 Z"
                        fill="#F8CB46"
                      />
                      <circle cy="-4" r="3.5" fill="#121A24" />
                    </g>

                    {/* Live Rider Beacon */}
                    {activeOrder.status !== 'Cancelled' && (
                      <g transform={`translate(${riderCoords.x}, ${riderCoords.y})`}>
                        <circle r="17" fill="#22C55E" fillOpacity="0.28" />
                        <circle r="12" fill="#0C831F" stroke="#FFFFFF" strokeWidth="2.5" />
                        <circle r="3.5" fill="#FFFFFF" />
                      </g>
                    )}
                  </svg>

                  {/* Map Corner Labels */}
                  <div className="absolute bottom-2.5 left-3 flex items-center gap-1.5 text-[11px] font-semibold text-slate-200 bg-[#121A24]/85 px-2.5 py-1 rounded-full">
                    <Store className="w-3 h-3 text-[#22C55E]" />
                    <span>{storeSettings.storeName}</span>
                  </div>
                  <div className="absolute top-2.5 right-3 flex items-center gap-1.5 text-[11px] font-semibold text-slate-200 bg-[#121A24]/85 px-2.5 py-1 rounded-full max-w-[180px] truncate">
                    <MapPin className="w-3 h-3 text-[#22C55E] shrink-0" />
                    <span className="truncate">{activeOrder.deliveryAddress.area}</span>
                  </div>
                </div>

                {/* Screen 8 Horizontal 4-Checkpoint Green/Orange Milestone Bar */}
                {activeOrder.status !== 'Cancelled' && (
                  <div className="px-5 sm:px-6 pt-5 pb-4">
                    <div className="relative grid grid-cols-4 gap-2">
                      {/* Background connector track */}
                      <div
                        aria-hidden="true"
                        className="absolute top-3.5 left-[12.5%] right-[12.5%] h-1 rounded-full bg-white/15"
                      />
                      <div
                        aria-hidden="true"
                        className="absolute top-3.5 left-[12.5%] h-1 rounded-full bg-[#22C55E] transition-all duration-300"
                        style={{
                          width: `${Math.max(0, Math.min(100, (activeCompactStage / 3) * 75))}%`,
                        }}
                      />

                      {COMPACT_MILESTONES.map((step, idx) => {
                        const completed = idx < activeCompactStage || activeCompactStage === 3;
                        const current = idx === activeCompactStage && activeCompactStage < 3;
                        const matchingHistory = activeOrder.statusHistory.find((h) =>
                          step.matchStatuses.includes(h.status)
                        );
                        return (
                          <div key={step.key} className="relative z-10 flex flex-col items-center text-center">
                            <div
                              className={`w-7 h-7 rounded-full flex items-center justify-center border-2 transition-colors ${
                                  completed
                                  ? 'bg-[#22C55E] border-[#22C55E] text-white'
                                  : current
                                    ? 'bg-[#0C831F] border-white text-white shadow-md shadow-emerald-600/40'
                                    : 'bg-[#1E2A38] border-slate-600 text-slate-400'
                              }`}
                            >
                              {completed ? (
                                <Check className="w-3.5 h-3.5 stroke-[2.8]" />
                              ) : current ? (
                                <Bike className="w-3.5 h-3.5" />
                              ) : (
                                <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                              )}
                            </div>
                            <span
                              className={`mt-2 text-[11px] font-bold leading-tight ${
                                completed || current ? 'text-white' : 'text-slate-400'
                              }`}
                            >
                              {step.label}
                            </span>
                            {matchingHistory && (
                              <span className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                                {new Date(matchingHistory.timestamp).toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Screen 8 Floating White Delivery Partner Card */}
                <div className="px-4 sm:px-6 pb-5 pt-1">
                  <div className="rounded-2xl bg-white text-neutral-900 p-3.5 sm:p-4 flex items-center justify-between gap-3 shadow-md">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-full bg-[#F0F9F1] border border-[#0C831F]/20 text-[#0C831F] font-extrabold text-sm flex items-center justify-center shrink-0">
                        {(activeOrder.assignedDriverName || 'DK')
                          .split(' ')
                          .map((p) => p[0])
                          .join('')
                          .slice(0, 2)
                          .toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-neutral-950 truncate">
                          {activeOrder.assignedDriverName || `${storeSettings.storeName} Dispatch`}
                        </p>
                        <p className="text-xs text-neutral-500 truncate">
                          {activeIndex >= 5
                            ? 'Out for delivery to your doorstep'
                            : activeIndex >= 6
                              ? 'Delivered from store'
                              : activeOrder.assignedDriverName
                                ? 'Assigned · Packing at store'
                                : 'Assigning partner · Packing at store'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {storeSettings.whatsapp && (
                        <a
                          href={`https://wa.me/${storeSettings.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(
                            `Hello ${storeSettings.storeName}, checking on Order #${activeOrder.orderNumber}.`
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="WhatsApp store about this order"
                          className="apple-btn w-10 h-10 rounded-full bg-green-50 text-[#16A34A] hover:bg-[#16A34A] hover:text-white flex items-center justify-center"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                      )}
                      <a
                        href={`tel:${(activeOrder.assignedDriverPhone || storeSettings.phone).replace(/\s+/g, '')}`}
                        aria-label="Call delivery partner or store"
                        className="apple-btn w-10 h-10 rounded-full bg-[#F0F9F1] text-[#0C831F] hover:bg-[#0C831F] hover:text-white flex items-center justify-center"
                      >
                        <Phone className="w-4 h-4" />
                      </a>
                    </div>
                  </div>
                </div>
              </section>

              {/* Detailed Kirana Timeline, Actions & Invoice Card */}
              <section className="apple-surface rounded-3xl p-5 sm:p-6 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-black/[0.05]">
                  <div>
                    <h3 className="text-sm font-extrabold text-neutral-950">
                      Complete Order Timeline
                    </h3>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Every packing and verification update from {storeSettings.storeName}
                    </p>
                  </div>
                  {(() => {
                    const isActiveOrder = !['Delivered', 'Cancelled'].includes(activeOrder.status);
                    const canCancel = (['Order Placed', 'Order Accepted', 'Processing'] as const).includes(
                      activeOrder.status as 'Order Placed' | 'Order Accepted' | 'Processing'
                    );
                    return (
                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        <a
                          href={`tel:${storeSettings.phone.replace(/\s+/g, '')}`}
                          className={`${
                            isActiveOrder
                              ? 'blinkit-btn-primary text-white'
                              : 'apple-btn border border-neutral-200/90 bg-white text-neutral-800 hover:bg-neutral-50'
                          } inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold min-h-[40px]`}
                        >
                          <Phone className={`w-3.5 h-3.5 ${isActiveOrder ? 'text-white' : 'text-[#0C831F]'}`} aria-hidden="true" />
                          Call Store
                        </a>
                        {storeSettings.whatsapp && (
                          <a
                            href={`https://wa.me/${storeSettings.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(
                              `Hello ${storeSettings.storeName}, I need help with Order #${activeOrder.orderNumber}.`
                            )}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="apple-btn inline-flex items-center gap-1.5 rounded-xl border border-green-200 bg-green-50/70 px-4 py-2 text-xs font-bold text-[#15803D] hover:bg-green-100/70 min-h-[40px]"
                          >
                            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            WhatsApp
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => reorderFromOrder(activeOrder)}
                          className={`${
                            isActiveOrder
                              ? 'apple-btn-secondary'
                              : 'blinkit-btn-primary'
                          } inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold min-h-[40px] cursor-pointer`}
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          Reorder Items
                        </button>
                        {canCancel && (
                          <div className="w-full pt-2 mt-1 border-t border-neutral-100 flex justify-end">
                            <button
                              type="button"
                              onClick={() => void cancelCustomerOrder(activeOrder.id)}
                              className="apple-btn inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100 min-h-[38px] cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              Cancel Order
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* 8-Status Kirana Timeline */}
                {activeOrder.status === 'Order Placed' && (
                  <div
                    role="note"
                    className="rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/25 px-4 py-3 text-xs flex items-start gap-2.5"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#0C831F] mt-0.5 shrink-0" />
                    <div className="leading-relaxed">
                      <p className="font-extrabold text-neutral-950">
                        Average store confirmation time: ~90 mins — relax, we&apos;ve got you!
                      </p>
                      <p className="text-neutral-700 mt-0.5">
                        Your order is safely received by {storeSettings.storeName}. We review items carefully before confirming and will update your status shortly.
                        {activeOrder.paymentMethod === 'COD'
                          ? ' Stock for COD orders is confirmed once the store accepts your order.'
                          : ''}
                        {' '}You can cancel any time before it is marked Packed.
                      </p>
                    </div>
                  </div>
                )}

                {activeOrder.status === 'Cancelled' ? (
                  <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-sm text-red-900 flex items-center gap-3">
                    <XCircle className="w-5 h-5 shrink-0 text-red-700" />
                    <div>
                      <p className="font-bold">Order Cancelled</p>
                      <p className="text-xs text-red-700 mt-0.5">
                        {activeOrder.statusHistory[activeOrder.statusHistory.length - 1]?.note ||
                          'Order was cancelled before dispatch.'}
                      </p>
                    </div>
                  </div>
                ) : (
                  <ol className="space-y-3">
                    {ORDER_STATUS_SEQUENCE.map((statusStep, idx) => {
                      const reached = idx <= activeIndex;
                      const current = idx === activeIndex;
                      const historyEntry = activeOrder.statusHistory.find(
                        (h) => h.status === statusStep
                      );
                      return (
                        <li key={statusStep} className="flex items-start gap-3">
                          <div
                            className={`mt-0.5 w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs ${
                              current
                                ? 'bg-[#0C831F] text-white shadow-xs shadow-emerald-600/30'
                                : reached
                                  ? 'bg-[#22C55E] text-white'
                                  : 'bg-neutral-100 text-neutral-400 border border-neutral-200'
                            }`}
                          >
                            {reached ? <Check className="w-3.5 h-3.5" /> : <Clock className="w-3 h-3" />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-baseline justify-between gap-2">
                              <span
                                className={`text-sm ${
                                  current
                                    ? 'font-extrabold text-[#0C831F]'
                                    : reached
                                      ? 'font-semibold text-neutral-900'
                                      : 'text-neutral-400'
                                }`}
                              >
                                {statusStep}
                              </span>
                              {historyEntry && (
                                <span className="text-[11px] text-neutral-400 tabular-nums">
                                  {new Date(historyEntry.timestamp).toLocaleTimeString('en-IN', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              )}
                            </div>
                            {historyEntry?.note && (
                              <p className="text-xs text-neutral-500">{historyEntry.note}</p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}

                {/* Delivery Address & Invoice Snapshot */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 pt-5 border-t border-neutral-100 text-xs">
                  <div className="rounded-2xl bg-neutral-50 p-4">
                    <p className="font-bold text-neutral-900 mb-1.5 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#0C831F]" />
                      {activeOrder.status === 'Delivered' ? 'Delivered To' : 'Delivering To'}
                    </p>
                    <p className="text-neutral-800 font-semibold">{activeOrder.customerName}</p>
                    <p className="text-neutral-600 mt-0.5 leading-relaxed">
                      {activeOrder.deliveryAddress.houseFlat}, {activeOrder.deliveryAddress.street},{' '}
                      {activeOrder.deliveryAddress.area}, {activeOrder.deliveryAddress.city} -{' '}
                      {activeOrder.deliveryAddress.pincode}
                    </p>
                    {(() => {
                      const hasPin = Boolean(getAddressCoords(activeOrder.deliveryAddress));
                      const distKm = getAddressDistanceKm(activeOrder.deliveryAddress, storeSettings);
                      return (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                          {hasPin && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/25 px-2.5 py-0.5 text-[#0C831F]">
                              <MapPin className="w-3 h-3" />
                              {distKm !== null ? `~${formatDistanceLabel(distKm)} · ` : ''}
                              {getLocationSourceBadge(activeOrder.deliveryAddress.locationSource)}
                            </span>
                          )}
                          <a
                            href={buildGoogleMapsDirectionsUrl(
                              activeOrder.deliveryAddress,
                              getStoreCoords(storeSettings)
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full bg-white border border-[#DCE1EA] px-2.5 py-0.5 text-neutral-700 hover:border-[#0C831F] hover:text-[#0C831F]"
                          >
                            <span>{hasPin ? 'View Pin' : 'Open Map'}</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        </div>
                      );
                    })()}
                      {activeOrder.deliverySlot ? (
                        <div className="mt-2 space-y-1">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/25 px-2.5 py-0.5 text-[11px] font-bold text-[#0C831F]">
                            <Clock className="w-3 h-3 shrink-0" />
                            {activeOrder.deliverySlot}
                          </span>
                          {stripDeliverySlotTag(activeOrder.deliveryAddress.instructions) && (
                            <p className="text-[11px] text-neutral-500">
                              Note: {stripDeliverySlotTag(activeOrder.deliveryAddress.instructions)}
                            </p>
                          )}
                        </div>
                      ) : (
                        (() => {
                          const slot = extractDeliverySlotNote(activeOrder.deliveryAddress.instructions);
                          const plainNote = stripDeliverySlotTag(activeOrder.deliveryAddress.instructions);
                          return (
                            <div className="mt-2 space-y-1">
                              {slot && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/25 px-2.5 py-0.5 text-[11px] font-bold text-[#0C831F]">
                                  <Clock className="w-3 h-3 shrink-0" />
                                  {slot.label}
                                </span>
                              )}
                              {plainNote && (
                                <p className="text-[11px] text-neutral-500">Note: {plainNote}</p>
                              )}
                            </div>
                          );
                        })()
                      )}
                  </div>
                  <div className="rounded-2xl bg-neutral-50 p-4 space-y-1.5 tabular-nums">
                    <p className="font-bold text-neutral-900 mb-1.5">Invoice Snapshot</p>
                    {activeOrder.itemsSnapshot.map((item) => (
                      <div key={item.id} className="flex justify-between gap-2 text-neutral-600">
                        <span className="truncate">
                          {item.productName} · {item.variantLabel} × {item.quantity}
                        </span>
                        <span className="shrink-0 font-medium text-neutral-800">
                          {formatINR(item.lineTotal)}
                        </span>
                      </div>
                    ))}
                    <div className="pt-2 mt-1 border-t border-neutral-200/80 space-y-1">
                      <div className="flex justify-between gap-2 text-neutral-700 font-medium">
                        <span>Items Subtotal</span>
                        <span>
                          {formatINR(
                            activeOrder.subtotal > 0
                              ? activeOrder.subtotal
                              : activeOrder.itemsSnapshot.reduce((sum, it) => sum + it.lineTotal, 0)
                          )}
                        </span>
                      </div>
                      {activeOrder.discountTotal > 0 && (
                        <div className="flex justify-between gap-2 text-[#0C831F] font-semibold">
                          <span>
                            Coupon Discount{activeOrder.couponCode ? ` (${activeOrder.couponCode})` : ''}
                          </span>
                          <span>-{formatINR(activeOrder.discountTotal)}</span>
                        </div>
                      )}
                      <div className="flex justify-between gap-2 text-neutral-600">
                        <span>Delivery Fee</span>
                        <span className={activeOrder.deliveryFee === 0 ? 'text-[#0C831F] font-bold' : ''}>
                          {activeOrder.deliveryFee === 0 ? 'FREE' : formatINR(activeOrder.deliveryFee)}
                        </span>
                      </div>
                      {Boolean(activeOrder.riderTip) && (
                        <div className="flex justify-between gap-2 text-[11px] text-[#0C831F] font-semibold">
                          <span>Delivery Partner Tip</span>
                          <span>{formatINR(activeOrder.riderTip || 0)}</span>
                        </div>
                      )}
                      {activeOrder.taxTotal > 0 && (
                        <div className="flex justify-between gap-2 text-[11px] text-neutral-500">
                          <span>Included GST (already in prices)</span>
                          <span>{formatINR(activeOrder.taxTotal)}</span>
                        </div>
                      )}
                    </div>
                    {activeOrder.paymentStatus === 'failed' && activeOrder.failureReason && (
                      <div
                        role="alert"
                        className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-[11px] font-semibold text-red-800"
                      >
                        Payment verification failed: {activeOrder.failureReason}. Please contact the store via Call/WhatsApp to re-pay or switch to Cash on Delivery.
                      </div>
                    )}
                    <div className="pt-2 mt-1 border-t border-neutral-200 flex justify-between font-extrabold text-neutral-950 text-sm">
                      <span>
                        {activeOrder.paymentStatus === 'paid'
                          ? activeOrder.codCollectionMethod === 'UPI_QR'
                            ? 'Paid (Doorstep UPI QR)'
                            : activeOrder.paymentMethod === 'COD'
                              ? 'Paid (Cash on Delivery)'
                              : `Paid (${activeOrder.paymentMethod.replace('_', ' ')})`
                          : activeOrder.paymentStatus === 'pending'
                            ? `Verification Pending (${activeOrder.paymentMethod.replace('_', ' ')} UTR)`
                            : activeOrder.paymentStatus === 'refund_pending'
                              ? 'Bank Refund Pending (Store Processing)'
                              : activeOrder.paymentStatus === 'refunded'
                                ? `Refunded to Bank (${formatINR(activeOrder.refundedAmount || activeOrder.grandTotal)})`
                                : activeOrder.paymentStatus === 'failed'
                                  ? 'Payment Failed'
                                  : `Due on Delivery (${activeOrder.paymentMethod.replace('_', ' ')})`}
                      </span>
                      <span>{formatINR(activeOrder.grandTotal)}</span>
                    </div>
                    {activeOrder.paymentTransactionId && (
                      <p className="text-[11px] font-mono-num text-neutral-500 pt-1">
                        Payment Ref: {activeOrder.paymentTransactionId}
                      </p>
                    )}
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
