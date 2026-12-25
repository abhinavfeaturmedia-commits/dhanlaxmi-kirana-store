import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  Bike,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Gift,
  Loader2,
  LockOpen,
  MapPin,
  MessageSquarePlus,
  PackageCheck,
  PawPrint,
  Percent,
  PhoneCall,
  PhoneOff,
  QrCode,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Smartphone,
  VolumeX,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import {
  SAME_DAY_MIN_LEAD_HOURS,
  extractDeliverySlotNote,
  formatDeliverySlotSummary,
  formatTimeDisplay,
  generateDeliverySchedulePlan,
} from '../../utils/calendar';
import {
  findBestEligibleCoupon,
  formatINR,
  validateIndianPhone,
  validateIndianPincode,
  type CartCalculationResult,
} from '../../utils/pricing';
import {
  createTimeoutSignal,
  isAbortOrTimeoutError,
  parseApiJsonResponse,
  tryReadOptionalJson,
} from '../../utils/http';
import {
  UPI_APP_OPTIONS,
  buildUpiAppIntentUrl,
  clearPendingUpiSession,
  isLikelyMobileDevice,
  isSafeUpiDeepLink,
  loadRazorpayCheckoutScript,
  savePendingUpiSession,
  validateUpiUtr,
  type UpiAppId,
} from '../../utils/upiIntent';
import {
  canShareQrFilesOnDevice,
  saveStoreQrToDevice,
} from '../../utils/qrDownload';
import { ProductVisual } from '../ProductVisual';
import { UpiAppLogo } from '../UpiAppLogo';
import { UpiQrMatrix } from '../UpiQrMatrix';
import { AppleSwitch } from '../ui/AppleSwitch';
import { ProductCard } from './ProductCard';
import {
  formatDistanceLabel,
  getAddressCoords,
  getAddressDistanceKm,
  getLocationSourceBadge,
  getStoreCoords,
  isFarFromStore,
  resolveActiveDeliveryZone,
} from '../../utils/location';
import type { DeliveryAddress, LocationSource, Order, PaymentMethod, Product } from '../../types/commerce';

const LocationPinPicker = React.lazy(() => import('../maps/LocationPinPicker'));

interface CheckoutFlowProps {
  onBackToStore: () => void;
  onTrackOrder: (orderId: string) => void;
  onInspectProduct?: (product: Product) => void;
  onOpenSearch?: () => void;
  onOpenLogin?: () => void;
}

type CheckoutViewStage = 'checkout' | 'payment' | 'confirmed';

const INSTRUCTION_OPTIONS = [
  { id: 'Avoid calling', label: 'Avoid calling', Icon: PhoneOff },
  { id: "Don't ring the bell", label: "Don't ring the bell", Icon: VolumeX },
  { id: 'Leave at guard / gate', label: 'Leave at guard / gate', Icon: ShieldCheck },
  { id: 'Leave at door', label: 'Leave at door', Icon: PackageCheck },
  { id: 'Beware of pets', label: 'Beware of pets', Icon: PawPrint },
  { id: 'Call on arrival', label: 'Call when outside', Icon: PhoneCall },
];

