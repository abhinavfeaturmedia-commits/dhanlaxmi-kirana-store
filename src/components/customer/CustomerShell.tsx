import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bike,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Grid2x2,
  Home,
  Loader2,
  MapPin,
  MessageCircle,
  Mic,
  Package,
  Phone,
  Search,
  ShieldCheck,
  ShoppingBag,
  User,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { formatINR } from '../../utils/pricing';
import {
  formatDistanceLabel,
  getAddressDistanceKm,
  getStoreCoords,
  isFarFromStore,
  resolveActiveDeliveryZone,
} from '../../utils/location';
import { HomeView } from './HomeView';
import { CategoryView } from './CategoryView';
import { SearchView } from './SearchView';
import { WishlistView } from './WishlistView';
import { CartDrawer } from './CartDrawer';
import { CheckoutFlow } from './CheckoutFlow';
import { OrderTrackingView } from './OrderTrackingView';
import { CustomerAccountView } from './CustomerAccountView';
import { ProductDetailModal } from './ProductDetailModal';
import { GoogleLoginDialog } from './GoogleLoginDialog';
import { OfflineIndicator, PWAInstallButton } from '../PWAControls';
import { ProductVisual } from '../ProductVisual';
import { StoreLogo } from '../StoreLogo';
import type { LocationSource, Product } from '../../types/commerce';

const LocationPinPicker = React.lazy(() => import('../maps/LocationPinPicker'));

export type CustomerTab =
  | 'home'
  | 'categories'
  | 'search'
  | 'wishlist'
  | 'orders'
  | 'account'
  | 'checkout';

const VALID_CUSTOMER_TABS: ReadonlySet<CustomerTab> = new Set([
  'home',
  'categories',
  'search',
  'wishlist',
  'orders',
  'account',
  'checkout',
]);

