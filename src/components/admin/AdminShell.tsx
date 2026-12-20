import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Bike,
  Boxes,
  CreditCard,
  FolderTree,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  Package,
  Settings,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Store,
  Tag,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';
import { hasRolePermission } from '../../utils/pricing';
import { AdminOverview } from './AdminOverview';
import { AdminProducts } from './AdminProducts';
import { AdminCategories } from './AdminCategories';
import { AdminInventory } from './AdminInventory';
import { AdminOrders } from './AdminOrders';
import { AdminCustomers, AdminPayments } from './AdminCustomersPayments';
import { AdminDelivery, AdminOffers, AdminSettings, AdminStaff } from './AdminOperations';
import { SelectDropdown } from '../ui/SelectDropdown';
import { StoreLogo } from '../StoreLogo';

type AdminSection =
  | 'overview'
  | 'orders'
  | 'products'
  | 'categories'
  | 'inventory'
  | 'customers'
  | 'payments'
  | 'delivery'
  | 'offers'
  | 'settings'
  | 'staff';

const NAV_ITEMS: Array<{
  id: AdminSection;
  label: string;
  shortLabel: string;
  group: 'Operations' | 'Catalog' | 'Growth' | 'Store';
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview', shortLabel: 'Overview', group: 'Operations', Icon: BarChart3 },
  { id: 'orders', label: 'Orders', shortLabel: 'Orders', group: 'Operations', Icon: ShoppingBag },
  { id: 'delivery', label: 'Delivery', shortLabel: 'Delivery', group: 'Operations', Icon: Truck },
  { id: 'payments', label: 'Payments', shortLabel: 'Payments', group: 'Operations', Icon: CreditCard },
  { id: 'products', label: 'Products', shortLabel: 'Products', group: 'Catalog', Icon: Package },
  { id: 'categories', label: 'Categories', shortLabel: 'Categories', group: 'Catalog', Icon: FolderTree },
  { id: 'inventory', label: 'Inventory', shortLabel: 'Stock', group: 'Catalog', Icon: Boxes },
  { id: 'customers', label: 'Customers', shortLabel: 'Customers', group: 'Growth', Icon: Users },
  { id: 'offers', label: 'Offers & Coupons', shortLabel: 'Offers', group: 'Growth', Icon: Tag },
  { id: 'settings', label: 'Store Settings', shortLabel: 'Settings', group: 'Store', Icon: Settings },
  { id: 'staff', label: 'Staff & Audit', shortLabel: 'Staff', group: 'Store', Icon: Shield },
];

const NAV_GROUPS = ['Operations', 'Catalog', 'Growth', 'Store'] as const;

interface AdminShellProps {
  onSwitchToStorefront: () => void;
}