export const CheckoutFlow: React.FC<CheckoutFlowProps> = ({
  onBackToStore,
  onTrackOrder,
  onInspectProduct,
  onOpenSearch,
  onOpenLogin,
}) => {
  const {
    user,
    cart,
    cartSummary,
    cartCouponCode,
    products,
    coupons,
    wishlistIds,
    deliveryZones,
    storeSettings,
    savedAddresses,
    selectedPincode,
    selectedLocation,
    selectedAddressId,
    applyDeliverySelection,
    setCartCouponCode,
    addToCart,
    updateCartQty,
    toggleWishlist,
    paymentHealth,
    placeOrder,
    showToast,
  } = useStore();

  const [viewStage, setViewStage] = useState<CheckoutViewStage>('checkout');
  const selectedSavedAddr = selectedAddressId
    ? savedAddresses.find((a) => a.id === selectedAddressId)
    : undefined;
  const fallbackSavedAddr = savedAddresses[0];
  const manualFieldsRef = useRef<{ street: boolean; area: boolean; pincode: boolean }>({
    street: false,
    area: false,
    pincode: false,
  });

  const [form, setForm] = useState<DeliveryAddress>(() => {
    // 1. Explicit saved address chosen by user — use ONLY that address and its own coordinates.
    if (selectedSavedAddr) {
      return {
        id: selectedSavedAddr.id,
        fullName: selectedSavedAddr.fullName || user?.displayName || '',
        phone: selectedSavedAddr.phone || '',
        houseFlat: selectedSavedAddr.houseFlat || '',
        street: selectedSavedAddr.street || '',
        area: selectedSavedAddr.area || '',
        city: selectedSavedAddr.city || 'Kolhapur',
        pincode: selectedSavedAddr.pincode || '',
        landmark: selectedSavedAddr.landmark || '',
        instructions: selectedSavedAddr.instructions || '',
        label: selectedSavedAddr.label || 'Home',
        ...(selectedSavedAddr.lat !== undefined && selectedSavedAddr.lng !== undefined
          ? {
              lat: selectedSavedAddr.lat,
              lng: selectedSavedAddr.lng,
              ...(selectedSavedAddr.distanceKm !== undefined ? { distanceKm: selectedSavedAddr.distanceKm } : {}),
              ...(selectedSavedAddr.locationSource ? { locationSource: selectedSavedAddr.locationSource } : {}),
            }
          : {}),
      };
    }
    // 2. Explicit map pin dropped in header — never mix it with another saved address's street/area/PIN!
    if (selectedLocation) {
      return {
        fullName: fallbackSavedAddr?.fullName || user?.displayName || '',
        phone: fallbackSavedAddr?.phone || '',
        houseFlat: '',
        street: selectedLocation.street || '',
        area: selectedLocation.area || '',
        city: selectedLocation.city || 'Kolhapur',
        pincode: selectedLocation.pincode || selectedPincode || '',
        landmark: '',
        instructions: '',
        label: selectedLocation.label && selectedLocation.label !== 'PINNED' ? selectedLocation.label : 'Home',
        lat: selectedLocation.lat,
        lng: selectedLocation.lng,
        ...(selectedLocation.distanceKm !== undefined ? { distanceKm: selectedLocation.distanceKm } : {}),
        ...(selectedLocation.locationSource ? { locationSource: selectedLocation.locationSource } : {}),
      };
    }
    // 3. Default saved address — use ONLY its own coordinates.
    if (fallbackSavedAddr) {
      return {
        id: fallbackSavedAddr.id,
        fullName: fallbackSavedAddr.fullName || user?.displayName || '',
        phone: fallbackSavedAddr.phone || '',
        houseFlat: fallbackSavedAddr.houseFlat || '',
        street: fallbackSavedAddr.street || '',
        area: fallbackSavedAddr.area || '',
        city: fallbackSavedAddr.city || 'Kolhapur',
        pincode: fallbackSavedAddr.pincode || '',
        landmark: fallbackSavedAddr.landmark || '',
        instructions: fallbackSavedAddr.instructions || '',
        label: fallbackSavedAddr.label || 'Home',
        ...(fallbackSavedAddr.lat !== undefined && fallbackSavedAddr.lng !== undefined
          ? {
              lat: fallbackSavedAddr.lat,
              lng: fallbackSavedAddr.lng,
              ...(fallbackSavedAddr.distanceKm !== undefined ? { distanceKm: fallbackSavedAddr.distanceKm } : {}),
              ...(fallbackSavedAddr.locationSource ? { locationSource: fallbackSavedAddr.locationSource } : {}),
            }
          : {}),
      };
    }
    // 4. Fresh visitor — blank form with currently chosen PIN.
    return {
      fullName: user?.displayName || '',
      phone: '',
      houseFlat: '',
      street: '',
      area: '',
      city: 'Kolhapur',
      pincode: selectedPincode || '',
      landmark: '',
      instructions: '',
      label: 'Home',
    };
  });

  const defaultAddr = selectedSavedAddr || fallbackSavedAddr;

  // Pre-fill display name once user signs in with Google during checkout
  useEffect(() => {
    if (user?.displayName && !form.fullName) {
      setForm((f) => ({ ...f, fullName: user.displayName || '' }));
    }
  }, [user?.displayName, form.fullName]);

  const [saveAddressForFuture, setSaveAddressForFuture] = useState(true);
  const [selectedInstructions, setSelectedInstructions] = useState<string[]>([]);
  const [showCustomInstructionNote, setShowCustomInstructionNote] = useState(
    Boolean(defaultAddr?.instructions)
  );
  const [riderTip, setRiderTip] = useState<number>(0);
  const [orderingForOther, setOrderingForOther] = useState(false);
  const [receiverName, setReceiverName] = useState('');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [showCouponList, setShowCouponList] = useState(false);

  const [addressDialogOpen, setAddressDialogOpen] = useState(false);
  const [celebrationOffer, setCelebrationOffer] = useState<{
    code: string;
    discount: number;
  } | null>(null);
  const celebratedCodesRef = useRef<Set<string>>(new Set());

  const scheduleHeadingId = useId();
  const activeZoneLeadHours = useMemo(() => {
    const matched = deliveryZones.find(
      (z) => z.pincode === form.pincode.trim() && z.active
    );
    const mins = matched?.estimatedMins ?? storeSettings.estimatedDeliveryMins;
    return mins && mins > 0 ? mins / 60 : SAME_DAY_MIN_LEAD_HOURS;
  }, [deliveryZones, form.pincode, storeSettings.estimatedDeliveryMins]);
  const schedulePlan = useMemo(
    () =>
      generateDeliverySchedulePlan({
        openTime: storeSettings.openTime,
        closeTime: storeSettings.closeTime,
        minLeadHours: activeZoneLeadHours,
      }),
    [storeSettings.openTime, storeSettings.closeTime, activeZoneLeadHours]
  );

  const [deliverySlot, setDeliverySlot] = useState<'now' | 'schedule'>(() =>
    schedulePlan.sameDayAvailable ? 'now' : 'schedule'
  );
  const [selectedDayIso, setSelectedDayIso] = useState<string>(() => schedulePlan.defaultDayIso);
  const [selectedSlotId, setSelectedSlotId] = useState<string>(() => schedulePlan.defaultSlotId);
  const [formError, setFormError] = useState<string | null>(null);
  const [validatingServer, setValidatingServer] = useState(false);
  const [serverValidation, setServerValidation] = useState<{
    calculation: CartCalculationResult;
    riderTip: number;
    payableTotal: number;
    deliverySlotLabel?: string;
  } | null>(null);

  // Payment step state
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    storeSettings.upiEnabled ? 'UPI' : 'COD'
  );
  const [selectedUpiApp, setSelectedUpiApp] = useState<UpiAppId>('gpay');
  const [upiVpaInput, setUpiVpaInput] = useState('');
  const [useStaticCounterQr, setUseStaticCounterQr] = useState(false);
  const [checkoutSessionNonce] = useState(
    () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  );
  const [draftOrderNumber] = useState(
    () => `DK-${Math.floor(1050 + Math.random() * 8949)}`
  );
  const [idempotencySeed, setIdempotencySeed] = useState(0);
  const idempotencyKey = useMemo(
    () =>
      `idem-${checkoutSessionNonce}-${cartSummary.grandTotal}-${cartSummary.itemCount}-${riderTip}-${selectedDayIso}-${selectedSlotId}-${idempotencySeed}`,
    [
      checkoutSessionNonce,
      cartSummary.grandTotal,
      cartSummary.itemCount,
      riderTip,
      selectedDayIso,
      selectedSlotId,
      idempotencySeed,
    ]
  );

  const [paymentIntent, setPaymentIntent] = useState<{
    gatewayOrderId: string;
    orderNumber: string;
    amountInr: number;
    upiUri: string;
    upiAppUris?: Record<UpiAppId, string>;
    isDemoMode: boolean;
    demoSettlementToken?: { paymentId: string; signature: string };
  } | null>(null);

  const [upiRedirectState, setUpiRedirectState] = useState<{
    launched: boolean;
    returnedFromApp: boolean;
    checkingStatus: boolean;
    appId: UpiAppId;
    appName: string;
    deepLinkUrl: string;
  } | null>(null);
  const [upiModalOpen, setUpiModalOpen] = useState(false);
  const [utrInput, setUtrInput] = useState('');
  const [submittingUtr, setSubmittingUtr] = useState(false);
  const [savingQr, setSavingQr] = useState(false);
  const [qrSavedFeedback, setQrSavedFeedback] = useState<string | null>(null);
  const [processingPayment, setProcessingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  const qrSvgRef = useRef<SVGSVGElement | null>(null);
  const upiLaunchAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const celebrationDialogRef = useRef<HTMLDialogElement>(null);
  const addressDialogRef = useRef<HTMLDialogElement>(null);
  const upiModalDialogRef = useRef<HTMLDialogElement>(null);
  const celebrationTitleId = useId();
  const addressTitleId = useId();
  const upiModalTitleId = useId();
  const isMobileBrowser = useMemo(() => isLikelyMobileDevice(), []);
  const canShareQrFile = useMemo(() => canShareQrFilesOnDevice(), []);

  // Auto-apply best coupon & pop Blinkit Offer Celebration <dialog> (img02)
  useEffect(() => {
    if (viewStage !== 'checkout' || cartSummary.itemCount === 0) return;
    if (cartCouponCode) return;
    const best = findBestEligibleCoupon(cartSummary.items, cartSummary.subtotal, coupons);
    if (best && !celebratedCodesRef.current.has(best.coupon.code)) {
      celebratedCodesRef.current.add(best.coupon.code);
      setCartCouponCode(best.coupon.code);
      setCelebrationOffer({ code: best.coupon.code, discount: best.discount });
    }
  }, [viewStage, cartSummary.items, cartSummary.subtotal, cartSummary.itemCount, coupons, cartCouponCode, setCartCouponCode]);

  // Native <dialog> sync for Offer Celebration
  useEffect(() => {
    const dialog = celebrationDialogRef.current;
    if (!dialog) return;
    if (celebrationOffer && !dialog.open) {
      dialog.showModal();
    } else if (!celebrationOffer && dialog.open) {
      dialog.close();
    }
  }, [celebrationOffer]);

  useEffect(() => {
    const dialog = celebrationDialogRef.current;
    if (!dialog) return;
    const onClose = () => {
      dialog.returnValue = '';
      setCelebrationOffer(null);
    };
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, []);

  // Native <dialog> sync for Address Editor Sheet
  useEffect(() => {
    const dialog = addressDialogRef.current;
    if (!dialog) return;
    if (addressDialogOpen && !dialog.open) {
      dialog.showModal();
    } else if (!addressDialogOpen && dialog.open) {
      dialog.close();
    }
  }, [addressDialogOpen]);

  useEffect(() => {
    const dialog = addressDialogRef.current;
    if (!dialog) return;
    const onClose = () => {
      dialog.returnValue = '';
      setAddressDialogOpen(false);
    };
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, []);

  // Native <dialog> sync for UPI Payment Guidance Popup
  useEffect(() => {
    const dialog = upiModalDialogRef.current;
    if (!dialog) return;
    if (upiModalOpen && upiRedirectState && !dialog.open) {
      dialog.showModal();
    } else if ((!upiModalOpen || !upiRedirectState) && dialog.open) {
      dialog.close();
    }
  }, [upiModalOpen, upiRedirectState]);

  useEffect(() => {
    const dialog = upiModalDialogRef.current;
    if (!dialog) return;
    const onClose = () => {
      dialog.returnValue = '';
      setUpiModalOpen(false);
    };
    dialog.addEventListener('close', onClose);
    return () => dialog.removeEventListener('close', onClose);
  }, []);

  // Light-dismiss fallback for <dialog closedby="any"> across all checkout dialogs
  useEffect(() => {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const dialogs = [
      celebrationDialogRef.current,
      addressDialogRef.current,
      upiModalDialogRef.current,
    ].filter((d): d is HTMLDialogElement => Boolean(d));
    const cleanups = dialogs.map((dialog) => {
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dialog.close();
      };
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      return () => {
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    });
    return () => cleanups.forEach((fn) => fn());
  }, [celebrationOffer, addressDialogOpen, upiModalOpen]);

  const matchedPinZone = useMemo(
    () => resolveActiveDeliveryZone(deliveryZones, form.pincode),
    [deliveryZones, form.pincode]
  );
  const activeZone = matchedPinZone;
  const isPincodeServiceable = !validateIndianPincode(form.pincode) || Boolean(matchedPinZone);
  const storeCoords = useMemo(() => getStoreCoords(storeSettings), [storeSettings]);
  const formPinCoords = useMemo(() => getAddressCoords(form), [form]);
  const formDistanceKm = useMemo(
    () => getAddressDistanceKm(form, storeSettings),
    [form, storeSettings]
  );
  const isOutsideDeliveryRadius = Boolean(
    formDistanceKm !== null &&
      storeSettings.deliveryRadiusKm > 0 &&
      formDistanceKm > storeSettings.deliveryRadiusKm
  );
  const isFormPinFarAway = isFarFromStore(formDistanceKm, storeSettings.deliveryRadiusKm);

  const activeCalc = serverValidation?.calculation || cartSummary;
  const effectiveRiderTip = serverValidation ? serverValidation.riderTip : riderTip;
  const payableTotal = serverValidation
    ? serverValidation.payableTotal
    : Math.max(0, Math.round((activeCalc.grandTotal + effectiveRiderTip) * 100) / 100);

  // Clear cached server validation and payment intent whenever cart totals or slot change
  useEffect(() => {
    setServerValidation(null);
    setPaymentIntent(null);
  }, [cart, cartCouponCode, riderTip, form.pincode, selectedDayIso, selectedSlotId]);

  const getCustomerAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (user) {
      try {
        const token = await user.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // Proceed cleanly without Bearer token when offline
      }
    }
    return headers;
  }, [user]);

  const activeScheduleDay = useMemo(() => {
    if (deliverySlot === 'now' && schedulePlan.sameDayAvailable) {
      return schedulePlan.days[0];
    }
    return (
      schedulePlan.days.find((d) => d.iso === selectedDayIso && d.slots.length > 0) ||
      schedulePlan.days.find((d) => d.slots.length > 0) ||
      schedulePlan.days[0]
    );
  }, [deliverySlot, schedulePlan, selectedDayIso]);

  const activeScheduleSlot = useMemo(() => {
    const slots = activeScheduleDay?.slots || [];
    return slots.find((s) => s.id === selectedSlotId) || slots[0] || null;
  }, [activeScheduleDay, selectedSlotId]);

  const scheduledWindow = useMemo(() => {
    if (activeScheduleDay && activeScheduleSlot) {
      return formatDeliverySlotSummary(activeScheduleDay, activeScheduleSlot);
    }
    return `Same-Day (${SAME_DAY_MIN_LEAD_HOURS}h+ prior) · 7-day slots`;
  }, [activeScheduleDay, activeScheduleSlot]);

  const activeUpiAppOption = useMemo(
    () => UPI_APP_OPTIONS.find((opt) => opt.id === selectedUpiApp) || UPI_APP_OPTIONS[0],
    [selectedUpiApp]
  );

  const merchantPayeeName = storeSettings.upiPayeeName || storeSettings.storeName;

  const activeUpiDeepLink = useMemo(() => {
    const serverUrl = paymentIntent?.upiAppUris?.[selectedUpiApp];
    if (serverUrl && isSafeUpiDeepLink(serverUrl)) return serverUrl;
    return buildUpiAppIntentUrl({
      appId: selectedUpiApp,
      upiId: storeSettings.upiId,
      payeeName: merchantPayeeName,
      amount: payableTotal,
      transactionRef: paymentIntent?.orderNumber || draftOrderNumber,
      note: `${storeSettings.storeName} Order ${draftOrderNumber}`,
    });
  }, [
    paymentIntent,
    selectedUpiApp,
    storeSettings.upiId,
    storeSettings.storeName,
    merchantPayeeName,
    payableTotal,
    draftOrderNumber,
  ]);

  const supportedPincodes = useMemo(
    () => deliveryZones.filter((z) => z.active).map((z) => z.pincode),
    [deliveryZones]
  );

  const unlockedDealProduct = useMemo(() => {
    const inCart = new Set(cart.map((c) => c.productId));
    return (
      products.find(
        (p) =>
          p.active &&
          !p.archived &&
          p.stockQty > 0 &&
          !inCart.has(p.id) &&
          (p.id === 'prod-cookies-pack' || p.isFeaturedOffer)
      ) || null
    );
  }, [products, cart]);

  const upsellProducts = useMemo(() => {
    const inCart = new Set(cart.map((c) => c.productId));
    return products
      .filter(
        (p) =>
          p.active &&
          !p.archived &&
          p.stockQty > 0 &&
          !inCart.has(p.id) &&
          p.id !== unlockedDealProduct?.id &&
          (p.categoryId === 'cat-snacks' ||
            p.categoryId === 'cat-biscuits' ||
            p.categoryId === 'cat-beverages' ||
            p.tags.includes('kolhapur'))
      )
      .slice(0, 6);
  }, [products, cart, unlockedDealProduct]);

  const wishlistCartSuggestions = useMemo(() => {
    const inCart = new Set(cart.map((c) => c.productId));
    return wishlistIds
      .map((id) => products.find((p) => p.id === id && p.active && !p.archived && !inCart.has(p.id)))
      .filter((p): p is Product => Boolean(p))
      .slice(0, 4);
  }, [wishlistIds, products, cart]);

  const totalSavingsWithFreeDelivery =
    activeCalc.productSavings +
    activeCalc.couponDiscount +
    (activeCalc.deliveryFee === 0 && activeCalc.itemCount > 0
      ? activeZone?.deliveryFee ?? storeSettings.defaultDeliveryFee
      : 0);

  const handleSelectSavedAddress = (addr: DeliveryAddress) => {
    manualFieldsRef.current = { street: true, area: true, pincode: true };
    setForm({
      ...(addr.id ? { id: addr.id } : {}),
      fullName: addr.fullName,
      phone: addr.phone,
      houseFlat: addr.houseFlat,
      street: addr.street,
      area: addr.area,
      city: addr.city,
      pincode: addr.pincode,
      landmark: addr.landmark || '',
      instructions: addr.instructions || '',
      label: addr.label || 'Home',
      ...(addr.lat !== undefined && addr.lng !== undefined
        ? {
            lat: addr.lat,
            lng: addr.lng,
            ...(addr.distanceKm !== undefined ? { distanceKm: addr.distanceKm } : {}),
            ...(addr.locationSource ? { locationSource: addr.locationSource } : {}),
          }
        : {}),
    });
    applyDeliverySelection({
      pincode: addr.pincode,
      addressId: addr.id || null,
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
    setFormError(null);
  };

  const handleShareCart = async () => {
    const lines = cartSummary.items.map(
      (i) => `• ${i.productName} (${i.variantLabel}) × ${i.quantity} = ${formatINR(i.lineTotal)}`
    );
    const summaryText = `Grocery Basket at ${storeSettings.storeName}, Kolhapur:\n${lines.join('\n')}\nGrand Total: ${formatINR(cartSummary.grandTotal)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${storeSettings.storeName} Cart`, text: summaryText });
      } else {
        await navigator.clipboard?.writeText(summaryText);
        showToast('Cart list copied — paste on WhatsApp to share with family!');
      }
    } catch {
      // Cancelled share
    }
  };

  const isAddressComplete =
    form.fullName.trim().length >= 2 &&
    validateIndianPhone(form.phone) &&
    Boolean(form.houseFlat.trim() && form.street.trim() && form.area.trim() && form.city.trim()) &&
    validateIndianPincode(form.pincode) &&
    Boolean(matchedPinZone);

  const handleProceedToPaymentSheet = async () => {
    setFormError(null);

    if (!user) {
      if (onOpenLogin) {
        onOpenLogin();
      } else {
        setFormError('Please sign in with Google to place your order.');
      }
      return;
    }

    if (!isAddressComplete) {
      setAddressDialogOpen(true);
      if (form.fullName.trim().length < 2) {
        setFormError('Please enter customer full name.');
      } else if (!validateIndianPhone(form.phone)) {
        setFormError('Please enter a valid 10-digit Indian mobile number.');
      } else if (!form.houseFlat.trim() || !form.street.trim() || !form.area.trim() || !form.city.trim()) {
        setFormError('Please complete your house/flat, street, area, and city.');
      } else if (!validateIndianPincode(form.pincode)) {
        setFormError('Please enter a valid 6-digit PIN code.');
      } else {
        setFormError(
          `Sorry, we currently deliver only to PINs ${supportedPincodes.join(', ')} in Kolhapur.`
        );
      }
      return;
    }

    if (storeSettings.enforceDeliveryRadius && isOutsideDeliveryRadius && formDistanceKm !== null) {
      setFormError(
        `This pinned spot is about ${formatDistanceLabel(formDistanceKm)} away, beyond our ${storeSettings.deliveryRadiusKm} km delivery radius.`
      );
      setAddressDialogOpen(true);
      return;
    }

    const confirmedPinCoords = getAddressCoords(form);
    applyDeliverySelection({
      pincode: form.pincode.trim(),
      addressId: form.id || null,
      location: confirmedPinCoords
        ? {
            lat: confirmedPinCoords.lat,
            lng: confirmedPinCoords.lng,
            distanceKm: formDistanceKm ?? undefined,
            locationSource: form.locationSource || 'map_pin',
            label: form.label || 'Home',
            street: form.street,
            area: form.area,
            city: form.city,
            pincode: form.pincode.trim(),
          }
        : null,
    });
    setValidatingServer(true);
    setPaymentIntent(null);
    setIdempotencySeed((n) => n + 1);

    try {
      const headers = await getCustomerAuthHeaders();
      const res = await fetch('/api/orders/validate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          cartItems: cart,
          pincode: form.pincode.trim(),
          couponCode: cartCouponCode,
          customerPhone: form.phone.trim(),
          riderTip,
          deliveryDayIso: activeScheduleDay?.iso,
          deliverySlotId: activeScheduleSlot?.id,
          ...(confirmedPinCoords ? { lat: confirmedPinCoords.lat, lng: confirmedPinCoords.lng } : {}),
        }),
      });
      const data = await parseApiJsonResponse<{
        valid?: boolean;
        calculation?: CartCalculationResult;
        riderTip?: number;
        payableTotal?: number;
        deliverySlotLabel?: string;
      }>(res, 'Could not validate order prices and stock.');
      if (!res.ok || !data.valid || !data.calculation) {
        setFormError(data.error || 'Server order validation failed.');
        setAddressDialogOpen(true);
        setValidatingServer(false);
        return;
      }

      setServerValidation({
        calculation: data.calculation,
        riderTip: Number(data.riderTip || 0),
        payableTotal: Number(data.payableTotal ?? data.calculation.grandTotal),
        deliverySlotLabel: data.deliverySlotLabel,
      });
      setAddressDialogOpen(false);
      setViewStage('payment');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setFormError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not connect to server to validate prices and stock. Please retry.'
      );
      setAddressDialogOpen(true);
    } finally {
      setValidatingServer(false);
    }
  };

  const getEffectiveInstructions = useCallback(() => {
    const parts: string[] = [`[Delivery Slot: ${scheduledWindow}]`];
    if (selectedInstructions.length > 0) parts.push(selectedInstructions.join(', '));
    if (riderTip > 0) parts.push(`Rider Tip pledged: ₹${riderTip}`);
    if (orderingForOther && receiverName.trim()) {
      parts.push(`Receiver: ${receiverName.trim()} (${receiverPhone.trim()})`);
    }
    if (form.instructions?.trim()) parts.push(form.instructions.trim());
    return parts.join(' · ').slice(0, 400);
  }, [
    scheduledWindow,
    selectedInstructions,
    riderTip,
    orderingForOther,
    receiverName,
    receiverPhone,
    form.instructions,
  ]);

  const ensurePaymentIntent = async (method: 'UPI' | 'UPI_QR', forceFresh = false) => {
    if (
      !forceFresh &&
      paymentIntent &&
      Math.abs(paymentIntent.amountInr - payableTotal) <= 0.05 &&
      (!paymentIntent.isDemoMode || Boolean(paymentIntent.demoSettlementToken?.signature))
    ) {
      return paymentIntent;
    }

    const requestIntent = async (key: string) => {
      const headers = await getCustomerAuthHeaders();
      const payRes = await fetch('/api/payments/create-order', {
        method: 'POST',
        headers,
        signal: createTimeoutSignal(8000),
        body: JSON.stringify({
          cartItems: cart,
          pincode: form.pincode.trim(),
          couponCode: cartCouponCode,
          riderTip: effectiveRiderTip,
          orderNumber: draftOrderNumber,
          idempotencyKey: key,
          method,
          orderDraft: {
            customerName: form.fullName.trim(),
            customerPhone: form.phone.trim(),
            deliveryAddress: {
              ...form,
              pincode: form.pincode.trim(),
              instructions: getEffectiveInstructions(),
            },
            deliveryDayIso: activeScheduleDay?.iso,
            deliverySlotId: activeScheduleSlot?.id,
            deliverySlotLabel: serverValidation?.deliverySlotLabel || scheduledWindow,
          },
        }),
      });
      const intentJson = await parseApiJsonResponse<{
        gatewayOrderId: string;
        orderNumber?: string;
        amountInr?: number;
        upiUri: string;
        upiAppUris?: Record<UpiAppId, string>;
        isDemoMode?: boolean;
        demoSettlementToken?: { paymentId: string; signature: string };
      }>(payRes, 'Unable to create payment order on server.');
      if (!payRes.ok) {
        throw new Error(intentJson.error || 'Unable to create payment order on server.');
      }
      return {
        ...intentJson,
        upiUri: intentJson.upiUri || '',
      };
    };

    let intentData = await requestIntent(
      forceFresh ? `${idempotencyKey}-f${Date.now().toString(36)}` : `${idempotencyKey}-${method}`
    );
    // Recover seamlessly if an older running server deduplicated without returning a demoSettlementToken
    if (intentData.isDemoMode && !intentData.demoSettlementToken?.signature) {
      intentData = await requestIntent(`${idempotencyKey}-r${Date.now().toString(36)}`);
    }

    const next = {
      gatewayOrderId: intentData.gatewayOrderId,
      orderNumber: intentData.orderNumber || draftOrderNumber,
      amountInr: Number(intentData.amountInr ?? payableTotal),
      upiUri: intentData.upiUri,
      upiAppUris: intentData.upiAppUris as Record<UpiAppId, string> | undefined,
      isDemoMode: Boolean(intentData.isDemoMode),
      demoSettlementToken: intentData.demoSettlementToken,
    };
    setPaymentIntent(next);
    return next;
  };

  const finalizePaidOrder = useCallback(
    async (params: {
      method: PaymentMethod;
      paymentStatus: Order['paymentStatus'];
      transactionRef?: string;
      gatewayOrderId?: string;
      isDemoPayment?: boolean;
    }) => {
      const created = await placeOrder({
        customerName: form.fullName.trim(),
        customerPhone: form.phone.trim(),
        deliveryAddress: {
          ...form,
          pincode: form.pincode.trim(),
          instructions: getEffectiveInstructions(),
        },
        paymentMethod: params.method,
        paymentStatus: params.paymentStatus,
        paymentTransactionId: params.transactionRef,
        gatewayOrderId: params.gatewayOrderId,
        isDemoPayment: params.isDemoPayment,
        idempotencyKey,
        validatedCalculation: activeCalc,
        riderTip: effectiveRiderTip,
        deliveryDayIso: activeScheduleDay?.iso,
        deliverySlotId: activeScheduleSlot?.id,
        deliverySlotLabel: serverValidation?.deliverySlotLabel || scheduledWindow,
        saveAddressForFuture,
      });
      clearPendingUpiSession();
      setUpiModalOpen(false);
      setUpiRedirectState(null);
      setConfirmedOrder(created);
      setViewStage('confirmed');
    },
    [
      placeOrder,
      form,
      getEffectiveInstructions,
      idempotencyKey,
      activeCalc,
      effectiveRiderTip,
      activeScheduleDay?.iso,
      activeScheduleSlot?.id,
      serverValidation?.deliverySlotLabel,
      scheduledWindow,
      saveAddressForFuture,
    ]
  );

  const checkServerPaymentStatus = useCallback(
    async (gatewayOrderId: string, silent = false) => {
      setUpiRedirectState((prev) => (prev ? { ...prev, checkingStatus: true } : prev));
      try {
        const headers = await getCustomerAuthHeaders();
        const res = await fetch(`/api/payments/status/${encodeURIComponent(gatewayOrderId)}`, {
          headers,
        });
        const data = await tryReadOptionalJson<{
          status?: string;
          transactionRef?: string | null;
          isDemoMode?: boolean;
        }>(res);
        if (!data) return false;
        if (data.status === 'paid') {
          await finalizePaidOrder({
            method: paymentMethod,
            paymentStatus: 'paid',
            transactionRef: data.transactionRef || undefined,
            gatewayOrderId,
            isDemoPayment: Boolean(data.isDemoMode),
          });
          showToast('Payment confirmed! Placing your order.');
          return true;
        }
        if (!silent) {
          showToast('Waiting for UPI confirmation — enter your 12-digit UTR below or complete in your UPI app.');
        }
        return false;
      } catch {
        return false;
      } finally {
        setUpiRedirectState((prev) => (prev ? { ...prev, checkingStatus: false } : prev));
      }
    },
    [finalizePaidOrder, paymentMethod, showToast]
  );

  useEffect(() => {
    if (
      !upiRedirectState?.launched ||
      !paymentIntent?.gatewayOrderId ||
      viewStage !== 'payment'
    ) {
      return;
    }
    const handleReturnToTab = () => {
      if (document.visibilityState === 'hidden') return;
      setUpiRedirectState((prev) => (prev ? { ...prev, returnedFromApp: true } : prev));
      if (paymentHealth.paymentMode === 'live_razorpay' && !paymentIntent.isDemoMode) {
        void checkServerPaymentStatus(paymentIntent.gatewayOrderId, true);
      }
    };
    document.addEventListener('visibilitychange', handleReturnToTab);
    window.addEventListener('focus', handleReturnToTab);
    return () => {
      document.removeEventListener('visibilitychange', handleReturnToTab);
      window.removeEventListener('focus', handleReturnToTab);
    };
  }, [
    upiRedirectState?.launched,
    paymentIntent?.gatewayOrderId,
    paymentIntent?.isDemoMode,
    paymentHealth.paymentMode,
    viewStage,
    checkServerPaymentStatus,
  ]);

  const handleLaunchUpiAppRedirect = async (appOverride?: UpiAppId) => {
    const targetApp = appOverride || selectedUpiApp;
    const targetOption = UPI_APP_OPTIONS.find((o) => o.id === targetApp) || activeUpiAppOption;
    setSelectedUpiApp(targetApp);
    setPaymentMethod('UPI');
    setPaymentError(null);
    setProcessingPayment(true);
    try {
      const intent = await ensurePaymentIntent('UPI');

      if (!intent.isDemoMode && paymentHealth.paymentMode === 'live_razorpay' && paymentHealth.razorpayKeyId) {
        const sdkLoaded = await loadRazorpayCheckoutScript();
        if (!sdkLoaded || !window.Razorpay) {
          setPaymentError('Could not load Razorpay Checkout. Please check your connection and retry.');
          return;
        }

        const rzp = new window.Razorpay({
          key: paymentHealth.razorpayKeyId,
          amount: Math.round(payableTotal * 100),
          currency: 'INR',
          name: storeSettings.storeName,
          description: `Grocery Order ${intent.orderNumber}`,
          order_id: intent.gatewayOrderId,
          prefill: {
            name: form.fullName.trim(),
            contact: form.phone.replace(/\D/g, '').slice(-10),
            ...(upiVpaInput.trim() ? { vpa: upiVpaInput.trim() } : {}),
          },
          method: { upi: true, card: false, netbanking: false, wallet: false },
          theme: { color: '#0C831F' },
          handler: async (response) => {
            setProcessingPayment(true);
            try {
              const verifyRes = await fetch('/api/payments/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  gatewayOrderId: response.razorpay_order_id,
                  paymentId: response.razorpay_payment_id,
                  signature: response.razorpay_signature,
                }),
              });
              const verifyData = await parseApiJsonResponse<{
                verified?: boolean;
                transactionRef?: string;
              }>(verifyRes, 'Unable to verify Razorpay payment on server.');
              if (!verifyRes.ok || !verifyData.verified) {
                setPaymentError(verifyData.error || 'Razorpay signature verification failed.');
                return;
              }
              await finalizePaidOrder({
                method: 'UPI',
                paymentStatus: 'paid',
                transactionRef: verifyData.transactionRef,
                gatewayOrderId: response.razorpay_order_id,
                isDemoPayment: false,
              });
            } catch {
              setPaymentError('Unable to verify Razorpay payment on server.');
            } finally {
              setProcessingPayment(false);
            }
          },
          modal: {
            ondismiss: () => {
              setProcessingPayment(false);
              showToast('Payment cancelled. You can retry anytime.');
            },
          },
        });

        rzp.on('payment.failed', (evt) => {
          setProcessingPayment(false);
          setPaymentError(evt.error?.description || 'UPI payment failed. Please retry.');
        });

        rzp.open();
        return;
      }

      const deepLinkUrl =
        (intent.upiAppUris?.[targetApp] && isSafeUpiDeepLink(intent.upiAppUris[targetApp])
          ? intent.upiAppUris[targetApp]
          : activeUpiDeepLink) || intent.upiUri;

      if (!isSafeUpiDeepLink(deepLinkUrl)) {
        setPaymentError('Could not prepare a valid UPI payment link for this store.');
        return;
      }

      savePendingUpiSession({
        gatewayOrderId: intent.gatewayOrderId,
        orderNumber: intent.orderNumber,
        amountInr: payableTotal,
        appId: targetApp,
        appName: targetOption.name,
        launchedAt: Date.now(),
        idempotencyKey,
      });

      setUpiRedirectState({
        launched: true,
        returnedFromApp: false,
        checkingStatus: false,
        appId: targetApp,
        appName: targetOption.name,
        deepLinkUrl,
      });
      setUpiModalOpen(true);

      if (isMobileBrowser) {
        setTimeout(() => {
          upiLaunchAnchorRef.current?.click();
        }, 160);
      }
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to launch UPI app.');
    } finally {
      setProcessingPayment(false);
    }
  };

  const submitUtrCode = async (
    cleanedUtr: string,
    methodOverride?: 'UPI' | 'UPI_QR'
  ) => {
    const resolvedMethod = methodOverride || (paymentMethod === 'UPI_QR' ? 'UPI_QR' : 'UPI');
    setSubmittingUtr(true);
    try {
      const intent = await ensurePaymentIntent(resolvedMethod);
      const headers = await getCustomerAuthHeaders();
      const res = await fetch('/api/payments/submit-utr', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          gatewayOrderId: intent.gatewayOrderId,
          utrNumber: cleanedUtr,
        }),
      });
      const data = await parseApiJsonResponse<{
        accepted?: boolean;
        transactionRef?: string;
      }>(res, 'Could not record UTR reference.');
      if (!res.ok || !data.accepted) {
        setPaymentError(data.error || 'Could not record UTR reference.');
        return;
      }

      await finalizePaidOrder({
        method: resolvedMethod,
        paymentStatus: 'pending',
        transactionRef: data.transactionRef,
        gatewayOrderId: intent.gatewayOrderId,
        isDemoPayment: false,
      });
    } catch (err) {
      setPaymentError(err instanceof Error ? err.message : 'Unable to submit UTR.');
    } finally {
      setSubmittingUtr(false);
    }
  };

  const handleSubmitUtrConfirmation = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentError(null);
    const cleaned = utrInput.replace(/\D/g, '');
    if (!validateUpiUtr(cleaned)) {
      setPaymentError('Please enter the 12-digit UPI UTR / Reference number shown in your UPI app receipt.');
      return;
    }
    await submitUtrCode(cleaned);
  };

  const handleCompleteUpiOrQrPayment = async (targetMethod: 'UPI' | 'UPI_QR' = 'UPI') => {
    if (processingPayment || submittingUtr) return;
    setPaymentError(null);
    const cleaned = utrInput.replace(/\D/g, '');
    if (cleaned.length > 0) {
      if (!validateUpiUtr(cleaned)) {
        setPaymentError('Please enter a valid 12-digit UPI UTR / Reference number from your receipt.');
        return;
      }
      await submitUtrCode(cleaned, targetMethod);
      return;
    }

    setProcessingPayment(true);
    try {
      if (paymentIntent?.gatewayOrderId) {
        const alreadyPaid = await checkServerPaymentStatus(paymentIntent.gatewayOrderId, true);
        if (alreadyPaid) return;
      }

      setPaymentError(
        targetMethod === 'UPI_QR'
          ? 'Please enter the 12-digit UPI UTR / Reference No. from your payment app receipt above to confirm QR payment (or use Demo Simulation when testing).'
          : `Please enter the 12-digit UPI UTR / Reference No. from ${upiRedirectState?.appName || 'your UPI app'} above so our store can verify and confirm your order.`
      );
    } finally {
      setProcessingPayment(false);
    }
  };

  const handleSaveOrShareQr = async (preferShare = false) => {
    if (savingQr) return;
    setSavingQr(true);
    setPaymentError(null);
    try {
      const result = await saveStoreQrToDevice({
        qrImageUrl: useStaticCounterQr ? storeSettings.upiQrImageUrl : undefined,
        svgElement: qrSvgRef.current,
        storeName: storeSettings.storeName,
        upiId: storeSettings.upiId,
        amountInr: payableTotal,
        preferShare,
      });

      if (result.status === 'downloaded') {
        const msg = 'QR saved to Downloads! Open GPay, PhonePe, or Paytm -> Scan from Gallery.';
        setQrSavedFeedback(msg);
        showToast('Store UPI QR saved to your device');
      } else if (result.status === 'shared') {
        const msg = 'QR image ready! Save to Photos or pick your UPI app, then return here.';
        setQrSavedFeedback(msg);
        showToast('Store UPI QR ready in Share Sheet');
      } else if (result.status === 'opened-tab') {
        const msg = 'QR opened in a new tab — long-press image to Save to Photos / Gallery.';
        setQrSavedFeedback(msg);
        showToast('Long-press the QR image to save');
      } else if (result.status === 'failed') {
        setPaymentError(result.message || 'Unable to download Store QR.');
      }
    } finally {
      setSavingQr(false);
    }
  };

  const handleConfirmOrder = async (simulateFailure = false, forcedMethod?: PaymentMethod) => {
    const activeMethod = forcedMethod || paymentMethod;
    if (forcedMethod) {
      setPaymentMethod(forcedMethod);
    }
    setPaymentError(null);
    setProcessingPayment(true);
    try {
      if (activeMethod === 'COD') {
        if (!storeSettings.codEnabled) {
          setPaymentError('Cash on Delivery is currently disabled by the store.');
          return;
        }
        await finalizePaidOrder({
          method: 'COD',
          paymentStatus: 'cod_pending',
        });
        return;
      }

      const postVerify = async (targetIntent: NonNullable<typeof paymentIntent>) =>
        fetch('/api/payments/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: createTimeoutSignal(8000),
          body: JSON.stringify({
            gatewayOrderId: targetIntent.gatewayOrderId,
            paymentId: targetIntent.demoSettlementToken?.paymentId || `pay_${Date.now()}`,
            signature: targetIntent.demoSettlementToken?.signature || '',
            simulateFailure,
          }),
        });

      let intent = await ensurePaymentIntent(activeMethod === 'UPI_QR' ? 'UPI_QR' : 'UPI');
      let verifyRes = await postVerify(intent);

      // If cached intent expired (e.g. server restarted) or had no demo token, refresh intent cleanly once
      if (!simulateFailure && (verifyRes.status === 404 || verifyRes.status === 400) && (paymentHealth.paymentMode === 'isolated_demo' || intent.isDemoMode)) {
        intent = await ensurePaymentIntent(activeMethod === 'UPI_QR' ? 'UPI_QR' : 'UPI', true);
        verifyRes = await postVerify(intent);
      }

      const verifyData = await parseApiJsonResponse<{
        verified?: boolean;
        transactionRef?: string;
        isDemoMode?: boolean;
      }>(verifyRes, 'Unable to verify payment on server.');
      if (!verifyRes.ok || !verifyData.verified) {
        setPaymentError(verifyData.error || 'Payment verification did not succeed. Please retry safely.');
        return;
      }

      await finalizePaidOrder({
        method: activeMethod,
        paymentStatus: 'paid',
        transactionRef: verifyData.transactionRef,
        gatewayOrderId: intent.gatewayOrderId,
        isDemoPayment: Boolean(verifyData.isDemoMode),
      });
    } catch (err) {
      if (isAbortOrTimeoutError(err)) {
        setPaymentError(
          activeMethod === 'COD'
            ? 'Server took too long to respond while placing your Cash on Delivery order. Please tap Retry Payment.'
            : 'Network took too long to respond. Please tap Payment Done, Complete Order again.'
        );
      } else {
        setPaymentError(err instanceof Error ? err.message : 'Unable to complete payment.');
      }
    } finally {
      setProcessingPayment(false);
    }
  };

  if (cart.length === 0 && !confirmedOrder) {
    return (
      <div className="max-w-lg mx-auto py-12 text-center blinkit-surface rounded-2xl p-8">
        <h2 className="text-lg font-extrabold text-neutral-950">Your basket is empty</h2>
        <p className="mt-1.5 text-xs text-neutral-500">
          Add Kolhapur essentials to unlock instant deals and doorstep delivery.
        </p>
        <button
          type="button"
          onClick={onBackToStore}
          className="blinkit-btn-primary mt-5 rounded-xl px-6 py-2.5 text-xs font-extrabold cursor-pointer"
        >
          Browse Groceries
        </button>
      </div>
    );
  }

  return (
    <div className={`max-w-3xl mx-auto space-y-3.5 ${viewStage === 'checkout' ? 'pb-4' : 'pb-12'}`}>
      {/* =====================================================================
          VIEW 1: BLINKIT 1-SCREEN DOPAMINE CHECKOUT (Screenshots 2, 5, 8)
         ===================================================================== */}
      {viewStage === 'checkout' && (
        <>
          {/* Sticky Top Bar: Back + Checkout + Search + Share */}
          <div className="bg-white rounded-2xl border border-[#EAECEF] px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onBackToStore}
                aria-label="Back to store"
                className="w-8 h-8 rounded-full hover:bg-neutral-100 flex items-center justify-center text-neutral-900 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <h1 className="text-base font-extrabold text-neutral-950">Checkout</h1>
            </div>

            <div className="flex items-center gap-2">
              {onOpenSearch && (
                <button
                  type="button"
                  onClick={onOpenSearch}
                  aria-label="Search more groceries"
                  className="w-8 h-8 rounded-full bg-[#F4F6FB] hover:bg-neutral-200 flex items-center justify-center text-neutral-800 cursor-pointer"
                >
                  <Search className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleShareCart()}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#EAECEF] bg-white px-3 py-1.5 text-xs font-bold text-neutral-800 hover:border-[#0C831F] cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-[#0C831F]" />
                <span>Share</span>
              </button>
            </div>
          </div>

          {/* One-click Google Sign-in prompt if signed out */}
          {!user && onOpenLogin && (
            <div className="bg-[#FFF8DB] border border-amber-200 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-amber-950">
                Sign in with Google (1 click) to continue to payment &amp; track orders.
              </span>
              <button
                type="button"
                onClick={onOpenLogin}
                className="font-extrabold text-[#0C831F] whitespace-nowrap hover:underline cursor-pointer"
              >
                Sign in with Google
              </button>
            </div>
          )}

          {/* Special Deals Unlocked Card (Blinkit Screen 2 & 8) */}
          {unlockedDealProduct && (
            <section className="rounded-2xl border border-[#E3DCFF] bg-[#F7F5FF] p-3.5 space-y-2.5">
              <h2 className="text-xs font-extrabold text-neutral-950">Special deals for you!</h2>
              <div className="bg-white rounded-xl border border-[#EAECEF] p-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-12 h-12 rounded-lg bg-[#F6F7FB] overflow-hidden shrink-0">
                    <ProductVisual
                      src={unlockedDealProduct.imageUrl}
                      alt={unlockedDealProduct.name}
                      categoryId={unlockedDealProduct.categoryId}
                      compact
                      className="w-full h-full"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-neutral-950 truncate">
                      {unlockedDealProduct.name}
                    </p>
                    <p className="text-[11px] font-bold text-neutral-900 tabular-nums mt-0.5">
                      {formatINR(unlockedDealProduct.sellingPrice)}{' '}
                      {unlockedDealProduct.mrp > unlockedDealProduct.sellingPrice && (
                        <span className="text-neutral-400 line-through font-normal">
                          {formatINR(unlockedDealProduct.mrp)}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    addToCart(unlockedDealProduct.id, unlockedDealProduct.variants?.[0]?.id, 1)
                  }
                  className="blinkit-add-btn rounded-lg px-4 py-1.5 text-xs font-extrabold shrink-0 cursor-pointer"
                >
                  ADD
                </button>
              </div>
              <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-950">
                <LockOpen className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span>
                  <strong>Yay! Special deal unlocked.</strong> Add this item to your cart
                </span>
              </p>
            </section>
          )}

          {/* Shipment Summary & Live Steppers Card */}
          <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-[#F0F9F1] text-[#0C831F] flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-extrabold text-neutral-950">
                  {cartSummary.deliveryFee === 0 ? 'Free same-day delivery' : 'Same-day delivery'} · 3h+ prior
                </h2>
                <p className="text-[11px] text-neutral-500">
                  Shipment of {cartSummary.itemCount} item{cartSummary.itemCount === 1 ? '' : 's'} ·{' '}
                  <span className="font-semibold text-[#0C831F]">{scheduledWindow}</span>
                </p>
              </div>
            </div>

            <div className="divide-y divide-[#F1F3F7]">
              {cartSummary.items.map((item) => (
                <div key={`${item.productId}-${item.variantId}`} className="py-2.5 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-12 h-12 rounded-xl bg-[#F6F7FB] border border-[#EAECEF] overflow-hidden shrink-0">
                      <ProductVisual
                        src={item.imageUrl}
                        alt={item.productName}
                        categoryId={item.categoryId}
                        compact
                        className="w-full h-full"
                      />
                    </div>
                    <div className="min-w-0">
                      {item.lineMrpTotal > item.lineTotal && (
                        <span className="inline-block rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[9px] font-extrabold text-[#2563EB] mb-0.5 tabular-nums">
                          Save {formatINR(item.lineMrpTotal - item.lineTotal)}
                        </span>
                      )}
                      <p className="text-xs font-extrabold text-neutral-950 truncate">
                        {item.productName}
                      </p>
                      <p className="text-[11px] text-neutral-500">{item.variantLabel}</p>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <div className="blinkit-stepper inline-flex items-center rounded-lg h-7 min-w-[74px] overflow-hidden">
                      <button
                        type="button"
                        aria-label={`Decrease ${item.productName}`}
                        onClick={() => updateCartQty(item.productId, item.variantId, item.quantity - 1)}
                        className="w-6 h-full flex items-center justify-center hover:bg-[#0A6B19] cursor-pointer"
                      >
                        -
                      </button>
                      <span className="flex-1 text-center text-xs font-extrabold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`Increase ${item.productName}`}
                        disabled={item.quantity >= item.availableStock}
                        onClick={() => updateCartQty(item.productId, item.variantId, item.quantity + 1)}
                        className="w-6 h-full flex items-center justify-center hover:bg-[#0A6B19] disabled:opacity-40 cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                    <div className="text-xs tabular-nums">
                      {item.lineMrpTotal > item.lineTotal && (
                        <span className="text-[10px] text-neutral-400 line-through mr-1">
                          {formatINR(item.lineMrpTotal)}
                        </span>
                      )}
                      <strong className="text-neutral-950">{formatINR(item.lineTotal)}</strong>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* You Might Also Like (3-Column Billing-Counter Impulse Grid) */}
          {upsellProducts.length > 0 && (
            <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
              <h2 className="text-sm font-extrabold text-neutral-950">You might also like</h2>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {upsellProducts.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    compact
                    onInspect={onInspectProduct}
                  />
                ))}
              </div>
            </section>
          )}

          {/* Your Wishlist Strip inside Checkout */}
          {wishlistCartSuggestions.length > 0 && (
            <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-extrabold text-neutral-950">Your wishlist</h2>
                <span className="text-[11px] font-bold text-[#0C831F]">Quick add</span>
              </div>
              <div className="blinkit-carousel-track gap-2">
                {wishlistCartSuggestions.map((p) => {
                  const v = p.variants?.[0];
                  return (
                    <div
                      key={p.id}
                      className="w-[106px] shrink-0 rounded-xl border border-[#EAECEF] p-1.5 flex flex-col bg-[#F9FAFC]"
                    >
                      <div className="relative aspect-square rounded-lg bg-white overflow-hidden">
                        <ProductVisual
                          src={p.imageUrl}
                          alt={p.name}
                          categoryId={p.categoryId}
                          compact
                          className="w-full h-full"
                        />
                        <button
                          type="button"
                          onClick={() => addToCart(p.id, v?.id, 1)}
                          aria-label={`Add ${p.name}`}
                          className="blinkit-add-btn absolute bottom-1 right-1 w-6 h-6 rounded-md text-xs font-extrabold flex items-center justify-center cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                      <p className="mt-1 text-[10px] font-extrabold text-neutral-950 tabular-nums">
                        {formatINR(v?.sellingPrice ?? p.sellingPrice)}
                      </p>
                      <p className="text-[10px] font-semibold text-neutral-700 line-clamp-2 leading-tight">
                        {p.name}
                      </p>
                      <button
                        type="button"
                        onClick={() => toggleWishlist(p.id)}
                        className="mt-auto pt-1 text-[9.5px] text-neutral-400 underline text-left cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Coupon Banner + Expandable All Coupons */}
          <section className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowCouponList((v) => !v)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-neutral-50"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-full bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                  <Percent className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#2563EB] truncate">
                    {cartSummary.appliedCoupon
                      ? `${cartSummary.appliedCoupon.code} applied — Saving ${formatINR(cartSummary.couponDiscount)}!`
                      : cartSummary.deliveryFee === 0
                        ? 'Yay! You got FREE Delivery'
                        : 'Apply coupons & save more'}
                  </p>
                  <p className="text-[11px] text-neutral-500">
                    {showCouponList ? 'Hide available coupons' : 'See all coupons'}
                  </p>
                </div>
              </div>
              <ChevronRight
                className={`w-4 h-4 text-neutral-400 transition-transform ${showCouponList ? 'rotate-90' : ''}`}
              />
            </button>

            {showCouponList && (
              <div className="px-3.5 pb-3.5 pt-1 border-t border-[#F1F3F7] space-y-2 animate-fade-up">
                {coupons
                  .filter((c) => c.active && (!c.expiresAt || new Date(c.expiresAt).getTime() > Date.now()))
                  .map((cpn) => {
                    const isApplied = cartSummary.appliedCoupon?.code === cpn.code;
                    return (
                      <div
                        key={cpn.id}
                        className="rounded-xl border border-dashed border-[#2563EB]/35 bg-[#EFF6FF]/40 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-extrabold font-mono-num text-[#2563EB]">{cpn.code}</p>
                          <p className="text-[11px] text-neutral-600">
                            {cpn.title} · Min {formatINR(cpn.minOrderValue)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCartCouponCode(isApplied ? '' : cpn.code)}
                          className={`rounded-lg px-3 py-1 text-[11px] font-extrabold cursor-pointer ${
                            isApplied
                              ? 'bg-[#2563EB] text-white'
                              : 'bg-white border border-[#2563EB] text-[#2563EB]'
                          }`}
                        >
                          {isApplied ? 'Remove' : 'Apply'}
                        </button>
                      </div>
                    );
                  })}
              </div>
            )}
          </section>

          {/* Bill Details Card with Blue Savings Banner (Blinkit Screen 8) */}
          <section className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden text-xs tabular-nums">
            <div className="p-3.5 space-y-2">
              <h2 className="text-sm font-extrabold text-neutral-950">Bill details</h2>
              <div className="flex justify-between text-neutral-700">
                <span className="inline-flex items-center gap-1.5">
                  Items total
                  {cartSummary.productSavings > 0 && (
                    <span className="rounded bg-[#EFF6FF] px-1.5 py-0.5 text-[10px] font-extrabold text-[#2563EB]">
                      Saved {formatINR(cartSummary.productSavings)}
                    </span>
                  )}
                </span>
                <span>
                  {cartSummary.mrpTotal > cartSummary.subtotal && (
                    <span className="text-neutral-400 line-through mr-1">
                      {formatINR(cartSummary.mrpTotal)}
                    </span>
                  )}
                  <strong className="text-neutral-950">{formatINR(cartSummary.subtotal)}</strong>
                </span>
              </div>

              {cartSummary.couponDiscount > 0 && (
                <div className="flex justify-between font-bold text-[#2563EB]">
                  <span>{cartSummary.appliedCoupon?.code} Discount</span>
                  <span>-{formatINR(cartSummary.couponDiscount)}</span>
                </div>
              )}

              <div className="flex justify-between text-neutral-700">
                <span>Delivery charge</span>
                <span>
                  {cartSummary.deliveryFee === 0 ? (
                    <span className="font-extrabold text-[#2563EB]">FREE</span>
                  ) : (
                    formatINR(cartSummary.deliveryFee)
                  )}
                </span>
              </div>

              <div className="flex justify-between text-neutral-500">
                <span>Handling charge</span>
                <span className="font-bold text-[#0C831F]">FREE</span>
              </div>

              {activeCalc.taxTotal > 0 && (
                <div className="flex justify-between text-neutral-500 text-[11px]">
                  <span>Taxes &amp; GST (included)</span>
                  <span>{formatINR(activeCalc.taxTotal)}</span>
                </div>
              )}

              {riderTip > 0 && (
                <div className="flex justify-between text-neutral-700 font-semibold">
                  <span>Delivery partner tip (100% to rider)</span>
                  <span className="text-[#0C831F]">+{formatINR(riderTip)}</span>
                </div>
              )}

              <div className="pt-2 border-t border-[#F1F3F7] flex justify-between text-sm font-extrabold text-neutral-950">
                <span>Grand total</span>
                <span>{formatINR(payableTotal)}</span>
              </div>
            </div>

            {totalSavingsWithFreeDelivery > 0 && (
              <div className="bg-[#EFF6FF] px-3.5 py-2.5 flex items-center justify-between text-xs font-extrabold text-[#2563EB]">
                <span>
                  Your total savings
                  <span className="block text-[10px] font-normal text-neutral-600">
                    Includes MRP discounts, coupons &amp; free delivery
                  </span>
                </span>
                <span className="text-sm">{formatINR(totalSavingsWithFreeDelivery)}</span>
              </div>
            )}
          </section>

          {/* 1-Tap Delivery Instructions Grid + Optional Rider Note */}
          <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-neutral-950">Delivery instructions</h2>
              <button
                type="button"
                onClick={() => setShowCustomInstructionNote((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#0C831F] hover:underline cursor-pointer"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                {showCustomInstructionNote ? 'Hide note' : 'Add custom note'}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {INSTRUCTION_OPTIONS.map(({ id, label, Icon }) => {
                const active = selectedInstructions.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setSelectedInstructions((prev) =>
                        prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id]
                      )
                    }
                    className={`rounded-xl border p-2.5 text-left flex flex-col justify-between gap-2 min-h-[72px] cursor-pointer transition-colors ${
                      active
                        ? 'border-[#0C831F] bg-[#F0F9F1]'
                        : 'border-[#EAECEF] bg-[#F9FAFC] hover:border-neutral-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <Icon className={`w-4 h-4 ${active ? 'text-[#0C831F]' : 'text-neutral-600'}`} />
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center ${
                          active
                            ? 'bg-[#0C831F] border-[#0C831F] text-white'
                            : 'border-neutral-300 bg-white'
                        }`}
                      >
                        {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                      </span>
                    </div>
                    <span className="text-[11px] font-bold text-neutral-800 leading-tight">
                      {label}
                    </span>
                  </button>
                );
              })}
            </div>
            {showCustomInstructionNote && (
              <div className="pt-0.5 animate-fade-up">
                <input
                  type="text"
                  maxLength={120}
                  value={form.instructions || ''}
                  onChange={(e) => setForm({ ...form, instructions: e.target.value })}
                  aria-label="Custom delivery note for rider"
                  placeholder="Optional rider note (e.g. 2nd floor left flat, call near Rankala gate)"
                  className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2 text-xs text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:border-[#0C831F] focus:outline-none"
                />
              </div>
            )}
          </section>

          {/* Tip Your Delivery Partner Card (Blinkit Screen 8) */}
          <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-neutral-950">Tip your delivery partner</h2>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Your kindness means a lot — 100% goes to our local Kolhapur rider at delivery.
                </p>
              </div>
              <div className="w-11 h-11 rounded-2xl bg-[#FFF8DB] border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
                <Bike className="w-6 h-6" />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {[20, 30, 50].map((amt) => {
                const active = riderTip === amt;
                return (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setRiderTip(active ? 0 : amt)}
                    className={`rounded-xl border px-3.5 py-1.5 text-xs font-extrabold cursor-pointer ${
                      active
                        ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                        : 'bg-white border-[#EAECEF] text-neutral-800'
                    }`}
                  >
                    😊 ₹{amt}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Ordering for Someone Else? */}
          <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Gift className="w-4 h-4 text-[#0C831F]" />
                <span className="text-xs font-extrabold text-neutral-950">
                  Ordering for someone else?
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOrderingForOther((v) => !v)}
                className="text-xs font-extrabold text-[#0C831F] cursor-pointer"
              >
                {orderingForOther ? 'Remove' : 'Add details'}
              </button>
            </div>
            {orderingForOther && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 animate-fade-up">
                <input
                  type="text"
                  value={receiverName}
                  onChange={(e) => setReceiverName(e.target.value)}
                  placeholder="Receiver name (e.g. Aaji / Neighbour)"
                  className="rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2 text-xs focus:bg-white focus:border-[#0C831F] focus:outline-none"
                />
                <input
                  type="tel"
                  value={receiverPhone}
                  onChange={(e) => setReceiverPhone(e.target.value)}
                  placeholder="Receiver mobile number"
                  className="rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2 text-xs font-mono-num focus:bg-white focus:border-[#0C831F] focus:outline-none"
                />
              </div>
            )}
          </section>

          {/* Cancellation Policy */}
          <section className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 space-y-1">
            <h2 className="text-xs font-extrabold text-neutral-950">Cancellation Policy</h2>
            <p className="text-[11px] text-neutral-500 leading-relaxed">
              Orders can be cancelled before they are marked packed. Prepaid UPI cancellations are refunded back to your bank account; COD stock is reserved when the store accepts your order.
            </p>
          </section>

          {/* Sticky Bottom Dock: Delivering to Address + Change + Select Payment Method */}
          <div className="sticky bottom-0 -mx-3 sm:-mx-6 z-30 bg-white border-t border-[#EAECEF] shadow-[0_-6px_24px_rgba(15,23,42,0.08)] safe-sheet-bottom">
            <div className="max-w-3xl mx-auto px-3.5 py-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#FFF8DB] text-amber-800 flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4 text-[#0C831F]" />
                  </div>
                  <div className="min-w-0 text-xs">
                    <p className="font-extrabold text-neutral-950 truncate flex items-center gap-1.5">
                      <span>Delivering to {form.label || 'Home'}</span>
                      {formDistanceKm !== null && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold border shrink-0 ${
                            isOutsideDeliveryRadius
                              ? 'bg-amber-50 border-amber-300 text-amber-900'
                              : 'bg-[#F0F9F1] border-[#0C831F]/25 text-[#0C831F]'
                          }`}
                        >
                          ~{formatDistanceLabel(formDistanceKm)}
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-neutral-500 truncate">
                      {form.houseFlat && form.area
                        ? `${form.houseFlat}, ${form.street}, ${form.area}, ${form.city} - ${form.pincode}`
                        : 'Tap Change to enter your Kolhapur delivery address'}
                    </p>
                    {validateIndianPincode(form.pincode) && !matchedPinZone && (
                      <p className="text-[10.5px] font-bold text-red-700">
                        PIN {form.pincode} is outside our Kolhapur service zone ({supportedPincodes.join(', ')})
                      </p>
                    )}
                    {(isOutsideDeliveryRadius || isFormPinFarAway) && (
                      <p
                        className={`text-[10.5px] font-bold ${
                          storeSettings.enforceDeliveryRadius || isFormPinFarAway
                            ? 'text-red-700'
                            : 'text-amber-800'
                        }`}
                      >
                        {isFormPinFarAway
                          ? `This pin looks very far from Kolhapur (~${formatDistanceLabel(formDistanceKm)}). Please double-check your pin.`
                          : storeSettings.enforceDeliveryRadius
                            ? `Pin is beyond our ${storeSettings.deliveryRadiusKm} km delivery radius.`
                            : `Heads up: Pin looks beyond ${storeSettings.deliveryRadiusKm} km from our shop.`}
                      </p>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAddressDialogOpen(true)}
                  className="text-xs font-extrabold text-[#0C831F] hover:underline shrink-0 px-2 py-1 cursor-pointer"
                >
                  Change
                </button>
              </div>

              <button
                type="button"
                disabled={validatingServer}
                onClick={() => void handleProceedToPaymentSheet()}
                className="blinkit-btn-primary w-full rounded-xl h-[46px] px-4 text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                {validatingServer && <Loader2 className="w-4 h-4 animate-spin" />}
                {validatingServer
                  ? 'Verifying prices & stock...'
                  : isAddressComplete
                    ? 'Select Payment Method'
                    : 'Enter Address & Proceed'}
              </button>
            </div>
          </div>
        </>
      )}

      {/* =====================================================================
          VIEW 2: BLINKIT DEDICATED PAYMENT METHODS SCREEN (Screenshot 1)
         ===================================================================== */}
      {viewStage === 'payment' && (
        <div className="space-y-3.5 animate-fade-up">
          {/* Header: <- Bill total: ₹XXX */}
          <div className="bg-white rounded-2xl border border-[#EAECEF] px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setUpiRedirectState(null);
                  setViewStage('checkout');
                }}
                aria-label="Back to checkout"
                className="w-8 h-8 rounded-full hover:bg-neutral-100 flex items-center justify-center text-neutral-900 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h1 className="text-sm sm:text-base font-extrabold text-neutral-950 tabular-nums">
                  Bill total: {formatINR(payableTotal)}
                </h1>
                <p className="text-[11px] font-semibold text-[#0C831F]">
                  Prices &amp; stock verified · {scheduledWindow}
                </p>
              </div>
            </div>
            <ShieldCheck className="w-5 h-5 text-[#0C831F] shrink-0" />
          </div>

          {/* Same-Day (3h+ Prior) & Up to 7-Day Schedule Slot Picker */}
          <section
            aria-labelledby={scheduleHeadingId}
            className="bg-white rounded-2xl border border-[#EAECEF] p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id={scheduleHeadingId} className="text-xs sm:text-sm font-extrabold text-neutral-950">
                  Delivery Date &amp; Time Slot
                </h2>
                <p className="text-[11px] text-neutral-500">
                  Same-day requires {SAME_DAY_MIN_LEAD_HOURS}+ hrs prior notice · Book up to 7 days
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/20 px-2.5 py-1 text-[10px] font-extrabold text-[#0C831F]">
                <Clock className="w-3 h-3 shrink-0" />
                {scheduledWindow}
              </span>
            </div>

            <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-0 p-0 m-0">
              <legend className="sr-only">Choose Same-Day or 7-Day Scheduled Delivery</legend>
              <label
                className={`relative flex items-start gap-2.5 rounded-xl border p-3 min-h-[52px] text-left transition-colors ${
                  !schedulePlan.sameDayAvailable
                    ? 'border-[#EAECEF] bg-neutral-50/70 opacity-65 cursor-not-allowed'
                    : deliverySlot === 'now'
                    ? 'border-[#0C831F] bg-[#F0F9F1] cursor-pointer'
                    : 'border-[#EAECEF] bg-white hover:border-[#0C831F]/50 cursor-pointer'
                } focus-within:ring-2 focus-within:ring-[#0C831F]`}
              >
                <input
                  type="radio"
                  name="delivery-speed-mode"
                  value="now"
                  disabled={!schedulePlan.sameDayAvailable}
                  checked={deliverySlot === 'now' && schedulePlan.sameDayAvailable}
                  onChange={() => {
                    if (!schedulePlan.sameDayAvailable) return;
                    setDeliverySlot('now');
                    const today = schedulePlan.days[0];
                    if (today) {
                      setSelectedDayIso(today.iso);
                      const firstTodaySlot = today.slots[0];
                      if (firstTodaySlot) setSelectedSlotId(firstTodaySlot.id);
                    }
                  }}
                  className="sr-only"
                />
                <Clock
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    deliverySlot === 'now' && schedulePlan.sameDayAvailable
                      ? 'text-[#0C831F]'
                      : 'text-neutral-400'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-neutral-950">
                      Same-Day Delivery
                    </span>
                    {deliverySlot === 'now' && schedulePlan.sameDayAvailable && (
                      <CheckCircle2 className="w-4 h-4 text-[#0C831F] shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    {schedulePlan.sameDayAvailable && schedulePlan.earliestSameDaySlot
                      ? `Earliest (3h+ prior): ${schedulePlan.earliestSameDaySlot.label}`
                      : `Today closed (needs 3h+ before ${formatTimeDisplay(storeSettings.closeTime)})`}
                  </p>
                </div>
              </label>

              <label
                className={`relative flex items-start gap-2.5 rounded-xl border p-3 min-h-[52px] text-left cursor-pointer transition-colors ${
                  deliverySlot === 'schedule'
                    ? 'border-[#0C831F] bg-[#F0F9F1]'
                    : 'border-[#EAECEF] bg-white hover:border-[#0C831F]/50'
                } focus-within:ring-2 focus-within:ring-[#0C831F]`}
              >
                <input
                  type="radio"
                  name="delivery-speed-mode"
                  value="schedule"
                  checked={deliverySlot === 'schedule'}
                  onChange={() => {
                    setDeliverySlot('schedule');
                    if (
                      !schedulePlan.days.some(
                        (d) => d.iso === selectedDayIso && d.slots.length > 0
                      )
                    ) {
                      const nextOpenDay = schedulePlan.days.find((d) => d.slots.length > 0);
                      if (nextOpenDay) {
                        setSelectedDayIso(nextOpenDay.iso);
                        if (nextOpenDay.slots[0]) setSelectedSlotId(nextOpenDay.slots[0].id);
                      }
                    }
                  }}
                  className="sr-only"
                />
                <CalendarClock
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    deliverySlot === 'schedule' ? 'text-[#0C831F]' : 'text-neutral-400'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-neutral-950">
                      Schedule Slot (7 Days)
                    </span>
                    {deliverySlot === 'schedule' && (
                      <CheckCircle2 className="w-4 h-4 text-[#0C831F] shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    Pick any day (up to 7 days) &amp; 2-hr window
                  </p>
                </div>
              </label>
            </fieldset>

            {!schedulePlan.sameDayAvailable && (
              <div className="rounded-xl bg-amber-50/90 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-950">
                Same-day orders require {SAME_DAY_MIN_LEAD_HOURS} hours notice before closing (
                {formatTimeDisplay(storeSettings.closeTime)}). Next earliest slot starts{' '}
                <strong>{scheduledWindow}</strong>.
              </div>
            )}

            {/* 7-Day Selector Strip (shown in Schedule mode, or lets Today buyers change Today's 3h+ window) */}
            {deliverySlot === 'schedule' && (
              <div className="space-y-2 pt-1">
                <p className="text-[11px] font-bold text-neutral-700">
                  1. Pick delivery day (up to 7 days ahead):
                </p>
                <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
                  {schedulePlan.days.map((day) => {
                    const hasSlots = day.slots.length > 0;
                    const isSelected = activeScheduleDay?.iso === day.iso;
                    return (
                      <button
                        key={day.iso}
                        type="button"
                        disabled={!hasSlots}
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedDayIso(day.iso);
                          if (!day.slots.some((s) => s.id === selectedSlotId) && day.slots[0]) {
                            setSelectedSlotId(day.slots[0].id);
                          }
                        }}
                        className={`shrink-0 min-h-[48px] min-w-[84px] rounded-xl border px-3 py-2 text-left transition-colors ${
                          !hasSlots
                            ? 'border-[#EAECEF] bg-neutral-50 text-neutral-400 opacity-60 cursor-not-allowed'
                            : isSelected
                            ? 'border-[#0C831F] bg-[#0C831F] text-white shadow-xs cursor-pointer'
                            : 'border-[#DCE1EA] bg-[#F8FAFC] text-neutral-900 hover:border-[#0C831F] cursor-pointer'
                        }`}
                      >
                        <span className="block text-[11px] font-extrabold leading-tight">
                          {day.shortLabel}
                        </span>
                        <span
                          className={`block text-[10px] mt-0.5 ${
                            !hasSlots
                              ? 'text-neutral-400'
                              : isSelected
                              ? 'text-emerald-100'
                              : 'text-neutral-500'
                          }`}
                        >
                          {hasSlots ? `${day.slots.length} slots` : 'Cutoff passed'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Available 2-Hour Windows for Active Day (3h+ advance notice enforced for Today) */}
            {activeScheduleDay && activeScheduleDay.slots.length > 0 && (
              <div className="space-y-2 pt-0.5">
                <p className="text-[11px] font-bold text-neutral-700">
                  {deliverySlot === 'now'
                    ? `Available same-day slots today (3h+ notice):`
                    : `2. Pick time window for ${activeScheduleDay.fullLabel}:`}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {activeScheduleDay.slots.map((slot) => {
                    const isSelected = activeScheduleSlot?.id === slot.id;
                    return (
                      <button
                        key={slot.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedDayIso(activeScheduleDay.iso);
                          setSelectedSlotId(slot.id);
                        }}
                        className={`min-h-[48px] rounded-xl border px-2.5 py-2 text-[11px] font-bold transition-colors text-center cursor-pointer ${
                          isSelected
                            ? 'border-[#0C831F] bg-[#0C831F] text-white shadow-xs'
                            : 'border-[#DCE1EA] bg-[#F4F6FB] text-neutral-800 hover:border-[#0C831F]'
                        }`}
                      >
                        {slot.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {paymentError && (
            <div role="alert" className="rounded-2xl bg-red-50 border border-red-200 p-3.5 text-xs text-red-900 space-y-2">
              <div className="flex items-center gap-2 font-bold">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{paymentError}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPaymentError(null);
                  const cleaned = utrInput.replace(/\D/g, '');
                  if (paymentMethod === 'COD') {
                    void handleConfirmOrder(false, 'COD');
                  } else if (validateUpiUtr(cleaned)) {
                    void submitUtrCode(cleaned, paymentMethod === 'UPI_QR' ? 'UPI_QR' : 'UPI');
                  } else if (paymentMethod === 'UPI') {
                    void handleLaunchUpiAppRedirect(selectedUpiApp);
                  } else {
                    void ensurePaymentIntent('UPI_QR', true);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Payment
              </button>
            </div>
          )}

          {/* Recommended UPI Apps Card (Blinkit Screen 1) */}
          {storeSettings.upiEnabled && payableTotal > 0 && (
            <section className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
              <div className="px-4 pt-3.5 pb-1.5">
                <h2 className="text-xs font-extrabold text-neutral-950">Recommended · Instant UPI</h2>
              </div>
              {paymentHealth.paymentMode === 'live_razorpay' && (
                <div className="px-4 pb-2.5">
                  <label htmlFor="upi-vpa-prefill" className="block text-[11px] font-semibold text-neutral-600 mb-1">
                    Optional UPI ID / VPA for faster collect request
                  </label>
                  <input
                    id="upi-vpa-prefill"
                    type="text"
                    value={upiVpaInput}
                    onChange={(e) => setUpiVpaInput(e.target.value)}
                    placeholder="e.g. yourname@okicici"
                    className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2 text-xs font-mono-num"
                  />
                </div>
              )}
              <div className="divide-y divide-[#F1F3F7]">
                {UPI_APP_OPTIONS.map((app) => {
                  const selected = paymentMethod === 'UPI' && selectedUpiApp === app.id;
                  return (
                    <button
                      key={app.id}
                      type="button"
                      disabled={processingPayment}
                      onClick={() => {
                        setPaymentIntent(null);
                        void handleLaunchUpiAppRedirect(app.id);
                      }}
                      className={`w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F0F9F1]/40 transition-colors cursor-pointer ${
                        selected ? 'bg-[#F0F9F1]/60' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <UpiAppLogo appId={app.id} />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-neutral-950 truncate">
                            {app.name.includes('UPI') ? app.name : `${app.name} UPI`}
                          </p>
                          <p className="text-[11px] text-neutral-500 truncate">{app.tagline}</p>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-neutral-400 shrink-0" />
                    </button>
                  );
                })}
              </div>

              {/* Active UPI Return / UTR / Sandbox Confirmation Panel */}
              {paymentMethod === 'UPI' && upiRedirectState?.launched && (
                <div
                  data-testid="upi-return-panel"
                  className="m-3 rounded-2xl bg-[#F8FAFC] border border-[#0C831F]/30 p-3.5 space-y-3 animate-fade-up"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-extrabold text-neutral-950 flex items-center gap-1.5">
                        {upiRedirectState.checkingStatus ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0C831F]" />
                        ) : (
                          <Smartphone className="w-3.5 h-3.5 text-[#0C831F]" />
                        )}
                        {upiRedirectState.returnedFromApp
                          ? `Returned from ${upiRedirectState.appName}`
                          : `Complete ${formatINR(payableTotal)} in ${upiRedirectState.appName}`}
                      </p>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        Paying to <strong>{merchantPayeeName}</strong> ({storeSettings.upiId})
                      </p>
                    </div>
                    <span className="font-mono-num text-xs font-extrabold text-[#0C831F]">
                      {formatINR(payableTotal)}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <a
                      href={upiRedirectState.deepLinkUrl}
                      data-testid="upi-app-deeplink"
                      className="blinkit-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open {upiRedirectState.appName}
                    </a>
                    <button
                      type="button"
                      disabled={processingPayment || submittingUtr}
                      onClick={() => void handleCompleteUpiOrQrPayment('UPI')}
                      className="rounded-xl border border-[#0C831F]/40 bg-[#F0F9F1] px-3 py-2 text-xs font-extrabold text-[#0C831F] cursor-pointer disabled:opacity-60"
                    >
                      {processingPayment || submittingUtr
                        ? 'Completing Order...'
                        : 'Verify UTR & Complete Order'}
                    </button>
                  </div>

                  <form onSubmit={handleSubmitUtrConfirmation} className="pt-2 border-t border-[#EAECEF] space-y-1.5">
                    <label htmlFor="upi-utr-input" className="block text-[11px] font-bold text-neutral-700">
                      Paid via UPI? Enter 12-digit UTR / Reference No. *
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="upi-utr-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={12}
                        value={utrInput}
                        onChange={(e) => setUtrInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="e.g. 412345678901"
                        className="flex-1 rounded-xl border border-[#DCE1EA] bg-white px-3 py-2 text-xs font-mono-num"
                      />
                      <button
                        type="submit"
                        disabled={submittingUtr || utrInput.length !== 12}
                        className="blinkit-btn-primary rounded-xl px-3.5 py-2 text-xs font-extrabold disabled:opacity-45 cursor-pointer"
                      >
                        {submittingUtr ? 'Saving...' : 'Submit UTR'}
                      </button>
                    </div>
                  </form>

                  {paymentHealth.paymentMode === 'isolated_demo' && (
                    <div className="pt-2 border-t border-[#EAECEF] flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-neutral-500">
                        Demo Sandbox Mode (Testing Only):
                      </span>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={processingPayment}
                          onClick={() => void handleConfirmOrder(false, 'UPI')}
                          className="rounded-lg bg-[#0C831F] px-3 py-1.5 text-[11px] font-extrabold text-white cursor-pointer"
                        >
                          Simulate Demo Payment
                        </button>
                        <button
                          type="button"
                          disabled={processingPayment}
                          onClick={() => void handleConfirmOrder(true, 'UPI')}
                          className="rounded-lg border border-[#EAECEF] bg-white px-2.5 py-1.5 text-[11px] font-bold text-neutral-600 cursor-pointer"
                        >
                          Test Failure
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Scan Store QR Card */}
          {storeSettings.upiEnabled && payableTotal > 0 && (
            <section className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  const next = paymentMethod === 'UPI_QR' ? 'UPI' : 'UPI_QR';
                  setPaymentMethod(next);
                  setPaymentIntent(null);
                  setUpiRedirectState(null);
                  setPaymentError(null);
                }}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-neutral-50"
              >
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-xl bg-[#F4F6FB] text-neutral-800 flex items-center justify-center shrink-0">
                    <QrCode className="w-5 h-5 text-[#0C831F]" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-neutral-950">Scan Store UPI QR</p>
                    <p className="text-[11px] text-neutral-500">
                      Exact-amount {formatINR(payableTotal)} QR for any UPI app
                    </p>
                  </div>
                </div>
                <span className="text-xs font-extrabold text-[#0C831F]">
                  {paymentMethod === 'UPI_QR' ? 'HIDE' : 'SHOW QR'}
                </span>
              </button>

              {paymentMethod === 'UPI_QR' && (
                <div className="px-4 pb-4 pt-3 border-t border-[#F1F3F7] space-y-3 animate-fade-up">
                  <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4">
                    <div className="flex flex-col items-center gap-1.5 shrink-0">
                      <UpiQrMatrix
                        svgRef={qrSvgRef}
                        forceDynamicQr={!useStaticCounterQr}
                        value={paymentIntent?.upiUri || activeUpiDeepLink}
                        size={156}
                        qrImageUrl={storeSettings.upiQrImageUrl}
                        payeeName={merchantPayeeName}
                      />
                      {storeSettings.upiQrImageUrl && (
                        <button
                          type="button"
                          onClick={() => setUseStaticCounterQr((v) => !v)}
                          className="text-[10.5px] font-bold text-[#0C831F] hover:underline cursor-pointer"
                        >
                          {useStaticCounterQr
                            ? 'Switch to Exact-Amount Dynamic QR'
                            : 'View Shop Counter QR Photo'}
                        </button>
                      )}
                    </div>
                    <div className="space-y-2.5 text-xs flex-1 w-full">
                      <p className="font-extrabold text-neutral-950">
                        Scan &amp; Pay Exact {formatINR(payableTotal)}
                      </p>

                      {/* Copyable Store UPI ID */}
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F4F6FB] px-3 py-2 font-mono-num">
                        <span className="font-bold text-neutral-900 truncate">{storeSettings.upiId}</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(storeSettings.upiId);
                            showToast(`Copied UPI ID ${storeSettings.upiId}`);
                          }}
                          className="text-[#0C831F] font-sans font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" /> Copy
                        </button>
                      </div>

                      {/* Download / Save QR Image to Phone (Same-Device UPI Gallery Scan) */}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={savingQr}
                          onClick={() => void handleSaveOrShareQr(false)}
                          className="flex-1 min-w-[160px] min-h-[44px] rounded-xl border border-[#0C831F]/40 bg-[#F0F9F1] hover:bg-emerald-100/80 px-3 py-2 text-xs font-extrabold text-[#0C831F] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {savingQr ? (
                            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          ) : (
                            <Download className="w-4 h-4 shrink-0" />
                          )}
                          <span>{savingQr ? 'Saving QR...' : 'Save / Download QR'}</span>
                        </button>

                        {canShareQrFile && (
                          <button
                            type="button"
                            disabled={savingQr}
                            aria-label="Share Store UPI QR image"
                            onClick={() => void handleSaveOrShareQr(true)}
                            className="min-h-[44px] rounded-xl border border-[#DCE1EA] bg-white hover:bg-neutral-50 px-3 py-2 text-xs font-bold text-neutral-800 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                          >
                            <Share2 className="w-3.5 h-3.5 text-[#0C831F]" />
                            <span>Share QR</span>
                          </button>
                        )}
                      </div>

                      {qrSavedFeedback ? (
                        <div
                          role="status"
                          className="rounded-xl bg-[#F0F9F1] border border-[#0C831F]/30 px-3 py-2 text-[11px] font-semibold text-[#0C831F] flex items-start gap-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                          <span>{qrSavedFeedback}</span>
                        </div>
                      ) : (
                        <p className="rounded-xl bg-[#FFFBEB] border border-amber-200/80 px-3 py-2 text-[11px] text-amber-950 leading-relaxed">
                          <strong>Paying on this same phone?</strong> Tap <strong>Save / Download QR</strong> above,
                          open Google Pay / PhonePe / Paytm → <strong>Scan from Gallery</strong>, then enter your 12-digit UTR below.
                        </p>
                      )}

                      {/* Required 12-digit UTR field for gallery-scan / QR payments */}
                      <div className="space-y-1">
                        <label htmlFor="qr-utr-input" className="block text-[11px] font-bold text-neutral-700">
                          Enter 12-digit UPI UTR / Reference No. *
                        </label>
                        <input
                          id="qr-utr-input"
                          type="text"
                          inputMode="numeric"
                          maxLength={12}
                          value={utrInput}
                          onChange={(e) => setUtrInput(e.target.value.replace(/\D/g, ''))}
                          placeholder="e.g. 412345678901"
                          className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2 text-xs font-mono-num focus:bg-white focus:border-[#0C831F] focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={processingPayment || submittingUtr}
                        onClick={() => void handleCompleteUpiOrQrPayment('UPI_QR')}
                        className="blinkit-btn-primary w-full min-h-[46px] rounded-xl py-2.5 text-xs font-extrabold cursor-pointer disabled:opacity-60"
                      >
                        {processingPayment || submittingUtr
                          ? 'Submitting UTR...'
                          : `Submit UTR & Complete QR Order · ${formatINR(payableTotal)}`}
                      </button>

                      {paymentHealth.paymentMode === 'isolated_demo' && (
                        <button
                          type="button"
                          disabled={processingPayment}
                          onClick={() => void handleConfirmOrder(false, 'UPI_QR')}
                          className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] py-2 text-[11px] font-bold text-neutral-700 hover:bg-neutral-100 cursor-pointer"
                        >
                          Simulate Demo QR Payment (Testing Only)
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Pay On Delivery (Placed at the Very Bottom — Blinkit Screen 1 Psychology) */}
          {storeSettings.codEnabled && payableTotal > 0 && (
            <section className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
              <div className="px-4 pt-3 pb-1">
                <h2 className="text-xs font-extrabold text-neutral-950">Pay On Delivery</h2>
              </div>
              <button
                type="button"
                disabled={processingPayment}
                onClick={() => void handleConfirmOrder(false, 'COD')}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F0F9F1]/40 cursor-pointer disabled:opacity-50"
              >
                <div className="flex items-center gap-3">
                  <span className="w-9 h-9 rounded-xl bg-[#F4F6FB] text-neutral-800 flex items-center justify-center shrink-0">
                    <Banknote className="w-5 h-5 text-[#0C831F]" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-neutral-950">Pay on Delivery</p>
                    <p className="text-[11px] text-neutral-500">
                      Pay cash or scan rider UPI QR at doorstep · {formatINR(payableTotal)}
                    </p>
                  </div>
                </div>
                {processingPayment ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#0C831F]" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-neutral-400" />
                )}
              </button>
            </section>
          )}
        </div>
      )}

      {/* =====================================================================
          VIEW 3: CELEBRATORY ORDER CONFIRMED
         ===================================================================== */}
      {viewStage === 'confirmed' && confirmedOrder && (
        <section className="bg-white rounded-3xl border border-[#EAECEF] p-6 sm:p-8 space-y-5 animate-fade-up text-center">
          <div className="w-20 h-20 mx-auto rounded-full bg-[#0C831F] text-white flex items-center justify-center shadow-lg shadow-emerald-600/30 animate-pop">
            <Check className="w-10 h-10 stroke-[3]" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold text-neutral-950">Order Confirmed!</h1>
            <p className="text-sm text-neutral-600 mt-1">
              Order <strong className="font-mono-num text-neutral-950">#{confirmedOrder.orderNumber}</strong> ·{' '}
              <strong className="text-[#0C831F]">
                {confirmedOrder.deliverySlot ||
                  extractDeliverySlotNote(confirmedOrder.deliveryAddress.instructions)?.label ||
                  scheduledWindow}
              </strong>
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl bg-[#F4F6FB] p-4 text-left text-xs">
            <div>
              <p className="font-extrabold text-neutral-900 mb-1">Delivering To</p>
              <p className="font-semibold text-neutral-800">{confirmedOrder.customerName}</p>
              <p className="text-neutral-600 mt-0.5">
                {confirmedOrder.deliveryAddress.houseFlat}, {confirmedOrder.deliveryAddress.street},{' '}
                {confirmedOrder.deliveryAddress.area}, {confirmedOrder.deliveryAddress.city} - {confirmedOrder.deliveryAddress.pincode}
              </p>
            </div>
            <div>
              <p className="font-extrabold text-neutral-900 mb-1">Payment Summary</p>
              <p className="text-neutral-700">
                Method: <strong>{confirmedOrder.paymentMethod.replace('_', ' ')}</strong> ·{' '}
                <strong
                  className={
                    confirmedOrder.paymentStatus === 'paid'
                      ? 'text-[#0C831F]'
                      : confirmedOrder.paymentStatus === 'pending'
                        ? 'text-amber-700'
                        : 'text-neutral-800'
                  }
                >
                  {confirmedOrder.paymentStatus === 'paid'
                    ? 'Paid'
                    : confirmedOrder.paymentStatus === 'pending'
                      ? 'Pending UTR Verification'
                      : 'Pay at Doorstep'}
                </strong>
              </p>
              {confirmedOrder.riderTip ? (
                <p className="text-[11px] text-neutral-600 mt-0.5">
                  Rider Tip included: {formatINR(confirmedOrder.riderTip)}
                </p>
              ) : null}
              <p className="text-neutral-700 mt-0.5 tabular-nums">
                Total: <strong>{formatINR(confirmedOrder.grandTotal)}</strong>
              </p>
            </div>
          </div>

          <div
            role="note"
            className="rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/25 px-4 py-3 text-left flex items-start gap-2.5"
          >
            <ShieldCheck className="w-4 h-4 text-[#0C831F] mt-0.5 shrink-0" />
            <div className="text-xs leading-relaxed">
              <p className="font-extrabold text-neutral-950">
                Average store confirmation time: ~90 mins — don&apos;t worry, we&apos;ve got you!
              </p>
              <p className="text-neutral-700 mt-0.5">
                Your order is safely with <strong>{storeSettings.storeName}</strong>. Our Kolhapur team carefully
                reviews fresh stock before confirming, and you can follow every update live below.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onTrackOrder(confirmedOrder.id)}
              className="blinkit-btn-primary rounded-xl px-6 py-3 text-xs sm:text-sm font-extrabold cursor-pointer"
            >
              Track Live Delivery
            </button>
            <button
              type="button"
              onClick={onBackToStore}
              className="rounded-xl border border-[#DCE1EA] bg-white px-6 py-3 text-xs sm:text-sm font-bold text-neutral-800 hover:bg-neutral-50 cursor-pointer"
            >
              Continue Shopping
            </button>
          </div>
        </section>
      )}

      {/* =====================================================================
          NATIVE <dialog> 1: AUTO-APPLIED OFFER CELEBRATION MODAL (Screenshot 2)
         ===================================================================== */}
      <dialog
        ref={celebrationDialogRef}
        aria-labelledby={celebrationTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="blinkit-dialog"
      >
        {celebrationOffer && (
          <div className="bg-white rounded-3xl p-6 text-center shadow-2xl border border-[#EAECEF] w-[min(90vw,20rem)] space-y-3">
            <div className="w-12 h-12 mx-auto rounded-full bg-[#2563EB] text-white flex items-center justify-center shadow-md animate-pop">
              <Percent className="w-6 h-6 stroke-[2.5]" />
            </div>
            <div>
              <h1 id={celebrationTitleId} className="text-lg font-extrabold text-neutral-950">
                Save {formatINR(celebrationOffer.discount)} on your order!
              </h1>
              <p className="text-xs text-neutral-500 mt-1">
                Code <strong className="text-neutral-800">{celebrationOffer.code}</strong> auto applied on the bill
              </p>
            </div>
            <div className="pt-2 border-t border-[#F1F3F7]">
              <button
                type="button"
                autoFocus
                onClick={() => setCelebrationOffer(null)}
                className="w-full py-2 text-sm font-extrabold text-[#0C831F] hover:bg-[#F0F9F1] rounded-xl cursor-pointer"
              >
                Great, Thanks!
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* =====================================================================
          NATIVE <dialog> 2: DELIVERY ADDRESS PICKER & EDITOR SHEET
         ===================================================================== */}
      <dialog
        ref={addressDialogRef}
        aria-labelledby={addressTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="blinkit-dialog blinkit-dialog-sheet"
      >
        <div className="bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[88dvh] overflow-y-auto shadow-2xl border border-[#EAECEF]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 id={addressTitleId} className="text-base font-extrabold text-neutral-950">
                Delivery Address (Kolhapur)
              </h1>
              <p className="text-[11px] text-neutral-500">
                Delivering to PINs: {supportedPincodes.join(', ')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAddressDialogOpen(false)}
              aria-label="Close address editor"
              className="w-8 h-8 rounded-full bg-[#F4F6FB] flex items-center justify-center text-neutral-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {savedAddresses.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-neutral-500">Saved Addresses</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {savedAddresses.map((addr) => {
                  const selected = form.id
                    ? form.id === addr.id
                    : form.houseFlat === addr.houseFlat && form.pincode === addr.pincode;
                  return (
                    <button
                      key={addr.id}
                      type="button"
                      onClick={() => handleSelectSavedAddress(addr)}
                      className={`rounded-xl border p-2.5 text-left text-xs cursor-pointer ${
                        selected
                          ? 'border-[#0C831F] bg-[#F0F9F1]'
                          : 'border-[#EAECEF] bg-white'
                      }`}
                    >
                      <p className="font-extrabold text-neutral-900 flex items-center justify-between gap-2">
                        <span>{addr.label || 'Home'} · {addr.fullName}</span>
                        {addr.lat !== undefined && addr.lng !== undefined && (
                          <span className="text-[10px] font-bold text-[#0C831F] shrink-0">
                            {formatDistanceLabel(getAddressDistanceKm(addr, storeSettings)) || getLocationSourceBadge(addr.locationSource)}
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-neutral-600 line-clamp-2 mt-0.5">
                        {addr.houseFlat}, {addr.street}, {addr.area} - {addr.pincode}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {formError && (
            <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">
              {formError}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleProceedToPaymentSheet();
            }}
            className="space-y-3"
          >
            {addressDialogOpen && (
              <React.Suspense
                fallback={
                  <div className="rounded-2xl border border-[#DCE1EA] bg-[#F8FAFC] p-4 flex items-center justify-center gap-2 text-xs text-neutral-600 h-44">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0C831F]" />
                    Loading free OpenStreetMap pin picker...
                  </div>
                }
              >
                <LocationPinPicker
                  value={formPinCoords}
                  storeCoords={storeCoords}
                  deliveryRadiusKm={storeSettings.deliveryRadiusKm}
                  heightClassName="h-48 sm:h-56"
                  onClear={() => {
                    setForm((f) => {
                      const { lat: _l, lng: _g, distanceKm: _d, locationSource: _s, ...rest } = f;
                      void _l;
                      void _g;
                      void _d;
                      void _s;
                      return rest;
                    });
                  }}
                  onChange={(coords, source: LocationSource) => {
                    const est = getAddressDistanceKm(
                      { lat: coords.lat, lng: coords.lng },
                      storeSettings
                    );
                    manualFieldsRef.current = { street: false, area: false, pincode: false };
                    setForm((f) => ({
                      ...f,
                      lat: coords.lat,
                      lng: coords.lng,
                      distanceKm: est ?? undefined,
                      locationSource: source,
                    }));
                  }}
                  onAddressDetected={(detected) => {
                    setForm((f) => ({
                      ...f,
                      street: manualFieldsRef.current.street
                        ? f.street
                        : detected.street || f.street,
                      area: manualFieldsRef.current.area
                        ? f.area
                        : detected.area || f.area,
                      city: detected.city || f.city || 'Kolhapur',
                      pincode: manualFieldsRef.current.pincode
                        ? f.pincode
                        : detected.pincode || f.pincode,
                    }));
                  }}
                />
              </React.Suspense>
            )}

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-neutral-600">Save as:</span>
              {(['Home', 'Work', 'Other'] as const).map((lbl) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, label: lbl }))}
                  className={`rounded-lg px-3 py-1 font-bold cursor-pointer border ${
                    (form.label || 'Home') === lbl
                      ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                      : 'bg-white border-[#DCE1EA] text-neutral-700'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="space-y-1">
                <label htmlFor="addr-name" className="block font-bold text-neutral-700">
                  Full Name *
                </label>
                <input
                  id="addr-name"
                  type="text"
                  required
                  minLength={2}
                  autoComplete="name"
                  aria-invalid={form.fullName.length > 0 && form.fullName.trim().length < 2}
                  placeholder="Full Name *"
                  value={form.fullName}
                  onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                  className="blinkit-input w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2.5"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="addr-phone" className="block font-bold text-neutral-700">
                  10-digit Mobile *
                </label>
                <input
                  id="addr-phone"
                  type="tel"
                  required
                  pattern="[6-9][0-9]{9}"
                  maxLength={10}
                  inputMode="numeric"
                  autoComplete="tel-national"
                  aria-invalid={form.phone.length >= 4 && !validateIndianPhone(form.phone)}
                  placeholder="10-digit Mobile *"
                  value={form.phone}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))
                  }
                  className="blinkit-input w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2.5 font-mono-num"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="addr-house" className="block font-bold text-neutral-700">
                  House / Flat / Building *
                </label>
                <input
                  id="addr-house"
                  type="text"
                  required
                  autoComplete="address-line1"
                  placeholder="House / Flat / Building *"
                  value={form.houseFlat}
                  onChange={(e) => setForm((f) => ({ ...f, houseFlat: e.target.value }))}
                  className="blinkit-input w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2.5"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="addr-street" className="block font-bold text-neutral-700">
                  Street / Lane *
                </label>
                <input
                  id="addr-street"
                  type="text"
                  required
                  autoComplete="address-line2"
                  placeholder="Street / Lane *"
                  value={form.street}
                  onChange={(e) => {
                    manualFieldsRef.current.street = e.target.value.trim().length > 0;
                    setForm((f) => ({ ...f, street: e.target.value }));
                  }}
                  className="blinkit-input w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2.5"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="addr-area" className="block font-bold text-neutral-700">
                  Area / Peth *
                </label>
                <input
                  id="addr-area"
                  type="text"
                  required
                  autoComplete="address-line3"
                  placeholder="Area / Peth (e.g. Shivaji Peth) *"
                  value={form.area}
                  onChange={(e) => {
                    manualFieldsRef.current.area = e.target.value.trim().length > 0;
                    setForm((f) => ({ ...f, area: e.target.value }));
                  }}
                  className="blinkit-input w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2.5"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="addr-landmark" className="block font-bold text-neutral-700">
                  Landmark (optional)
                </label>
                <input
                  id="addr-landmark"
                  type="text"
                  placeholder="e.g. Near Rankala Stand"
                  value={form.landmark || ''}
                  onChange={(e) => setForm((f) => ({ ...f, landmark: e.target.value }))}
                  className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2.5"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="addr-city" className="block font-bold text-neutral-700">
                  City *
                </label>
                <input
                  id="addr-city"
                  type="text"
                  required
                  autoComplete="address-level2"
                  placeholder="Kolhapur *"
                  value={form.city}
                  onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                  className="blinkit-input w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2.5"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="addr-pincode" className="block font-bold text-neutral-700">
                  6-digit PIN Code *
                </label>
                <input
                  id="addr-pincode"
                  type="text"
                  required
                  pattern="[0-9]{6}"
                  maxLength={6}
                  inputMode="numeric"
                  autoComplete="postal-code"
                  aria-invalid={form.pincode.length === 6 && !isPincodeServiceable}
                  placeholder="PIN Code (e.g. 416012) *"
                  value={form.pincode}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                    manualFieldsRef.current.pincode = val.length > 0;
                    setForm((f) => ({
                      ...f,
                      pincode: val,
                    }));
                  }}
                  className="blinkit-input w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2.5 font-mono-num"
                />
                {form.pincode.length === 6 && !matchedPinZone && (
                  <p className="text-[11px] font-bold text-red-700">
                    PIN {form.pincode} is not currently serviceable. Choose from {supportedPincodes.join(', ')}.
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-xl bg-[#F8FAFC] border border-[#EAECEF] px-3 py-2.5">
              <AppleSwitch
                checked={saveAddressForFuture}
                onChange={setSaveAddressForFuture}
                label="Save address for 1-tap next time"
                accent="green"
                labelPosition="left"
              />
            </div>

            <button
              type="submit"
              disabled={validatingServer}
              className="blinkit-btn-primary w-full rounded-xl py-3 text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-60"
            >
              {validatingServer ? 'Validating prices & stock...' : 'Confirm Address & Continue'}
            </button>
          </form>
        </div>
      </dialog>

      {/* Hidden deep-link launcher anchor so auto-redirect works even before/after popup */}
      <a
        ref={upiLaunchAnchorRef}
        href={upiRedirectState?.deepLinkUrl || '#'}
        aria-hidden="true"
        tabIndex={-1}
        className="hidden"
      />

      {/* Native <dialog> Popup: Clear Return & "Payment Done, Complete Order" Guidance */}
      <dialog
        ref={upiModalDialogRef}
        aria-labelledby={upiModalTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        className="blinkit-dialog"
      >
        {upiRedirectState && (
          <div className="bg-white rounded-3xl shadow-2xl border border-[#EAECEF] p-5 max-w-md w-full space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <UpiAppLogo appId={upiRedirectState.appId} />
                <div className="min-w-0">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#0C831F]">
                    UPI Payment In Progress
                  </p>
                  <h2 id={upiModalTitleId} className="text-base font-extrabold text-neutral-950 truncate">
                    Pay {formatINR(payableTotal)} via {upiRedirectState.appName}
                  </h2>
                  <p className="text-[11px] text-neutral-500 truncate">
                    To {merchantPayeeName} ({storeSettings.upiId})
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close UPI payment guidance"
                onClick={() => setUpiModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[#F4F6FB] hover:bg-neutral-200 flex items-center justify-center text-neutral-700 shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#FFFBEB] border border-amber-300/80 p-3.5 text-xs text-amber-950 leading-relaxed space-y-1">
              <p className="font-extrabold flex items-center gap-1.5 text-neutral-950">
                <CheckCircle2 className="w-4 h-4 text-[#0C831F] shrink-0" />
                After paying in {upiRedirectState.appName}:
              </p>
              <p>
                Once payment happens successfully, enter your 12-digit UTR / Reference number and click{' '}
                <strong className="text-[#0C831F]">Verify UTR &amp; Complete Order</strong> below.
              </p>
            </div>

            <a
              href={upiRedirectState.deepLinkUrl}
              className="w-full min-h-[44px] rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] hover:bg-white px-3 py-2.5 text-xs font-bold text-neutral-900 inline-flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#0C831F]" />
              Open {upiRedirectState.appName}
            </a>

            <div className="space-y-1.5">
              <label htmlFor="upi-modal-utr" className="block text-[11px] font-bold text-neutral-700">
                Enter 12-digit UPI UTR / Reference No. *
              </label>
              <input
                id="upi-modal-utr"
                type="text"
                inputMode="numeric"
                maxLength={12}
                value={utrInput}
                onChange={(e) => setUtrInput(e.target.value.replace(/\D/g, ''))}
                placeholder="e.g. 412345678901"
                className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] px-3 py-2 text-xs font-mono-num focus:bg-white focus:border-[#0C831F] focus:outline-none"
              />
            </div>

            {paymentError && (
              <div role="alert" className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">
                {paymentError}
              </div>
            )}

            <button
              type="button"
              disabled={processingPayment || submittingUtr}
              onClick={() => void handleCompleteUpiOrQrPayment('UPI')}
              className="blinkit-btn-primary w-full rounded-xl h-[46px] px-4 text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {(processingPayment || submittingUtr) ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Completing Order...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Verify UTR &amp; Complete Order</span>
                </>
              )}
            </button>

            {paymentHealth.paymentMode === 'isolated_demo' && (
              <button
                type="button"
                disabled={processingPayment}
                onClick={() => void handleConfirmOrder(false, 'UPI')}
                className="w-full rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] py-2 text-xs font-bold text-neutral-700 hover:bg-neutral-100 cursor-pointer"
              >
                Simulate Demo Payment (Testing Only)
              </button>
            )}
          </div>
        )}
      </dialog>
    </div>
  );
};