function parseCustomerUrlState(defaultCatId: string): {
  tab: CustomerTab;
  catId: string;
  q: string;
  orderId: string | null;
  productId: string | null;
} {
  if (typeof window === 'undefined') {
    return { tab: 'home', catId: defaultCatId, q: '', orderId: null, productId: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get('tab') as CustomerTab | null;
  const tab = rawTab && VALID_CUSTOMER_TABS.has(rawTab) ? rawTab : 'home';
  const catId = params.get('cat') || defaultCatId;
  const q = params.get('q') || '';
  const orderId = params.get('order') || null;
  const productId = params.get('product') || null;
  return { tab, catId, q, orderId, productId };
}

interface CustomerShellProps {
  onOpenAdmin?: () => void;
  onOpenRider?: () => void;
}

export const CustomerShell: React.FC<CustomerShellProps> = ({
  onOpenAdmin,
  onOpenRider,
}) => {
  const {
    user,
    savedAddresses,
    products,
    storeSettings,
    deliveryZones,
    selectedPincode,
    selectedLocation,
    selectedAddressId,
    setSelectedLocation,
    setSelectedPincode,
    setSelectedAddressId,
    applyDeliverySelection,
    cartSummary,
    categories,
    wishlistIds,
    appearanceMode,
    toastMessage,
    showToast,
  } = useStore();

  const defaultCatId = categories[0]?.id || 'cat-fruits-veg';
  const [initialUrlState] = useState(() => parseCustomerUrlState(defaultCatId));
  const [tab, setTabState] = useState<CustomerTab>(initialUrlState.tab);
  const [selectedCategoryId, setSelectedCategoryIdState] = useState<string>(initialUrlState.catId);
  const [searchQuery, setSearchQuery] = useState(initialUrlState.q);
  const [cartOpen, setCartOpen] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [inspectedProduct, setInspectedProduct] = useState<Product | null>(null);
  const [trackedOrderId, setTrackedOrderId] = useState<string | null>(initialUrlState.orderId);
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [isStickyBarStuck, setIsStickyBarStuck] = useState(false);

  useEffect(() => {
    if (initialUrlState.productId && !inspectedProduct && products.length > 0) {
      const found = products.find((p) => p.id === initialUrlState.productId);
      if (found) setInspectedProduct(found);
    }
  }, [initialUrlState.productId, inspectedProduct, products]);

  const tabRef = useRef<CustomerTab>(tab);
  tabRef.current = tab;

  const pushCustomerHistory = useCallback(
    (
      nextTab: CustomerTab,
      opts?: { catId?: string; q?: string; orderId?: string | null; productId?: string | null; replace?: boolean }
    ) => {
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams();
      if (nextTab !== 'home') params.set('tab', nextTab);
      if (nextTab === 'categories' && opts?.catId) params.set('cat', opts.catId);
      if (nextTab === 'search' && opts?.q?.trim()) params.set('q', opts.q.trim());
      if (nextTab === 'orders' && opts?.orderId) params.set('order', opts.orderId);
      if (opts?.productId) params.set('product', opts.productId);
      const qs = params.toString();
      const targetUrl = qs ? `/?${qs}` : '/';
      if (window.location.pathname + window.location.search !== targetUrl) {
        if (opts?.replace) {
          window.history.replaceState({ tab: nextTab, ...opts }, '', targetUrl);
        } else {
          window.history.pushState({ tab: nextTab, ...opts }, '', targetUrl);
        }
      }
    },
    []
  );

  const setTab = useCallback(
    (nextTab: CustomerTab) => {
      const prev = tabRef.current;
      setTabState(nextTab);
      if (nextTab !== prev) {
        pushCustomerHistory(nextTab, {
          catId: selectedCategoryId,
          q: nextTab === 'search' ? searchQuery : '',
          orderId: nextTab === 'orders' ? trackedOrderId : null,
        });
      }
    },
    [pushCustomerHistory, selectedCategoryId, searchQuery, trackedOrderId]
  );

  const setSelectedCategoryId = useCallback(
    (catId: string) => {
      setSelectedCategoryIdState(catId);
      if (tabRef.current === 'categories') {
        pushCustomerHistory('categories', { catId });
      }
    },
    [pushCustomerHistory]
  );

  useEffect(() => {
    const onPop = () => {
      const parsed = parseCustomerUrlState(defaultCatId);
      setTabState(parsed.tab);
      setSelectedCategoryIdState(parsed.catId);
      setSearchQuery(parsed.q);
      setTrackedOrderId(parsed.orderId);
      if (parsed.productId) {
        setInspectedProduct(products.find((p) => p.id === parsed.productId) || null);
      } else {
        setInspectedProduct(null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [defaultCatId, products]);

  useEffect(() => {
    document.documentElement.dataset.theme = appearanceMode;
    const metaScheme = document.querySelector('meta[name="color-scheme"]');
    if (metaScheme) {
      metaScheme.setAttribute('content', appearanceMode === 'dark' ? 'dark' : 'light');
    }
    return () => {
      document.documentElement.dataset.theme = 'light';
      const restoreMeta = document.querySelector('meta[name="color-scheme"]');
      if (restoreMeta) restoreMeta.setAttribute('content', 'light dark');
    };
  }, [appearanceMode]);

  const stickySentinelRef = useRef<HTMLDivElement>(null);

  // IntersectionObserver fallback for CSS scroll-state(stuck: top) (modern-web-guidance: state-aware-sticky-headers)
  useEffect(() => {
    const sentinel = stickySentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsStickyBarStuck(!entry.isIntersecting),
      { threshold: [1] }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [tab]);

  const isLoggedIn = Boolean(user);
  const storeCoords = getStoreCoords(storeSettings);
  const pinnedDistanceKm = selectedLocation
    ? getAddressDistanceKm(
        { lat: selectedLocation.lat, lng: selectedLocation.lng, distanceKm: selectedLocation.distanceKm },
        storeSettings
      )
    : null;
  const activePinCode = (selectedLocation?.pincode || selectedPincode || '').trim();
  const matchedActiveZone = resolveActiveDeliveryZone(deliveryZones, activePinCode);
  const isUnserviceableSelectedPin = Boolean(
    /^[1-9][0-9]{5}$/.test(activePinCode) && !matchedActiveZone
  );
  const isSelectedPinOutsideRadius = Boolean(
    pinnedDistanceKm !== null &&
      storeSettings.deliveryRadiusKm > 0 &&
      pinnedDistanceKm > storeSettings.deliveryRadiusKm
  );
  const isSelectedPinFarAway = isFarFromStore(pinnedDistanceKm, storeSettings.deliveryRadiusKm);
  const matchedSavedAddr =
    (selectedAddressId ? savedAddresses.find((a) => a.id === selectedAddressId) : undefined) ||
    (selectedLocation
      ? savedAddresses.find(
          (a) =>
            a.lat !== undefined &&
            a.lng !== undefined &&
            Math.abs(a.lat - selectedLocation.lat) < 0.0002 &&
            Math.abs(a.lng - selectedLocation.lng) < 0.0002
        )
      : undefined);
  const deliveryLocationLabel = selectedLocation
    ? (selectedLocation.label || matchedSavedAddr?.label || 'PINNED').toUpperCase()
    : matchedSavedAddr?.label?.toUpperCase() || 'DELIVER TO';
  const deliveryLocationSummary = selectedLocation
    ? [
        selectedLocation.area ||
          selectedLocation.street ||
          matchedSavedAddr?.area ||
          `${selectedLocation.lat.toFixed(4)}, ${selectedLocation.lng.toFixed(4)}`,
        pinnedDistanceKm !== null ? `~${formatDistanceLabel(pinnedDistanceKm)}` : '',
        isUnserviceableSelectedPin ? `PIN ${activePinCode} outside zone` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : matchedSavedAddr
      ? `${matchedSavedAddr.area} (${matchedSavedAddr.pincode})`
      : isUnserviceableSelectedPin
        ? `PIN ${activePinCode} (outside delivery zone)`
        : 'Tap to pin your exact location on map';

  const handleOpenCategory = (catId: string) => {
    setSelectedCategoryIdState(catId);
    setTabState('categories');
    pushCustomerHistory('categories', { catId });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleTrackOrder = (orderId: string) => {
    setTrackedOrderId(orderId);
    setTabState('orders');
    pushCustomerHistory('orders', { orderId });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleProceedToCheckout = () => {
    setCartOpen(false);
    setTab('checkout');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleVoiceSearchTrigger = () => {
    setTab('search');
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;

    if (!SpeechRec) {
      showToast('Voice search unavailable in this browser — type any item or Marathi name!');
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = 'en-IN';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (event: { results?: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
        const spoken = event.results?.[0]?.[0]?.transcript?.trim();
        if (spoken) {
          setSearchQuery(spoken);
          showToast(`Searching "${spoken}"`);
        }
      };
      rec.onerror = () => {
        showToast('Could not hear clearly — try typing in the search bar.');
      };
      rec.start();
    } catch {
      showToast('Type your grocery item in the search bar.');
    }
  };

  const cartPreviewThumbs = cartSummary.items.slice(0, 3);
  const showFloatingCart = cartSummary.itemCount > 0 && tab !== 'checkout' && !cartOpen;

  return (
    <div className="blinkit-canvas min-h-dvh flex flex-col" data-theme={appearanceMode}>
      {/* Sunlit Blinkit Top Delivery & Identity Strip (scrolls cleanly so sticky chrome stays compact) */}
      {tab !== 'checkout' && tab !== 'search' && (
        <div className="blinkit-header-gradient border-b border-amber-300/40">
          <div className="max-w-7xl mx-auto px-3.5 sm:px-6 pt-2.5 pb-2 flex items-center justify-between gap-3">
            {/* Left: Delivery Minutes + Peth Selector */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTab('home')}
                  className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-neutral-900 cursor-pointer"
                >
                  <StoreLogo size="xs" decorative />
                  <span>{storeSettings.storeName}</span>
                </button>
              </div>

              <button
                type="button"
                aria-expanded={showLocationPicker}
                onClick={() => setShowLocationPicker((v) => !v)}
                className="group text-left mt-0.5 block w-full max-w-md cursor-pointer"
              >
                <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-lg sm:text-xl font-extrabold text-neutral-950 leading-none tracking-tight">
                    Same-Day Delivery
                  </span>
                  <span className="text-[11px] font-extrabold text-[#0C831F]">
                    Order 3h+ prior · 7-day slots
                  </span>
                </span>
                <span className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-neutral-900 max-w-full">
                  <MapPin
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isUnserviceableSelectedPin || isSelectedPinFarAway
                        ? 'text-red-700'
                        : isSelectedPinOutsideRadius
                          ? 'text-amber-700'
                          : 'text-[#0C831F]'
                    }`}
                  />
                  <span className="font-extrabold">{deliveryLocationLabel}</span>
                  <span
                    className={`truncate ${
                      isUnserviceableSelectedPin || isSelectedPinFarAway
                        ? 'text-red-800 font-semibold'
                        : 'text-neutral-700'
                    }`}
                  >
                    - {deliveryLocationSummary}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-neutral-800 shrink-0 transition-transform duration-200 ${
                      showLocationPicker ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </button>
            </div>

            {/* Right: Wishlist Chip & Account Avatar */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setTab('wishlist')}
                aria-label={`Open wishlist (${wishlistIds.length} items)`}
                className="relative w-9 h-9 rounded-full bg-white/95 border border-black/[0.08] flex items-center justify-center text-neutral-800 hover:text-[#0C831F] shadow-xs cursor-pointer"
              >
                <Bookmark className="w-4 h-4" />
                {wishlistIds.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#0C831F] text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                    {wishlistIds.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => (isLoggedIn ? setTab('account') : setLoginOpen(true))}
                aria-label={isLoggedIn ? 'Open your account' : 'Log in or sign up'}
                className="hidden md:flex relative w-9 h-9 rounded-full bg-white/95 border border-black/[0.08] items-center justify-center text-neutral-900 shadow-xs hover:border-[#0C831F] cursor-pointer"
              >
                <User className="w-4 h-4" />
                {isLoggedIn && (
                  <span
                    aria-hidden="true"
                    className="w-2.5 h-2.5 rounded-full bg-[#0C831F] ring-2 ring-white absolute -bottom-0.5 -right-0.5"
                  />
                )}
              </button>
            </div>
          </div>

          {/* Expandable Map Pin Location Picker */}
          {showLocationPicker && (
            <div className="max-w-7xl mx-auto px-3.5 sm:px-6 pb-3.5 pt-2.5 border-t border-black/[0.07] space-y-2.5 animate-popover-in">
              <React.Suspense
                fallback={
                  <div className="rounded-2xl border border-black/[0.08] bg-white/90 p-5 flex items-center justify-center gap-2 text-xs font-semibold text-neutral-600 h-48">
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
                  heightClassName="h-48 sm:h-56"
                  title="Drop Your Delivery Pin"
                  subtitle="Search your Kolhapur area, tap Use My Location, or slide the green pin onto your gate."
                  gpsButtonLabel="Use My Location"
                  ariaLabel="Choose your delivery location pin on map"
                  onClear={() => {
                    applyDeliverySelection({
                      location: null,
                      addressId: null,
                    });
                  }}
                  onChange={(coords, source: LocationSource) => {
                    const est = getAddressDistanceKm(
                      { lat: coords.lat, lng: coords.lng },
                      storeSettings
                    );
                    // Fresh pin always clears old street/area/pincode/addressId so locations never mix!
                    setSelectedAddressId(null);
                    setSelectedLocation({
                      lat: coords.lat,
                      lng: coords.lng,
                      distanceKm: est ?? undefined,
                      locationSource: source,
                      label: 'PINNED',
                    });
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

              {(isUnserviceableSelectedPin || isSelectedPinOutsideRadius || isSelectedPinFarAway) && (
                <div
                  role="alert"
                  className={`rounded-xl border px-3 py-2 text-[11px] font-bold leading-snug ${
                    isUnserviceableSelectedPin || isSelectedPinFarAway
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  {isSelectedPinFarAway
                    ? `This pin looks very far from Kolhapur (~${formatDistanceLabel(pinnedDistanceKm)}). Search your area above or drag the pin back.`
                    : isUnserviceableSelectedPin
                      ? `We don't deliver to PIN ${activePinCode} yet. Active Kolhapur PINs: ${deliveryZones.filter((z) => z.active).map((z) => z.pincode).join(', ')}.`
                      : `Heads up: This pin is ~${formatDistanceLabel(pinnedDistanceKm)} away, beyond our ${storeSettings.deliveryRadiusKm} km radius.`}
                </div>
              )}

              {savedAddresses.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-extrabold text-neutral-800">Saved Addresses</p>
                  <div className="flex flex-wrap gap-2">
                    {savedAddresses.map((addr) => {
                      const isActive = matchedSavedAddr?.id === addr.id;
                      return (
                        <button
                          key={addr.id}
                          type="button"
                          onClick={() => {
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
                            setShowLocationPicker(false);
                            showToast(`Delivering to ${addr.label || 'Home'} — ${addr.area}`);
                          }}
                          className={`rounded-full px-3 py-1.5 text-xs font-bold border cursor-pointer ${
                            isActive
                              ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                              : 'bg-white border-black/[0.1] text-neutral-800 hover:border-[#0C831F]'
                          }`}
                        >
                          {addr.label || 'Home'} · {addr.area}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowLocationPicker(false);
                    if (isSelectedPinFarAway || isUnserviceableSelectedPin) {
                      showToast(
                        `Location saved — please double-check PIN (${activePinCode}) before ordering.`
                      );
                    } else if (selectedLocation) {
                      showToast(
                        `Location pinned: ${selectedLocation.area || selectedLocation.street || 'Exact map pin'}`
                      );
                    }
                  }}
                  className="rounded-full bg-[#0C831F] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-[#0A6B19] cursor-pointer"
                >
                  Confirm Location
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Sentinel for scroll-state sticky bar */}
      <div ref={stickySentinelRef} className="h-px w-full pointer-events-none" aria-hidden="true" />

      {/* Compact Sticky Single-Row Search & Navigation Bar (hidden on mobile for Search, Orders & Account to avoid double bars) */}
      {tab !== 'checkout' && (
        <header
          className={`blinkit-sticky-wrap ${isStickyBarStuck ? 'is-stuck' : ''} ${
            tab === 'search' || tab === 'orders' || tab === 'account' ? 'hidden md:block' : ''
          }`}
        >
          <div className="blinkit-sticky-bar bg-white border-b border-[#EAECEF]">
            <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-2 flex items-center justify-between gap-2 sm:gap-3">
              {/* Blinkit Rounded Search Input with Mic */}
              <div className="relative flex-1 min-w-0 max-w-xl flex items-center">
                <Search className="w-4 h-4 text-neutral-500 absolute left-3.5 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onFocus={() => setTab('search')}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setTab('search');
                  }}
                  placeholder="Search atta, kanda, dahi..."
                  aria-label="Search groceries"
                  className="w-full h-[42px] rounded-xl border border-[#DCE1EA] bg-[#F8FAFC] pl-9 pr-10 text-xs sm:text-sm font-medium text-neutral-900 placeholder:text-neutral-500 focus:bg-white focus:border-[#0C831F] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleVoiceSearchTrigger}
                  aria-label="Voice search groceries"
                  className="absolute right-1 w-9 h-9 rounded-lg flex items-center justify-center text-neutral-600 hover:text-[#0C831F] hover:bg-neutral-100 cursor-pointer"
                >
                  <Mic className="w-4 h-4" />
                </button>
              </div>

              {/* Clean Desktop Navigation */}
              <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1 text-xs font-bold">
                {(
                  [
                    { id: 'home', label: 'Home' },
                    { id: 'categories', label: 'Aisles' },
                    { id: 'wishlist', label: 'Wishlist' },
                    { id: 'orders', label: 'Orders' },
                    { id: 'account', label: 'Account' },
                  ] as const
                ).map((item) => {
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setTab(item.id)}
                      className={`whitespace-nowrap rounded-full px-3 py-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#F0F9F1] text-[#0C831F]'
                          : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </nav>

              {/* Install App (Home on mobile + all screens on sm+ except Account) + Desktop Emerald Cart CTA */}
              <div className="flex items-center gap-2 shrink-0">
                {tab !== 'account' && (
                  <span className={tab === 'home' ? 'inline-flex' : 'hidden sm:inline-flex'}>
                    <PWAInstallButton compact mobileShort />
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setCartOpen(true)}
                  aria-label={`Open shopping cart with ${cartSummary.itemCount} items`}
                  className="hidden sm:inline-flex blinkit-btn-primary items-center gap-2 rounded-xl px-4 h-[40px] text-xs font-extrabold whitespace-nowrap cursor-pointer"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span className="tabular-nums">
                    {cartSummary.itemCount > 0
                      ? `${cartSummary.itemCount} · ${formatINR(cartSummary.grandTotal)}`
                      : 'My Cart'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main
        className={`flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 pt-3.5 ${
          tab === 'checkout'
            ? 'pb-12'
            : showFloatingCart
              ? 'pb-10 md:pb-12'
              : 'pb-8 md:pb-12'
        }`}
      >
        <div key={tab} className="animate-fade-up">
          {tab === 'home' && (
            <HomeView
              onSelectCategory={handleOpenCategory}
              onInspectProduct={setInspectedProduct}
              onOpenSearch={() => setTab('search')}
            />
          )}
          {tab === 'categories' && (
            <CategoryView
              selectedCategoryId={selectedCategoryId}
              onSelectCategory={setSelectedCategoryId}
              onInspectProduct={setInspectedProduct}
              onOpenSearch={() => setTab('search')}
            />
          )}
          {tab === 'search' && (
            <SearchView
              query={searchQuery}
              onChangeQuery={setSearchQuery}
              onInspectProduct={setInspectedProduct}
              onSelectCategory={handleOpenCategory}
              onOpenWishlist={() => setTab('wishlist')}
              onBack={() => setTab('home')}
            />
          )}
          {tab === 'wishlist' && (
            <WishlistView
              onBack={() => setTab('home')}
              onOpenSearch={() => setTab('search')}
              onInspectProduct={setInspectedProduct}
              onBrowseCatalog={() => setTab('categories')}
            />
          )}
          {tab === 'checkout' && (
            <CheckoutFlow
              onBackToStore={() => setTab('home')}
              onTrackOrder={handleTrackOrder}
              onInspectProduct={setInspectedProduct}
              onOpenSearch={() => setTab('search')}
              onOpenLogin={() => setLoginOpen(true)}
            />
          )}
          {tab === 'orders' && (
            <OrderTrackingView
              selectedOrderId={trackedOrderId}
              onSelectOrder={setTrackedOrderId}
              onContinueShopping={() => setTab('home')}
            />
          )}
          {tab === 'account' && (
            <CustomerAccountView
              onTrackOrder={handleTrackOrder}
              onOpenWishlist={() => setTab('wishlist')}
              onOpenLogin={() => setLoginOpen(true)}
            />
          )}
        </div>
      </main>

      {/* Quiet Kolhapur Brand Footer (Brand Watermark + Contact Details on Mobile & Desktop) */}
      {tab !== 'checkout' && (
        <footer
          className={`border-t border-[#EAECEF] bg-white ${
            showFloatingCart ? 'pb-36 md:pb-8' : 'pb-20 md:pb-6'
          }`}
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 space-y-3.5">
            <div className="select-none">
              <p className="text-xl sm:text-3xl font-extrabold text-neutral-400 tracking-tight leading-tight">
                Kolhapur&apos;s trusted same-day kirana{' '}
                <span aria-hidden="true" className="text-rose-400">
                  ♥
                </span>
              </p>
              <p className="mt-1 text-xs font-extrabold text-neutral-500">
                {storeSettings.storeName}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#F1F3F7] text-xs text-neutral-600">
              <div className="flex items-start sm:items-center gap-2.5">
                <StoreLogo size="sm" lazy decorative />
                <div className="space-y-1">
                  <p className="leading-snug">
                    <strong className="text-neutral-900">{storeSettings.storeName}</strong> ·{' '}
                    {storeSettings.address}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px]">
                    <a
                      href={`tel:${storeSettings.phone.replace(/\s+/g, '')}`}
                      className="inline-flex items-center gap-1 font-semibold text-neutral-800 hover:text-[#0C831F]"
                    >
                      <Phone className="w-3.5 h-3.5 text-[#0C831F]" aria-hidden="true" />
                      <span className="font-mono-num">{storeSettings.phone}</span>
                    </a>
                    {storeSettings.whatsapp && (
                      <a
                        href={`https://wa.me/${storeSettings.whatsapp.replace(/\D/g, '')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[#0C831F] hover:underline"
                      >
                        <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>WhatsApp</span>
                      </a>
                    )}
                    <span className="text-neutral-500">
                      Open {storeSettings.openTime} – {storeSettings.closeTime}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <a
                  href="/admin"
                  onClick={(e) => {
                    if (onOpenAdmin && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                      e.preventDefault();
                      onOpenAdmin();
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-[#DCE1EA] bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] font-semibold text-neutral-600 hover:border-[#0C831F]/40 hover:text-[#0C831F] transition-colors"
                >
                  <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Admin Login</span>
                </a>
                <a
                  href="/rider"
                  onClick={(e) => {
                    if (onOpenRider && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                      e.preventDefault();
                      onOpenRider();
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-[#DCE1EA] bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] font-semibold text-neutral-600 hover:border-[#0C831F]/40 hover:text-[#0C831F] transition-colors"
                >
                  <Bike className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>Rider Login</span>
                </a>
              </div>
            </div>
          </div>
        </footer>
      )}

      {/* Blinkit Floating Emerald "View cart" Pill with Product Thumbnails */}
      {showFloatingCart && (
        <div className="fixed bottom-[calc(4.05rem+env(safe-area-inset-bottom,0px))] md:bottom-5 left-0 right-0 z-30 px-4 pointer-events-none flex justify-center">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="pointer-events-auto blinkit-btn-primary animate-toast-in rounded-full pl-1.5 pr-3 py-1.5 flex items-center gap-2.5 shadow-2xl cursor-pointer"
          >
            <span className="flex items-center -space-x-2">
              {cartPreviewThumbs.map((item) => (
                <span
                  key={`${item.productId}-${item.variantId}`}
                  className="w-8 h-8 rounded-full border-2 border-white bg-white overflow-hidden shadow-xs"
                >
                  <ProductVisual
                    src={item.imageUrl}
                    alt=""
                    categoryId={item.categoryId}
                    compact
                    className="w-full h-full"
                  />
                </span>
              ))}
            </span>
            <span className="text-left leading-tight">
              <span className="block text-xs font-extrabold">View cart</span>
              <span className="block text-[10px] font-semibold text-emerald-100 tabular-nums">
                {cartSummary.itemCount} item{cartSummary.itemCount === 1 ? '' : 's'} ·{' '}
                {formatINR(cartSummary.grandTotal)}
              </span>
            </span>
            <span className="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center">
              <ChevronRight className="w-4 h-4" />
            </span>
          </button>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (hidden on focused Checkout/Payment screens like Blinkit) */}
      {tab !== 'checkout' && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-[#EAECEF] shadow-[0_-4px_16px_rgba(15,23,42,0.06)] safe-bottom-bar min-h-[calc(3.5rem+env(safe-area-inset-bottom,0px))] grid grid-cols-5 items-center"
        >
          {[
            { id: 'home', label: 'Home', Icon: Home },
            { id: 'categories', label: 'Categories', Icon: Grid2x2 },
            { id: 'search', label: 'Search', Icon: Search },
            { id: 'orders', label: 'Orders', Icon: Package },
            { id: 'account', label: 'Account', Icon: User },
          ].map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setTab(id as CustomerTab)}
                className={`flex flex-col items-center justify-center h-full cursor-pointer transition-colors ${
                  active ? 'text-[#0C831F] font-extrabold' : 'text-neutral-500 hover:text-neutral-900'
                }`}
              >
                <Icon
                  className={`w-5 h-5 ${active ? 'scale-105' : ''}`}
                  strokeWidth={active ? 2.4 : 1.75}
                />
                <span className="text-[10px] mt-0.5 leading-none">{label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Dialogs & Drawers */}
      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        onProceedToCheckout={handleProceedToCheckout}
      />
      <ProductDetailModal
        product={inspectedProduct}
        onClose={() => setInspectedProduct(null)}
        onInspectProduct={setInspectedProduct}
        onOpenSearch={() => {
          setInspectedProduct(null);
          setTab('search');
        }}
      />
      <GoogleLoginDialog
        open={loginOpen}
        onClose={() => setLoginOpen(false)}
      />
      <OfflineIndicator />

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-[4.5rem] right-4 z-50 rounded-full bg-neutral-950/92 text-white px-4 py-2.5 text-xs font-semibold shadow-2xl border border-white/10 max-w-xs animate-toast-in"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
};
