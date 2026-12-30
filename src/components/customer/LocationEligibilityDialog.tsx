import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Crosshair,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  ShieldCheck,
  Sparkles,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { evaluateDeliveryEligibility } from '../../utils/deliveryEligibility';
import {
  getAddressDistanceKm,
  getStoreCoords,
  reverseGeocodeNominatim,
  sanitizeCoords,
} from '../../utils/location';
import { formatINR } from '../../utils/pricing';
import { StoreLogo } from '../StoreLogo';
import type { LocationSource } from '../../types/commerce';

const LocationPinPicker = React.lazy(() => import('../maps/LocationPinPicker'));

export type LocationDialogView = 'welcome' | 'result' | 'map';

interface LocationEligibilityDialogProps {
  open: boolean;
  initialView: LocationDialogView;
  initialNotice?: string | null;
  onClose: (meta: {
    didSetLocation: boolean;
    reason?: 'dismissed' | 'denied';
  }) => void;
}

/**
 * Friendly two-step location & free-delivery eligibility modal built on native
 * `<dialog>` with `closedby="any"` light dismiss and Safari pointer fallback.
 */
export const LocationEligibilityDialog: React.FC<LocationEligibilityDialogProps> = ({
  open,
  initialView,
  initialNotice = null,
  onClose,
}) => {
  const {
    storeSettings,
    savedAddresses,
    selectedLocation,
    selectedAddressId,
    cartSummary,
    setSelectedLocation,
    setSelectedPincode,
    setSelectedAddressId,
    applyDeliverySelection,
    showToast,
  } = useStore();

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const progressLabelId = useId();
  const isMountedRef = useRef(true);
  const reverseAbortRef = useRef<AbortController | null>(null);
  const lookupSeqRef = useRef(0);
  const closeMetaRef = useRef<{ didSetLocation: boolean; reason?: 'dismissed' | 'denied' } | null>(
    null
  );
  const parentClosingRef = useRef(false);
  const didSetRef = useRef(false);
  const lastDeniedRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [view, setView] = useState<LocationDialogView>(initialView);
  const [locatingGps, setLocatingGps] = useState(false);
  const [lookingUpArea, setLookingUpArea] = useState(false);
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(initialNotice);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      reverseAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      closeMetaRef.current = null;
      parentClosingRef.current = false;
      didSetRef.current = Boolean(selectedLocation);
      lastDeniedRef.current = false;
      setView(initialView);
      setGpsError(initialNotice);
      setGpsAccuracyMeters(null);
      dlg.showModal();
    } else if (!open && dlg.open) {
      parentClosingRef.current = true;
      dlg.close();
    }
    // Intentionally sync dialog opening only when `open` transitions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialView, initialNotice]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    const handleClose = () => {
      dlg.returnValue = '';
      reverseAbortRef.current?.abort();
      if (parentClosingRef.current) {
        parentClosingRef.current = false;
        return;
      }
      const meta = closeMetaRef.current || {
        didSetLocation: didSetRef.current,
        reason: lastDeniedRef.current ? ('denied' as const) : ('dismissed' as const),
      };
      closeMetaRef.current = null;
      onCloseRef.current(meta);
    };
    dlg.addEventListener('close', handleClose);
    return () => dlg.removeEventListener('close', handleClose);
  }, []);

  // Safari fallback for declarative closedby="any" (requires pointer press & release outside rect)
  useEffect(() => {
    const dlg = dialogRef.current;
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
  }, [open]);

  const closeDialogWith = useCallback(
    (meta: { didSetLocation: boolean; reason?: 'dismissed' | 'denied' }) => {
      closeMetaRef.current = meta;
      if (dialogRef.current?.open) {
        dialogRef.current.close();
      } else {
        onCloseRef.current(meta);
      }
    },
    []
  );

  const storeCoords = useMemo(() => getStoreCoords(storeSettings), [storeSettings]);

  const eligibility = useMemo(
    () =>
      evaluateDeliveryEligibility({
        storeSettings,
        location: selectedLocation,
        cartItemCount: cartSummary.itemCount,
        cartDeliveryFee: cartSummary.deliveryFee,
        freeDeliveryRemaining: cartSummary.freeDeliveryRemaining,
      }),
    [
      storeSettings,
      selectedLocation,
      cartSummary.itemCount,
      cartSummary.deliveryFee,
      cartSummary.freeDeliveryRemaining,
    ]
  );

  const matchedSavedAddr = useMemo(() => {
    if (selectedAddressId) {
      return savedAddresses.find((a) => a.id === selectedAddressId);
    }
    if (!selectedLocation) return undefined;
    return savedAddresses.find(
      (a) =>
        a.lat !== undefined &&
        a.lng !== undefined &&
        Math.abs(a.lat - selectedLocation.lat) < 0.0002 &&
        Math.abs(a.lng - selectedLocation.lng) < 0.0002
    );
  }, [selectedAddressId, savedAddresses, selectedLocation]);

  const locationDisplayName = useMemo(() => {
    if (!selectedLocation) return '';
    return (
      selectedLocation.area ||
      selectedLocation.street ||
      matchedSavedAddr?.area ||
      selectedLocation.city ||
      'Your GPS location'
    );
  }, [selectedLocation, matchedSavedAddr]);

  const runReverseLookup = useCallback(
    async (lat: number, lng: number) => {
      reverseAbortRef.current?.abort();
      const seq = ++lookupSeqRef.current;
      const controller = new AbortController();
      reverseAbortRef.current = controller;
      setLookingUpArea(true);
      try {
        const detected = await reverseGeocodeNominatim(lat, lng, controller.signal);
        if (controller.signal.aborted || !isMountedRef.current || seq !== lookupSeqRef.current) {
          return;
        }
        if (detected) {
          setSelectedLocation((prev) =>
            prev && Math.abs(prev.lat - lat) < 1e-4 && Math.abs(prev.lng - lng) < 1e-4
              ? {
                  ...prev,
                  street: detected.street || '',
                  area: detected.area || '',
                  city: detected.city || 'Kolhapur',
                  ...(detected.pincode ? { pincode: detected.pincode } : {}),
                }
              : prev
          );
          if (detected.pincode && /^[1-9][0-9]{5}$/.test(detected.pincode)) {
            setSelectedPincode(detected.pincode);
          }
        }
      } finally {
        if (!controller.signal.aborted && isMountedRef.current && seq === lookupSeqRef.current) {
          setLookingUpArea(false);
        }
      }
    },
    [setSelectedLocation, setSelectedPincode]
  );

  const handleAllowGps = () => {
    setGpsError(null);
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsError(
        'Live GPS needs a secure HTTPS link on phones. Search your area or drop a pin on the map instead.'
      );
      setView('map');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError(
        'Your browser cannot share GPS location. No worries — search your area or tap your home on the map.'
      );
      setView('map');
      return;
    }

    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!isMountedRef.current) return;
        setLocatingGps(false);
        const clean = sanitizeCoords(pos.coords.latitude, pos.coords.longitude);
        if (!clean) {
          setGpsError(
            'We received an invalid GPS spot. Please search your area or tap the map instead.'
          );
          setView('map');
          return;
        }
        const accuracy = Math.round(pos.coords.accuracy || 0);
        setGpsAccuracyMeters(accuracy > 0 ? accuracy : null);
        const est = getAddressDistanceKm({ lat: clean.lat, lng: clean.lng }, storeSettings);

        setSelectedAddressId(null);
        setSelectedLocation({
          lat: clean.lat,
          lng: clean.lng,
          distanceKm: est ?? undefined,
          locationSource: 'gps',
          label: 'GPS',
        });
        didSetRef.current = true;
        lastDeniedRef.current = false;
        setView('result');
        void runReverseLookup(clean.lat, clean.lng);
      },
      (err) => {
        if (!isMountedRef.current) return;
        setLocatingGps(false);
        if (err.code === err.PERMISSION_DENIED) {
          lastDeniedRef.current = true;
          setGpsError(
            'Location permission is blocked in your browser. No worries — search your area or tap your gate on the map!'
          );
          setView('map');
        } else if (err.code === err.TIMEOUT) {
          setGpsError(
            'GPS took a little too long to respond. Try searching your area or tapping the map.'
          );
        } else {
          setGpsError(
            'Could not read your GPS spot right now. Search your area or pick your pin on the map.'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  };

  const handleSelectSavedAddress = (addrId: string) => {
    const addr = savedAddresses.find((a) => a.id === addrId);
    if (!addr) return;
    reverseAbortRef.current?.abort();
    lookupSeqRef.current += 1;
    setLookingUpArea(false);
    setGpsAccuracyMeters(null);
    setGpsError(null);
    applyDeliverySelection({
      pincode: addr.pincode,
      addressId: addr.id,
      location:
        addr.lat !== undefined && addr.lng !== undefined
          ? {
              lat: addr.lat,
              lng: addr.lng,
              distanceKm: addr.distanceKm,
              locationSource: addr.locationSource,
              label: addr.label || 'Home',
              street: addr.street,
              area: addr.area,
              city: addr.city,
              pincode: addr.pincode,
            }
          : null,
    });
    if (addr.lat !== undefined && addr.lng !== undefined) {
      didSetRef.current = true;
      setView('result');
    } else {
      setView('map');
      showToast(`Drop a quick pin for ${addr.label || 'Home'} to confirm delivery distance.`);
    }
  };

  const handleClearPin = (returnToWelcome: boolean) => {
    reverseAbortRef.current?.abort();
    lookupSeqRef.current += 1;
    setLookingUpArea(false);
    setGpsAccuracyMeters(null);
    applyDeliverySelection({ location: null, addressId: null });
    didSetRef.current = false;
    if (returnToWelcome) {
      setView('welcome');
    }
  };

  const handleConfirmMapLocation = () => {
    if (!selectedLocation) {
      closeDialogWith({
        didSetLocation: false,
        reason: lastDeniedRef.current ? 'denied' : 'dismissed',
      });
      return;
    }
    const label = locationDisplayName || 'your pinned spot';
    showToast(`${label} · ${eligibility.badgeLabel}`);
    closeDialogWith({ didSetLocation: true });
  };

  const whatsappUrl = useMemo(() => {
    const digits = (storeSettings.whatsapp || '').replace(/\D/g, '');
    if (!digits) return '';
    const text = encodeURIComponent(
      `Hi ${storeSettings.storeName}, I checked my location (${locationDisplayName || 'Kolhapur'}, ~${eligibility.distanceLabel || 'nearby'}). Can you deliver to my area?`
    );
    return `https://wa.me/${digits}?text=${text}`;
  }, [storeSettings.whatsapp, storeSettings.storeName, locationDisplayName, eligibility.distanceLabel]);

  const verdictStyle = useMemo(() => {
    switch (eligibility.tone) {
      case 'info':
        return {
          wrap: 'bg-[#EFF6FF] border-[#2563EB]/30',
          iconWrap: 'bg-[#2563EB] text-white',
          title: 'text-blue-950',
          body: 'text-blue-900',
          Icon: Sparkles,
        };
      case 'success':
        return {
          wrap: 'bg-[#F0F9F1] border-[#0C831F]/30',
          iconWrap: 'bg-[#0C831F] text-white',
          title: 'text-emerald-950',
          body: 'text-emerald-900',
          Icon: CheckCircle2,
        };
      case 'warning':
        return {
          wrap: 'bg-amber-50 border-amber-300',
          iconWrap: 'bg-amber-500 text-white',
          title: 'text-amber-950',
          body: 'text-amber-900',
          Icon: AlertTriangle,
        };
      case 'danger':
        return {
          wrap: 'bg-red-50 border-red-200',
          iconWrap: 'bg-red-600 text-white',
          title: 'text-red-950',
          body: 'text-red-900',
          Icon: AlertCircle,
        };
      default:
        return {
          wrap: 'bg-[#F8FAFC] border-[#DCE1EA]',
          iconWrap: 'bg-neutral-800 text-white',
          title: 'text-neutral-950',
          body: 'text-neutral-700',
          Icon: MapPin,
        };
    }
  }, [eligibility.tone]);

  const VerdictIcon = verdictStyle.Icon;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={view === 'welcome' ? descId : undefined}
      {...({ closedby: 'any' } as Record<string, string>)}
      className={`blinkit-dialog blinkit-dialog-sheet ${view === 'map' ? 'blinkit-dialog-lg' : ''}`}
    >
      {open && (
        <div className="bg-white rounded-t-3xl sm:rounded-3xl w-full overflow-hidden shadow-2xl border border-[#EAECEF] max-h-[92dvh] flex flex-col">
          {view === 'welcome' && (
            <>
              <div className="blinkit-header-gradient px-5 pt-6 pb-5 text-center relative">
                <button
                  type="button"
                  aria-label="Close location dialog"
                  onClick={() =>
                    closeDialogWith({
                      didSetLocation: didSetRef.current,
                      reason: lastDeniedRef.current ? 'denied' : 'dismissed',
                    })
                  }
                  className="w-8 h-8 rounded-full bg-white/95 text-neutral-700 hover:bg-white flex items-center justify-center absolute top-3.5 right-3.5 shadow-xs cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>

                <div className="flex justify-center mb-3">
                  <div className="relative">
                    <StoreLogo size="md" decorative />
                    <span
                      aria-hidden="true"
                      className="w-6 h-6 rounded-full bg-[#0C831F] text-white flex items-center justify-center ring-2 ring-white absolute -bottom-1 -right-1 shadow-xs"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </div>

                <h1
                  id={titleId}
                  className="text-xl font-extrabold text-neutral-950 tracking-tight leading-tight"
                >
                  Check if you get FREE delivery
                </h1>
                <p
                  id={descId}
                  className="mt-1.5 text-xs sm:text-sm text-neutral-700 max-w-sm mx-auto leading-relaxed"
                >
                  Allow your location once so we can check if your home is inside our{' '}
                  <strong>{storeSettings.deliveryRadiusKm} km</strong> delivery circle.
                </p>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto safe-sheet-bottom">
                {/* Key Live Store Delivery Facts */}
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/20 px-2 py-2.5">
                    <Truck className="w-4 h-4 text-[#0C831F] mx-auto mb-1" aria-hidden="true" />
                    <p className="text-[11px] font-extrabold text-emerald-950 leading-tight tabular-nums">
                      {eligibility.freeDeliveryThreshold === 0 || eligibility.defaultDeliveryFee === 0
                        ? 'FREE Delivery'
                        : `Free ${formatINR(eligibility.freeDeliveryThreshold)}+`}
                    </p>
                    <p className="text-[10px] text-emerald-900 mt-0.5 leading-tight">
                      {eligibility.defaultDeliveryFee === 0
                        ? 'On every order'
                        : `${formatINR(eligibility.defaultDeliveryFee)} below`}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#F8FAFC] border border-[#EAECEF] px-2 py-2.5">
                    <Navigation className="w-4 h-4 text-[#0C831F] mx-auto mb-1" aria-hidden="true" />
                    <p className="text-[11px] font-extrabold text-neutral-950 leading-tight tabular-nums">
                      {storeSettings.deliveryRadiusKm} km Zone
                    </p>
                    <p className="text-[10px] text-neutral-600 mt-0.5 leading-tight">
                      Around Rankala Tower
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#F8FAFC] border border-[#EAECEF] px-2 py-2.5">
                    <Clock className="w-4 h-4 text-[#0C831F] mx-auto mb-1" aria-hidden="true" />
                    <p className="text-[11px] font-extrabold text-neutral-950 leading-tight">
                      Same-Day
                    </p>
                    <p className="text-[10px] text-neutral-600 mt-0.5 leading-tight">
                      3h+ notice · 7 days
                    </p>
                  </div>
                </div>

                {gpsError && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950 leading-snug"
                  >
                    {gpsError}
                  </p>
                )}

                <div className="space-y-2.5">
                  <button
                    type="button"
                    autoFocus
                    disabled={locatingGps}
                    onClick={handleAllowGps}
                    className="blinkit-btn-primary w-full min-h-[48px] rounded-xl px-4 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-65"
                  >
                    {locatingGps ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Checking your location...</span>
                      </>
                    ) : (
                      <>
                        <Crosshair className="w-4 h-4" aria-hidden="true" />
                        <span>Allow Location</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setGpsError(null);
                      setView('map');
                    }}
                    className="apple-btn-secondary w-full min-h-[44px] rounded-xl px-4 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <MapPin className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />
                    <span>Search Area / Pin on Map</span>
                  </button>
                </div>

                {savedAddresses.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <p className="text-[11px] font-extrabold text-neutral-700">
                      Or pick a saved address
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {savedAddresses.map((addr) => (
                        <button
                          key={addr.id}
                          type="button"
                          onClick={() => handleSelectSavedAddress(addr.id)}
                          className="rounded-full border border-[#DCE1EA] bg-white px-3 py-1.5 text-xs font-bold text-neutral-800 hover:border-[#0C831F] hover:text-[#0C831F] cursor-pointer"
                        >
                          {addr.label || 'Home'} · {addr.area}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#F1F3F7]">
                  <p className="text-[10.5px] text-neutral-500 inline-flex items-center gap-1 leading-tight">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0C831F] shrink-0" aria-hidden="true" />
                    <span>Used only to check delivery distance &amp; fees.</span>
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      closeDialogWith({ didSetLocation: false, reason: 'dismissed' })
                    }
                    className="text-xs font-bold text-neutral-600 hover:text-neutral-950 underline-offset-2 hover:underline whitespace-nowrap cursor-pointer shrink-0"
                  >
                    Not now
                  </button>
                </div>
              </div>
            </>
          )}

          {view === 'result' && (
            <>
              <div className="px-5 pt-4 pb-3 border-b border-[#EAECEF] flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-neutral-700">
                  <MapPin className="w-3.5 h-3.5 text-[#0C831F]" aria-hidden="true" />
                  <span>Delivery Eligibility</span>
                </span>
                <button
                  type="button"
                  aria-label="Close location dialog"
                  onClick={() => closeDialogWith({ didSetLocation: true })}
                  className="w-8 h-8 rounded-full bg-[#F4F6FB] text-neutral-700 hover:bg-neutral-200 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto safe-sheet-bottom">
                {/* Main Eligibility Verdict Card */}
                <div
                  role="status"
                  aria-live="polite"
                  className={`rounded-2xl border p-4 space-y-2.5 ${verdictStyle.wrap}`}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${verdictStyle.iconWrap}`}
                    >
                      <VerdictIcon className="w-5 h-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h1
                        id={titleId}
                        className={`text-base sm:text-lg font-extrabold leading-snug tracking-tight ${verdictStyle.title}`}
                      >
                        {eligibility.headline}
                      </h1>
                      <p className={`mt-1 text-xs leading-relaxed ${verdictStyle.body}`}>
                        {eligibility.detail}
                      </p>
                    </div>
                  </div>

                  {/* Detected Area & Distance Pills */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="inline-flex items-center gap-1 rounded-full bg-white/95 border border-black/[0.08] px-2.5 py-1 text-[11px] font-bold text-neutral-900">
                      <MapPin className="w-3 h-3 text-[#0C831F] shrink-0" aria-hidden="true" />
                      <span>{locationDisplayName || 'Location pinned'}</span>
                      {lookingUpArea && (
                        <Loader2
                          className="w-3 h-3 animate-spin text-neutral-500 shrink-0"
                          aria-label="Looking up street name"
                        />
                      )}
                    </span>
                    {eligibility.distanceLabel && (
                      <span className="rounded-full bg-white/95 border border-black/[0.08] px-2.5 py-1 text-[11px] font-extrabold text-neutral-800 tabular-nums">
                        ~{eligibility.distanceLabel} from store
                      </span>
                    )}
                    {gpsAccuracyMeters !== null && (
                      <span
                        className={`rounded-full px-2 py-1 text-[10.5px] font-bold border ${
                          gpsAccuracyMeters > 150
                            ? 'bg-amber-100 border-amber-300 text-amber-950'
                            : 'bg-white/90 border-black/[0.08] text-neutral-700'
                        }`}
                      >
                        ±{gpsAccuracyMeters} m GPS
                      </span>
                    )}
                  </div>

                  {gpsAccuracyMeters !== null && gpsAccuracyMeters > 150 && (
                    <p className="text-[11px] font-semibold text-amber-950 bg-amber-100/90 border border-amber-300 rounded-lg px-2.5 py-1.5 leading-snug">
                      Rough area fix detected. Tap &ldquo;Adjust Pin on Map&rdquo; to place the green pin right on your gate.
                    </p>
                  )}
                </div>

                {/* Live Free Delivery Progress Bar (when eligible & cart has items) */}
                {eligibility.isDeliverable &&
                  cartSummary.itemCount > 0 &&
                  eligibility.freeDeliveryThreshold > 0 &&
                  eligibility.defaultDeliveryFee > 0 && (
                    <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] px-3.5 py-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span id={progressLabelId} className="font-bold text-neutral-800">
                          {eligibility.freeDeliveryRemaining > 0 ? (
                            <>
                              Add{' '}
                              <strong className="text-[#2563EB] tabular-nums">
                                {formatINR(eligibility.freeDeliveryRemaining)}
                              </strong>{' '}
                              more for FREE delivery
                            </>
                          ) : (
                            <span className="text-[#2563EB] font-extrabold">
                              FREE delivery unlocked for your cart!
                            </span>
                          )}
                        </span>
                        <span className="font-mono-num text-[11px] font-extrabold text-[#0C831F]">
                          {eligibility.freeDeliveryProgress}%
                        </span>
                      </div>
                      <progress
                        aria-labelledby={progressLabelId}
                        value={eligibility.freeDeliveryProgress}
                        max={100}
                        className="blinkit-progress"
                        style={
                          {
                            '--progress-fill':
                              eligibility.freeDeliveryRemaining === 0 ? '#2563EB' : '#0C831F',
                          } as React.CSSProperties
                        }
                      />
                    </div>
                  )}

                {/* Quick Store Rules Summary */}
                {eligibility.isDeliverable && (
                  <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                    <div className="rounded-xl border border-[#EAECEF] bg-white px-2 py-2">
                      <p className="text-neutral-500 font-semibold">Min Order</p>
                      <p className="font-extrabold text-neutral-950 tabular-nums mt-0.5">
                        {formatINR(storeSettings.minOrderValue)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#EAECEF] bg-white px-2 py-2">
                      <p className="text-neutral-500 font-semibold">Delivery Fee</p>
                      <p className="font-extrabold text-neutral-950 tabular-nums mt-0.5">
                        {eligibility.isFreeDeliveryUnlocked || eligibility.defaultDeliveryFee === 0
                          ? 'FREE'
                          : formatINR(eligibility.defaultDeliveryFee)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-[#EAECEF] bg-white px-2 py-2">
                      <p className="text-neutral-500 font-semibold">Free Above</p>
                      <p className="font-extrabold text-[#0C831F] tabular-nums mt-0.5">
                        {eligibility.freeDeliveryThreshold === 0
                          ? 'All Orders'
                          : formatINR(eligibility.freeDeliveryThreshold)}
                      </p>
                    </div>
                  </div>
                )}

                {!eligibility.isDeliverable &&
                  (eligibility.status === 'outside_radius' ||
                    eligibility.status === 'far_from_store') &&
                  whatsappUrl && (
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full rounded-xl border border-[#0C831F]/30 bg-[#F0F9F1] px-3.5 py-2.5 text-xs font-extrabold text-[#0A6B19] hover:bg-emerald-100/80 flex items-center justify-center gap-2"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Ask us on WhatsApp about your area</span>
                    </a>
                  )}

                {/* Saved Addresses Switcher */}
                {savedAddresses.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-extrabold text-neutral-700">Saved Addresses</p>
                    <div className="flex flex-wrap gap-2">
                      {savedAddresses.map((addr) => {
                        const isActive = matchedSavedAddr?.id === addr.id;
                        return (
                          <button
                            key={addr.id}
                            type="button"
                            onClick={() => handleSelectSavedAddress(addr.id)}
                            className={`rounded-full px-3 py-1.5 text-xs font-bold border cursor-pointer ${
                              isActive
                                ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0A6B19]'
                                : 'bg-white border-[#DCE1EA] text-neutral-800 hover:border-[#0C831F]'
                            }`}
                          >
                            {addr.label || 'Home'} · {addr.area}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Primary & Secondary Actions */}
                <div className="space-y-2 pt-1">
                  {eligibility.status === 'outside_radius' ||
                  eligibility.status === 'far_from_store' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setGpsError(null);
                          setView('map');
                        }}
                        className="blinkit-btn-primary w-full min-h-[46px] rounded-xl px-4 text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                      >
                        <MapPin className="w-4 h-4" aria-hidden="true" />
                        <span>Move Pin on Map</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => closeDialogWith({ didSetLocation: true })}
                        className="apple-btn-secondary w-full min-h-[42px] rounded-xl px-4 text-xs font-extrabold cursor-pointer"
                      >
                        Browse Store Anyway
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => closeDialogWith({ didSetLocation: true })}
                        className="blinkit-btn-primary w-full min-h-[46px] rounded-xl px-4 text-sm font-extrabold cursor-pointer"
                      >
                        Start Shopping
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setGpsError(null);
                          setView('map');
                        }}
                        className="apple-btn-secondary w-full min-h-[42px] rounded-xl px-4 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5 text-[#0C831F]" aria-hidden="true" />
                        <span>Adjust Pin on Map</span>
                      </button>
                    </>
                  )}

                  <div className="flex items-center justify-between pt-1.5 text-xs">
                    <button
                      type="button"
                      disabled={locatingGps}
                      onClick={handleAllowGps}
                      className="inline-flex items-center gap-1.5 font-bold text-[#0C831F] hover:underline cursor-pointer disabled:opacity-50"
                    >
                      {locatingGps ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{locatingGps ? 'Checking GPS...' : 'Detect GPS Again'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleClearPin(true)}
                      className="inline-flex items-center gap-1 font-bold text-neutral-500 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Clear</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {view === 'map' && (
            <>
              <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-[#EAECEF] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    aria-label="Back"
                    onClick={() => setView(selectedLocation ? 'result' : 'welcome')}
                    className="w-8 h-8 rounded-full bg-[#F4F6FB] text-neutral-700 hover:bg-neutral-200 flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <h1
                    id={titleId}
                    className="text-base font-extrabold text-neutral-950 truncate tracking-tight"
                  >
                    Pin Your Delivery Spot
                  </h1>
                </div>
                <button
                  type="button"
                  aria-label="Close location dialog"
                  onClick={() =>
                    closeDialogWith({
                      didSetLocation: didSetRef.current || Boolean(selectedLocation),
                      reason: lastDeniedRef.current ? 'denied' : 'dismissed',
                    })
                  }
                  className="w-8 h-8 rounded-full bg-[#F4F6FB] text-neutral-700 hover:bg-neutral-200 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 sm:p-5 space-y-3 overflow-y-auto safe-sheet-bottom">
                {gpsError && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950 leading-snug"
                  >
                    {gpsError}
                  </p>
                )}

                <React.Suspense
                  fallback={
                    <div className="rounded-2xl border border-[#DCE1EA] bg-[#F8FAFC] p-5 flex items-center justify-center gap-2 text-xs font-semibold text-neutral-600 h-56">
                      <Loader2 className="w-4 h-4 animate-spin text-[#0C831F]" />
                      <span>Loading free OpenStreetMap pin picker...</span>
                    </div>
                  }
                >
                  <LocationPinPicker
                    value={
                      selectedLocation
                        ? { lat: selectedLocation.lat, lng: selectedLocation.lng }
                        : null
                    }
                    storeCoords={storeCoords}
                    deliveryRadiusKm={storeSettings.deliveryRadiusKm}
                    heightClassName="h-52 sm:h-64"
                    title="Drop Your Delivery Pin"
                    subtitle="Search your Kolhapur area, tap Use My Location, or drag the green pin onto your gate."
                    gpsButtonLabel="Use My Location"
                    ariaLabel="Choose your delivery location pin on map"
                    onClear={() => handleClearPin(false)}
                    onChange={(coords, source: LocationSource) => {
                      const est = getAddressDistanceKm(
                        { lat: coords.lat, lng: coords.lng },
                        storeSettings
                      );
                      setGpsError(null);
                      setGpsAccuracyMeters(null);
                      setSelectedAddressId(null);
                      setSelectedLocation({
                        lat: coords.lat,
                        lng: coords.lng,
                        distanceKm: est ?? undefined,
                        locationSource: source,
                        label: source === 'gps' ? 'GPS' : 'PINNED',
                      });
                      didSetRef.current = true;
                    }}
                    onAddressDetected={(detected) => {
                      setSelectedLocation((prev) =>
                        prev
                          ? {
                              ...prev,
                              street: detected.street || '',
                              area: detected.area || '',
                              city: detected.city || 'Kolhapur',
                              ...(detected.pincode ? { pincode: detected.pincode } : {}),
                            }
                          : prev
                      );
                      if (detected.pincode && /^[1-9][0-9]{5}$/.test(detected.pincode)) {
                        setSelectedPincode(detected.pincode);
                      }
                    }}
                  />
                </React.Suspense>

                {/* Instant Free Delivery Verdict Strip */}
                {selectedLocation && (
                  <div
                    role="status"
                    aria-live="polite"
                    className={`rounded-xl border px-3 py-2.5 flex items-start gap-2.5 text-xs ${verdictStyle.wrap}`}
                  >
                    <span
                      className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${verdictStyle.iconWrap}`}
                    >
                      <VerdictIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className={`font-extrabold leading-tight ${verdictStyle.title}`}>
                        {eligibility.headline}
                      </p>
                      <p className={`text-[11px] leading-snug mt-0.5 ${verdictStyle.body}`}>
                        {eligibility.detail}
                      </p>
                    </div>
                  </div>
                )}

                {savedAddresses.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-extrabold text-neutral-700">Saved Addresses</p>
                    <div className="flex flex-wrap gap-2">
                      {savedAddresses.map((addr) => {
                        const isActive = matchedSavedAddr?.id === addr.id;
                        return (
                          <button
                            key={addr.id}
                            type="button"
                            onClick={() => handleSelectSavedAddress(addr.id)}
                            className={`rounded-full px-3 py-1.5 text-xs font-bold border cursor-pointer ${
                              isActive
                                ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0A6B19]'
                                : 'bg-white border-[#DCE1EA] text-neutral-800 hover:border-[#0C831F]'
                            }`}
                          >
                            {addr.label || 'Home'} · {addr.area}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      closeDialogWith({
                        didSetLocation: Boolean(selectedLocation),
                        reason: lastDeniedRef.current ? 'denied' : 'dismissed',
                      })
                    }
                    className="apple-btn-secondary rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmMapLocation}
                    className="blinkit-btn-primary rounded-xl px-5 py-2.5 text-xs sm:text-sm font-extrabold cursor-pointer"
                  >
                    Confirm Location
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </dialog>
  );
};

export default LocationEligibilityDialog;
