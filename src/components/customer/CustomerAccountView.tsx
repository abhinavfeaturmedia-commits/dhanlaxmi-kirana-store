import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Award,
  Bike,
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
  SlidersHorizontal,
  Store,
  Sun,
  Trash2,
  User as UserIcon,
  Wallet,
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
import { PWAInstallButton } from '../PWAControls';
import { StoreLogo } from '../StoreLogo';
import { UpiQrMatrix } from '../UpiQrMatrix';
import { AppleSwitch } from '../ui/AppleSwitch';

interface CustomerAccountViewProps {
  onTrackOrder: (orderId: string) => void;
  onOpenAdmin: () => void;
  onOpenDelivery?: () => void;
  onOpenWishlist?: () => void;
  onOpenLogin?: () => void;
}

type AccountSection =
  | 'orders'
  | 'addresses'
  | 'recipes'
  | 'wallet'
  | 'payments'
  | 'rewards'
  | 'preferences'
  | 'help';

const SECTION_TITLES: Record<AccountSection, string> = {
  orders: 'Your orders',
  addresses: 'Address book',
  recipes: 'Bookmarked recipes',
  wallet: 'Dhanlaxmi Money',
  payments: 'Payment settings',
  rewards: 'Your collected rewards',
  preferences: 'Content preferences',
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
          <div className="overflow-y-auto p-3.5 space-y-4">{children}</div>
        </div>
      )}
    </dialog>
  );
};

