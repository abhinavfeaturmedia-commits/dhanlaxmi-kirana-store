import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Award,
  Bookmark,
  BookOpen,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  FileText,
  Gift,
  HelpCircle,
  LogIn,
  LogOut,
  MapPin,
  MessageCircle,
  Moon,
  Phone,
  Plus,
  RotateCcw,
  Share2,
  ShoppingBag,
  Sun,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { SEED_ORDERS } from '../../data/seedCatalog';
import {
  formatINR,
  getCustomerVisibleOrders,
  validateIndianPhone,
  validateIndianPincode,
} from '../../utils/pricing';
import {
  formatDistanceLabel,
  getAddressCoords,
  getAddressDistanceKm,
  getLocationSourceBadge,
  getStoreCoords,
  isFarFromStore,
  resolveActiveDeliveryZone,
} from '../../utils/location';
import type { LocationSource, SavedAddress } from '../../types/commerce';
import { PWAInstallButton } from '../PWAControls';
import { StoreLogo } from '../StoreLogo';
import { UpiQrMatrix } from '../UpiQrMatrix';
import { AppleSwitch } from '../ui/AppleSwitch';

const LocationPinPicker = React.lazy(() => import('../maps/LocationPinPicker'));

interface CustomerAccountViewProps {
  onTrackOrder: (orderId: string) => void;
  onOpenWishlist?: () => void;
  onOpenLogin?: () => void;
}

type AccountSection =
  | 'orders'
  | 'addresses'
  | 'recipes'
  | 'payments'
  | 'rewards'
  | 'preferences'
  | 'help';

const SECTION_TITLES: Record<AccountSection, string> = {
  orders: 'Your orders',
  addresses: 'Address book',
  recipes: 'Bookmarked recipes',
  payments: 'Payment settings',
  rewards: 'Your collected rewards',
  preferences: 'Pure Veg Mode',
  help: 'Help & Support',
};

const ResponsiveDetailPane: React.FC<{
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isMobile: boolean;
  open: boolean;
  titleId: string;
  title: string;
  sectionKey: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ dialogRef, isMobile, open, titleId, title, sectionKey, onClose, children }) => {
  if (!isMobile) {
    return (
      <div key={sectionKey} className="space-y-4 animate-fade-up">
        {children}
      </div>
    );
  }
  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="blinkit-dialog blinkit-dialog-sheet"
    >
      {open && (
        <div className="bg-[#F4F6FB] rounded-t-3xl max-h-[88dvh] flex flex-col overflow-hidden shadow-2xl border border-[#EAECEF]">
          <div className="bg-white px-4 py-3 border-b border-[#EAECEF] flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 text-sm font-extrabold text-neutral-900 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4 text-[#0C831F]" />
              <span id={titleId}>{title}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={`Close ${title}`}
              className="w-8 h-8 rounded-full bg-[#F4F6FB] flex items-center justify-center text-neutral-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="overflow-y-auto p-3.5 safe-sheet-bottom space-y-4">{children}</div>
        </div>
      )}
    </dialog>
  );
};

