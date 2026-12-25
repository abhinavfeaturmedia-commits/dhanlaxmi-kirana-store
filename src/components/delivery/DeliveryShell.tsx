import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Banknote,
  Bike,
  Check,
  CheckCircle2,
  Clock,
  Crosshair,
  ExternalLink,
  Loader2,
  LogOut,
  MapPin,
  PackageCheck,
  Phone,
  QrCode,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Store,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { extractDeliverySlotNote, stripDeliverySlotTag } from '../../utils/calendar';
import {
  canDriverClaimOrder,
  canDriverFailOrder,
  canDriverStartDelivery,
  canDriverUnclaimOrder,
  computeDriverShiftSummary,
  getDriverVisibleOrders,
  projectOrderForDriver,
  type DriverOrderView,
} from '../../utils/deliveryAuth';
import { formatINR } from '../../utils/pricing';
import {
  buildGoogleMapsDirectionsUrl,
  formatDistanceLabel,
  getAddressCoords,
  getAddressDistanceKm,
  getLocationSourceBadge,
  getStoreCoords,
  sanitizeCoords,
} from '../../utils/location';
import { StoreLogo } from '../StoreLogo';
import { CodPaymentModal } from './CodPaymentModal';
import { DeliveryLoginForm } from './DeliveryLoginForm';

interface DeliveryShellProps {
  onSwitchToStorefront: () => void;
}

type DeliveryTab = 'active' | 'pickup' | 'completed';