export const CustomerAccountView: React.FC<CustomerAccountViewProps> = ({
  onTrackOrder,
  onOpenAdmin,
  onOpenDelivery,
  onOpenWishlist,
  onOpenLogin,
}) => {
  const {
    user,
    customerPhoneSession,
    signInWithGoogle,
    signOutCustomerSession,
    savedAddresses,
    saveAddress,
    deleteAddress,
    orders,
    coupons,
    recipes,
    wishlistIds,
    bookmarkedRecipeIds,
    vegOnlyPreference,
    setVegOnlyPreference,
    appearanceMode,
    setAppearanceMode,
    walletBalance,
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
  const [newAddr, setNewAddr] = useState({
    label: 'Home',
    fullName: user?.displayName || customerPhoneSession?.name || '',
    phone: customerPhoneSession?.phone || '',
    houseFlat: '',
    street: '',
    area: '',
    city: 'Kolhapur',
    pincode: '416012',
    landmark: '',
  });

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
    setNewAddr({
      label: 'Home',
      fullName: user?.displayName || '',
      phone: '',
      houseFlat: '',
      street: '',
      area: '',
      city: 'Kolhapur',
      pincode: '416012',
      landmark: '',
    });
  };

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

  const activeCoupons = coupons.filter((c) => c.active);
  const bookmarkedRecipesList = useMemo(
    () => recipes.filter((r) => bookmarkedRecipeIds.includes(r.id)),
    [recipes, bookmarkedRecipeIds]
  );

  const customerOrders = useMemo(
    () => getCustomerVisibleOrders(orders, SEED_ORDERS, user?.uid, customerPhoneSession?.phone),
    [orders, user?.uid, customerPhoneSession?.phone]
  );

  const primaryPhoneOrEmail = customerPhoneSession?.phone
    ? `+91 ${customerPhoneSession.phone}`
    : user?.email || 'Kolhapur Shopper · Tap Log in below to sync orders';

  const isSignedIn = Boolean(user || customerPhoneSession);

  return (
    <div className="max-w-5xl mx-auto pb-8 space-y-4">
      {/* Blinkit Screen 4: Warm Yellow Header Wash + Avatar + Phone + 3 Quick-Action Bento Tiles */}
      <section className="rounded-3xl overflow-hidden border border-[#EAECEF] bg-white shadow-xs">
        <div className="blinkit-header-gradient px-5 pt-6 pb-5 text-center relative">
          <div className="absolute top-3.5 right-3.5">
            <PWAInstallButton compact />
          </div>
          <div className="w-16 h-16 mx-auto rounded-full bg-white border-2 border-white shadow-sm flex items-center justify-center text-neutral-700">
            <UserIcon className="w-8 h-8" />
          </div>
          <h1 className="mt-2.5 text-lg font-extrabold text-neutral-950">Your account</h1>
          <p className="text-xs font-mono-num font-semibold text-neutral-700 mt-0.5">
            {primaryPhoneOrEmail}
          </p>
          {totalLifetimeSavings > 0 && (
            <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#EFF6FF] border border-[#2563EB]/20 px-3 py-1 text-[11px] font-extrabold text-[#2563EB]">
              <Award className="w-3.5 h-3.5" />
              Saved {formatINR(totalLifetimeSavings)} with {storeSettings.storeName}
            </span>
          )}
        </div>

        {/* 3-Tile Quick-Action Bento Strip (80/20 Reasons Users Open Account) */}
        <div className="grid grid-cols-3 gap-2.5 p-3.5 bg-[#F4F6FB]">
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
            onClick={() => openSection('wallet')}
            className={`rounded-2xl border p-3 text-center transition-colors cursor-pointer ${
              activeSection === 'wallet'
                ? 'bg-[#F0F9F1] border-[#0C831F] text-[#0C831F]'
                : 'bg-white border-[#EAECEF] text-neutral-800 hover:border-[#0C831F]/40'
            }`}
          >
            <Wallet className="w-5 h-5 mx-auto mb-1 text-[#0C831F]" />
            <span className="block text-xs font-extrabold">Dhanlaxmi Money</span>
            <span className="block text-[10px] text-neutral-500 mt-0.5 tabular-nums">
              {formatINR(walletBalance)}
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
          {/* Appearance Switch + Green-Bordered Content Preferences (NEW) */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setAppearanceMode(appearanceMode === 'light' ? 'dark' : 'light')}
              className="w-full bg-white rounded-2xl border border-[#EAECEF] px-4 py-3 flex items-center justify-between text-left cursor-pointer hover:border-neutral-300"
            >
              <span className="inline-flex items-center gap-3 text-xs font-bold text-neutral-900">
                {appearanceMode === 'light' ? (
                  <Sun className="w-4 h-4 text-amber-500" />
                ) : (
                  <Moon className="w-4 h-4 text-indigo-500" />
                )}
                Appearance
              </span>
              <span className="rounded-lg bg-[#F4F6FB] px-2.5 py-1 text-[10px] font-extrabold uppercase text-[#2563EB]">
                {appearanceMode}
              </span>
            </button>

            <button
              type="button"
              onClick={() => openSection('preferences')}
              className="w-full bg-white rounded-2xl border-[1.5px] border-[#0C831F] px-4 py-3 flex items-center justify-between text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 text-xs font-bold text-neutral-900">
                <SlidersHorizontal className="w-4 h-4 text-[#0C831F]" />
                Content preferences
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="rounded bg-[#0C831F] px-1.5 py-0.5 text-[9px] font-extrabold text-white">
                  NEW
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" />
              </span>
            </button>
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
                  <Bookmark className="w-4 h-4 text-neutral-500" />
                  Your wishlist ({wishlistIds.length})
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" />
              </button>

              <div className="px-4 py-3 flex items-center justify-between text-xs text-neutral-700">
                <span className="inline-flex items-center gap-3 font-semibold">
                  <FileText className="w-4 h-4 text-neutral-500" />
                  Store GSTIN
                </span>
                <span className="font-mono-num text-[11px] text-neutral-500">
                  {storeSettings.gstNumber}
                </span>
              </div>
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

          {/* Group 3: Other Information & Owner Access */}
          <div className="bg-white rounded-2xl border border-[#EAECEF] overflow-hidden">
            <p className="px-4 pt-3 pb-1 text-xs font-extrabold text-neutral-950">Other Information</p>
            <div className="divide-y divide-[#F1F3F7]">
              <button
                type="button"
                onClick={() => void handleShareApp()}
                className="w-full px-4 py-3 flex items-center justify-between text-left text-xs font-semibold text-neutral-800 hover:bg-neutral-50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-3">
                  <Share2 className="w-4 h-4 text-neutral-500" />
                  Share the app
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" />
              </button>

              {onOpenDelivery && (
                <button
                  type="button"
                  onClick={onOpenDelivery}
                  className="w-full px-4 py-3 flex items-center justify-between text-left text-xs font-semibold text-neutral-800 hover:bg-neutral-50 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-3">
                    <Bike className="w-4 h-4 text-[#0C831F]" />
                    Delivery Partner Login
                  </span>
                  <ChevronRight className="w-4 h-4 text-neutral-400" />
                </button>
              )}

              <button
                type="button"
                onClick={onOpenAdmin}
                className="w-full px-4 py-3 flex items-center justify-between text-left text-xs font-semibold text-neutral-800 hover:bg-neutral-50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-3">
                  <Store className="w-4 h-4 text-[#0C831F]" />
                  Store Owner Dashboard
                </span>
                <ChevronRight className="w-4 h-4 text-neutral-400" />
              </button>
            </div>
          </div>

          {/* Auth Button Card */}
          {isSignedIn ? (
            <button
              type="button"
              onClick={() => void signOutCustomerSession()}
              className="w-full bg-white rounded-2xl border border-[#EAECEF] px-4 py-3 flex items-center justify-between text-xs font-extrabold text-neutral-900 hover:bg-red-50/40 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <LogOut className="w-4 h-4 text-neutral-600" />
                Log out
              </span>
              <ChevronRight className="w-4 h-4 text-neutral-400" />
            </button>
          ) : (
            <div className="space-y-2">
              {onOpenLogin && (
                <button
                  type="button"
                  onClick={onOpenLogin}
                  className="blinkit-btn-primary w-full rounded-2xl px-4 py-3 text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  Log in with +91 Mobile
                </button>
              )}
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="w-full bg-white rounded-2xl border border-[#EAECEF] px-4 py-2.5 text-xs font-bold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
              >
                Or sign in with Google
              </button>
            </div>
          )}

          <p className="text-center text-[11px] font-bold text-neutral-400 pt-1">
            dhanlaxmi kirana · Kolhapur v2.0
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

          {/* DHANLAXMI MONEY / WALLET */}
          {activeSection === 'wallet' && (
            <section className="bg-white rounded-3xl border border-[#EAECEF] p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-neutral-950">Dhanlaxmi Money</h2>
                  <p className="text-xs text-neutral-500">
                    Store cashback, instant refunds &amp; lifetime savings summary
                  </p>
                </div>
                <span className="rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/25 px-4 py-2 text-base font-extrabold text-[#0C831F] tabular-nums">
                  {formatINR(walletBalance)}
                </span>
              </div>
              <div className="rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/25 p-3.5 text-xs text-neutral-700 leading-relaxed">
                Store credit refunds and promotional cashback land in your wallet automatically and can be applied with 1 tap at Checkout.
              </div>
              <div className="rounded-2xl bg-[#EFF6FF] p-4 flex items-center justify-between text-xs text-[#2563EB] font-extrabold">
                <span>Total lifetime savings from MRP &amp; coupons</span>
                <span className="text-sm tabular-nums">{formatINR(totalLifetimeSavings)}</span>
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
                  onClick={() => setShowAddAddress((v) => !v)}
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
                  {addrError && <p className="text-xs font-semibold text-red-600">{addrError}</p>}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <input
                      type="text"
                      placeholder="Label (Home / Office)"
                      value={newAddr.label}
                      onChange={(e) => setNewAddr((a) => ({ ...a, label: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Full Name *"
                      value={newAddr.fullName}
                      onChange={(e) => setNewAddr((a) => ({ ...a, fullName: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="tel"
                      required
                      placeholder="10-digit Mobile *"
                      value={newAddr.phone}
                      onChange={(e) => setNewAddr((a) => ({ ...a, phone: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2 font-mono-num"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <input
                      type="text"
                      required
                      placeholder="House / Flat *"
                      value={newAddr.houseFlat}
                      onChange={(e) => setNewAddr((a) => ({ ...a, houseFlat: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Street / Lane *"
                      value={newAddr.street}
                      onChange={(e) => setNewAddr((a) => ({ ...a, street: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                    <input
                      type="text"
                      required
                      placeholder="Area / Peth *"
                      value={newAddr.area}
                      onChange={(e) => setNewAddr((a) => ({ ...a, area: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      placeholder="City *"
                      value={newAddr.city}
                      onChange={(e) => setNewAddr((a) => ({ ...a, city: e.target.value }))}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      maxLength={6}
                      placeholder="PIN Code *"
                      value={newAddr.pincode}
                      onChange={(e) =>
                        setNewAddr((a) => ({ ...a, pincode: e.target.value.replace(/\D/g, '') }))
                      }
                      className="rounded-xl border border-[#DCE1EA] bg-white px-3 py-2 font-mono-num"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddAddress(false)}
                      className="rounded-xl border border-[#DCE1EA] bg-white px-4 py-1.5 text-xs font-bold cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="blinkit-btn-primary rounded-xl px-4 py-1.5 text-xs font-extrabold cursor-pointer"
                    >
                      Save Address
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {savedAddresses.map((addr) => (
                  <div
                    key={addr.id}
                    className="rounded-2xl border border-[#EAECEF] bg-[#F8FAFC] p-3.5 flex items-start justify-between gap-2"
                  >
                    <div className="text-xs space-y-1">
                      <p className="font-extrabold text-neutral-950 flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-[#0C831F]" />
                        {addr.label || 'Home'} · {addr.fullName}
                      </p>
                      <p className="text-neutral-600 leading-relaxed">
                        {addr.houseFlat}, {addr.street}, {addr.area}, {addr.city} - {addr.pincode}
                      </p>
                      <p className="text-neutral-500 font-mono-num">+91 {addr.phone}</p>
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete address ${addr.label}`}
                      onClick={() => void deleteAddress(addr.id)}
                      className="p-1.5 text-neutral-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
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