export const CustomerAccountView: React.FC<CustomerAccountViewProps> = ({
  onTrackOrder,
  onOpenWishlist,
  onOpenLogin,
}) => {
  const {
    user,
    signInWithGoogle,
    signOutUser,
    savedAddresses,
    saveAddress,
    deleteAddress,
    deliveryZones,
    selectedAddressId,
    applyDeliverySelection,
    orders,
    coupons,
    recipes,
    wishlistIds,
    bookmarkedRecipeIds,
    vegOnlyPreference,
    setVegOnlyPreference,
    appearanceMode,
    setAppearanceMode,
    totalLifetimeSavings,
    reorderFromOrder,
    addRecipeToCart,
    toggleBookmarkRecipe,
    storeSettings,
    showToast,
  } = useStore();

  const [activeSection, setActiveSection] = useState<AccountSection>('orders');
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const mobileDialogRef = useRef<HTMLDialogElement>(null);
  const mobileDialogTitleId = useId();
  const [showAddAddress, setShowAddAddress] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const sync = () => {
      setIsMobileViewport(mq.matches);
      if (!mq.matches) setMobileSheetOpen(false);
    };
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const dlg = mobileDialogRef.current;
    if (!dlg) return;
    const onNativeClose = () => setMobileSheetOpen(false);
    dlg.addEventListener('close', onNativeClose);
    if (isMobileViewport && mobileSheetOpen) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
    return () => dlg.removeEventListener('close', onNativeClose);
  }, [isMobileViewport, mobileSheetOpen]);

  const openSection = (section: AccountSection) => {
    setActiveSection(section);
    if (isMobileViewport) {
      setMobileSheetOpen(true);
    }
  };
  const [addrError, setAddrError] = useState<string | null>(null);
  const manualAddrFieldsRef = useRef<{ street: boolean; area: boolean; pincode: boolean }>({
    street: false,
    area: false,
    pincode: false,
  });
  const storeCoords = useMemo(() => getStoreCoords(storeSettings), [storeSettings]);
  const [newAddr, setNewAddr] = useState<{
    id?: string;
    label: string;
    fullName: string;
    phone: string;
    houseFlat: string;
    street: string;
    area: string;
    city: string;
    pincode: string;
    landmark: string;
    isDefault?: boolean;
    lat?: number;
    lng?: number;
    distanceKm?: number;
    locationSource?: LocationSource;
  }>({
    label: 'Home',
    fullName: user?.displayName || '',
    phone: '',
    houseFlat: '',
    street: '',
    area: '',
    city: 'Kolhapur',
    pincode: '',
    landmark: '',
    isDefault: false,
  });

  const resetNewAddr = () => {
    manualAddrFieldsRef.current = { street: false, area: false, pincode: false };
    setNewAddr({
      label: 'Home',
      fullName: user?.displayName || '',
      phone: '',
      houseFlat: '',
      street: '',
      area: '',
      city: 'Kolhapur',
      pincode: '',
      landmark: '',
      isDefault: false,
    });
  };

  const handleEditAddress = (addr: SavedAddress) => {
    setAddrError(null);
    manualAddrFieldsRef.current = {
      street: Boolean(addr.street.trim()),
      area: Boolean(addr.area.trim()),
      pincode: Boolean(addr.pincode.trim()),
    };
    setNewAddr({
      id: addr.id,
      label: addr.label || 'Home',
      fullName: addr.fullName,
      phone: addr.phone,
      houseFlat: addr.houseFlat,
      street: addr.street,
      area: addr.area,
      city: addr.city,
      pincode: addr.pincode,
      landmark: addr.landmark || '',
      isDefault: Boolean(addr.isDefault),
      ...(addr.lat !== undefined ? { lat: addr.lat } : {}),
      ...(addr.lng !== undefined ? { lng: addr.lng } : {}),
      ...(addr.distanceKm !== undefined ? { distanceKm: addr.distanceKm } : {}),
      ...(addr.locationSource ? { locationSource: addr.locationSource } : {}),
    });
    setShowAddAddress(true);
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddrError(null);
    if (!validateIndianPhone(newAddr.phone)) {
      setAddrError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (!validateIndianPincode(newAddr.pincode)) {
      setAddrError('Enter a valid 6-digit PIN code.');
      return;
    }
    await saveAddress(newAddr);
    setShowAddAddress(false);
    resetNewAddr();
  };

  const newAddrZone = resolveActiveDeliveryZone(deliveryZones, newAddr.pincode);
  const newAddrDistanceKm = getAddressDistanceKm(newAddr, storeSettings);
  const isNewAddrFar = isFarFromStore(newAddrDistanceKm, storeSettings.deliveryRadiusKm);
  const isNewAddrOutsideRadius = Boolean(
    newAddrDistanceKm !== null &&
      storeSettings.deliveryRadiusKm > 0 &&
      newAddrDistanceKm > storeSettings.deliveryRadiusKm
  );

  const handleShareApp = async () => {
    const shareText = `Order fresh groceries with same-day delivery (3+ hrs prior) or 7-day scheduling from ${storeSettings.storeName}, Shivaji Peth, Kolhapur!`;
    try {
      if (navigator.share) {
        await navigator.share({ title: storeSettings.storeName, text: shareText, url: window.location.origin });
      } else {
        await navigator.clipboard?.writeText(`${shareText} ${window.location.origin}`);
        showToast('Store link copied — share with friends in Kolhapur!');
      }
    } catch {
      // Cancelled
    }
  };

  const activeCoupons = coupons.filter(
    (c) => c.active && (!c.expiresAt || new Date(c.expiresAt).getTime() > Date.now())
  );
  const bookmarkedRecipesList = useMemo(
    () => recipes.filter((r) => bookmarkedRecipeIds.includes(r.id)),
    [recipes, bookmarkedRecipeIds]
  );

  const customerOrders = useMemo(
    () => getCustomerVisibleOrders(orders, SEED_ORDERS, user?.uid, null),
    [orders, user?.uid]
  );

  const primaryEmail = user?.email || 'Sign in with Google to sync orders';
  const greetingName = user?.displayName?.trim()
    ? `Hi, ${user.displayName.trim().split(' ')[0]}`
    : 'Your account';

  const isSignedIn = Boolean(user);

  return (
    <div className="max-w-5xl mx-auto pb-8 space-y-4">
      {/* Warm Yellow Header Wash + Friendly Greeting + 2 Quick-Action Tiles */}
      <section className="rounded-3xl overflow-hidden border border-[#EAECEF] bg-white shadow-xs">
        <div className="blinkit-header-gradient px-5 pt-6 pb-5 text-center relative">
          <div className="absolute top-3.5 right-3.5">
            <PWAInstallButton compact />
          </div>
          <div className="w-16 h-16 mx-auto rounded-full bg-white border-2 border-white shadow-sm flex items-center justify-center text-neutral-700">
            <UserIcon className="w-8 h-8" aria-hidden="true" />
          </div>
          <h1 className="mt-2.5 text-lg font-extrabold text-neutral-950">{greetingName}</h1>
          <p className="text-xs font-medium text-neutral-700 mt-0.5 truncate max-w-xs mx-auto">
            {primaryEmail}
          </p>
          {totalLifetimeSavings > 0 && (
            <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] border border-[#2563EB]/20 px-3 py-1 text-[11px] font-extrabold text-[#2563EB]">
              <Award className="w-3.5 h-3.5" />
              Saved {formatINR(totalLifetimeSavings)} with {storeSettings.storeName}
            </span>
          )}
        </div>

        {/* 2-Tile Quick-Action Bento Strip */}
        <div className="grid grid-cols-2 gap-2.5 p-3.5 bg-[#F4F6FB]">
          <button
            type="button"
            onClick={() => openSection('orders')}
            className={`rounded-2xl border p-3 text-center transition-colors cursor-pointer ${
              activeSection === 'orders'
                ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                : 'bg-white border-[#EAECEF] text-neutral-800 hover:border-[#0C831F]/40'
            }`}
          >
            <ShoppingBag className="w-5 h-5 mx-auto mb-1 text-[#0C831F]" />
            <span className="block text-xs font-extrabold">Your orders</span>
            <span className="block text-[10px] text-neutral-500 mt-0.5">
              {customerOrders.length} orders
            </span>
          </button>

          <button
            type="button"
            onClick={() => openSection('help')}
            className={`rounded-2xl border p-3 text-center transition-colors cursor-pointer ${
              activeSection === 'help'
                ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                : 'bg-white border-[#EAECEF] text-neutral-800 hover:border-[#0C831F]/40'
            }`}
          >
            <HelpCircle className="w-5 h-5 mx-auto mb-1 text-[#0C831F]" />
            <span className="block text-xs font-extrabold">Need help?</span>
            <span className="block text-[10px] text-neutral-500 mt-0.5">Call / WhatsApp</span>
          </button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-4 items-start">
        {/* Left Column: Blinkit Screen 4 Stacked Preference & Menu Groups */}
        <div className="space-y-3">
          {/* Clear Appearance Segmented Switch + Direct Inline Pure Veg Mode Switch */}
          <div className="space-y-2.5">
            <div className="bg-white rounded-2xl border border-[#EAECEF] px-4 py-3 flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2.5 text-xs font-bold text-neutral-900">
                {appearanceMode === 'light' ? (
                  <Sun className="w-4 h-4 text-amber-500" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4 text-indigo-400" aria-hidden="true" />
                )}
                Appearance
              </span>
              <div
                role="group"
                aria-label="Theme appearance"
                className="apple-segmented inline-flex items-center gap-0.5"
              >
                <button
                  type="button"
                  aria-pressed={appearanceMode === 'light'}
                  data-active={appearanceMode === 'light'}
                  onClick={() => setAppearanceMode('light')}
                  className="apple-segmented-item inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-neutral-600 cursor-pointer min-h-[28px]"
                >
                  <Sun className="w-3 h-3" aria-hidden="true" />
                  Light
                </button>
                <button
                  type="button"
                  aria-pressed={appearanceMode === 'dark'}
                  data-active={appearanceMode === 'dark'}
                  onClick={() => setAppearanceMode('dark')}
                  className="apple-segmented-item inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-neutral-600 cursor-pointer min-h-[28px]"
                >
                  <Moon className="w-3 h-3" aria-hidden="true" />
                  Dark
                </button>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-[#EAECEF] px-4 py-3">
              <AppleSwitch
                checked={vegOnlyPreference}
                onChange={(val) => {
                  setVegOnlyPreference(val);
                  showToast(val ? 'Pure Veg Mode enabled' : 'Showing all groceries');
                }}
                label="Pure Veg Mode"
                description="Hide non-veg items across Home, Search & Recipes"
                accent="green"
                size="sm"
                labelPosition="left"
              />
            </div>
          </div>

          {/* Group 1: Your Information */}
          <div className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
            <p className="px-4 pt-3 pb-1 text-xs font-extrabold text-neutral-950">Your information</p>
            <div className="divide-y divide-[#F1F3F7]">
              <button
                type="button"
                onClick={() => openSection('addresses')}
                className={`w-full px-4 py-3 flex items-center justify-between text-left text-xs cursor-pointer ${
                  activeSection === 'addresses' ? 'bg-[#F0F9F1] font-extrabold text-[#0C831F]' : 'font-semibold text-neutral-800 hover:bg-neutral-50'
                }`}
              >
                <span className="inline-flex items-center gap-3">
                  <BookOpen className="w-4 h-4 text-neutral-500" />
                  Address book ({savedAddresses.length})
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" />
              </button>

              <button
                type="button"
                onClick={() => openSection('recipes')}
                className={`w-full px-4 py-3 flex items-center justify-between text-left text-xs cursor-pointer ${
                  activeSection === 'recipes' ? 'bg-[#F0F9F1] font-extrabold text-[#0C831F]' : 'font-semibold text-neutral-800 hover:bg-neutral-50'
                }`}
              >
                <span className="inline-flex items-center gap-3">
                  <ChefHat className="w-4 h-4 text-neutral-500" />
                  Bookmarked recipes ({bookmarkedRecipeIds.length})
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" />
              </button>

              <button
                type="button"
                onClick={() => onOpenWishlist?.()}
                className="w-full px-4 py-3 flex items-center justify-between text-left text-xs font-semibold text-neutral-800 hover:bg-neutral-50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-3">
                  <Bookmark className="w-4 h-4 text-neutral-500" aria-hidden="true" />
                  Your wishlist ({wishlistIds.length})
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Group 2: Payment and Coupons */}
          <div className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
            <p className="px-4 pt-3 pb-1 text-xs font-extrabold text-neutral-950">Payment and coupons</p>
            <div className="divide-y divide-[#F1F3F7]">
              <button
                type="button"
                onClick={() => openSection('payments')}
                className={`w-full px-4 py-3 flex items-center justify-between text-left text-xs cursor-pointer ${
                  activeSection === 'payments' ? 'bg-[#F0F9F1] font-extrabold text-[#0C831F]' : 'font-semibold text-neutral-800 hover:bg-neutral-50'
                }`}
              >
                <span className="inline-flex items-center gap-3">
                  <CreditCard className="w-4 h-4 text-neutral-500" />
                  Payment settings
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" />
              </button>

              <button
                type="button"
                onClick={() => openSection('rewards')}
                className={`w-full px-4 py-3 flex items-center justify-between text-left text-xs cursor-pointer ${
                  activeSection === 'rewards' ? 'bg-[#F0F9F1] font-extrabold text-[#0C831F]' : 'font-semibold text-neutral-800 hover:bg-neutral-50'
                }`}
              >
                <span className="inline-flex items-center gap-3">
                  <Gift className="w-4 h-4 text-neutral-500" />
                  Your collected rewards ({activeCoupons.length})
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" />
              </button>
            </div>
          </div>

          {/* Group 3: Store Information & Sharing */}
          <div className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
            <p className="px-4 pt-3 pb-1 text-xs font-extrabold text-neutral-950">Store information</p>
            <div className="divide-y divide-[#F1F3F7]">
              <div className="px-4 py-3 flex items-center justify-between gap-2 text-xs text-neutral-700">
                <span className="inline-flex items-center gap-3 font-semibold shrink-0">
                  <FileText className="w-4 h-4 text-neutral-500" aria-hidden="true" />
                  Store GSTIN
                </span>
                <span className="font-mono-num text-[11px] text-neutral-500 truncate">
                  {storeSettings.gstNumber}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleShareApp()}
                className="w-full px-4 py-3 flex items-center justify-between text-left text-xs font-semibold text-neutral-800 hover:bg-neutral-50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-3">
                  <Share2 className="w-4 h-4 text-neutral-500" aria-hidden="true" />
                  Share the app
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Auth Button Card (Separated Clearly Below Store Info) */}
          {isSignedIn ? (
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="w-full bg-red-50/70 rounded-2xl border border-red-200 px-4 py-3 flex items-center justify-center gap-2 text-xs font-extrabold text-red-700 hover:bg-red-100/70 cursor-pointer min-h-[44px]"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (onOpenLogin) onOpenLogin();
                else void signInWithGoogle();
              }}
              className="blinkit-btn-primary w-full rounded-2xl px-4 py-3 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer min-h-[44px]"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              Continue with Google
            </button>
          )}

          <p className="text-center text-[11px] font-bold text-neutral-400 pt-1">
            {storeSettings.storeName} · Kolhapur v2.0
          </p>
        </div>

        {/* Right Column (Inline on Desktop, Native <dialog> Sheet on Mobile) */}
        <ResponsiveDetailPane
          dialogRef={mobileDialogRef}
          isMobile={isMobileViewport}
          open={mobileSheetOpen}
          titleId={mobileDialogTitleId}
          title={SECTION_TITLES[activeSection]}
          sectionKey={activeSection}
          onClose={() => setMobileSheetOpen(false)}
        >
          {/* ORDERS */}
          {activeSection === 'orders' && (
            <section className="bg-white rounded-3xl border border-[#EAECEF] p-5 space-y-4">
              <div>
                <h2 className="text-base font-extrabold text-neutral-950">Your orders</h2>
                <p className="text-xs text-neutral-500">
                  1-tap reorder or watch live delivery progress in Kolhapur
                </p>
              </div>

              {customerOrders.length === 0 ? (
                <p className="text-xs text-neutral-500 py-8 text-center">
                  No orders placed yet on this account. Add your daily groceries to place your first order!
                </p>
              ) : (
                <div className="space-y-2.5">
                  {customerOrders.slice(0, 8).map((order) => (
                    <div
                      key={order.id}
                      className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-extrabold text-neutral-950 font-mono-num">
                            #{order.orderNumber}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                              order.status === 'Delivered'
                                ? 'bg-[#F0F9F1] text-[#0C831F]'
                                : order.status === 'Cancelled'
                                  ? 'bg-red-50 text-red-600'
                                  : 'bg-[#EFF6FF] text-[#2563EB]'
                            }`}
                          >
                            {order.status}
                          </span>
                        </div>
                        <p className="text-xs text-neutral-500 mt-1 line-clamp-1">
                          {order.itemsSnapshot.map((i) => `${i.productName} (${i.quantity})`).join(', ')}
                        </p>
                        <p className="text-xs font-extrabold text-neutral-900 mt-1 tabular-nums">
                          {formatINR(order.grandTotal)} · {order.paymentMethod.replace('_', ' ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => reorderFromOrder(order)}
                          className="blinkit-add-btn rounded-xl px-3 py-1.5 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reorder
                        </button>
                        <button
                          type="button"
                          onClick={() => onTrackOrder(order.id)}
                          className="blinkit-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-extrabold cursor-pointer"
                        >
                          Track
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* CONTENT PREFERENCES (Veg Only & Dietary Preferences) */}
          {activeSection === 'preferences' && (
            <section className="bg-white rounded-3xl border border-[#EAECEF] p-5 space-y-4">
              <div>
                <h2 className="text-base font-extrabold text-neutral-950">Content preferences</h2>
                <p className="text-xs text-neutral-500">
                  Personalize how groceries and cooking ideas appear across your store
                </p>
              </div>
              <div className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-4">
                <AppleSwitch
                  checked={vegOnlyPreference}
                  onChange={(val) => {
                    setVegOnlyPreference(val);
                    showToast(val ? 'Pure Veg mode enabled' : 'Showing all groceries');
                  }}
                  label="Pure Vegetarian Mode"
                  description="Hide non-vegetarian products across Home, Search, and Recipes"
                  accent="green"
                  labelPosition="left"
                />
              </div>
            </section>
          )}

          {/* BOOKMARKED RECIPES */}
          {activeSection === 'recipes' && (
            <section className="bg-white rounded-3xl border border-[#EAECEF] p-5 space-y-4">
              <div>
                <h2 className="text-base font-extrabold text-neutral-950">Bookmarked recipes</h2>
                <p className="text-xs text-neutral-500">
                  Your saved Kolhapuri &amp; home-style meal kits for 1-tap grocery baskets
                </p>
              </div>
              {bookmarkedRecipesList.length === 0 ? (
                <p className="text-xs text-neutral-500 py-6 text-center">
                  Tap the bookmark icon on any cooking idea on Home to save recipes here.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {bookmarkedRecipesList.map((rec) => (
                    <div
                      key={rec.id}
                      className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3 flex items-center gap-3"
                    >
                      <img
                        src={rec.imageUrl}
                        alt={rec.title}
                        className="w-16 h-16 rounded-xl object-cover shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-extrabold text-neutral-950 truncate">{rec.title}</p>
                        <p className="text-[11px] text-neutral-500">
                          {rec.prepMins} mins · {rec.productIds.length} items
                        </p>
                        <div className="mt-2 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => addRecipeToCart(rec.id)}
                            className="blinkit-add-btn rounded-lg px-2.5 py-1 text-[10px] font-extrabold cursor-pointer"
                          >
                            + Add All
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleBookmarkRecipe(rec.id)}
                            className="text-[10px] text-neutral-500 underline cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* ADDRESS BOOK */}
          {activeSection === 'addresses' && (
            <section className="bg-white rounded-3xl border border-[#EAECEF] p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-neutral-950">Address book</h2>
                  <p className="text-xs text-neutral-500">
                    Saved Kolhapur homes &amp; offices for 1-tap checkout
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAddrError(null);
                    if (showAddAddress && newAddr.id) {
                      resetNewAddr();
                    } else if (showAddAddress) {
                      setShowAddAddress(false);
                    } else {
                      resetNewAddr();
                      setShowAddAddress(true);
                    }
                  }}
                  className="blinkit-btn-primary inline-flex items-center gap-1 rounded-xl px-3.5 py-2 text-xs font-extrabold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Address
                </button>
              </div>

              {showAddAddress && (
                <form
                  onSubmit={handleSaveAddress}
                  className="rounded-2xl border border-[#0C831F]/30 bg-[#F0F9F1]/40 p-4 space-y-3"
                >
                  {addrError && <p role="alert" className="text-xs font-semibold text-red-600">{addrError}</p>}
                  <React.Suspense
                    fallback={
                      <div className="rounded-2xl border border-[#DCE1EA] bg-white p-4 text-center text-xs text-neutral-500">
                        Loading map pin picker...
                      </div>
                    }
                  >
                    <LocationPinPicker
                      value={getAddressCoords(newAddr)}
                      storeCoords={storeCoords}
                      deliveryRadiusKm={storeSettings.deliveryRadiusKm}
                      heightClassName="h-44 sm:h-52"
                      onClear={() => {
                        setNewAddr((a) => {
                          const { lat: _l, lng: _g, distanceKm: _d, locationSource: _s, ...rest } = a;
                          void _l;
                          void _g;
                          void _d;
                          void _s;
                          return rest;
                        });
                      }}
                      onChange={(coords, source) => {
                        const est = getAddressDistanceKm(
                          { lat: coords.lat, lng: coords.lng },
                          storeSettings
                        );
                        manualAddrFieldsRef.current = { street: false, area: false, pincode: false };
                        setNewAddr((a) => ({
                          ...a,
                          lat: coords.lat,
                          lng: coords.lng,
                          distanceKm: est ?? undefined,
                          locationSource: source,
                        }));
                      }}
                      onAddressDetected={(detected) => {
                        setNewAddr((a) => ({
                          ...a,
                          street: manualAddrFieldsRef.current.street
                            ? a.street
                            : detected.street || a.street,
                          area: manualAddrFieldsRef.current.area
                            ? a.area
                            : detected.area || a.area,
                          city: detected.city || a.city || 'Kolhapur',
                          pincode: manualAddrFieldsRef.current.pincode
                            ? a.pincode
                            : detected.pincode || a.pincode,
                        }));
                      }}
                    />
                  </React.Suspense>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <input
                      type="text"
                      aria-label="Address label"
                      placeholder="Label (Home / Office)"
                      value={newAddr.label}
                      onChange={(e) => setNewAddr((a) => ({ ...a, label: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      autoComplete="name"
                      aria-label="Full Name"
                      placeholder="Full Name *"
                      value={newAddr.fullName}
                      onChange={(e) => setNewAddr((a) => ({ ...a, fullName: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="tel"
                      required
                      inputMode="numeric"
                      autoComplete="tel-national"
                      aria-label="10-digit Mobile"
                      placeholder="10-digit Mobile *"
                      value={newAddr.phone}
                      onChange={(e) => setNewAddr((a) => ({ ...a, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2 font-mono-num"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <input
                      type="text"
                      required
                      autoComplete="address-line1"
                      aria-label="House or Flat"
                      placeholder="House / Flat *"
                      value={newAddr.houseFlat}
                      onChange={(e) => setNewAddr((a) => ({ ...a, houseFlat: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      autoComplete="address-line2"
                      aria-label="Street or Lane"
                      placeholder="Street / Lane *"
                      value={newAddr.street}
                      onChange={(e) => {
                        manualAddrFieldsRef.current.street = e.target.value.trim().length > 0;
                        setNewAddr((a) => ({ ...a, street: e.target.value }));
                      }}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <input
                      type="text"
                      required
                      autoComplete="address-line3"
                      aria-label="Area or Peth"
                      placeholder="Area / Peth *"
                      value={newAddr.area}
                      onChange={(e) => {
                        manualAddrFieldsRef.current.area = e.target.value.trim().length > 0;
                        setNewAddr((a) => ({ ...a, area: e.target.value }));
                      }}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      autoComplete="address-level2"
                      aria-label="City"
                      placeholder="City *"
                      value={newAddr.city}
                      onChange={(e) => setNewAddr((a) => ({ ...a, city: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      maxLength={6}
                      inputMode="numeric"
                      autoComplete="postal-code"
                      aria-label="PIN Code"
                      placeholder="PIN Code (e.g. 416012) *"
                      value={newAddr.pincode}
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '').slice(0, 6);
                        manualAddrFieldsRef.current.pincode = val.length > 0;
                        setNewAddr((a) => ({ ...a, pincode: val }));
                      }}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2 font-mono-num"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs items-center">
                    <input
                      type="text"
                      aria-label="Landmark"
                      placeholder="Landmark (optional, e.g. Near Rankala Stand)"
                      value={newAddr.landmark}
                      onChange={(e) => setNewAddr((a) => ({ ...a, landmark: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <div className="rounded-xl bg-white border border-[#DCE1EA] px-3 py-2">
                      <AppleSwitch
                        checked={Boolean(newAddr.isDefault)}
                        onChange={(val) => setNewAddr((a) => ({ ...a, isDefault: val }))}
                        label="Set as default address"
                        accent="green"
                        size="sm"
                        labelPosition="left"
                      />
                    </div>
                  </div>
                  {((newAddr.pincode.length === 6 && !newAddrZone) || isNewAddrOutsideRadius || isNewAddrFar) && (
                    <p
                      role="status"
                      className={`rounded-xl border px-3 py-2 text-[11px] font-semibold ${
                        isNewAddrFar || (newAddr.pincode.length === 6 && !newAddrZone)
                          ? 'bg-red-50 border-red-200 text-red-800'
                          : 'bg-amber-50 border-amber-300 text-amber-900'
                      }`}
                    >
                      {isNewAddrFar
                        ? `Heads up: Dropped pin looks very far from Kolhapur (~${formatDistanceLabel(newAddrDistanceKm)}).`
                        : newAddr.pincode.length === 6 && !newAddrZone
                          ? `Heads up: PIN ${newAddr.pincode} is not currently in our active delivery zones (${deliveryZones.filter((z) => z.active).map((z) => z.pincode).join(', ')}).`
                          : `Heads up: Dropped pin is ~${formatDistanceLabel(newAddrDistanceKm)} away (beyond ${storeSettings.deliveryRadiusKm} km radius).`}
                    </p>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddAddress(false);
                        resetNewAddr();
                      }}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-4 py-1.5 text-xs font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="blinkit-btn-primary rounded-xl px-4 py-1.5 text-xs font-extrabold cursor-pointer"
                    >
                      {newAddr.id ? 'Update Address' : 'Save Address'}
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {savedAddresses.map((addr) => {
                  const hasPin = Boolean(getAddressCoords(addr));
                  const distKm = getAddressDistanceKm(addr, storeSettings);
                  return (
                    <div
                      key={addr.id}
                      className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3.5 flex items-start justify-between gap-2"
                    >
                      <div className="text-xs space-y-1 min-w-0">
                        <p className="font-extrabold text-neutral-950 flex items-center gap-1 flex-wrap">
                          <MapPin className="w-3.5 h-3.5 text-[#0C831F] shrink-0" />
                          <span>{addr.label || 'Home'} · {addr.fullName}</span>
                        </p>
                        <p className="text-neutral-600 leading-relaxed">
                          {addr.houseFlat}, {addr.street}, {addr.area}, {addr.city} - {addr.pincode}
                        </p>
                        <p className="text-neutral-500 font-mono-num">+91 {addr.phone}</p>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {hasPin ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#F0F9F1] border border-[#0C831F]/25 px-2 py-0.5 text-[10px] font-bold text-[#0C831F]">
                              {distKm !== null ? `~${formatDistanceLabel(distKm)} · ` : ''}
                              {getLocationSourceBadge(addr.locationSource)}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              No map pin yet
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleEditAddress(addr)}
                            className="text-[10.5px] font-extrabold text-[#0C831F] hover:underline cursor-pointer"
                          >
                            {hasPin ? 'Edit pin' : 'Add pin'}
                          </button>
                          <button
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
                              showToast(`Active delivery set to ${addr.label || 'Home'} — ${addr.area}`);
                            }}
                            className={`text-[10.5px] font-extrabold hover:underline cursor-pointer ${
                              selectedAddressId === addr.id ? 'text-[#2563EB]' : 'text-neutral-700'
                            }`}
                          >
                            {selectedAddressId === addr.id ? 'Selected' : 'Deliver here'}
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Delete address ${addr.label}`}
                        onClick={() => {
                          if (newAddr.id === addr.id) {
                            setShowAddAddress(false);
                            resetNewAddr();
                          }
                          void deleteAddress(addr.id);
                        }}
                        className="p-1.5 text-neutral-400 hover:text-red-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* PAYMENT SETTINGS */}
          {activeSection === 'payments' && (
            <section className="bg-white rounded-3xl border border-[#EAECEF] p-5 space-y-4">
              <div>
                <h2 className="text-base font-extrabold text-neutral-950">Payment settings</h2>
                <p className="text-xs text-neutral-500">
                  Direct verified UPI &amp; doorstep payment modes for Kolhapur orders
                </p>
              </div>
              <div className="space-y-2.5 text-xs">
                <div className="rounded-2xl bg-[#F8FAFC] border border-[#EAECEF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <p className="font-extrabold text-neutral-950">Store Verified UPI ID &amp; QR</p>
                    <p className="text-neutral-500">
                      Payee: <strong className="text-neutral-900">{storeSettings.upiPayeeName || storeSettings.storeName}</strong>
                    </p>
                    <div className="inline-flex items-center gap-2 bg-white border border-[#EAECEF] rounded-xl px-3 py-1.5 font-mono-num font-bold">
                      <span>{storeSettings.upiId}</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(storeSettings.upiId);
                          showToast(`Copied ${storeSettings.upiId}`);
                        }}
                        className="text-[#0C831F] cursor-pointer"
                        aria-label="Copy UPI ID"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {storeSettings.upiQrImageUrl && (
                    <UpiQrMatrix
                      value={`upi://pay?pa=${storeSettings.upiId}`}
                      size={112}
                      qrImageUrl={storeSettings.upiQrImageUrl}
                      payeeName={storeSettings.upiPayeeName || storeSettings.storeName}
                    />
                  )}
                </div>
                <div className="rounded-2xl bg-[#F8FAFC] border border-[#EAECEF] p-4 flex items-center justify-between">
                  <div>
                    <p className="font-bold text-neutral-900">Pay on Delivery (Cash / Rider UPI)</p>
                    <p className="text-neutral-500">Available for verified Kolhapur Peths</p>
                  </div>
                  <span className="font-extrabold text-[#0C831F]">
                    {storeSettings.codEnabled ? 'Available' : 'Paused'}
                  </span>
                </div>
              </div>
            </section>
          )}

          {/* REWARDS & COUPONS */}
          {activeSection === 'rewards' && (
            <section className="bg-white rounded-3xl border border-[#EAECEF] p-5 space-y-4">
              <div>
                <h2 className="text-base font-extrabold text-neutral-950">Your collected rewards</h2>
                <p className="text-xs text-neutral-500">
                  Eligible offers are automatically highlighted at Checkout
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {activeCoupons.map((cpn) => (
                  <div
                    key={cpn.id}
                    className="rounded-2xl border border-dashed border-[#2563EB]/40 bg-[#EFF6FF]/60 p-3.5 space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono-num text-xs font-extrabold text-[#2563EB]">
                        {cpn.code}
                      </span>
                      <span className="text-xs font-extrabold text-[#0C831F]">
                        {cpn.discountType === 'percentage'
                          ? `${cpn.discountValue}% OFF`
                          : `${formatINR(cpn.discountValue)} OFF`}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-neutral-800">{cpn.title}</p>
                    <p className="text-[11px] text-neutral-500">
                      Min order {formatINR(cpn.minOrderValue)}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* HELP & SUPPORT */}
          {activeSection === 'help' && (
            <section className="bg-white rounded-3xl border border-[#EAECEF] p-5 space-y-4">
              <div className="flex items-center gap-3">
                <StoreLogo size="sm" lazy decorative />
                <div>
                  <h2 className="text-base font-extrabold text-neutral-950">
                    {storeSettings.storeName} Help Desk
                  </h2>
                  <p className="text-xs text-neutral-500">{storeSettings.address}</p>
                </div>
              </div>
              <div className="rounded-2xl bg-[#F8FAFC] border border-[#EAECEF] p-4 text-xs text-neutral-700 space-y-1.5">
                <p>
                  <strong className="text-neutral-900">Hours:</strong> Daily {storeSettings.openTime} –{' '}
                  {storeSettings.closeTime}
                </p>
                <p>
                  <strong className="text-neutral-900">Delivery Radius:</strong>{' '}
                  Within {storeSettings.deliveryRadiusKm} km across active Kolhapur PINs
                </p>
                <p>
                  <strong className="text-neutral-900">Free Delivery:</strong> Orders above{' '}
                  {formatINR(storeSettings.freeDeliveryThreshold)}
                </p>
                <p>
                  <strong className="text-neutral-900">Phone:</strong>{' '}
                  <span className="font-mono-num">{storeSettings.phone}</span>
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <a
                  href={`tel:${storeSettings.phone.replace(/\s+/g, '')}`}
                  className="blinkit-btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-extrabold"
                >
                  <Phone className="w-4 h-4" />
                  Call Store Directly
                </a>
                {storeSettings.whatsapp && (
                  <a
                    href={`https://wa.me/${storeSettings.whatsapp.replace(/\D/g, '')}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-xl border border-[#0C831F] bg-[#F0F9F1] text-[#0C831F] px-5 py-2.5 text-xs font-extrabold"
                  >
                    <MessageCircle className="w-4 h-4" />
                    WhatsApp Store
                  </a>
                )}
              </div>
            </section>
          )}
        </ResponsiveDetailPane>
      </div>
    </div>
  );
};