export const DeliveryShell: React.FC<DeliveryShellProps> = ({ onSwitchToStorefront }) => {
  const {
    orders,
    storeSettings,
    deliveryDriverSession,
    deliverySignOut,
    claimDeliveryOrder,
    startDeliveryOrder,
    unclaimDeliveryOrder,
    failDeliveryOrder,
    updateDeliveryOrderPin,
    completeDeliveryOrder,
    toastMessage,
  } = useStore();

  const [tab, setTabState] = useState<DeliveryTab>(() => {
    if (typeof window === 'undefined') return 'active';
    const param = new URLSearchParams(window.location.search).get('tab') as DeliveryTab | null;
    return param && (param === 'active' || param === 'pickup' || param === 'completed')
      ? param
      : 'active';
  });
  const setTab = (next: DeliveryTab) => {
    setTabState(next);
    if (typeof window !== 'undefined') {
      const targetUrl = next === 'active' ? '/delivery' : `/delivery?tab=${next}`;
      if (window.location.pathname + window.location.search !== targetUrl) {
        window.history.pushState({ tab: next }, '', targetUrl);
      }
    }
  };
  useEffect(() => {
    const onPop = () => {
      const param = new URLSearchParams(window.location.search).get('tab') as DeliveryTab | null;
      setTabState(
        param && (param === 'active' || param === 'pickup' || param === 'completed')
          ? param
          : 'active'
      );
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [checkedBags, setCheckedBags] = useState<Record<string, boolean>>(() => {
    try {
      const saved = window.localStorage.getItem('dhanlaxmi_driver_checked_bags_v1');
      return saved ? (JSON.parse(saved) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });
  const [codModalState, setCodModalState] = useState<{
    order: DriverOrderView;
    initialMode: 'UPI_QR' | 'CASH';
  } | null>(null);
  const [receiptOrder, setReceiptOrder] = useState<DriverOrderView | null>(null);
  const [driverActionModal, setDriverActionModal] = useState<{
    type: 'unclaim' | 'fail';
    order: DriverOrderView;
    reason: string;
    submitting?: boolean;
  } | null>(null);
  const [completingPrepaidId, setCompletingPrepaidId] = useState<string | null>(null);
  const [savingGatePinId, setSavingGatePinId] = useState<string | null>(null);
  const [gatePinFeedback, setGatePinFeedback] = useState<{ orderId: string; message: string; isError?: boolean } | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleSaveGatePin = (order: DriverOrderView) => {
    if (savingGatePinId) return;
    setGatePinFeedback(null);
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGatePinFeedback({
        orderId: order.id,
        message: 'GPS requires a secure HTTPS link on phones. Open the live HTTPS URL to save a gate pin.',
        isError: true,
      });
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGatePinFeedback({
        orderId: order.id,
        message: 'GPS is not available on this phone browser.',
        isError: true,
      });
      return;
    }
    setSavingGatePinId(order.id);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        if (!isMountedRef.current) return;
        const clean = sanitizeCoords(pos.coords.latitude, pos.coords.longitude);
        if (!clean) {
          setSavingGatePinId(null);
          setGatePinFeedback({
            orderId: order.id,
            message: 'Invalid GPS reading received. Step outside and retry.',
            isError: true,
          });
          return;
        }
        const accuracy = Math.round(pos.coords.accuracy || 0);
        if (accuracy > 150) {
          setSavingGatePinId(null);
          setGatePinFeedback({
            orderId: order.id,
            message: `GPS accuracy is too weak (±${accuracy} m). Step outside near the gate and retry so we don't overwrite the pin.`,
            isError: true,
          });
          return;
        }
        const result = await updateDeliveryOrderPin({
          orderId: order.id,
          lat: clean.lat,
          lng: clean.lng,
          saveToCustomerAddress: true,
        });
        if (!isMountedRef.current) return;
        setSavingGatePinId(null);
        if (result.ok) {
          setGatePinFeedback({
            orderId: order.id,
            message: `Exact gate pin saved${accuracy > 0 ? ` (±${accuracy} m)` : ''} for future deliveries!`,
          });
        } else {
          setGatePinFeedback({
            orderId: order.id,
            message: result.error || 'Could not save gate pin.',
            isError: true,
          });
        }
      },
      (err) => {
        if (!isMountedRef.current) return;
        setSavingGatePinId(null);
        setGatePinFeedback({
          orderId: order.id,
          message:
            err.code === err.PERMISSION_DENIED
              ? 'Allow location access to save the exact gate pin.'
              : err.code === err.TIMEOUT
                ? 'GPS timed out. Move outside near the gate and retry.'
                : 'Could not read GPS right now. Step outside and retry.',
          isError: true,
        });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 10000 }
    );
  };

  const activeTabId = useId();
  const pickupTabId = useId();
  const completedTabId = useId();
  const receiptDialogRef = useRef<HTMLDialogElement>(null);
  const driverActionDialogRef = useRef<HTMLDialogElement>(null);
  const receiptTitleId = useId();
  const driverActionTitleId = useId();

  useEffect(() => {
    try {
      window.localStorage.setItem('dhanlaxmi_driver_checked_bags_v1', JSON.stringify(checkedBags));
    } catch {
      // Ignore quota restriction
    }
  }, [checkedBags]);

  useEffect(() => {
    const dlg = driverActionDialogRef.current;
    if (!dlg) return;
    if (driverActionModal && !dlg.open) {
      dlg.showModal();
    } else if (!driverActionModal && dlg.open) {
      dlg.close();
    }
  }, [driverActionModal]);

  useEffect(() => {
    const dlg = driverActionDialogRef.current;
    if (!dlg) return;
    const onClose = () => {
      dlg.returnValue = '';
      setDriverActionModal(null);
    };
    dlg.addEventListener('close', onClose);
    return () => dlg.removeEventListener('close', onClose);
  }, []);

  useEffect(() => {
    const dlg = receiptDialogRef.current;
    if (!dlg) return;
    if (receiptOrder && !dlg.open) {
      dlg.showModal();
    } else if (!receiptOrder && dlg.open) {
      dlg.close();
    }
  }, [receiptOrder]);

  useEffect(() => {
    const dlg = receiptDialogRef.current;
    if (!dlg) return;
    const onClose = () => {
      dlg.returnValue = '';
      setReceiptOrder(null);
    };
    dlg.addEventListener('close', onClose);
    return () => dlg.removeEventListener('close', onClose);
  }, []);

  useEffect(() => {
    const dlg = receiptDialogRef.current;
    if (!dlg || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) dlg.close();
    };
    dlg.addEventListener('pointerdown', onDown);
    dlg.addEventListener('pointerup', onUp);
    return () => {
      dlg.removeEventListener('pointerdown', onDown);
      dlg.removeEventListener('pointerup', onUp);
    };
  }, [receiptOrder]);

  const rawVisibleOrders = useMemo(() => {
    if (!deliveryDriverSession) return [];
    return getDriverVisibleOrders(orders, deliveryDriverSession.driverId);
  }, [orders, deliveryDriverSession]);

  const driverOrders = useMemo(
    () => rawVisibleOrders.map(projectOrderForDriver),
    [rawVisibleOrders]
  );

  const summary = useMemo(() => {
    if (!deliveryDriverSession) {
      return {
        activeAssignedCount: 0,
        pickupShelfCount: 0,
        completedCount: 0,
        cashCollectedAmount: 0,
        upiQrCollectedAmount: 0,
        totalCodCollected: 0,
      };
    }
    return computeDriverShiftSummary(driverOrders, deliveryDriverSession.driverId);
  }, [driverOrders, deliveryDriverSession]);

  const activeAssignedOrders = useMemo(
    () =>
      driverOrders.filter(
        (o) =>
          o.assignedDriverId === deliveryDriverSession?.driverId &&
          (o.status === 'Packed' || o.status === 'Ready for Delivery' || o.status === 'Out for Delivery')
      ),
    [driverOrders, deliveryDriverSession?.driverId]
  );

  const pickupShelfOrders = useMemo(
    () => driverOrders.filter((o) => !o.assignedDriverId && o.status === 'Ready for Delivery'),
    [driverOrders]
  );

  const completedOrders = useMemo(
    () =>
      driverOrders.filter(
        (o) => o.assignedDriverId === deliveryDriverSession?.driverId && o.status === 'Delivered'
      ),
    [driverOrders, deliveryDriverSession?.driverId]
  );

  const toggleBagItemCheck = (orderId: string, idx: number) => {
    const key = `${orderId}:${idx}`;
    setCheckedBags((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // ==================== AUTH GATE: SHOW LOGIN ONLY WHEN NOT SIGNED IN ====================
  if (!deliveryDriverSession) {
    return (
      <div className="min-h-dvh bg-[#F4F6FB] flex flex-col">
        <header className="bg-white border-b border-[#EAECEF] px-4 sm:px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <StoreLogo size="sm" decorative />
            <div>
              <p className="text-sm font-extrabold text-neutral-950 leading-tight">
                {storeSettings.storeName}
              </p>
              <p className="text-[11px] font-semibold text-[#0C831F]">Delivery Partner Portal</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSwitchToStorefront}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE1EA] bg-white px-3.5 py-1.5 text-xs font-bold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Store</span>
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-3xl border border-[#EAECEF] shadow-lg p-6 sm:p-7 space-y-5">
            <div className="text-center space-y-1.5">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/20 text-[#0C831F] flex items-center justify-center">
                <Bike className="w-7 h-7" />
              </div>
              <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">
                Delivery Partner Sign In
              </h1>
              <p className="text-xs text-neutral-500">
                Access only your assigned Kolhapur dropoffs, bag checklists, and COD collection tools.
              </p>
            </div>

            <DeliveryLoginForm />
          </div>
        </main>

        {toastMessage && (
          <div
            role="status"
            className="fixed bottom-5 right-4 z-50 rounded-full bg-neutral-950/92 text-white px-4 py-2.5 text-xs font-semibold shadow-2xl max-w-xs"
          >
            {toastMessage}
          </div>
        )}
      </div>
    );
  }

  // ==================== SIGNED-IN DRIVER WORKSPACE ====================
  const tabsConfig: Array<{
    id: DeliveryTab;
    domId: string;
    label: string;
    count: number;
  }> = [
    { id: 'active', domId: activeTabId, label: 'My Route', count: activeAssignedOrders.length },
    { id: 'pickup', domId: pickupTabId, label: 'Pickup Shelf', count: pickupShelfOrders.length },
    { id: 'completed', domId: completedTabId, label: 'Completed', count: completedOrders.length },
  ];

  const renderOrderCard = (order: DriverOrderView) => {
    const rawOrder = rawVisibleOrders.find((o) => o.id === order.id);
    const slotNote = extractDeliverySlotNote(order.deliveryAddress.instructions);
    const extraInstructions = stripDeliverySlotTag(order.deliveryAddress.instructions);
    const fullAddress = [
      order.deliveryAddress.houseFlat,
      order.deliveryAddress.street,
      order.deliveryAddress.area,
      `${order.deliveryAddress.city} - ${order.deliveryAddress.pincode}`,
    ]
      .filter(Boolean)
      .join(', ');
    const storeCoords = getStoreCoords(storeSettings);
    const hasExactPin = Boolean(getAddressCoords(order.deliveryAddress));
    const distanceKm = getAddressDistanceKm(order.deliveryAddress, storeSettings);
    const mapsUrl = buildGoogleMapsDirectionsUrl(order.deliveryAddress, storeCoords);

    const canClaim = rawOrder ? canDriverClaimOrder(rawOrder, deliveryDriverSession.driverId) : false;
    const canStart = rawOrder ? canDriverStartDelivery(rawOrder, deliveryDriverSession.driverId) : false;
    const canUnclaim = rawOrder ? canDriverUnclaimOrder(rawOrder, deliveryDriverSession.driverId) : false;
    const canFail = rawOrder ? canDriverFailOrder(rawOrder, deliveryDriverSession.driverId) : false;
    const isOut = order.status === 'Out for Delivery' && order.assignedDriverId === deliveryDriverSession.driverId;
    const isDelivered = order.status === 'Delivered';

    return (
      <article
        key={order.id}
        className="bg-white rounded-3xl border border-[#EAECEF] shadow-xs overflow-hidden"
      >
        {/* Card Header: Order Number, Slot, Status */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#F1F3F7] flex flex-wrap items-center justify-between gap-2 bg-[#F8FAFC]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-num text-sm font-extrabold text-neutral-950">
              #{order.orderNumber}
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                isDelivered
                  ? 'bg-[#F0F9F1] text-[#0C831F]'
                  : isOut
                    ? 'bg-[#FFF8DB] text-[#B45309] border border-amber-200/80'
                    : 'bg-[#EFF6FF] text-[#2563EB]'
              }`}
            >
              {order.status}
            </span>
            {slotNote && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white border border-[#DCE1EA] px-2.5 py-0.5 text-[10px] font-bold text-neutral-700">
                <Clock className="w-3 h-3 text-[#0C831F]" />
                {slotNote.label}
              </span>
            )}
          </div>
          <span className="text-[11px] text-neutral-500 font-mono-num">
            {new Date(order.createdAt).toLocaleTimeString('en-IN', {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* Payment Collection Status Banner */}
          {order.isCodCollectionDue ? (
            <div className="rounded-2xl bg-[#FFFBEB] border border-amber-300/90 px-4 py-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900">
                  Cash on Delivery — Collect Payment
                </p>
                <p className="text-xs text-amber-800 mt-0.5">
                  Show exact-amount UPI QR or collect cash before completing
                </p>
              </div>
              <span className="text-xl font-extrabold font-mono-num text-neutral-950 shrink-0">
                {formatINR(order.amountToCollect)}
              </span>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/25 px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-extrabold text-[#0C831F]">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {order.paymentMethod === 'COD'
                    ? `COD Collected (${order.codCollectionMethod === 'UPI_QR' ? 'Doorstep UPI QR' : 'Cash Received'})`
                    : 'PREPAID ONLINE · Do Not Collect Cash'}
                </span>
              </div>
              {order.paymentTransactionId && (
                <span className="font-mono-num text-[11px] font-bold text-neutral-700 truncate">
                  {order.paymentTransactionId}
                </span>
              )}
            </div>
          )}

          {/* Customer & Dropoff Address (Only what driver needs!) */}
          <div className="rounded-2xl border border-[#EAECEF] bg-white p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-extrabold text-neutral-950">{order.customerName}</p>
                <p className="text-xs font-mono-num font-semibold text-neutral-600">
                  +91 {order.customerPhone}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`tel:${order.customerPhone}`}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#F0F9F1] border border-[#0C831F]/25 px-3 py-2 text-xs font-extrabold text-[#0C831F] hover:bg-emerald-100/70"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Call</span>
                </a>
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#F4F6FB] border border-[#DCE1EA] px-3 py-2 text-xs font-bold text-neutral-800 hover:bg-neutral-100"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#0C831F]" />
                  <span>{hasExactPin ? 'Route' : 'Maps'}</span>
                  <ExternalLink className="w-3 h-3 text-neutral-400" />
                </a>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                {distanceKm !== null && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] border border-blue-200 px-2.5 py-0.5 font-extrabold text-[#1D4ED8]">
                    ~{formatDistanceLabel(distanceKm)} from store
                  </span>
                )}
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-bold border ${
                    order.deliveryAddress.locationSource === 'driver_verified'
                      ? 'bg-[#F0F9F1] border-[#0C831F]/30 text-[#0C831F]'
                      : hasExactPin
                        ? 'bg-[#F0F9F1] border-[#0C831F]/20 text-[#0A6B19]'
                        : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  <MapPin className="w-3 h-3" />
                  {hasExactPin ? getLocationSourceBadge(order.deliveryAddress.locationSource) : 'Text address only'}
                </span>
              </div>

              {order.assignedDriverId === deliveryDriverSession.driverId && (
                <button
                  type="button"
                  disabled={savingGatePinId === order.id}
                  onClick={() => handleSaveGatePin(order)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#0C831F]/30 bg-white px-2.5 py-1 text-[11px] font-extrabold text-[#0C831F] hover:bg-[#F0F9F1] cursor-pointer disabled:opacity-60"
                >
                  {savingGatePinId === order.id ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Crosshair className="w-3 h-3" />
                  )}
                  <span>
                    {savingGatePinId === order.id
                      ? 'Saving...'
                      : order.deliveryAddress.locationSource === 'driver_verified'
                        ? 'Update Gate Pin'
                        : 'Save Gate Pin'}
                  </span>
                </button>
              )}
            </div>
            {gatePinFeedback?.orderId === order.id && (
              <p
                role="status"
                aria-live="polite"
                className={`text-[11px] font-semibold ${
                  gatePinFeedback.isError ? 'text-red-700' : 'text-[#0C831F]'
                }`}
              >
                {gatePinFeedback.message}
              </p>
            )}

            <p className="text-xs text-neutral-700 leading-relaxed">
              {fullAddress}
              {order.deliveryAddress.landmark ? (
                <span className="block text-[11px] font-semibold text-neutral-500 mt-0.5">
                  Landmark: {order.deliveryAddress.landmark}
                </span>
              ) : null}
            </p>

            {extraInstructions && (
              <p className="rounded-xl bg-[#F4F6FB] px-3 py-2 text-[11px] font-semibold text-neutral-800">
                Note: {extraInstructions}
              </p>
            )}
            {order.failureReason && (
              <p className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-[11px] font-semibold text-red-800 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Previous attempt note: {order.failureReason}</span>
              </p>
            )}
          </div>

          {/* Bag Verification Checklist (Items & Quantities Only — No Cost/Profit Clutter) */}
          <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs font-extrabold text-neutral-900">
              <span className="inline-flex items-center gap-1.5">
                <PackageCheck className="w-4 h-4 text-[#0C831F]" />
                <span>Bag Verification ({order.totalItemUnits} units)</span>
              </span>
              <span className="text-[11px] font-semibold text-neutral-500">
                {order.bagItems.length} item{order.bagItems.length === 1 ? '' : 's'}
              </span>
            </div>
            <ul className="space-y-1.5">
              {order.bagItems.map((item, idx) => {
                const checkId = `bag-${order.id}-${idx}`;
                const checked = Boolean(checkedBags[`${order.id}:${idx}`]) || isDelivered;
                return (
                  <li key={checkId} className="flex items-center gap-2.5 text-xs">
                    <input
                      id={checkId}
                      type="checkbox"
                      disabled={isDelivered}
                      checked={checked}
                      onChange={() => toggleBagItemCheck(order.id, idx)}
                      className="w-4 h-4 rounded accent-[#0C831F] shrink-0 cursor-pointer"
                    />
                    <label
                      htmlFor={checkId}
                      className={`flex-1 cursor-pointer ${
                        checked ? 'line-through text-neutral-400' : 'text-neutral-800 font-medium'
                      }`}
                    >
                      <span className="font-extrabold text-neutral-950">{item.quantity} ×</span>{' '}
                      {item.productName}{' '}
                      <span className="text-neutral-500">({item.variantLabel})</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Primary Driver Action Controls */}
          {canClaim && (
            <button
              type="button"
              onClick={() => void claimDeliveryOrder(order.id)}
              className="blinkit-btn-primary w-full min-h-[48px] rounded-xl px-4 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Bike className="w-4 h-4" />
              <span>Claim Pickup &amp; Start Delivery</span>
            </button>
          )}

          {canStart && (
            <button
              type="button"
              onClick={() => void startDeliveryOrder(order.id)}
              className="blinkit-btn-primary w-full min-h-[48px] rounded-xl px-4 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Bike className="w-4 h-4" />
              <span>Start Delivery (Out for Delivery)</span>
            </button>
          )}

          {isOut && order.isCodCollectionDue && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setCodModalState({ order, initialMode: 'UPI_QR' })}
                className="min-h-[48px] rounded-xl border-2 border-[#0C831F] bg-[#F0F9F1] hover:bg-emerald-100/80 px-4 text-xs sm:text-sm font-extrabold text-[#0C831F] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <QrCode className="w-4 h-4 shrink-0" />
                <span>Show Exact QR ({formatINR(order.amountToCollect)})</span>
              </button>
              <button
                type="button"
                onClick={() => setCodModalState({ order, initialMode: 'CASH' })}
                className="blinkit-btn-primary min-h-[48px] rounded-xl px-4 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Banknote className="w-4 h-4 shrink-0" />
                <span>Cash Received ({formatINR(order.amountToCollect)})</span>
              </button>
            </div>
          )}

          {isOut && !order.isCodCollectionDue && (
            <button
              type="button"
              disabled={completingPrepaidId === order.id}
              onClick={async () => {
                setCompletingPrepaidId(order.id);
                try {
                  const res = await completeDeliveryOrder({ orderId: order.id });
                  if (res.ok) {
                    setReceiptOrder({ ...order, status: 'Delivered', collectedAt: new Date().toISOString() });
                  }
                } finally {
                  setCompletingPrepaidId(null);
                }
              }}
              className="blinkit-btn-primary w-full min-h-[48px] rounded-xl px-4 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {completingPrepaidId === order.id
                  ? 'Completing Delivery...'
                  : 'Complete Delivery (Prepaid)'}
              </span>
            </button>
          )}

          {(canUnclaim || canFail) && !isDelivered && (
            <div className="flex flex-wrap gap-2 pt-1 border-t border-[#F1F3F7]">
              {canUnclaim && (
                <button
                  type="button"
                  onClick={() =>
                    setDriverActionModal({
                      type: 'unclaim',
                      order,
                      reason: 'Returning bag to store shelf for another rider',
                    })
                  }
                  className="flex-1 min-h-[40px] rounded-xl border border-[#DCE1EA] bg-white hover:bg-neutral-50 px-3 text-xs font-bold text-neutral-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Return to Pickup Shelf</span>
                </button>
              )}
              {canFail && (
                <button
                  type="button"
                  onClick={() =>
                    setDriverActionModal({
                      type: 'fail',
                      order,
                      reason: 'Customer phone unreachable / gate closed',
                    })
                  }
                  className="flex-1 min-h-[40px] rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 px-3 text-xs font-bold text-red-700 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Mark Delivery Failed</span>
                </button>
              )}
            </div>
          )}

          {isDelivered && (
            <button
              type="button"
              onClick={() => setReceiptOrder(order)}
              className="w-full min-h-[44px] rounded-xl border border-[#DCE1EA] bg-white hover:bg-neutral-50 px-4 text-xs font-extrabold text-neutral-800 inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ReceiptText className="w-4 h-4 text-[#0C831F]" />
              <span>Show Payment &amp; Delivery Confirmation</span>
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="min-h-dvh bg-[#F4F6FB] flex flex-col">
      {/* Compact Sticky Driver Header */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-[#EAECEF] px-3.5 sm:px-6 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <StoreLogo size="sm" decorative />
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-neutral-950 truncate">
              {storeSettings.storeName} · Rider
            </p>
            <p className="text-[11px] font-semibold text-[#0C831F] truncate">
              {deliveryDriverSession.name}
              {deliveryDriverSession.phone ? ` · +91 ${deliveryDriverSession.phone}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onSwitchToStorefront}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE1EA] bg-white px-3 py-1.5 text-xs font-bold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
          >
            <Store className="w-3.5 h-3.5 text-[#0C831F]" />
            <span className="sm:hidden">Store</span>
            <span className="hidden sm:inline">Storefront</span>
          </button>
          <button
            type="button"
            onClick={() => void deliverySignOut()}
            className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-extrabold text-red-700 hover:bg-red-100 min-h-[38px] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Log Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-3.5 sm:px-6 py-5 space-y-5">
        {/* Driver's Own Shift Summary (Strictly no store financials or inventory!) */}
        <section aria-label="Your delivery shift summary" className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="bg-white rounded-2xl border border-[#EAECEF] p-3.5">
            <p className="text-[11px] font-bold text-neutral-500">Active Drops</p>
            <p className="mt-1 text-xl font-extrabold font-mono-num text-neutral-950">
              {summary.activeAssignedCount}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EAECEF] p-3.5">
            <p className="text-[11px] font-bold text-neutral-500">Delivered by You</p>
            <p className="mt-1 text-xl font-extrabold font-mono-num text-[#0C831F]">
              {summary.completedCount}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EAECEF] p-3.5">
            <p className="text-[11px] font-bold text-neutral-500">Cash in Pouch</p>
            <p className="mt-1 text-xl font-extrabold font-mono-num text-neutral-950">
              {formatINR(summary.cashCollectedAmount)}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EAECEF] p-3.5">
            <p className="text-[11px] font-bold text-neutral-500">Doorstep UPI QR</p>
            <p className="mt-1 text-xl font-extrabold font-mono-num text-[#0C831F]">
              {formatINR(summary.upiQrCollectedAmount)}
            </p>
          </div>
        </section>

        {/* Accessible Tabs (My Route | Pickup Shelf | Completed) */}
        <div
          {...({ focusgroup: 'tablist nomemory' } as Record<string, string>)}
          role="tablist"
          aria-label="Delivery order queues"
          className="dk-tablist flex items-stretch gap-1.5 rounded-2xl bg-white p-1.5 border border-[#EAECEF] overflow-x-auto no-scrollbar"
        >
          {tabsConfig.map((t) => {
            const selected = tab === t.id;
            return (
              <button
                key={t.id}
                id={t.domId}
                type="button"
                role="tab"
                aria-selected={selected}
                {...(selected ? { focusgroupstart: '' } : {})}
                onClick={() => setTab(t.id)}
                className={`flex-1 min-w-[100px] min-h-[42px] rounded-xl px-3 py-2 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  selected
                    ? 'bg-[#F0F9F1] text-[#0C831F]'
                    : 'text-neutral-600 hover:bg-neutral-50 hover:text-neutral-950'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-mono-num ${
                    selected ? 'bg-[#0C831F] text-white' : 'bg-neutral-100 text-neutral-700'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Tab Panels */}
        <div
          role="tabpanel"
          aria-labelledby={activeTabId}
          hidden={tab !== 'active'}
          tabIndex={tab === 'active' ? 0 : undefined}
        >
          <div className="space-y-4">
            {activeAssignedOrders.length === 0 ? (
              <div className="bg-white rounded-3xl border border-[#EAECEF] p-8 text-center space-y-2">
                <Bike className="w-8 h-8 text-neutral-400 mx-auto" />
                <p className="text-sm font-extrabold text-neutral-900">No active deliveries right now</p>
                <p className="text-xs text-neutral-500">
                  Check the Pickup Shelf tab for Ready for Delivery bags, or wait for the store to assign an order.
                </p>
              </div>
            ) : (
              activeAssignedOrders.map(renderOrderCard)
            )}
          </div>
        </div>

        <div
          role="tabpanel"
          aria-labelledby={pickupTabId}
          hidden={tab !== 'pickup'}
          tabIndex={tab === 'pickup' ? 0 : undefined}
        >
          <div className="space-y-4">
            {pickupShelfOrders.length === 0 ? (
              <div className="bg-white rounded-3xl border border-[#EAECEF] p-8 text-center space-y-2">
                <PackageCheck className="w-8 h-8 text-neutral-400 mx-auto" />
                <p className="text-sm font-extrabold text-neutral-900">Pickup shelf is clear</p>
                <p className="text-xs text-neutral-500">
                  Unassigned orders marked Ready for Delivery by the store will appear here for pickup.
                </p>
              </div>
            ) : (
              pickupShelfOrders.map(renderOrderCard)
            )}
          </div>
        </div>

        <div
          role="tabpanel"
          aria-labelledby={completedTabId}
          hidden={tab !== 'completed'}
          tabIndex={tab === 'completed' ? 0 : undefined}
        >
          <div className="space-y-4">
            {completedOrders.length === 0 ? (
              <div className="bg-white rounded-3xl border border-[#EAECEF] p-8 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-neutral-400 mx-auto" />
                <p className="text-sm font-extrabold text-neutral-900">No completed deliveries yet</p>
                <p className="text-xs text-neutral-500">
                  Orders you deliver will appear here along with their Cash or UPI QR payment confirmation.
                </p>
              </div>
            ) : (
              completedOrders.map(renderOrderCard)
            )}
          </div>
        </div>
      </main>

      {/* COD Exact-Amount QR & Cash Collection Dialog */}
      <CodPaymentModal
        order={codModalState?.order || null}
        initialMode={codModalState?.initialMode || 'UPI_QR'}
        driver={deliveryDriverSession}
        onClose={() => setCodModalState(null)}
      />

      {/* Completed Order Payment Confirmation Dialog (for re-showing customer) */}
      <dialog
        ref={receiptDialogRef}
        aria-labelledby={receiptTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="blinkit-dialog"
      >
        {receiptOrder && (
          <div className="bg-white rounded-3xl p-6 max-w-sm w-[min(92vw,24rem)] shadow-2xl border border-[#EAECEF] text-center space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0C831F]">
                Confirmation Receipt
              </span>
              <button
                type="button"
                aria-label="Close confirmation receipt"
                onClick={() => setReceiptOrder(null)}
                className="w-8 h-8 rounded-full bg-[#F4F6FB] flex items-center justify-center text-neutral-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="w-14 h-14 mx-auto rounded-full bg-[#0C831F] text-white flex items-center justify-center">
              <Check className="w-7 h-7 stroke-[3]" />
            </div>
            <div>
              <h1 id={receiptTitleId} className="text-lg font-extrabold text-neutral-950">
                Order #{receiptOrder.orderNumber} Delivered
              </h1>
              <p className="text-2xl font-extrabold font-mono-num text-[#0C831F] mt-1">
                {formatINR(receiptOrder.grandTotal)}
              </p>
            </div>
            <div className="rounded-2xl bg-[#F8FAFC] border border-[#EAECEF] p-3.5 text-left text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-neutral-500">Customer</span>
                <span className="font-bold text-neutral-900">{receiptOrder.customerName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Payment</span>
                <span className="font-bold text-neutral-900">
                  {receiptOrder.paymentMethod === 'COD'
                    ? receiptOrder.codCollectionMethod === 'UPI_QR'
                      ? 'COD · Doorstep UPI QR'
                      : 'COD · Cash Received'
                    : `Prepaid (${receiptOrder.paymentMethod.replace('_', ' ')})`}
                </span>
              </div>
              {receiptOrder.paymentTransactionId && (
                <div className="flex justify-between gap-2">
                  <span className="text-neutral-500">Reference</span>
                  <span className="font-mono-num font-bold text-neutral-800 truncate">
                    {receiptOrder.paymentTransactionId}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-neutral-500">Partner</span>
                <span className="font-semibold text-neutral-800">{deliveryDriverSession.name}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReceiptOrder(null)}
              className="blinkit-btn-primary w-full min-h-[44px] rounded-xl text-xs font-extrabold cursor-pointer"
            >
              Close
            </button>
          </div>
        )}
      </dialog>

      {/* Native <dialog>: Driver Unclaim or Delivery Failure Note */}
      <dialog
        ref={driverActionDialogRef}
        aria-labelledby={driverActionTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="blinkit-dialog"
      >
        {driverActionModal && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setDriverActionModal((prev) => (prev ? { ...prev, submitting: true } : prev));
              try {
                if (driverActionModal.type === 'unclaim') {
                  await unclaimDeliveryOrder(driverActionModal.order.id, driverActionModal.reason.trim());
                } else {
                  await failDeliveryOrder(
                    driverActionModal.order.id,
                    driverActionModal.reason.trim() || 'Customer unreachable at doorstep'
                  );
                }
                setDriverActionModal(null);
              } catch {
                setDriverActionModal((prev) => (prev ? { ...prev, submitting: false } : prev));
              }
            }}
            className="bg-white rounded-3xl p-5 max-w-md w-[min(92vw,24rem)] shadow-2xl border border-[#EAECEF] space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 id={driverActionTitleId} className="text-base font-extrabold text-neutral-950">
                  {driverActionModal.type === 'unclaim'
                    ? `Return #${driverActionModal.order.orderNumber} to Shelf?`
                    : `Mark #${driverActionModal.order.orderNumber} Attempt Failed`}
                </h2>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  {driverActionModal.type === 'unclaim'
                    ? 'This puts the packed bag back onto Ready for Delivery so another rider can claim it.'
                    : 'Returns the order to Ready for Delivery and logs your note for the store manager.'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close action modal"
                onClick={() => setDriverActionModal(null)}
                className="w-8 h-8 rounded-full bg-[#F4F6FB] flex items-center justify-center text-neutral-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(driverActionModal.type === 'fail'
                ? [
                    'Customer phone unreachable / gate closed',
                    'Shop/House locked — requested re-attempt',
                    'Customer asked to reschedule slot',
                  ]
                : [
                    'Returning bag to store shelf for another rider',
                    'Two-wheeler puncture / shift ending',
                  ]
              ).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() =>
                    setDriverActionModal((prev) => (prev ? { ...prev, reason: preset } : prev))
                  }
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                    driverActionModal.reason === preset
                      ? 'border-[#0C831F] bg-[#F0F9F1] text-[#0C831F]'
                      : 'border-[#DCE1EA] bg-white text-neutral-700'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <label htmlFor="driver-action-reason" className="block font-bold text-neutral-700">
                Reason / Note for Store *
              </label>
              <input
                id="driver-action-reason"
                type="text"
                required
                value={driverActionModal.reason}
                onChange={(e) =>
                  setDriverActionModal((prev) =>
                    prev ? { ...prev, reason: e.target.value } : prev
                  )
                }
                className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                autoFocus
                onClick={() => setDriverActionModal(null)}
                className="rounded-xl border border-[#DCE1EA] bg-white px-4 py-2 font-bold text-neutral-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={driverActionModal.submitting}
                className={`rounded-xl px-4 py-2 font-extrabold text-white cursor-pointer disabled:opacity-60 ${
                  driverActionModal.type === 'fail'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-[#0C831F] hover:bg-[#0A6B19]'
                }`}
              >
                {driverActionModal.submitting
                  ? 'Saving...'
                  : driverActionModal.type === 'unclaim'
                    ? 'Confirm Return'
                    : 'Record Failed Attempt'}
              </button>
            </div>
          </form>
        )}
      </dialog>

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-5 right-4 z-50 rounded-full bg-neutral-950/92 text-white px-4 py-2.5 text-xs font-semibold shadow-2xl max-w-xs animate-toast-in"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
};