export const AdminShell: React.FC<AdminShellProps> = ({
  onSwitchToStorefront,
}) => {
  const {
    user,
    authReady,
    authError,
    clearAuthError,
    staffRoleChecking,
    storeSettings,
    activeStaffRole,
    isVerifiedOwner,
    deliveryDriverSession,
    setPreviewStaffRole,
    signInWithGoogle,
    signOutUser,
    orders,
    products,
    toastMessage,
  } = useStore();
  const [signingIn, setSigningIn] = useState(false);

  const [section, setSectionState] = useState<AdminSection>(() => {
    if (typeof window === 'undefined') return 'overview';
    const param = new URLSearchParams(window.location.search).get('section') as AdminSection | null;
    return param && NAV_ITEMS.some((i) => i.id === param) ? param : 'overview';
  });
  const setSection = (next: AdminSection) => {
    setSectionState(next);
    if (typeof window !== 'undefined') {
      const targetUrl = next === 'overview' ? '/admin' : `/admin?section=${next}`;
      if (window.location.pathname + window.location.search !== targetUrl) {
        window.history.pushState({ section: next }, '', targetUrl);
      }
    }
  };
  useEffect(() => {
    const onPop = () => {
      const param = new URLSearchParams(window.location.search).get('section') as AdminSection | null;
      setSectionState(param && NAV_ITEMS.some((i) => i.id === param) ? param : 'overview');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const drawerId = useId();
  const drawerRef = useRef<HTMLDialogElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const pendingOrdersCount = orders.filter((o) => o.status === 'Order Placed').length;
  const lowStockCount = products.filter(
    (p) => p.active && !p.archived && p.stockQty <= p.minStockThreshold
  ).length;

  const visibleNav = useMemo(
    () => NAV_ITEMS.filter((item) => hasRolePermission(activeStaffRole, item.id)),
    [activeStaffRole]
  );

  const mobileQuickTabs = useMemo(() => {
    const preferredOrder: AdminSection[] = ['overview', 'orders', 'inventory', 'products', 'payments'];
    const picks = preferredOrder
      .map((id) => visibleNav.find((n) => n.id === id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n));
    return picks.slice(0, 4);
  }, [visibleNav]);

  const effectiveSection: AdminSection = hasRolePermission(activeStaffRole, section)
    ? section
    : 'overview';

  // Strictly block Delivery Partner sessions from viewing Store Admin dashboards
  const isLockedAsDriver =
    activeStaffRole === 'delivery_driver' ||
    (Boolean(deliveryDriverSession) && !isVerifiedOwner);
  const isAdminAuthorized = Boolean(authReady && !isLockedAsDriver && activeStaffRole);

  const openDrawer = useCallback(async () => {
    const dialog = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller) return;

    if (!dialog.open) {
      dialog.showModal();
    }

    const supportsInitialTarget =
      typeof CSS !== 'undefined' && CSS.supports?.('scroll-initial-target', 'nearest');

    if (!supportsInitialTarget) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' as ScrollBehavior });
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
    }

    scroller.scrollTo({ left: 0, behavior: 'auto' });
    closeBtnRef.current?.focus({ preventScroll: true });
  }, []);

  const closeDrawer = useCallback(() => {
    const dialog = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!dialog?.open || !scroller) return;
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
  }, []);

  // Native <dialog> scroll-snap observer & fallbacks (modern-web-guidance: navigation-drawer)
  useEffect(() => {
    if (!isAdminAuthorized) return;
    const dialog = drawerRef.current;
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    if (!dialog || !scroller || !sheet) return;

    const visibleThreshold = 1 / Math.max(1, window.innerWidth);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.intersectionRatio < visibleThreshold) {
          if (dialog.open) dialog.close();
          setDrawerOpen(false);
        } else if (entry.intersectionRatio >= 0.99) {
          setDrawerOpen(true);
        }
      },
      { root: dialog, threshold: [visibleThreshold, 1] }
    );
    observer.observe(sheet);

    let removeScrollFallback: (() => void) | undefined;
    if (typeof CSS === 'undefined' || !CSS.supports?.('animation-timeline: scroll()')) {
      const onScroll = () => {
        const width = Math.max(1, sheet.offsetWidth);
        const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / width));
        dialog.style.setProperty('--drawer-backdrop', String(ratio));
      };
      scroller.addEventListener('scroll', onScroll, { passive: true });
      removeScrollFallback = () => scroller.removeEventListener('scroll', onScroll);
    }

    const onDialogClick = (event: MouseEvent) => {
      if (!sheet.contains(event.target as Node)) {
        closeDrawer();
      }
    };

    const onCancel = (event: Event) => {
      if (event.cancelable) {
        event.preventDefault();
        closeDrawer();
      } else {
        setDrawerOpen(false);
      }
    };

    dialog.addEventListener('click', onDialogClick);
    dialog.addEventListener('cancel', onCancel);

    return () => {
      observer.disconnect();
      removeScrollFallback?.();
      dialog.removeEventListener('click', onDialogClick);
      dialog.removeEventListener('cancel', onCancel);
    };
  }, [closeDrawer, isAdminAuthorized]);

  if (!authReady || (Boolean(user) && !activeStaffRole && staffRoleChecking)) {
    return (
      <div className="min-h-dvh bg-[#F4F6FB] flex items-center justify-center p-4">
        <div className="flex items-center gap-2.5 text-sm font-bold text-neutral-600">
          <Loader2 className="w-4 h-4 animate-spin text-[#0C831F]" />
          <span>{user ? 'Verifying staff access...' : 'Checking staff access...'}</span>
        </div>
      </div>
    );
  }

  if (isLockedAsDriver) {
    return (
      <div className="min-h-dvh bg-[#F4F6FB] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl border border-[#EAECEF] shadow-lg p-6 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/25 text-[#0C831F] flex items-center justify-center">
            <Bike className="w-7 h-7" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-extrabold text-neutral-950">Delivery Partner Access Only</h1>
            <p className="text-xs text-neutral-600 leading-relaxed">
              You are signed in as a Delivery Partner. Store Admin financials, inventory, and staff controls are hidden for your role.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onSwitchToStorefront}
              className="w-full min-h-[42px] rounded-xl border border-[#DCE1EA] bg-white text-xs font-bold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
            >
              Back to Storefront
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Strictly gate Store Admin behind verified Owner or Staff Google Sign-In
  if (!activeStaffRole) {
    return (
      <div className="min-h-dvh bg-[#F4F6FB] flex flex-col">
        <header className="bg-white border-b border-[#EAECEF] px-4 sm:px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <StoreLogo size="sm" decorative />
            <div>
              <p className="text-sm font-extrabold text-neutral-950 leading-tight">
                {storeSettings.storeName}
              </p>
              <p className="text-[11px] font-semibold text-[#0C831F]">Store Operations Portal</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSwitchToStorefront}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#DCE1EA] bg-white px-3.5 py-1.5 text-xs font-bold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
          >
            <Store className="w-3.5 h-3.5 text-[#0C831F]" />
            <span>Back to Storefront</span>
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-3xl border border-[#EAECEF] shadow-lg p-6 sm:p-7 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-[#F0F9F1] border border-[#0C831F]/25 text-[#0C831F] flex items-center justify-center">
              <ShieldCheck className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-xl font-extrabold text-neutral-950 tracking-tight">
                Store Admin Sign In Required
              </h1>
              <p className="text-xs text-neutral-600 leading-relaxed">
                Sign in with an authorized Store Owner, Manager, Inventory, or Order Manager Google account to view orders, customer details, stock valuation, and UPI settlement controls.
              </p>
            </div>

            {authError && (
              <div
                role="alert"
                className="rounded-2xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 text-left leading-relaxed space-y-1"
              >
                <p className="font-extrabold">Sign-in could not finish</p>
                <p>{authError}</p>
              </div>
            )}

            {user && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Signed in as <strong>{user.email}</strong>, which does not have store admin access. Switch to your registered staff Google account below.
              </div>
            )}

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => {
                  // Do NOT await signOut before popup — mobile Chrome blocks popups without a fresh tap gesture.
                  clearAuthError();
                  setSigningIn(true);
                  void signInWithGoogle().finally(() => setSigningIn(false));
                }}
                className="blinkit-btn-primary w-full min-h-[46px] rounded-xl text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {signingIn ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>
                  {signingIn
                    ? 'Opening Google...'
                    : user
                      ? 'Switch Staff Google Account'
                      : 'Sign In with Google'}
                </span>
              </button>

              <button
                type="button"
                disabled={signingIn}
                onClick={() => {
                  clearAuthError();
                  setSigningIn(true);
                  void signInWithGoogle({ preferRedirect: true }).finally(() => setSigningIn(false));
                }}
                className="w-full min-h-[40px] rounded-xl border border-[#DCE1EA] bg-white text-xs font-bold text-neutral-700 hover:bg-neutral-50 cursor-pointer disabled:opacity-60"
              >
                Popup not working? Try Redirect Sign-In
              </button>

              {user && (
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="text-xs font-bold text-neutral-500 hover:text-neutral-800 hover:underline cursor-pointer pt-1"
                >
                  Sign out of {user.email}
                </button>
              )}
            </div>
          </div>
        </main>

        {toastMessage && (
          <div
            role="status"
            className="fixed bottom-5 right-4 left-4 sm:left-auto z-50 rounded-2xl apple-glass-dark text-white px-4 py-2.5 text-xs font-semibold shadow-2xl border border-white/10 max-w-sm mx-auto sm:mx-0 animate-toast-in"
          >
            {toastMessage}
          </div>
        )}
      </div>
    );
  }

  const renderNavContent = (isDrawer: boolean) => (
    <div className="flex flex-col h-full">
      <div className="px-4 h-14 sm:h-16 flex items-center justify-between gap-2 blinkit-header-gradient border-b border-black/[0.06] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <StoreLogo size="sm" decorative />
          <div className="min-w-0">
            <p className="text-sm font-extrabold text-neutral-950 leading-tight tracking-tight truncate">
              {storeSettings.storeName === 'Dhanlaxmi Kirana Store' ? (
                <>
                  Dhanlaxmi <span className="text-[#0C831F]">Kirana</span>
                </>
              ) : (
                storeSettings.storeName
              )}
            </p>
            <p className="text-[11px] text-neutral-500 truncate">Store Operations</p>
          </div>
        </div>
        {isDrawer && (
          <button
            ref={closeBtnRef}
            type="button"
            aria-label="Close admin menu"
            onClick={closeDrawer}
            className="apple-btn touch-target lg:hidden p-2 text-neutral-500 hover:bg-neutral-100 rounded-full cursor-pointer flex items-center justify-center"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav aria-label={isDrawer ? 'Mobile admin' : 'Admin'} className="flex-1 overflow-y-auto px-3 py-2.5 space-y-3">
        {NAV_GROUPS.map((groupName) => {
          const items = visibleNav.filter((item) => item.group === groupName);
          if (items.length === 0) return null;
          return (
            <div key={groupName} className="space-y-0.5">
              <p className="px-3 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-neutral-400">
                {groupName}
              </p>
              {items.map(({ id, label, Icon }) => {
                const active = effectiveSection === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setSection(id);
                      if (isDrawer) closeDrawer();
                    }}
                    className={`apple-btn w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-xs font-medium min-h-[38px] cursor-pointer ${
                      active
                        ? 'bg-[#0C831F] text-white font-bold shadow-sm shadow-[#0C831F]/25'
                        : 'text-neutral-700 hover:bg-[#F0F9F1]/70 hover:text-neutral-950'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{label}</span>
                    </span>
                    {id === 'orders' && pendingOrdersCount > 0 && (
                      <span
                        className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-mono-num font-extrabold flex items-center justify-center ${
                          active ? 'bg-white/20 text-white' : 'bg-[#0C831F] text-white'
                        }`}
                      >
                        {pendingOrdersCount}
                      </span>
                    )}
                    {id === 'inventory' && lowStockCount > 0 && (
                      <span
                        className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-mono-num font-extrabold flex items-center justify-center ${
                          active ? 'bg-amber-300 text-amber-950' : 'bg-amber-500 text-white'
                        }`}
                      >
                        {lowStockCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      {/* Role Access Switcher (Owner only), Storefront Jump & Separated Sign Out */}
      <div className="p-3.5 border-t border-black/[0.06] space-y-2.5 bg-neutral-50/90 shrink-0">
        {isVerifiedOwner ? (
          <div>
            <label
              htmlFor={isDrawer ? 'admin-role-select-drawer' : 'admin-role-select'}
              className="block text-[10.5px] font-semibold text-neutral-500 mb-1"
            >
              Active Role View (Owner Preview)
            </label>
            <SelectDropdown
              id={isDrawer ? 'admin-role-select-drawer' : 'admin-role-select'}
              value={activeStaffRole}
              onChange={(val) => setPreviewStaffRole(val)}
              ariaLabel="Active Role View"
              surface="white"
              size="sm"
              className="w-full min-h-[38px]"
              options={[
                { value: 'owner', label: 'Owner / Super Admin' },
                { value: 'manager', label: 'Manager' },
                { value: 'inventory_manager', label: 'Inventory Manager' },
                { value: 'order_manager', label: 'Order Manager' },
              ]}
            />
          </div>
        ) : (
          <div className="rounded-xl border border-[#EAECEF] bg-white px-3 py-2 text-[11px]">
            <p className="text-neutral-500 font-medium">Signed in role</p>
            <p className="font-extrabold text-neutral-900 capitalize">
              {activeStaffRole.replace('_', ' ')}
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            if (isDrawer) closeDrawer();
            onSwitchToStorefront();
          }}
          className="apple-btn-secondary touch-target w-full inline-flex items-center justify-center gap-2 rounded-full px-3.5 py-2 text-xs font-bold min-h-[40px] cursor-pointer"
        >
          <Store className="w-4 h-4 text-[#0C831F]" aria-hidden="true" />
          View Customer Store
        </button>

        <div className="pt-1.5 border-t border-black/[0.06]">
          <button
            type="button"
            onClick={() => {
              if (isDrawer) closeDrawer();
              void signOutUser();
            }}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-100 min-h-[38px] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh bg-[#F4F6FB] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 bg-white border-r border-black/[0.06] shrink-0 sticky top-0 h-dvh">
        {renderNavContent(false)}
      </aside>

      {/* Native Swipeable <dialog> Mobile Navigation Drawer (navigation-drawer) */}
      <dialog
        ref={drawerRef}
        id={drawerId}
        aria-label="Admin navigation drawer"
        className="nav-drawer-dialog lg:hidden"
      >
        <div ref={scrollerRef} className="nav-drawer-scroller">
          <aside ref={sheetRef} className="nav-drawer-sheet">
            {renderNavContent(true)}
          </aside>
        </div>
      </dialog>

      {/* Main Admin Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-14 sm:h-16 apple-glass border-b border-black/[0.06] px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open admin menu"
              aria-expanded={drawerOpen}
              aria-controls={drawerId}
              onClick={() => void openDrawer()}
              className="apple-btn touch-target lg:hidden p-2 rounded-full text-neutral-700 hover:bg-neutral-100 cursor-pointer flex items-center justify-center"
            >
              <Menu className="w-5 h-5" aria-hidden="true" />
            </button>
            <span className="lg:hidden inline-flex shrink-0">
              <StoreLogo size="xs" decorative />
            </span>
            <div className="text-xs sm:text-sm text-neutral-500 truncate">
              <span>Admin</span>
              <span className="mx-1.5 text-neutral-300">/</span>
              <span className="font-bold text-neutral-950 capitalize">
                {effectiveSection.replace('_', ' ')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSwitchToStorefront}
              className="apple-btn-secondary hidden sm:inline-flex lg:hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold min-h-[38px] cursor-pointer"
            >
              <Store className="w-3.5 h-3.5 text-[#0C831F]" aria-hidden="true" />
              Storefront
            </button>
            {user ? (
              <span
                className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-[#0C831F]/25 bg-[#F0F9F1] px-3 py-1.5 text-[11px] font-bold text-[#0A6B19] whitespace-nowrap"
              >
                <span className="w-2 h-2 rounded-full bg-[#0C831F]" aria-hidden="true" />
                Live SQL Auto-Save
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="apple-btn-primary touch-target inline-flex items-center gap-1.5 rounded-full px-3.5 sm:px-4 py-2 text-xs font-bold min-h-[38px] whitespace-nowrap cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Owner Sign In</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-3.5 sm:p-6 pb-24 lg:pb-8 max-w-7xl w-full mx-auto min-w-0">
          <div key={effectiveSection} className="animate-fade-up">
            {effectiveSection === 'overview' && (
              <AdminOverview onNavigate={(s) => setSection(s)} />
            )}
            {effectiveSection === 'orders' && <AdminOrders />}
            {effectiveSection === 'products' && <AdminProducts />}
            {effectiveSection === 'categories' && <AdminCategories />}
            {effectiveSection === 'inventory' && <AdminInventory />}
            {effectiveSection === 'customers' && <AdminCustomers />}
            {effectiveSection === 'payments' && <AdminPayments />}
            {effectiveSection === 'delivery' && <AdminDelivery />}
            {effectiveSection === 'offers' && <AdminOffers />}
            {effectiveSection === 'settings' && <AdminSettings />}
            {effectiveSection === 'staff' && <AdminStaff />}
          </div>
        </main>
      </div>

      {/* Solid White Mobile-First Bottom Navigation Bar (prevents text bleed-through) */}
      <nav
        aria-label="Mobile admin quick links"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-[#EAECEF] shadow-[0_-4px_16px_rgba(15,23,42,0.08)] safe-bottom-bar grid items-center"
        style={{
          gridTemplateColumns: `repeat(${mobileQuickTabs.length + 1}, minmax(0, 1fr))`,
        }}
      >
        {mobileQuickTabs.map(({ id, shortLabel, Icon }) => {
          const active = effectiveSection === id;
          const badge =
            id === 'orders' && pendingOrdersCount > 0
              ? pendingOrdersCount
              : id === 'inventory' && lowStockCount > 0
                ? lowStockCount
                : 0;
          const isLowStockBadge = id === 'inventory';

          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => setSection(id)}
              className={`apple-btn relative flex flex-col items-center justify-center py-1.5 min-h-[48px] cursor-pointer ${
                active ? 'text-[#0C831F] font-bold' : 'text-neutral-500 hover:text-neutral-800'
              }`}
            >
              <span className="relative inline-flex">
                <Icon
                  className={`w-5 h-5 transition-transform duration-150 ${active ? 'scale-105' : ''}`}
                  aria-hidden="true"
                />
                {badge > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full text-white text-[9px] font-mono-num font-extrabold flex items-center justify-center ${
                      isLowStockBadge ? 'bg-amber-500' : 'bg-[#0C831F]'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </span>
              <span className="text-[10px] mt-0.5 leading-none truncate max-w-full px-1">
                {shortLabel}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          aria-expanded={drawerOpen}
          aria-controls={drawerId}
          onClick={() => void openDrawer()}
          className="apple-btn flex flex-col items-center justify-center py-1.5 min-h-[48px] text-neutral-500 hover:text-neutral-800 cursor-pointer"
        >
          <Menu className="w-5 h-5" aria-hidden="true" />
          <span className="text-[10px] mt-0.5 leading-none">More</span>
        </button>
      </nav>

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-5 right-4 lg:right-5 z-50 rounded-full apple-glass-dark text-white px-4 py-2.5 text-xs font-semibold shadow-2xl border border-white/10 max-w-xs animate-toast-in"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
};
