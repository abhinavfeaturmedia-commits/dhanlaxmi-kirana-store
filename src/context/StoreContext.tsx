import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import {
  SEED_BANNERS,
  SEED_BRANDS,
  SEED_CATEGORIES,
  SEED_COUPONS,
  SEED_DELIVERY_ZONES,
  SEED_ORDERS,
  SEED_PRODUCTS,
  SEED_RECIPES,
  SEED_STORE_SETTINGS,
  isBootstrappedOwnerEmail,
} from '../data/seedCatalog';
import {
  calculateCartTotals,
  canTransitionOrderStatus,
  getProductVariant,
  makeCategorySlug,
  normalizeProductPricingAndStock,
  type BulkCsvProductRow,
  type CartCalculationResult,
} from '../utils/pricing';
import { parseApiJsonResponse, tryReadOptionalJson } from '../utils/http';
import type {
  AdminPaymentPageResponse,
  AuditLogEntry,
  Banner,
  Brand,
  CartItem,
  Category,
  CodCollectionMethod,
  Coupon,
  CustomerRecord,
  DeliveryAddress,
  DeliveryDriverSession,
  DeliveryZone,
  InventoryMovement,
  InventoryMovementType,
  LocationSource,
  Order,
  OrderStatus,
  PaginatedResponse,
  PaymentMethod,
  PaymentRecord,
  Product,
  ProductPageResponse,
  RecipeIdea,
  RefundRecord,
  SavedAddress,
  StaffMember,
  StaffRole,
  StoreSettings,
} from '../types/commerce';
import type { DashboardAnalyticsResult, DashboardDateRange } from '../utils/dashboardAnalytics';
import {
  normalizeIndianPhone,
  type DriverOrderView,
} from '../utils/deliveryAuth';
import {
  calculateDistanceKm,
  getStoreCoords,
  sanitizeCoords,
  sanitizeLocationSource,
} from '../utils/location';

const SEED_ORDER_IDS = new Set(SEED_ORDERS.map((o) => o.id));

const STORAGE_KEYS = {
  cart: 'dhanlaxmi_kirana_cart_v1',
  coupon: 'dhanlaxmi_kirana_coupon_v1',
  addresses: 'dhanlaxmi_kirana_addresses_v1',
  recentSearches: 'dhanlaxmi_kirana_recent_searches_v1',
  selectedPincode: 'dhanlaxmi_kirana_pincode_v1',
  selectedLocation: 'dhanlaxmi_kirana_location_v1',
  selectedAddressId: 'dhanlaxmi_kirana_address_id_v1',
  orders: 'dhanlaxmi_kirana_orders_v1',
  wishlist: 'dhanlaxmi_kirana_wishlist_v1',
  notifyOutOfStock: 'dhanlaxmi_kirana_notify_v1',
  vegOnly: 'dhanlaxmi_kirana_veg_only_v1',
  appearance: 'dhanlaxmi_kirana_appearance_v1',
  bookmarkedRecipes: 'dhanlaxmi_kirana_recipes_v1',
  deliveryDriverSession: 'dhanlaxmi_kirana_delivery_session_v1',
  driverToken: 'dhanlaxmi_kirana_driver_token_v1',
} as const;

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function mergeOrderArrays(base: Order[], incoming: Order[]): Order[] {
  const map = new Map<string, Order>();
  for (const o of base) map.set(o.id, o);
  for (const o of incoming) map.set(o.id, o);
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}

function mapDriverViewToOrder(view: DriverOrderView): Order {
  return {
    id: view.id,
    orderNumber: view.orderNumber,
    userId: view.assignedDriverId || 'driver-view',
    customerName: view.customerName,
    customerPhone: view.customerPhone,
    deliveryAddress: view.deliveryAddress,
    itemsSnapshot: view.bagItems.map((b, i) => ({
      id: `${view.id}-li-${i + 1}`,
      orderId: view.id,
      productId: `bag-${i}`,
      productName: b.productName,
      brand: '',
      variantId: 'v-default',
      variantLabel: b.variantLabel,
      imageUrl: '',
      quantity: b.quantity,
      mrp: 0,
      unitPrice: 0,
      taxPercent: 0,
      lineTotal: 0,
    })),
    subtotal: view.grandTotal,
    mrpTotal: view.grandTotal,
    discountTotal: 0,
    deliveryFee: 0,
    taxTotal: 0,
    grandTotal: view.grandTotal,
    paymentMethod: view.paymentMethod,
    paymentStatus: view.paymentStatus,
    paymentTransactionId: view.paymentTransactionId,
    codCollectionMethod: view.codCollectionMethod,
    collectedByDriverId: view.collectedByDriverId,
    collectedByDriverName: view.collectedByDriverName,
    collectedAt: view.collectedAt,
    failureReason: view.failureReason,
    status: view.status,
    statusHistory: view.statusHistory,
    estimatedDeliveryMins: view.estimatedDeliveryMins,
    inventoryDeducted: true,
    idempotencyKey: view.id,
    assignedDriverId: view.assignedDriverId,
    assignedDriverName: view.assignedDriverName,
    assignedDriverPhone: view.assignedDriverPhone,
    createdAt: view.createdAt,
    updatedAt: view.updatedAt,
  };
}

function sanitizeStoredAddresses(rawList: SavedAddress[]): SavedAddress[] {
  return rawList.filter((addr) => {
    // Drop legacy uncustomized guest prefill pointing to Store's own Rankala Tower address
    if (
      addr.id === 'addr-default-home' &&
      !addr.fullName?.trim() &&
      (addr.houseFlat === '2010, A Ward' || addr.pincode === '560038')
    ) {
      return false;
    }
    return true;
  });
}

export interface PaymentGatewayHealth {
  paymentMode: 'live_razorpay' | 'isolated_demo';
  razorpayKeyId: string | null;
  storeUpiId: string;
}

export interface SelectedLocationPin {
  lat: number;
  lng: number;
  distanceKm?: number;
  locationSource?: LocationSource;
  label?: string;
  street?: string;
  area?: string;
  city?: string;
  pincode?: string;
}

interface StoreContextValue {
  // Auth & Firebase
  user: User | null;
  authReady: boolean;
  authError: string | null;
  clearAuthError: () => void;
  staffRoleChecking: boolean;
  firebaseSynced: boolean;
  paymentHealth: PaymentGatewayHealth;
  activeStaffRole: StaffRole | null;
  isVerifiedOwner: boolean;
  driverToken: string | null;
  setPreviewStaffRole: (role: StaffRole) => void;
  signInWithGoogle: (options?: { preferRedirect?: boolean }) => Promise<boolean>;
  signOutUser: () => Promise<void>;

  // Storefront data
  categories: Category[];
  brands: Brand[];
  products: Product[];
  banners: Banner[];
  coupons: Coupon[];
  deliveryZones: DeliveryZone[];
  storeSettings: StoreSettings;
  orders: Order[];
  payments: PaymentRecord[];
  refunds: RefundRecord[];
  customers: CustomerRecord[];
  movements: InventoryMovement[];
  staff: StaffMember[];
  auditLogs: AuditLogEntry[];
  restockDemandCounts: Record<string, number>;
  dbCounts: { totalProducts: number; totalCustomers: number; totalOrders: number };
  syncVersions: { catalogVersion: string; ordersVersion: string };
  fetchProductsPage: (params?: {
    category?: string;
    search?: string;
    dietary?: string;
    inStock?: boolean;
    onlyDeals?: boolean;
    brand?: string;
    subcategory?: string;
    sort?: string;
    page?: number;
    limit?: number;
    includeArchived?: boolean;
    activeOnly?: boolean;
  }) => Promise<ProductPageResponse>;
  fetchAdminCustomersPage: (params?: {
    search?: string;
    page?: number;
    limit?: number;
  }) => Promise<PaginatedResponse<CustomerRecord>>;
  fetchCustomerOrdersByPhone: (phone: string) => Promise<Order[]>;
  fetchAdminOrdersPage: (params?: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) => Promise<PaginatedResponse<Order>>;
  fetchAdminPaymentsPage: (params?: {
    method?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) => Promise<AdminPaymentPageResponse>;
  fetchAdminMovementsPage: (params?: {
    page?: number;
    limit?: number;
  }) => Promise<PaginatedResponse<InventoryMovement>>;
  fetchAdminOverviewMetrics: (params?: {
    range?: DashboardDateRange;
    customStart?: string;
    customEnd?: string;
  }) => Promise<DashboardAnalyticsResult | null>;
  uploadMediaImage: (
    file: Blob,
    folder?: 'products' | 'categories' | 'banners'
  ) => Promise<{ url: string; key: string }>;

  // Customer experience state
  recipes: RecipeIdea[];
  cart: CartItem[];
  cartCouponCode: string;
  selectedPincode: string;
  selectedLocation: SelectedLocationPin | null;
  selectedAddressId: string | null;
  savedAddresses: SavedAddress[];
  recentSearches: string[];
  wishlistIds: string[];
  notifyOutOfStockIds: string[];
  vegOnlyPreference: boolean;
  appearanceMode: 'light' | 'dark';
  bookmarkedRecipeIds: string[];
  totalLifetimeSavings: number;
  deliveryDriverSession: DeliveryDriverSession | null;
  cartSummary: CartCalculationResult;
  setSelectedPincode: (pincode: string) => void;
  setSelectedAddressId: (addressId: string | null) => void;
  setSelectedLocation: (
    location:
      | SelectedLocationPin
      | null
      | ((prev: SelectedLocationPin | null) => SelectedLocationPin | null)
  ) => void;
  applyDeliverySelection: (selection: {
    pincode?: string;
    location: SelectedLocationPin | null;
    addressId?: string | null;
  }) => void;
  setCartCouponCode: (code: string) => void;
  addToCart: (productId: string, variantId?: string, qty?: number) => void;
  updateCartQty: (productId: string, variantId: string, qty: number) => void;
  removeFromCart: (productId: string, variantId: string) => void;
  clearCart: () => void;
  reorderFromOrder: (order: Order) => void;
  addRecipeToCart: (recipeId: string) => void;
  toggleWishlist: (productId: string) => void;
  toggleNotifyOutOfStock: (productId: string) => void;
  setVegOnlyPreference: (vegOnly: boolean) => void;
  setAppearanceMode: (mode: 'light' | 'dark') => void;
  toggleBookmarkRecipe: (recipeId: string) => void;
  deliverySignInWithPin: (
    phone: string,
    pin: string
  ) => Promise<{ ok: boolean; error?: string; driver?: DeliveryDriverSession }>;
  deliverySignInWithGoogle: () => Promise<{
    ok: boolean;
    error?: string;
    driver?: DeliveryDriverSession;
  }>;
  deliverySignOut: () => Promise<void>;
  addRecentSearch: (term: string) => void;
  clearRecentSearches: () => void;
  saveAddress: (address: DeliveryAddress) => Promise<SavedAddress>;
  deleteAddress: (addressId: string) => Promise<void>;

  // Order placement & lifecycle
  placeOrder: (params: {
    customerName: string;
    customerPhone: string;
    deliveryAddress: DeliveryAddress;
    paymentMethod: PaymentMethod;
    paymentStatus: Order['paymentStatus'];
    paymentTransactionId?: string;
    gatewayOrderId?: string;
    isDemoPayment?: boolean;
    idempotencyKey: string;
    validatedCalculation: CartCalculationResult;
    riderTip?: number;
    deliveryDayIso?: string;
    deliverySlotId?: string;
    deliverySlotLabel?: string;
    saveAddressForFuture?: boolean;
  }) => Promise<Order>;
  cancelCustomerOrder: (orderId: string) => Promise<void>;
  verifyUpiPayment: (
    orderId: string,
    decision: 'approve' | 'reject',
    reason?: string
  ) => Promise<void>;

  // Admin & Driver operations
  upsertProduct: (product: Product) => Promise<void>;
  deleteOrArchiveProduct: (productId: string, archiveOnly?: boolean) => Promise<void>;
  bulkImportProducts: (rows: BulkCsvProductRow[]) => Promise<number>;
  upsertCategory: (category: Category) => Promise<void>;
  reorderCategory: (categoryId: string, direction: 'up' | 'down') => Promise<void>;
  deleteCategory: (categoryId: string) => Promise<void>;
  adjustInventory: (params: {
    productId: string;
    variantId?: string;
    type: InventoryMovementType;
    quantity: number;
    reason: string;
  }) => Promise<void>;
  updateOrderStatus: (orderId: string, nextStatus: OrderStatus, note?: string) => Promise<void>;
  assignOrderDriver: (orderId: string, driverId: string) => Promise<void>;
  claimDeliveryOrder: (orderId: string) => Promise<void>;
  startDeliveryOrder: (orderId: string) => Promise<void>;
  unclaimDeliveryOrder: (orderId: string, reason?: string) => Promise<void>;
  failDeliveryOrder: (orderId: string, reason: string) => Promise<void>;
  updateDeliveryOrderPin: (params: {
    orderId: string;
    lat: number;
    lng: number;
    saveToCustomerAddress?: boolean;
  }) => Promise<{ ok: boolean; order?: Order; error?: string }>;
  completeDeliveryOrder: (params: {
    orderId: string;
    collectionMethod?: CodCollectionMethod;
    transactionRef?: string;
    gatewayOrderId?: string;
    isDemoPayment?: boolean;
  }) => Promise<{ ok: boolean; order?: Order; error?: string }>;
  updateOrderDeliveryDetails: (orderId: string, address: DeliveryAddress) => Promise<void>;
  initiateOrderRefund: (
    orderId: string,
    amount: number,
    reason: string,
    options?: { cancelAndRestock?: boolean }
  ) => Promise<RefundRecord>;
  togglePaymentReconciled: (paymentId: string) => Promise<void>;
  upsertDeliveryZone: (zone: DeliveryZone) => Promise<void>;
  deleteDeliveryZone: (zoneId: string) => Promise<void>;
  upsertCoupon: (coupon: Coupon) => Promise<void>;
  deleteCoupon: (couponId: string) => Promise<void>;
  upsertBanner: (banner: Banner) => Promise<void>;
  deleteBanner: (bannerId: string) => Promise<void>;
  updateStoreSettings: (next: Partial<StoreSettings>) => Promise<void>;
  upsertStaffMember: (member: StaffMember) => Promise<void>;
  deleteStaffMember: (staffId: string) => Promise<void>;
  toastMessage: string | null;
  showToast: (msg: string) => void;
}

const StoreContext = createContext<StoreContextValue | null>(null);

function formatFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  if (code === 'auth/unauthorized-domain') {
    return `Domain "${host}" is not allowed in Firebase Authentication (${code}). Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.`;
  }
  if (code === 'auth/popup-blocked') {
    return `Google sign-in popup was blocked by your browser (${code}). Tap "Try Redirect Sign-In" below or allow popups for this site.`;
  }
  if (code === 'auth/popup-closed-by-user') {
    return `Google sign-in window closed before finishing (${code}). Try again or tap "Try Redirect Sign-In" below.`;
  }
  if (code === 'auth/cancelled-popup-request') {
    return `Previous sign-in window was cancelled (${code}). Please tap Sign In with Google once more.`;
  }
  if (code === 'auth/operation-not-allowed') {
    return `Google Sign-In is turned off in Firebase Console (${code}). Enable Google under Authentication → Sign-in method.`;
  }
  if (code === 'auth/network-request-failed') {
    return `Network error while contacting Google (${code}). Check your internet connection and retry.`;
  }
  if (code === 'auth/web-storage-unsupported') {
    return `Your browser blocked login storage (${code}). Open this page in regular Chrome (not Incognito) with cookies allowed.`;
  }
  if (code === 'auth/invalid-api-key' || code === 'auth/api-key-not-valid.-please-pass-a-valid-api-key.') {
    return `Firebase API key error (${code}). Check firebase-applet-config.json or API key restrictions in Google Cloud.`;
  }
  if (code) {
    return `Google sign-in failed (${code}). Please try again or use Redirect Sign-In.`;
  }
  const msg = err instanceof Error && err.message ? err.message : 'Unable to complete Google sign-in.';
  return msg;
}

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [staffRoleChecking, setStaffRoleChecking] = useState(false);
  const [firebaseSynced, setFirebaseSynced] = useState(false);
  const [previewStaffRole, setPreviewStaffRole] = useState<StaffRole>('owner');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [paymentHealth, setPaymentHealth] = useState<PaymentGatewayHealth>({
    paymentMode: 'isolated_demo',
    razorpayKeyId: null,
    storeUpiId: SEED_STORE_SETTINGS.upiId,
  });

  // Catalog state
  const [categories, setCategories] = useState<Category[]>(SEED_CATEGORIES);
  const [brands] = useState<Brand[]>(SEED_BRANDS);
  const [products, setProducts] = useState<Product[]>(() =>
    SEED_PRODUCTS.map(normalizeProductPricingAndStock)
  );
  const [banners, setBanners] = useState<Banner[]>(SEED_BANNERS);
  const [coupons, setCoupons] = useState<Coupon[]>(SEED_COUPONS);
  const [deliveryZones, setDeliveryZones] = useState<DeliveryZone[]>(SEED_DELIVERY_ZONES);
  const [storeSettings, setStoreSettings] = useState<StoreSettings>(SEED_STORE_SETTINGS);
  const [restockDemandCounts, setRestockDemandCounts] = useState<Record<string, number>>({});

  // Operations state (empty for anonymous visitors — populated only after role-verified API/Firestore load)
  const [orders, setOrders] = useState<Order[]>(() => {
    const saved = readStorage<Order[]>(STORAGE_KEYS.orders, []);
    return saved.filter((o) => !SEED_ORDER_IDS.has(o.id));
  });
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [refunds, setRefunds] = useState<RefundRecord[]>([]);
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // Customer persisted state
  const [cart, setCart] = useState<CartItem[]>(() => readStorage<CartItem[]>(STORAGE_KEYS.cart, []));
  const [cartCouponCode, setCartCouponCodeState] = useState<string>(() =>
    readStorage<string>(STORAGE_KEYS.coupon, '')
  );
  const [selectedPincode, setSelectedPincodeState] = useState<string>(() => {
    const stored = readStorage<string>(STORAGE_KEYS.selectedPincode, '416012');
    return stored === '560038' ? '416012' : stored;
  });
  const [selectedLocation, setSelectedLocationState] = useState<SelectedLocationPin | null>(() => {
    const stored = readStorage<SelectedLocationPin | null>(STORAGE_KEYS.selectedLocation, null);
    if (!stored) return null;
    const clean = sanitizeCoords(stored.lat, stored.lng);
    if (!clean) return null;
    return {
      ...stored,
      lat: clean.lat,
      lng: clean.lng,
      locationSource: sanitizeLocationSource(stored.locationSource),
    };
  });
  const [selectedAddressId, setSelectedAddressIdState] = useState<string | null>(() =>
    readStorage<string | null>(STORAGE_KEYS.selectedAddressId, null)
  );
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>(() =>
    sanitizeStoredAddresses(readStorage<SavedAddress[]>(STORAGE_KEYS.addresses, []))
  );
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    readStorage<string[]>(STORAGE_KEYS.recentSearches, [])
  );
  const [wishlistIds, setWishlistIds] = useState<string[]>(() =>
    readStorage<string[]>(STORAGE_KEYS.wishlist, [])
  );
  const [notifyOutOfStockIds, setNotifyOutOfStockIds] = useState<string[]>(() =>
    readStorage<string[]>(STORAGE_KEYS.notifyOutOfStock, [])
  );
  const [vegOnlyPreference, setVegOnlyPreferenceState] = useState<boolean>(() =>
    readStorage<boolean>(STORAGE_KEYS.vegOnly, false)
  );
  const [appearanceMode, setAppearanceModeState] = useState<'light' | 'dark'>(() =>
    readStorage<'light' | 'dark'>(STORAGE_KEYS.appearance, 'light')
  );
  const [bookmarkedRecipeIds, setBookmarkedRecipeIds] = useState<string[]>(() =>
    readStorage<string[]>(STORAGE_KEYS.bookmarkedRecipes, [])
  );
  const [storedDeliverySession, setStoredDeliverySession] =
    useState<DeliveryDriverSession | null>(() =>
      readStorage<DeliveryDriverSession | null>(STORAGE_KEYS.deliveryDriverSession, null)
    );
  const [driverToken, setDriverToken] = useState<string | null>(() =>
    readStorage<string | null>(STORAGE_KEYS.driverToken, null)
  );

  const alertedRestocksRef = useRef<Set<string>>(new Set());
  const cartRef = useRef<CartItem[]>(cart);
  cartRef.current = cart;
  const [dbCounts, setDbCounts] = useState({
    totalProducts: SEED_PRODUCTS.length,
    totalCustomers: 0,
    totalOrders: 0,
  });
  const [syncVersions, setSyncVersions] = useState({
    catalogVersion: '1',
    ordersVersion: '1',
  });
  const syncVersionsRef = useRef<{ catalogVersion: string; ordersVersion: string }>({
    catalogVersion: '1',
    ordersVersion: '1',
  });
  const lastSyncCheckRef = useRef<number>(0);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 3600);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  // Persist customer UI state across refreshes
  useEffect(() => writeStorage(STORAGE_KEYS.cart, cart), [cart]);
  useEffect(() => writeStorage(STORAGE_KEYS.coupon, cartCouponCode), [cartCouponCode]);
  useEffect(() => writeStorage(STORAGE_KEYS.selectedPincode, selectedPincode), [selectedPincode]);
  useEffect(() => writeStorage(STORAGE_KEYS.selectedLocation, selectedLocation), [selectedLocation]);
  useEffect(() => writeStorage(STORAGE_KEYS.selectedAddressId, selectedAddressId), [selectedAddressId]);
  useEffect(() => {
    const pin = selectedLocation?.pincode?.trim();
    if (pin && /^[1-9][0-9]{5}$/.test(pin)) {
      setSelectedPincodeState(pin);
    }
  }, [selectedLocation?.pincode]);
  useEffect(() => writeStorage(STORAGE_KEYS.addresses, savedAddresses), [savedAddresses]);
  useEffect(() => writeStorage(STORAGE_KEYS.recentSearches, recentSearches), [recentSearches]);
  useEffect(
    () =>
      writeStorage(
        STORAGE_KEYS.orders,
        orders.filter((o) => !SEED_ORDER_IDS.has(o.id))
      ),
    [orders]
  );
  useEffect(() => writeStorage(STORAGE_KEYS.wishlist, wishlistIds), [wishlistIds]);
  useEffect(
    () => writeStorage(STORAGE_KEYS.notifyOutOfStock, notifyOutOfStockIds),
    [notifyOutOfStockIds]
  );
  useEffect(() => writeStorage(STORAGE_KEYS.vegOnly, vegOnlyPreference), [vegOnlyPreference]);
  useEffect(() => writeStorage(STORAGE_KEYS.appearance, appearanceMode), [appearanceMode]);
  useEffect(
    () => writeStorage(STORAGE_KEYS.bookmarkedRecipes, bookmarkedRecipeIds),
    [bookmarkedRecipeIds]
  );
  useEffect(
    () => writeStorage(STORAGE_KEYS.deliveryDriverSession, storedDeliverySession),
    [storedDeliverySession]
  );
  useEffect(() => writeStorage(STORAGE_KEYS.driverToken, driverToken), [driverToken]);

  // Sync root dark/light scheme attribute for native browser UI + CSS theme tokens
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.theme = appearanceMode;
    document.documentElement.style.colorScheme = appearanceMode;
  }, [appearanceMode]);

  // Fetch backend health
  useEffect(() => {
    fetch('/api/health')
      .then((r) =>
        tryReadOptionalJson<{
          paymentMode?: PaymentGatewayHealth['paymentMode'];
          razorpayKeyId?: string | null;
          storeUpiId?: string;
        }>(r)
      )
      .then((data) => {
        if (data?.paymentMode) {
          setPaymentHealth({
            paymentMode: data.paymentMode,
            razorpayKeyId: data.razorpayKeyId || null,
            storeUpiId: data.storeUpiId || SEED_STORE_SETTINGS.upiId,
          });
        }
      })
      .catch(() => {
        // Offline safe
      });
  }, []);

  // Listen for Firebase Auth state and complete any pending mobile redirect sign-in
  useEffect(() => {
    let active = true;
    void getRedirectResult(auth)
      .then((res) => {
        if (!active || !res?.user) return;
        setAuthError(null);
        setUser(res.user);
        setAuthReady(true);
        showToast(`Signed in as ${res.user.displayName || res.user.email}`);
      })
      .catch((err) => {
        if (!active) return;
        console.error('Google redirect sign-in failed:', err);
        const msg = formatFirebaseAuthError(err);
        setAuthError(msg);
        showToast(msg);
      });

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (!active) return;
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [showToast]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const buildAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (user) {
      try {
        const token = await user.getIdToken();
        if (token) headers.Authorization = `Bearer ${token}`;
      } catch {
        // Ignore token refresh errors offline
      }
    }
    if (driverToken) headers['X-Driver-Token'] = driverToken;
    return headers;
  }, [user, driverToken]);

  // Load public catalog from Cloudflare Worker + Turso SQL backend
  const fetchServerCatalog = useCallback(async () => {
    try {
      const res = await fetch('/api/catalog');
      const data = await tryReadOptionalJson<{
        products?: Product[];
        totalProducts?: number;
        categories?: Category[];
        banners?: Banner[];
        coupons?: Coupon[];
        deliveryZones?: DeliveryZone[];
        storeSettings?: StoreSettings;
        restockDemandCounts?: Record<string, number>;
        restockedNotices?: Array<{ productId: string; productName: string }>;
        catalogVersion?: string;
      }>(res);
      if (!data) return;
      if (data.categories?.length) setCategories(data.categories);
      if (data.products?.length) {
        setProducts(data.products.map(normalizeProductPricingAndStock));
      }
      if (typeof data.totalProducts === 'number') {
        const totalProd = data.totalProducts;
        setDbCounts((prev) => ({ ...prev, totalProducts: totalProd }));
      }
      if (data.banners?.length) setBanners(data.banners);
      if (data.coupons?.length) setCoupons(data.coupons);
      if (Array.isArray(data.deliveryZones)) setDeliveryZones(data.deliveryZones);
      if (data.storeSettings?.storeName) setStoreSettings(data.storeSettings);
      if (data.restockDemandCounts) setRestockDemandCounts(data.restockDemandCounts);
      if (data.catalogVersion) {
        const ver = String(data.catalogVersion);
        syncVersionsRef.current = { ...syncVersionsRef.current, catalogVersion: ver };
        setSyncVersions((prev) => ({ ...prev, catalogVersion: ver }));
      }
      setFirebaseSynced(true);

      if (data.restockedNotices?.length && notifyOutOfStockIds.length > 0) {
        for (const notice of data.restockedNotices) {
          if (
            notifyOutOfStockIds.includes(notice.productId) &&
            !alertedRestocksRef.current.has(notice.productId)
          ) {
            alertedRestocksRef.current.add(notice.productId);
            showToast(`Back in stock: ${notice.productName}!`);
            break;
          }
        }
      }
    } catch {
      // Offline resilient fallback uses local seed/state
    }
  }, [notifyOutOfStockIds, showToast]);

  useEffect(() => {
    void fetchServerCatalog();
  }, [fetchServerCatalog]);

  const matchedStaffRow = useMemo(() => {
    if (!user?.email || !user.emailVerified) return null;
    return (
      staff.find(
        (s) =>
          s.active &&
          (s.firebaseUid === user.uid || s.email.toLowerCase() === user.email!.toLowerCase())
      ) || null
    );
  }, [user, staff]);

  const isVerifiedOwner = Boolean(
    user?.emailVerified &&
      (isBootstrappedOwnerEmail(user.email) || matchedStaffRow?.role === 'owner')
  );

  const googleStaffMatch = useMemo(() => {
    if (!matchedStaffRow || isVerifiedOwner) return null;
    return matchedStaffRow;
  }, [matchedStaffRow, isVerifiedOwner]);

  const deliveryDriverSession = useMemo<DeliveryDriverSession | null>(() => {
    if (googleStaffMatch?.role === 'delivery_driver') {
      return {
        driverId: googleStaffMatch.firebaseUid || googleStaffMatch.id,
        name: googleStaffMatch.name,
        phone: googleStaffMatch.phone || '',
        email: googleStaffMatch.email,
        authMode: 'google',
      };
    }
    if (storedDeliverySession && driverToken) {
      const matched = staff.find(
        (s) =>
          s.id === storedDeliverySession.driverId ||
          s.firebaseUid === storedDeliverySession.driverId
      );
      if (matched && (!matched.active || matched.role !== 'delivery_driver')) {
        return null;
      }
      return matched
        ? {
            ...storedDeliverySession,
            driverId: matched.firebaseUid || matched.id,
            name: matched.name,
            phone: matched.phone || storedDeliverySession.phone,
            email: matched.email,
          }
        : storedDeliverySession;
    }
    return null;
  }, [googleStaffMatch, storedDeliverySession, driverToken, staff]);

  // Compute effective staff role — strictly null when unauthenticated!
  const activeStaffRole = useMemo<StaffRole | null>(() => {
    if (isVerifiedOwner) {
      return previewStaffRole;
    }
    if (googleStaffMatch) {
      return googleStaffMatch.role;
    }
    if (deliveryDriverSession) {
      return 'delivery_driver';
    }
    return null;
  }, [isVerifiedOwner, previewStaffRole, googleStaffMatch, deliveryDriverSession]);

  const canWriteCloudAsStaff = Boolean(
    user &&
      user.emailVerified &&
      (isVerifiedOwner || (googleStaffMatch && googleStaffMatch.role !== 'delivery_driver'))
  );

  const canWriteCloudAsDriver = Boolean(
    user && user.emailVerified && googleStaffMatch?.role === 'delivery_driver'
  );

  // Role-scoped data loaders powered purely by Turso SQL + Cloudflare Worker API
  const refreshServerScopedData = useCallback(async () => {
    const headers = await buildAuthHeaders();
    const isCustomerAuthed = Boolean(user && user.emailVerified);

    try {
      const loaders: Array<Promise<void>> = [];

      if (canWriteCloudAsStaff) {
        loaders.push(
          fetch('/api/admin/snapshot', { headers, credentials: 'same-origin' })
            .then((res) =>
              tryReadOptionalJson<{
                orders?: Order[];
                payments?: PaymentRecord[];
                refunds?: RefundRecord[];
                customers?: CustomerRecord[];
                movements?: InventoryMovement[];
                auditLogs?: AuditLogEntry[];
                staff?: StaffMember[];
                counts?: { totalCustomers?: number; totalOrders?: number };
              }>(res)
            )
            .then((snap) => {
              if (!snap) return;
              if (snap.orders) setOrders((prev) => mergeOrderArrays(prev, snap.orders!));
              if (snap.payments) setPayments(snap.payments);
              if (snap.refunds) setRefunds(snap.refunds);
              if (snap.customers) setCustomers(snap.customers);
              if (snap.movements) setMovements(snap.movements);
              if (snap.auditLogs) setAuditLogs(snap.auditLogs);
              if (snap.staff) setStaff(snap.staff);
              if (snap.counts) {
                setDbCounts((prev) => ({
                  ...prev,
                  ...(typeof snap.counts?.totalCustomers === 'number'
                    ? { totalCustomers: snap.counts.totalCustomers }
                    : {}),
                  ...(typeof snap.counts?.totalOrders === 'number'
                    ? { totalOrders: snap.counts.totalOrders }
                    : {}),
                }));
              }
            })
        );
      } else if (deliveryDriverSession && driverToken) {
        loaders.push(
          fetch('/api/delivery/orders', { headers, credentials: 'same-origin' })
            .then((res) => tryReadOptionalJson<{ orders?: DriverOrderView[] }>(res))
            .then((data) => {
              if (!data?.orders) return;
              const mapped = data.orders.map(mapDriverViewToOrder);
              setOrders((prev) =>
                mergeOrderArrays(prev.filter((o) => !SEED_ORDER_IDS.has(o.id)), mapped)
              );
            })
        );
      } else if (isCustomerAuthed) {
        loaders.push(
          fetch('/api/customer/orders', { headers, credentials: 'same-origin' })
            .then((res) => tryReadOptionalJson<{ orders?: Order[] }>(res))
            .then((data) => {
              if (data?.orders) {
                setOrders((prev) =>
                  mergeOrderArrays(prev.filter((o) => !SEED_ORDER_IDS.has(o.id)), data.orders!)
                );
              }
            })
        );
      }

      if (isCustomerAuthed) {
        loaders.push(
          fetch('/api/customer/addresses', { headers, credentials: 'same-origin' })
            .then((res) => tryReadOptionalJson<{ addresses?: SavedAddress[] }>(res))
            .then((data) => {
              if (!data?.addresses?.length) return;
              setSavedAddresses((prev) => {
                const merged = new Map<string, SavedAddress>();
                for (const a of prev) merged.set(a.id, a);
                for (const a of data.addresses!) merged.set(a.id, a);
                return Array.from(merged.values());
              });
            })
        );

        loaders.push(
          fetch('/api/customer/preferences', { headers, credentials: 'same-origin' })
            .then((res) =>
              tryReadOptionalJson<{
                preferences?: {
                  wishlistIds?: string[];
                  vegOnlyPreference?: boolean;
                  bookmarkedRecipeIds?: string[];
                  notifyOutOfStockIds?: string[];
                };
              }>(res)
            )
            .then((data) => {
              const p = data?.preferences;
              if (!p) return;
              if (Array.isArray(p.wishlistIds)) setWishlistIds(p.wishlistIds);
              if (typeof p.vegOnlyPreference === 'boolean') {
                setVegOnlyPreferenceState(p.vegOnlyPreference);
              }
              if (Array.isArray(p.bookmarkedRecipeIds)) {
                setBookmarkedRecipeIds(p.bookmarkedRecipeIds);
              }
              if (Array.isArray(p.notifyOutOfStockIds)) {
                setNotifyOutOfStockIds(p.notifyOutOfStockIds);
              }
            })
        );

        loaders.push(
          fetch('/api/customer/cart', { headers, credentials: 'same-origin' })
            .then((res) =>
              tryReadOptionalJson<{ items?: CartItem[]; couponCode?: string }>(res)
            )
            .then((data) => {
              if (!data?.items?.length || cartRef.current.length > 0) return;
              setCart(data.items);
              if (data.couponCode) setCartCouponCodeState(data.couponCode);
            })
        );
      }

      await Promise.allSettled(loaders);
    } catch {
      // Offline resilient
    }
  }, [
    buildAuthHeaders,
    canWriteCloudAsStaff,
    deliveryDriverSession,
    driverToken,
    user,
  ]);

  useEffect(() => {
    void refreshServerScopedData();
  }, [refreshServerScopedData]);

  // Resolve non-owner Google staff/driver role directly from Worker SQL (no Firestore read)
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || isVerifiedOwner) {
      setStaffRoleChecking(false);
      return;
    }
    let active = true;
    setStaffRoleChecking(true);
    void user
      .getIdToken()
      .then((token) =>
        fetch('/api/auth/staff-role', {
          headers: { Authorization: `Bearer ${token}` },
        })
      )
      .then((res) => tryReadOptionalJson<{ staffMember?: StaffMember | null }>(res))
      .then((data) => {
        if (!active || !data?.staffMember) return;
        const member = data.staffMember;
        setStaff((prev) => {
          const exists = prev.some((s) => s.id === member.id);
          return exists ? prev.map((s) => (s.id === member.id ? member : s)) : [...prev, member];
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setStaffRoleChecking(false);
      });
    return () => {
      active = false;
    };
  }, [authReady, user, isVerifiedOwner]);

  const hasPendingOrdersToWatch = useMemo(
    () =>
      orders.some(
        (o) => !SEED_ORDER_IDS.has(o.id) && !['Delivered', 'Cancelled'].includes(o.status)
      ),
    [orders]
  );

  // Smart visible-tab sync-version polling (replaces long-lived Node SSE)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    let cancelled = false;

    const checkSyncVersion = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastSyncCheckRef.current < 3000) return;
      lastSyncCheckRef.current = now;

      try {
        const res = await fetch('/api/sync-version', { cache: 'no-store' });
        const next = await tryReadOptionalJson<{
          catalogVersion?: string;
          ordersVersion?: string;
        }>(res);
        if (!next || cancelled) return;

        const nextCat = String(next.catalogVersion || syncVersionsRef.current.catalogVersion);
        const nextOrd = String(next.ordersVersion || syncVersionsRef.current.ordersVersion);
        const prevVer = syncVersionsRef.current;

        const catalogChanged = nextCat !== prevVer.catalogVersion;
        const ordersChanged = nextOrd !== prevVer.ordersVersion;

        if (catalogChanged || ordersChanged) {
          syncVersionsRef.current = { catalogVersion: nextCat, ordersVersion: nextOrd };
          setSyncVersions({ catalogVersion: nextCat, ordersVersion: nextOrd });
        }

        if (catalogChanged) {
          void fetchServerCatalog();
        }
        if (
          ordersChanged &&
          (canWriteCloudAsStaff || Boolean(deliveryDriverSession) || hasPendingOrdersToWatch)
        ) {
          void refreshServerScopedData();
        }
      } catch {
        // Ignore transient network pause
      }
    };

    const intervalMs =
      canWriteCloudAsStaff || Boolean(deliveryDriverSession) || hasPendingOrdersToWatch
        ? 10_000
        : 30_000;
    const timerId = window.setInterval(() => {
      void checkSyncVersion();
    }, intervalMs);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void checkSyncVersion();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [
    canWriteCloudAsStaff,
    deliveryDriverSession,
    hasPendingOrdersToWatch,
    fetchServerCatalog,
    refreshServerScopedData,
  ]);

  const appendAuditLog = useCallback(
    async (action: string, targetCollection: string, targetId: string, summary: string) => {
      if (!activeStaffRole) return;
      const entry: AuditLogEntry = {
        id: makeId('aud'),
        actorUid: user?.uid || deliveryDriverSession?.driverId || 'staff',
        actorEmail:
          user?.email ||
          deliveryDriverSession?.email ||
          deliveryDriverSession?.phone ||
          'staff@dhanlaxmikirana.in',
        actorRole: activeStaffRole,
        action,
        targetCollection,
        targetId,
        summary,
        createdAt: new Date().toISOString(),
      };
      setAuditLogs((prev) => [entry, ...prev].slice(0, 120));
    },
    [user, deliveryDriverSession, activeStaffRole]
  );

  const syncUserPreferencesToCloud = useCallback(
    (patch: {
      wishlistIds?: string[];
      vegOnlyPreference?: boolean;
      bookmarkedRecipeIds?: string[];
      notifyOutOfStockIds?: string[];
    }) => {
      const isAuthed = Boolean(user && user.emailVerified);
      if (!isAuthed) return;
      void buildAuthHeaders().then((headers) =>
        fetch('/api/customer/preferences', {
          method: 'PUT',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(patch),
        }).catch((err) => console.warn('Preference sync notice:', err))
      );
    },
    [user, buildAuthHeaders]
  );

  const pushStateToServer = useCallback(
    async (payload: {
      products?: Product[];
      categories?: Category[];
      banners?: Banner[];
      coupons?: Coupon[];
      deliveryZones?: DeliveryZone[];
      storeSettings?: StoreSettings;
      staff?: StaffMember[];
      movements?: InventoryMovement[];
    }) => {
      if (!canWriteCloudAsStaff) return;
      try {
        const headers = await buildAuthHeaders();
        await fetch('/api/admin/sync', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(payload),
        });
      } catch (err) {
        console.warn('Server catalog sync notice:', err);
      }
    },
    [canWriteCloudAsStaff, buildAuthHeaders]
  );

  const signInWithGoogle = useCallback(
    async (options?: { preferRedirect?: boolean }): Promise<boolean> => {
      setAuthError(null);
      if (options?.preferRedirect) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return true;
        } catch (redirectErr) {
          console.error('Google redirect sign-in start failed:', redirectErr);
          const msg = formatFirebaseAuthError(redirectErr);
          setAuthError(msg);
          showToast(msg);
          return false;
        }
      }
      try {
        const res = await signInWithPopup(auth, googleProvider);
        if (res.user) {
          setUser(res.user);
          setAuthReady(true);
          setAuthError(null);
          showToast(`Signed in as ${res.user.displayName || res.user.email}`);
          return true;
        }
        setAuthError('Google sign-in finished without returning an account. Please retry.');
        return false;
      } catch (err) {
        const code =
          typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
        if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
          try {
            await signInWithRedirect(auth, googleProvider);
            return true;
          } catch (redirectErr) {
            console.error('Google redirect fallback failed:', redirectErr);
            const fallbackMsg = formatFirebaseAuthError(redirectErr);
            setAuthError(fallbackMsg);
            showToast(fallbackMsg);
            return false;
          }
        }
        console.error('Google Sign-In failed:', err);
        const msg = formatFirebaseAuthError(err);
        setAuthError(msg);
        showToast(msg);
        return false;
      }
    },
    [showToast]
  );

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
    setOrders((prev) => prev.filter((o) => !SEED_ORDER_IDS.has(o.id)));
    setPayments([]);
    setRefunds([]);
    setCustomers([]);
    setMovements([]);
    setStaff([]);
    setAuditLogs([]);
    showToast('Signed out successfully');
  }, [showToast]);

  const cartSummary = useMemo(
    () =>
      calculateCartTotals({
        cartItems: cart,
        products,
        coupons,
        storeSettings,
        deliveryZones,
        pincode: selectedPincode,
        couponCode: cartCouponCode,
      }),
    [cart, products, coupons, storeSettings, deliveryZones, selectedPincode, cartCouponCode]
  );

  const syncCartDoc = useCallback(
    (nextItems: CartItem[], nextCoupon: string) => {
      const isAuthed = Boolean(user && user.emailVerified);
      if (!isAuthed) return;
      void buildAuthHeaders().then((headers) =>
        fetch('/api/customer/cart', {
          method: 'PUT',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify({ items: nextItems, couponCode: nextCoupon }),
        }).catch((err) => {
          console.warn('Cart sync notice:', err);
        })
      );
    },
    [user, buildAuthHeaders]
  );

  const addToCart = useCallback(
    (productId: string, variantId?: string, qty = 1) => {
      const prod = products.find((p) => p.id === productId);
      if (!prod) return;
      const variant = getProductVariant(prod, variantId);
      const maxStock = Math.min(prod.stockQty, variant.stockQty);
      if (maxStock <= 0) {
        showToast(`${prod.name} (${variant.label}) is currently out of stock.`);
        return;
      }
      setCart((prev) => {
        const idx = prev.findIndex((i) => i.productId === productId && i.variantId === variant.id);
        let next: CartItem[];
        if (idx >= 0) {
          const desired = Math.min(maxStock, prev[idx].quantity + qty);
          next = prev.map((item, i) => (i === idx ? { ...item, quantity: desired } : item));
        } else {
          next = [
            ...prev,
            {
              productId,
              variantId: variant.id,
              variantLabel: variant.label,
              quantity: Math.min(maxStock, qty),
            },
          ];
        }
        syncCartDoc(next, cartCouponCode);
        return next;
      });
    },
    [products, cartCouponCode, syncCartDoc, showToast]
  );

  const updateCartQty = useCallback(
    (productId: string, variantId: string, qty: number) => {
      setCart((prev) => {
        let next: CartItem[];
        if (qty <= 0) {
          next = prev.filter((i) => !(i.productId === productId && i.variantId === variantId));
        } else {
          const prod = products.find((p) => p.id === productId);
          const variant = prod ? getProductVariant(prod, variantId) : null;
          const maxStock = prod && variant ? Math.min(prod.stockQty, variant.stockQty) : 99;
          next = prev.map((i) =>
            i.productId === productId && i.variantId === variantId
              ? { ...i, quantity: Math.min(maxStock, qty) }
              : i
          );
        }
        syncCartDoc(next, cartCouponCode);
        return next;
      });
    },
    [products, cartCouponCode, syncCartDoc]
  );

  const removeFromCart = useCallback(
    (productId: string, variantId: string) => {
      setCart((prev) => {
        const next = prev.filter((i) => !(i.productId === productId && i.variantId === variantId));
        syncCartDoc(next, cartCouponCode);
        return next;
      });
    },
    [cartCouponCode, syncCartDoc]
  );

  const clearCart = useCallback(() => {
    setCart([]);
    setCartCouponCodeState('');
    syncCartDoc([], '');
  }, [syncCartDoc]);

  const reorderFromOrder = useCallback(
    (order: Order) => {
      let added = 0;
      for (const item of order.itemsSnapshot) {
        const prod = products.find((p) => p.id === item.productId && p.active && !p.archived);
        const variant = prod ? getProductVariant(prod, item.variantId) : null;
        if (prod && variant && Math.min(prod.stockQty, variant.stockQty) > 0) {
          addToCart(prod.id, variant.id, item.quantity);
          added++;
        }
      }
      showToast(
        added > 0
          ? `Added ${added} item${added > 1 ? 's' : ''} from ${order.orderNumber} to cart.`
          : 'Items from this order are currently unavailable.'
      );
    },
    [products, addToCart, showToast]
  );

  const setCartCouponCode = useCallback(
    (code: string) => {
      const normalized = code.trim().toUpperCase();
      setCartCouponCodeState(normalized);
      syncCartDoc(cart, normalized);
    },
    [cart, syncCartDoc]
  );

  const setSelectedPincode = useCallback((pincode: string) => {
    setSelectedPincodeState(pincode.trim());
  }, []);

  const setSelectedAddressId = useCallback((addressId: string | null) => {
    setSelectedAddressIdState(addressId);
  }, []);

  const setSelectedLocation = useCallback(
    (
      updater:
        | SelectedLocationPin
        | null
        | ((prev: SelectedLocationPin | null) => SelectedLocationPin | null)
    ) => {
      setSelectedLocationState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        if (!next) return null;
        const clean = sanitizeCoords(next.lat, next.lng);
        if (!clean) return null;
        return {
          ...next,
          lat: clean.lat,
          lng: clean.lng,
          locationSource: sanitizeLocationSource(next.locationSource),
        };
      });
    },
    []
  );

  const applyDeliverySelection = useCallback(
    (selection: {
      pincode?: string;
      location: SelectedLocationPin | null;
      addressId?: string | null;
    }) => {
      const nextLoc = selection.location ? sanitizeCoords(selection.location.lat, selection.location.lng) : null;
      const sanitizedLoc =
        selection.location && nextLoc
          ? {
              ...selection.location,
              lat: nextLoc.lat,
              lng: nextLoc.lng,
              locationSource: sanitizeLocationSource(selection.location.locationSource),
            }
          : null;
      setSelectedLocationState(sanitizedLoc);
      if (selection.addressId !== undefined) {
        setSelectedAddressIdState(selection.addressId);
      }
      const nextPin = (selection.pincode ?? sanitizedLoc?.pincode ?? '').trim();
      if (nextPin && /^[1-9][0-9]{5}$/.test(nextPin)) {
        setSelectedPincodeState(nextPin);
      }
    },
    []
  );

  const addRecentSearch = useCallback((term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setRecentSearches((prev) =>
      [clean, ...prev.filter((t) => t.toLowerCase() !== clean.toLowerCase())].slice(0, 8)
    );
  }, []);

  const clearRecentSearches = useCallback(() => setRecentSearches([]), []);

  const toggleWishlist = useCallback(
    (productId: string) => {
      setWishlistIds((prev) => {
        const exists = prev.includes(productId);
        const next = exists ? prev.filter((id) => id !== productId) : [productId, ...prev];
        const prod = products.find((p) => p.id === productId);
        showToast(
          exists
            ? `Removed ${prod?.name || 'item'} from wishlist`
            : `Saved ${prod?.name || 'item'} to wishlist`
        );
        syncUserPreferencesToCloud({ wishlistIds: next });
        return next;
      });
    },
    [products, showToast, syncUserPreferencesToCloud]
  );

  const toggleNotifyOutOfStock = useCallback(
    (productId: string) => {
      setNotifyOutOfStockIds((prev) => {
        const exists = prev.includes(productId);
        const next = exists ? prev.filter((id) => id !== productId) : [productId, ...prev];
        const prod = products.find((p) => p.id === productId);
        showToast(
          exists
            ? `Cancelled stock alert for ${prod?.name || 'item'}`
            : `We will notify you when ${prod?.name || 'item'} is restocked!`
        );
        syncUserPreferencesToCloud({ notifyOutOfStockIds: next });
        void buildAuthHeaders().then((headers) =>
          fetch('/api/catalog/notify', {
            method: 'POST',
            headers,
            body: JSON.stringify({ productId }),
          })
            .then((r) => tryReadOptionalJson<{ count?: number }>(r))
            .then((res: { count?: number } | null) => {
              if (typeof res?.count === 'number') {
                setRestockDemandCounts((counts) => ({ ...counts, [productId]: res.count! }));
              }
            })
            .catch(() => {})
        );
        return next;
      });
    },
    [products, showToast, syncUserPreferencesToCloud, buildAuthHeaders]
  );

  const setVegOnlyPreference = useCallback(
    (vegOnly: boolean) => {
      setVegOnlyPreferenceState(vegOnly);
      syncUserPreferencesToCloud({ vegOnlyPreference: vegOnly });
    },
    [syncUserPreferencesToCloud]
  );

  const setAppearanceMode = useCallback((mode: 'light' | 'dark') => {
    setAppearanceModeState(mode);
  }, []);

  const toggleBookmarkRecipe = useCallback(
    (recipeId: string) => {
      setBookmarkedRecipeIds((prev) => {
        const exists = prev.includes(recipeId);
        const next = exists ? prev.filter((id) => id !== recipeId) : [recipeId, ...prev];
        showToast(exists ? 'Removed recipe bookmark' : 'Recipe saved to your kitchen diary');
        syncUserPreferencesToCloud({ bookmarkedRecipeIds: next });
        return next;
      });
    },
    [showToast, syncUserPreferencesToCloud]
  );

  const addRecipeToCart = useCallback(
    (recipeId: string) => {
      const recipe = SEED_RECIPES.find((r) => r.id === recipeId);
      if (!recipe) return;
      if (vegOnlyPreference && recipe.dietaryType === 'non_veg') {
        showToast('Disable Pure Veg Mode in Content Preferences to add non-veg recipes.');
        return;
      }
      let added = 0;
      const skipped: string[] = [];
      for (const pid of recipe.productIds) {
        const prod = products.find((p) => p.id === pid);
        const firstVariant = prod ? getProductVariant(prod) : null;
        if (
          prod &&
          firstVariant &&
          prod.active &&
          !prod.archived &&
          Math.min(prod.stockQty, firstVariant.stockQty) > 0
        ) {
          addToCart(prod.id, firstVariant.id, 1);
          added++;
        } else if (prod) {
          skipped.push(prod.name);
        }
      }
      if (added > 0 && skipped.length > 0) {
        showToast(
          `Added ${added} ingredient${added > 1 ? 's' : ''} for ${recipe.title}. Unavailable: ${skipped.slice(0, 2).join(', ')}`
        );
      } else if (added > 0) {
        showToast(`Added all ${added} ingredients for ${recipe.title}`);
      } else {
        showToast('Recipe ingredients are currently out of stock.');
      }
    },
    [products, vegOnlyPreference, addToCart, showToast]
  );

  const deliverySignInWithPin = useCallback(
    async (
      phone: string,
      pin: string
    ): Promise<{ ok: boolean; error?: string; driver?: DeliveryDriverSession }> => {
      const cleanPhone = normalizeIndianPhone(phone);
      const cleanPin = pin.trim();
      try {
        const res = await fetch('/api/delivery/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ phone: cleanPhone, pin: cleanPin }),
        });
        const data = await parseApiJsonResponse<{
          authenticated?: boolean;
          token?: string;
          driver?: { driverId: string; name: string; phone: string; email?: string };
        }>(res, 'Unable to sign in as delivery partner.');
        if (res.ok && data.authenticated && data.driver) {
          const session: DeliveryDriverSession = {
            driverId: data.driver.driverId,
            name: data.driver.name,
            phone: data.driver.phone,
            email: data.driver.email,
            authMode: 'pin',
          };
          setStoredDeliverySession(session);
          setDriverToken(data.token || null);
          showToast(`Signed in to Delivery Portal as ${session.name}`);
          return { ok: true, driver: session };
        }
        return { ok: false, error: data.error || 'Invalid delivery mobile number or PIN.' };
      } catch {
        return { ok: false, error: 'Unable to reach server for delivery PIN verification.' };
      }
    },
    [showToast]
  );

  const deliverySignInWithGoogle = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
    driver?: DeliveryDriverSession;
  }> => {
    try {
      const res = await signInWithPopup(auth, googleProvider);
      const idToken = await res.user.getIdToken();
      const sessionRes = await fetch('/api/delivery/google-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        credentials: 'same-origin',
      });
      const sessionData = await parseApiJsonResponse<{
        authenticated?: boolean;
        token?: string;
        driver?: { driverId: string; name: string; phone: string; email?: string };
      }>(sessionRes, 'Unable to verify delivery partner Google sign-in.');
      if (!sessionRes.ok || !sessionData.authenticated || !sessionData.driver) {
        const signedEmail = (res.user?.email || '').trim().toLowerCase();
        if (isBootstrappedOwnerEmail(signedEmail)) {
          const msg =
            'You signed in with the Store Owner Google account. Use Mobile + PIN for a Delivery Partner account.';
          showToast(msg);
          return { ok: false, error: msg };
        }
        await signOut(auth);
        const msg =
          sessionData.error ||
          'This Google account is not registered as an active Delivery Partner. Contact the store owner or use Mobile + PIN.';
        showToast(msg);
        return { ok: false, error: msg };
      }

      const session: DeliveryDriverSession = {
        driverId: sessionData.driver.driverId,
        name: sessionData.driver.name,
        phone: sessionData.driver.phone,
        email: sessionData.driver.email,
        authMode: 'google',
      };
      setStoredDeliverySession(session);
      setDriverToken(sessionData.token || null);
      showToast(`Signed in to Delivery Portal as ${session.name}`);
      return { ok: true, driver: session };
    } catch (err) {
      const code =
        typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/popup-blocked') {
        return {
          ok: false,
          error: 'Google sign-in popup was blocked by your browser. Allow popups or use Mobile + PIN.',
        };
      }
      if (code === 'auth/unauthorized-domain') {
        return {
          ok: false,
          error: 'This domain is not authorized for Google Sign-In. Please sign in with Mobile + PIN.',
        };
      }
      return { ok: false, error: 'Google sign-in was cancelled or blocked. Try Mobile + PIN.' };
    }
  }, [showToast]);

  const deliverySignOut = useCallback(async () => {
    const wasGoogleDriver = googleStaffMatch?.role === 'delivery_driver';
    setStoredDeliverySession(null);
    setDriverToken(null);
    void fetch('/api/delivery/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    if (wasGoogleDriver && user) {
      await signOut(auth);
    }
    showToast('Signed out of Delivery Portal');
  }, [googleStaffMatch, user, showToast]);

  const totalLifetimeSavings = useMemo(() => {
    return orders.reduce((sum, ord) => {
      if (ord.status === 'Cancelled' || ord.paymentStatus === 'refunded') return sum;
      const mrpDiff = Math.max(0, (ord.mrpTotal || ord.subtotal) - ord.subtotal);
      return Math.round((sum + mrpDiff + (ord.discountTotal || 0)) * 100) / 100;
    }, 0);
  }, [orders]);

  const saveAddress = useCallback(
    async (address: DeliveryAddress): Promise<SavedAddress> => {
      const now = new Date().toISOString();
      const cleanedAddrPhone =
        address.phone.replace(/\D/g, '').slice(-10) || address.phone.trim();
      const cleanCoords = sanitizeCoords(address.lat, address.lng);
      const cleanDistanceKm = cleanCoords
        ? calculateDistanceKm(getStoreCoords(storeSettings), cleanCoords).estimatedRoadKm
        : undefined;
      const cleanSource = cleanCoords
        ? sanitizeLocationSource(address.locationSource) || 'map_pin'
        : undefined;
      const { lat: _l, lng: _g, distanceKm: _d, locationSource: _s, ...baseFields } = address;
      void _l;
      void _g;
      void _d;
      void _s;
      const localRecord: SavedAddress = {
        ...baseFields,
        label: address.label?.trim() || 'Home',
        city: address.city?.trim() || 'Kolhapur',
        pincode: address.pincode.trim(),
        phone: cleanedAddrPhone,
        ...(cleanCoords ? { lat: cleanCoords.lat, lng: cleanCoords.lng } : {}),
        ...(cleanDistanceKm !== undefined ? { distanceKm: cleanDistanceKm } : {}),
        ...(cleanSource ? { locationSource: cleanSource } : {}),
        id: address.id || makeId('addr'),
        userId: user?.uid || 'guest',
        createdAt: now,
        updatedAt: now,
      };
      setSavedAddresses((prev) => {
        const others = prev
          .filter((a) => a.id !== localRecord.id)
          .map((a) => (localRecord.isDefault ? { ...a, isDefault: false } : a));
        return localRecord.isDefault ? [localRecord, ...others] : [localRecord, ...others];
      });
      if (selectedAddressId && selectedAddressId === localRecord.id) {
        applyDeliverySelection({
          pincode: localRecord.pincode,
          addressId: localRecord.id,
          location: cleanCoords
            ? {
                lat: cleanCoords.lat,
                lng: cleanCoords.lng,
                distanceKm: cleanDistanceKm,
                locationSource: cleanSource,
                label: localRecord.label || 'Home',
                street: localRecord.street,
                area: localRecord.area,
                city: localRecord.city,
                pincode: localRecord.pincode,
              }
            : null,
        });
      }
      const isAuthed = Boolean(user && user.emailVerified);
      if (isAuthed) {
        try {
          const headers = await buildAuthHeaders();
          const res = await fetch('/api/customer/addresses', {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            body: JSON.stringify(localRecord),
          });
          const data = await tryReadOptionalJson<{ address?: SavedAddress }>(res);
          if (res.ok && data?.address) {
            setSavedAddresses((prev) => {
              const others = prev
                .filter((a) => a.id !== data.address!.id && a.id !== localRecord.id)
                .map((a) => (data.address!.isDefault ? { ...a, isDefault: false } : a));
              return [data.address!, ...others];
            });
            showToast('Delivery address saved.');
            return data.address;
          }
        } catch (err) {
          console.warn('Cloud address write skipped:', err);
        }
      }
      showToast('Delivery address saved.');
      return localRecord;
    },
    [user, storeSettings, selectedAddressId, applyDeliverySelection, buildAuthHeaders, showToast]
  );

  const deleteAddress = useCallback(
    async (addressId: string) => {
      setSavedAddresses((prev) => prev.filter((a) => a.id !== addressId));
      if (selectedAddressId === addressId) {
        setSelectedAddressIdState(null);
      }
      const isAuthed = Boolean(user && user.emailVerified);
      if (isAuthed) {
        try {
          const headers = await buildAuthHeaders();
          await fetch(`/api/customer/addresses/${encodeURIComponent(addressId)}`, {
            method: 'DELETE',
            headers,
            credentials: 'same-origin',
          });
        } catch (err) {
          console.warn('Cloud address delete notice:', err);
        }
      }
    },
    [user, selectedAddressId, buildAuthHeaders]
  );

  const placeOrder = useCallback(
    async (params: {
      customerName: string;
      customerPhone: string;
      deliveryAddress: DeliveryAddress;
      paymentMethod: PaymentMethod;
      paymentStatus: Order['paymentStatus'];
      paymentTransactionId?: string;
      gatewayOrderId?: string;
      isDemoPayment?: boolean;
      idempotencyKey: string;
      validatedCalculation: CartCalculationResult;
      riderTip?: number;
      deliveryDayIso?: string;
      deliverySlotId?: string;
      deliverySlotLabel?: string;
      saveAddressForFuture?: boolean;
    }): Promise<Order> => {
      const headers = await buildAuthHeaders();
      const cartItemsPayload = params.validatedCalculation.items.map((it) => ({
        productId: it.productId,
        variantId: it.variantId,
        variantLabel: it.variantLabel,
        quantity: it.quantity,
      }));

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({
          customerName: params.customerName,
          customerPhone: params.customerPhone,
          deliveryAddress: params.deliveryAddress,
          cartItems: cartItemsPayload,
          couponCode: params.validatedCalculation.appliedCoupon?.code || cartCouponCode,
          paymentMethod: params.paymentMethod,
          gatewayOrderId: params.gatewayOrderId,
          idempotencyKey: params.idempotencyKey,
          riderTip: params.riderTip || 0,
          deliveryDayIso: params.deliveryDayIso,
          deliverySlotId: params.deliverySlotId,
          deliverySlotLabel: params.deliverySlotLabel,
        }),
      });

      const data = await parseApiJsonResponse<{
        order?: Order;
        payment?: PaymentRecord;
        updatedProducts?: Product[];
      }>(res, 'Could not place your order.');
      if (!res.ok || !data.order) {
        throw new Error(data.error || 'Server could not place your order. Please try again.');
      }

      const createdOrder = data.order;
      setOrders((prev) => mergeOrderArrays(prev, [createdOrder]));
      if (data.payment) {
        setPayments((prev) => [data.payment!, ...prev.filter((p) => p.id !== data.payment!.id)]);
      }
      if (data.updatedProducts?.length) {
        const map = new Map(data.updatedProducts.map((p) => [p.id, p]));
        setProducts((prev) => prev.map((p) => map.get(p.id) || p));
      }

      if (params.saveAddressForFuture) {
        void saveAddress(params.deliveryAddress);
      }

      clearCart();
      return createdOrder;
    },
    [buildAuthHeaders, cartCouponCode, saveAddress, clearCart]
  );

  const cancelCustomerOrder = useCallback(
    async (orderId: string) => {
      const target = orders.find((o) => o.id === orderId);
      const cancellableStatuses: OrderStatus[] = ['Order Placed', 'Order Accepted', 'Processing'];
      if (!target || !cancellableStatuses.includes(target.status)) {
        showToast('Orders cannot be cancelled once packed for delivery.');
        return;
      }
      try {
        const headers = await buildAuthHeaders();
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify({ reason: 'Cancelled by customer' }),
        });
        const data = await parseApiJsonResponse<{
          order?: Order;
          updatedProducts?: Product[];
          refund?: RefundRecord;
        }>(res, 'Unable to cancel order.');
        if (!res.ok || !data.order) {
          showToast(data.error || 'Unable to cancel order.');
          return;
        }
        setOrders((prev) => mergeOrderArrays(prev, [data.order!]));
        if (data.refund) {
          setRefunds((prev) => [data.refund!, ...prev]);
        }
        if (data.updatedProducts?.length) {
          const map = new Map(data.updatedProducts.map((p) => [p.id, p]));
          setProducts((prev) => prev.map((p) => map.get(p.id) || p));
        }
        const refundNote =
          data.order.paymentStatus === 'refunded'
            ? ' & bank refund initiated'
            : data.order.paymentStatus === 'refund_pending'
              ? ' — bank refund marked pending'
              : '';
        showToast(
          `Order ${target.orderNumber} cancelled${target.inventoryDeducted ? ', stock restored' : ''}${refundNote}.`
        );
      } catch {
        showToast('Could not reach server to cancel order.');
      }
    },
    [orders, buildAuthHeaders, showToast]
  );

  const verifyUpiPayment = useCallback(
    async (orderId: string, decision: 'approve' | 'reject', reason?: string) => {
      const headers = await buildAuthHeaders();
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/verify-payment`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ decision, reason }),
      });
      const data = await parseApiJsonResponse<{
        order?: Order;
        payment?: PaymentRecord;
        updatedProducts?: Product[];
      }>(res, 'Could not verify UTR payment.');
      if (!res.ok || !data.order) {
        showToast(data.error || 'Could not update UPI verification.');
        return;
      }
      setOrders((prev) => mergeOrderArrays(prev, [data.order!]));
      if (data.payment) {
        setPayments((prev) =>
          prev.map((p) => (p.id === data.payment!.id ? data.payment! : p))
        );
      }
      if (data.updatedProducts?.length) {
        const map = new Map(data.updatedProducts.map((p) => [p.id, p]));
        setProducts((prev) => prev.map((p) => map.get(p.id) || p));
      }
      showToast(
        decision === 'approve'
          ? `UTR verified — #${data.order.orderNumber} marked Paid!`
          : `UTR rejected for #${data.order.orderNumber}.`
      );
    },
    [buildAuthHeaders, showToast]
  );

  // ==================== ADMIN CATALOG & STOCK ====================
  const upsertProduct = useCallback(
    async (product: Product) => {
      const now = new Date().toISOString();
      const prevProd = products.find((p) => p.id === product.id);
      const clean = normalizeProductPricingAndStock({
        ...product,
        id: product.id || makeId('prod'),
        updatedAt: now,
        createdAt: product.createdAt || now,
      });
      const nextProducts = prevProd
        ? products.map((p) => (p.id === clean.id ? clean : p))
        : [clean, ...products];
      setProducts(nextProducts);
      if (canWriteCloudAsStaff) {
        try {
          const headers = await buildAuthHeaders();
          const res = await fetch('/api/admin/products', {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            body: JSON.stringify(clean),
          });
          const data = await tryReadOptionalJson<{ product?: Product; error?: string }>(res);
          if (!res.ok) {
            showToast(data?.error || 'Could not save product to server database.');
            return;
          }
          if (data?.product) {
            setProducts((prev) =>
              prevProd
                ? prev.map((p) => (p.id === data.product!.id ? data.product! : p))
                : [data.product!, ...prev.filter((p) => p.id !== data.product!.id)]
            );
          }
        } catch (err) {
          console.warn('Product API save notice:', err);
        }
      }
      await appendAuditLog(
        'PRODUCT_SAVED',
        'products',
        clean.id,
        `Saved product ${clean.name} (₹${clean.sellingPrice})`
      );
      showToast(`Saved "${clean.name}"`);
    },
    [products, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  const deleteOrArchiveProduct = useCallback(
    async (productId: string, archiveOnly = true) => {
      const target = products.find((p) => p.id === productId);
      if (!target) return;
      if (archiveOnly) {
        const updated = {
          ...target,
          archived: !target.archived,
          active: target.archived,
          updatedAt: new Date().toISOString(),
        };
        setProducts((prev) => prev.map((p) => (p.id === productId ? updated : p)));
        if (canWriteCloudAsStaff) {
          const headers = await buildAuthHeaders();
          await fetch('/api/admin/products', {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            body: JSON.stringify(updated),
          }).catch(() => {});
        }
        await appendAuditLog(
          'PRODUCT_ARCHIVED',
          'products',
          productId,
          `${updated.archived ? 'Archived' : 'Restored'} ${target.name}`
        );
        showToast(`${updated.archived ? 'Archived' : 'Restored'} "${target.name}"`);
      } else {
        setProducts((prev) => prev.filter((p) => p.id !== productId));
        if (canWriteCloudAsStaff) {
          const headers = await buildAuthHeaders();
          await fetch(`/api/admin/products/${encodeURIComponent(productId)}?archive=false`, {
            method: 'DELETE',
            headers,
            credentials: 'same-origin',
          }).catch(() => {});
        }
        await appendAuditLog('PRODUCT_DELETED', 'products', productId, `Deleted product ${target.name}`);
        showToast(`Deleted "${target.name}"`);
      }
    },
    [products, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  const bulkImportProducts = useCallback(
    async (rows: BulkCsvProductRow[]): Promise<number> => {
      const now = new Date().toISOString();
      const existingSkus = new Set(products.map((p) => p.sku.trim().toLowerCase()));
      const created: Product[] = [];

      for (const r of rows) {
        if (existingSkus.has(r.sku.trim().toLowerCase())) continue;
        existingSkus.add(r.sku.trim().toLowerCase());
        created.push(
          normalizeProductPricingAndStock({
            id: makeId('prod'),
            name: r.name,
            description: `${r.brand} ${r.name} (${r.unit})`,
            categoryId: r.categoryId,
            brand: r.brand,
            sku: r.sku,
            imageUrl: '',
            unit: r.unit,
            mrp: r.mrp,
            purchasePrice: r.purchasePrice,
            sellingPrice: r.sellingPrice,
            taxPercent: r.taxPercent,
            stockQty: r.stockQty,
            minStockThreshold: r.minStockThreshold,
            variants: [
              {
                id: 'v-default',
                label: r.unit,
                mrp: r.mrp,
                sellingPrice: r.sellingPrice,
                stockQty: r.stockQty,
              },
            ],
            tags: [r.brand.toLowerCase()],
            isPopular: false,
            isBestSeller: false,
            isFeaturedOffer: false,
            active: true,
            archived: false,
            createdAt: now,
            updatedAt: now,
          })
        );
      }

      setProducts((prev) => [...created, ...prev]);
      if (canWriteCloudAsStaff && created.length > 0) {
        const headers = await buildAuthHeaders();
        await fetch('/api/admin/products/bulk', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify({ products: created }),
        }).catch(() => {});
      }
      await appendAuditLog(
        'PRODUCTS_BULK_IMPORT',
        'products',
        'csv-import',
        `Imported ${created.length} products via CSV`
      );
      showToast(`Imported ${created.length} new product${created.length === 1 ? '' : 's'} from CSV.`);
      return created.length;
    },
    [products, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  const upsertCategory = useCallback(
    async (category: Category) => {
      const now = new Date().toISOString();
      const id = category.id || makeId('cat');
      const clean: Category = {
        ...category,
        id,
        slug: makeCategorySlug(category.name, category.slug, id),
        createdAt: category.createdAt || now,
        updatedAt: now,
      };
      const exists = categories.some((c) => c.id === clean.id);
      const nextCats = (
        exists ? categories.map((c) => (c.id === clean.id ? clean : c)) : [...categories, clean]
      ).sort((a, b) => a.sortOrder - b.sortOrder);
      setCategories(nextCats);
      if (canWriteCloudAsStaff) {
        const headers = await buildAuthHeaders();
        await fetch('/api/admin/categories', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(clean),
        }).catch(() => {});
      }
      await appendAuditLog('CATEGORY_SAVED', 'categories', clean.id, `Saved category ${clean.name}`);
      showToast(`Category "${clean.name}" saved.`);
    },
    [categories, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  const reorderCategory = useCallback(
    async (categoryId: string, direction: 'up' | 'down') => {
      const sorted = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);
      const idx = sorted.findIndex((c) => c.id === categoryId);
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || targetIdx < 0 || targetIdx >= sorted.length) return;
      const now = new Date().toISOString();
      const a = sorted[idx];
      const b = sorted[targetIdx];
      const updatedA = { ...a, sortOrder: b.sortOrder, updatedAt: now };
      const updatedB = { ...b, sortOrder: a.sortOrder, updatedAt: now };
      const nextCats = categories
        .map((c) => (c.id === a.id ? updatedA : c.id === b.id ? updatedB : c))
        .sort((x, y) => x.sortOrder - y.sortOrder);
      setCategories(nextCats);
      if (canWriteCloudAsStaff) {
        const headers = await buildAuthHeaders();
        await fetch(`/api/admin/categories/${encodeURIComponent(categoryId)}/reorder`, {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify({ direction }),
        }).catch(() => {});
      }
    },
    [categories, canWriteCloudAsStaff, buildAuthHeaders]
  );

  const deleteCategory = useCallback(
    async (categoryId: string) => {
      const prevCats = categories;
      const linkedCount = products.filter((p) => p.categoryId === categoryId && !p.archived).length;
      if (linkedCount > 0) {
        showToast(`Cannot delete category: ${linkedCount} active product(s) still belong to it.`);
        return;
      }
      setCategories(categories.filter((c) => c.id !== categoryId));
      if (canWriteCloudAsStaff) {
        try {
          const headers = await buildAuthHeaders();
          const res = await fetch(`/api/admin/categories/${encodeURIComponent(categoryId)}`, {
            method: 'DELETE',
            headers,
            credentials: 'same-origin',
          });
          if (!res.ok) {
            setCategories(prevCats);
            const errBody = await tryReadOptionalJson<{ error?: string }>(res);
            showToast(errBody?.error || 'Server refused to delete category.');
            return;
          }
        } catch {
          setCategories(prevCats);
          showToast('Could not reach server to delete category.');
          return;
        }
      }
      await appendAuditLog(
        'CATEGORY_DELETED',
        'categories',
        categoryId,
        `Deleted category ${categoryId}`
      );
      showToast('Category deleted.');
    },
    [categories, products, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  const adjustInventory = useCallback(
    async (params: {
      productId: string;
      variantId?: string;
      type: InventoryMovementType;
      quantity: number;
      reason: string;
    }) => {
      const prod = products.find((p) => p.id === params.productId);
      if (!prod) return;
      const qty = Math.abs(Math.floor(params.quantity));
      if (qty <= 0) return;

      const isAddition = params.type === 'stock_in' || params.type === 'order_restock';
      const delta = isAddition ? qty : -qty;
      const targetVariant =
        (params.variantId && prod.variants.find((v) => v.id === params.variantId)) ||
        prod.variants[0];
      const now = new Date().toISOString();

      const nextVariants = prod.variants.map((v) =>
        targetVariant && v.id === targetVariant.id
          ? { ...v, stockQty: Math.max(0, v.stockQty + delta) }
          : v
      );
      const prevStock = targetVariant ? targetVariant.stockQty : prod.stockQty;
      const updatedProd = normalizeProductPricingAndStock({
        ...prod,
        stockQty: Math.max(0, prod.stockQty + delta),
        variants: nextVariants,
        updatedAt: now,
      });

      const movement: InventoryMovement = {
        id: makeId('mov'),
        productId: prod.id,
        productName: prod.name,
        ...(targetVariant ? { variantId: targetVariant.id, variantLabel: targetVariant.label } : {}),
        type: params.type,
        quantityDelta: delta,
        previousStock: prevStock,
        newStock: targetVariant
          ? updatedProd.variants.find((v) => v.id === targetVariant.id)?.stockQty ?? updatedProd.stockQty
          : updatedProd.stockQty,
        reason: params.reason.trim() || params.type.replace('_', ' '),
        actorUid: user?.uid || 'local-staff',
        createdAt: now,
      };

      setProducts((prev) => prev.map((p) => (p.id === prod.id ? updatedProd : p)));
      setMovements((prev) => [movement, ...prev]);

      if (canWriteCloudAsStaff) {
        const headers = await buildAuthHeaders();
        const res = await fetch('/api/admin/inventory/adjust', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(params),
        }).catch(() => null);
        if (res) {
          const data = await tryReadOptionalJson<{
            product?: Product;
            movement?: InventoryMovement;
          }>(res);
          if (data?.product) {
            setProducts((prev) => prev.map((p) => (p.id === data.product!.id ? data.product! : p)));
          }
          if (data?.movement) {
            setMovements((prev) => [
              data.movement!,
              ...prev.filter((m) => m.id !== data.movement!.id && m.id !== movement.id),
            ]);
          }
        }
      }
      await appendAuditLog(
        'INVENTORY_ADJUSTED',
        'inventory',
        prod.id,
        `${prod.name}${targetVariant ? ` (${targetVariant.label})` : ''}: ${prevStock} -> ${movement.newStock}`
      );
      showToast(`Stock updated for ${prod.name}: ${updatedProd.stockQty} units`);
    },
    [products, user, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  // ==================== ADMIN ORDER ACTIONS ====================
  const updateOrderStatus = useCallback(
    async (orderId: string, nextStatus: OrderStatus, note?: string) => {
      const target = orders.find((o) => o.id === orderId);
      if (!target) return;
      if (!canTransitionOrderStatus(target.status, nextStatus, isVerifiedOwner)) {
        showToast(`Cannot change status from ${target.status} to ${nextStatus}.`);
        return;
      }

      const headers = await buildAuthHeaders();
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ nextStatus, note }),
      });
      const data = await parseApiJsonResponse<{
        order?: Order;
        updatedProducts?: Product[];
      }>(res, 'Could not update order status.');
      if (!res.ok || !data.order) {
        showToast(data.error || 'Could not update order status.');
        return;
      }

      const updated = data.order;
      setOrders((prev) => mergeOrderArrays(prev, [updated]));
      if (data.updatedProducts?.length) {
        const map = new Map(data.updatedProducts.map((p) => [p.id, p]));
        setProducts((prev) => prev.map((p) => map.get(p.id) || p));
      }

      if (nextStatus === 'Delivered' && updated.paymentMethod === 'COD') {
        const now = updated.updatedAt;
        setPayments((prev) =>
          prev.map((p) =>
            p.orderId === orderId ? { ...p, status: 'success', reconciled: true, updatedAt: now } : p
          )
        );
      }

      showToast(`${target.orderNumber} marked as ${nextStatus}`);
    },
    [orders, isVerifiedOwner, buildAuthHeaders, showToast]
  );

  const assignOrderDriver = useCallback(
    async (orderId: string, driverId: string) => {
      const headers = await buildAuthHeaders();
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/assign-driver`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ driverId }),
      });
      const data = await parseApiJsonResponse<{ order?: Order }>(
        res,
        'Could not assign delivery partner.'
      );
      if (!res.ok || !data.order) {
        showToast(data.error || 'Please select an active delivery partner.');
        return;
      }
      setOrders((prev) => mergeOrderArrays(prev, [data.order!]));
      showToast(`Assigned #${data.order.orderNumber} to ${data.order.assignedDriverName}`);
    },
    [buildAuthHeaders, showToast]
  );

  // ==================== DELIVERY DRIVER OPERATIONS ====================
  const handleDriverOrderMutation = useCallback(
    async (endpoint: string, body?: Record<string, unknown>) => {
      const headers = await buildAuthHeaders();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: body ? JSON.stringify(body) : '{}',
      });
      const data = await parseApiJsonResponse<{
        ok?: boolean;
        order?: Order;
        payment?: PaymentRecord;
        updatedProducts?: Product[];
      }>(res, 'Action could not be completed.');
      if (!res.ok || !data.order) {
        return { ok: false as const, error: data.error || 'Action could not be completed.' };
      }
      setOrders((prev) => mergeOrderArrays(prev, [data.order!]));
      if (data.payment) {
        setPayments((prev) =>
          prev.map((p) => (p.id === data.payment!.id ? data.payment! : p))
        );
      }
      if (data.updatedProducts?.length) {
        const map = new Map(data.updatedProducts.map((p) => [p.id, p]));
        setProducts((prev) => prev.map((p) => map.get(p.id) || p));
      }
      return { ok: true as const, order: data.order };
    },
    [buildAuthHeaders]
  );

  const claimDeliveryOrder = useCallback(
    async (orderId: string) => {
      const res = await handleDriverOrderMutation(
        `/api/delivery/orders/${encodeURIComponent(orderId)}/claim`
      );
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      showToast(`Picked up #${res.order.orderNumber} — Out for Delivery`);
    },
    [handleDriverOrderMutation, showToast]
  );

  const startDeliveryOrder = useCallback(
    async (orderId: string) => {
      const res = await handleDriverOrderMutation(
        `/api/delivery/orders/${encodeURIComponent(orderId)}/start`
      );
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      showToast(`#${res.order.orderNumber} marked Out for Delivery`);
    },
    [handleDriverOrderMutation, showToast]
  );

  const unclaimDeliveryOrder = useCallback(
    async (orderId: string, reason?: string) => {
      const res = await handleDriverOrderMutation(
        `/api/delivery/orders/${encodeURIComponent(orderId)}/unclaim`,
        { reason }
      );
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      showToast(`Returned #${res.order.orderNumber} to Pickup Shelf`);
    },
    [handleDriverOrderMutation, showToast]
  );

  const failDeliveryOrder = useCallback(
    async (orderId: string, reason: string) => {
      const res = await handleDriverOrderMutation(
        `/api/delivery/orders/${encodeURIComponent(orderId)}/fail`,
        { reason }
      );
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      showToast(`Recorded delivery attempt note for #${res.order.orderNumber}`);
    },
    [handleDriverOrderMutation, showToast]
  );

  const updateDeliveryOrderPin = useCallback(
    async (params: {
      orderId: string;
      lat: number;
      lng: number;
      saveToCustomerAddress?: boolean;
    }): Promise<{ ok: boolean; order?: Order; error?: string }> => {
      const res = await handleDriverOrderMutation(
        `/api/delivery/orders/${encodeURIComponent(params.orderId)}/location-pin`,
        {
          lat: params.lat,
          lng: params.lng,
          saveToCustomerAddress: params.saveToCustomerAddress ?? true,
        }
      );
      if (!res.ok) {
        showToast(res.error);
        return { ok: false, error: res.error };
      }
      showToast(`Exact gate pin saved for #${res.order.orderNumber}!`);
      return { ok: true, order: res.order };
    },
    [handleDriverOrderMutation, showToast]
  );

  const completeDeliveryOrder = useCallback(
    async (params: {
      orderId: string;
      collectionMethod?: CodCollectionMethod;
      transactionRef?: string;
      gatewayOrderId?: string;
      isDemoPayment?: boolean;
    }): Promise<{ ok: boolean; order?: Order; error?: string }> => {
      if (!deliveryDriverSession) {
        return { ok: false, error: 'Please sign in as a delivery partner first.' };
      }
      const res = await handleDriverOrderMutation(
        `/api/delivery/orders/${encodeURIComponent(params.orderId)}/complete`,
        {
          collectionMethod: params.collectionMethod,
          transactionRef: params.transactionRef,
          gatewayOrderId: params.gatewayOrderId,
          isDemoPayment: params.isDemoPayment,
        }
      );
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      showToast(`#${res.order.orderNumber} completed & marked Delivered!`);
      return { ok: true, order: res.order };
    },
    [deliveryDriverSession, handleDriverOrderMutation, showToast]
  );

  const updateOrderDeliveryDetails = useCallback(
    async (orderId: string, address: DeliveryAddress) => {
      const headers = await buildAuthHeaders();
      const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/address`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ address }),
      });
      const data = await parseApiJsonResponse<{ order?: Order }>(
        res,
        'Could not update delivery details.'
      );
      if (!res.ok || !data.order) {
        showToast(data.error || 'Could not update delivery details.');
        return;
      }
      setOrders((prev) => mergeOrderArrays(prev, [data.order!]));
      showToast('Order delivery details updated.');
    },
    [buildAuthHeaders, showToast]
  );

  const initiateOrderRefund = useCallback(
    async (
      orderId: string,
      amount: number,
      reason: string,
      options?: { cancelAndRestock?: boolean }
    ): Promise<RefundRecord> => {
      const headers = await buildAuthHeaders();
      const res = await fetch('/api/payments/refund', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({
          orderId,
          amount,
          reason,
          cancelAndRestock: Boolean(options?.cancelAndRestock),
        }),
      });
      const data = await parseApiJsonResponse<{
        refund?: RefundRecord;
        order?: Order;
        updatedProducts?: Product[];
      }>(res, 'Refund failed.');
      if (!res.ok || !data.refund) {
        const msg = data.error || 'Refund failed.';
        showToast(msg);
        throw new Error(msg);
      }

      const refund = data.refund;
      setRefunds((prev) => [refund, ...prev]);
      if (data.order) {
        setOrders((prev) => mergeOrderArrays(prev, [data.order!]));
      }
      if (data.order?.paymentStatus === 'refunded') {
        setPayments((prev) =>
          prev.map((p) =>
            p.orderId === orderId ? { ...p, status: 'refunded', updatedAt: refund.createdAt } : p
          )
        );
      }
      if (data.updatedProducts?.length) {
        const map = new Map(data.updatedProducts.map((p) => [p.id, p]));
        setProducts((prev) => prev.map((p) => map.get(p.id) || p));
      }
      showToast(`Refund of ₹${amount} processed for ${refund.orderNumber}`);
      return refund;
    },
    [buildAuthHeaders, showToast]
  );

  const togglePaymentReconciled = useCallback(
    async (paymentId: string) => {
      const headers = await buildAuthHeaders();
      const res = await fetch(
        `/api/payments/${encodeURIComponent(paymentId)}/toggle-reconciled`,
        {
          method: 'POST',
          headers,
          credentials: 'same-origin',
        }
      );
      const data = await parseApiJsonResponse<{ payment?: PaymentRecord }>(
        res,
        'Could not update reconciliation status.'
      );
      if (!res.ok || !data.payment) {
        showToast(data.error || 'Could not update reconciliation status.');
        return;
      }
      setPayments((prev) => prev.map((p) => (p.id === paymentId ? data.payment! : p)));
    },
    [buildAuthHeaders, showToast]
  );

  const upsertDeliveryZone = useCallback(
    async (zone: DeliveryZone) => {
      const clean = { ...zone, id: zone.id || `zone-${zone.pincode}` };
      const exists = deliveryZones.some((z) => z.id === clean.id);
      const nextZones = exists
        ? deliveryZones.map((z) => (z.id === clean.id ? clean : z))
        : [...deliveryZones, clean];
      setDeliveryZones(nextZones);
      if (canWriteCloudAsStaff) {
        const headers = await buildAuthHeaders();
        await fetch('/api/admin/zones', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(clean),
        }).catch(() => {});
      }
      await appendAuditLog(
        'DELIVERY_ZONE_SAVED',
        'delivery_zones',
        clean.id,
        `Saved zone PIN ${clean.pincode}`
      );
      showToast(`Delivery zone ${clean.pincode} saved.`);
    },
    [deliveryZones, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  const deleteDeliveryZone = useCallback(
    async (zoneId: string) => {
      const prevZones = deliveryZones;
      setDeliveryZones((prev) => prev.filter((z) => z.id !== zoneId));
      if (canWriteCloudAsStaff) {
        try {
          const headers = await buildAuthHeaders();
          const res = await fetch(`/api/admin/zones/${encodeURIComponent(zoneId)}`, {
            method: 'DELETE',
            headers,
            credentials: 'same-origin',
          });
          if (!res.ok) {
            setDeliveryZones(prevZones);
            showToast('Failed to delete delivery zone on server.');
            return;
          }
        } catch {
          setDeliveryZones(prevZones);
          showToast('Could not reach server to delete delivery zone.');
          return;
        }
      }
      showToast('Delivery zone removed.');
    },
    [deliveryZones, canWriteCloudAsStaff, buildAuthHeaders, showToast]
  );

  const upsertCoupon = useCallback(
    async (coupon: Coupon) => {
      const prevCoupons = coupons;
      const clean: Coupon = {
        ...coupon,
        id: coupon.id || makeId('cpn'),
        code: coupon.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
        createdAt: coupon.createdAt || new Date().toISOString(),
      };
      const exists = coupons.some((c) => c.id === clean.id);
      const nextCoupons = exists
        ? coupons.map((c) => (c.id === clean.id ? clean : c))
        : [clean, ...coupons];
      setCoupons(nextCoupons);
      if (canWriteCloudAsStaff) {
        try {
          const headers = await buildAuthHeaders();
          const res = await fetch('/api/admin/coupons', {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            body: JSON.stringify(clean),
          });
          if (!res.ok) {
            setCoupons(prevCoupons);
            const errBody = await tryReadOptionalJson<{ error?: string }>(res);
            showToast(errBody?.error || 'Failed to save coupon on server.');
            return;
          }
        } catch {
          setCoupons(prevCoupons);
          showToast('Could not reach server to save coupon.');
          return;
        }
      }
      await appendAuditLog('COUPON_SAVED', 'coupons', clean.id, `Saved coupon ${clean.code}`);
      showToast(`Coupon ${clean.code} saved.`);
    },
    [coupons, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  const deleteCoupon = useCallback(
    async (couponId: string) => {
      const prevCoupons = coupons;
      setCoupons((prev) => prev.filter((c) => c.id !== couponId));
      if (canWriteCloudAsStaff) {
        try {
          const headers = await buildAuthHeaders();
          const res = await fetch(`/api/admin/coupons/${encodeURIComponent(couponId)}`, {
            method: 'DELETE',
            headers,
            credentials: 'same-origin',
          });
          if (!res.ok) {
            setCoupons(prevCoupons);
            showToast('Failed to delete coupon on server.');
            return;
          }
        } catch {
          setCoupons(prevCoupons);
          showToast('Could not reach server to delete coupon.');
          return;
        }
      }
      showToast('Coupon removed.');
    },
    [coupons, canWriteCloudAsStaff, buildAuthHeaders, showToast]
  );

  const upsertBanner = useCallback(
    async (banner: Banner) => {
      const prevBanners = banners;
      const clean = { ...banner, id: banner.id || makeId('ban') };
      const exists = banners.some((b) => b.id === clean.id);
      const nextBanners = (
        exists ? banners.map((b) => (b.id === clean.id ? clean : b)) : [...banners, clean]
      ).sort((a, b) => a.sortOrder - b.sortOrder);
      setBanners(nextBanners);
      if (canWriteCloudAsStaff) {
        try {
          const headers = await buildAuthHeaders();
          const res = await fetch('/api/admin/banners', {
            method: 'POST',
            headers,
            credentials: 'same-origin',
            body: JSON.stringify(clean),
          });
          if (!res.ok) {
            setBanners(prevBanners);
            showToast('Failed to save banner on server.');
            return;
          }
        } catch {
          setBanners(prevBanners);
          showToast('Could not reach server to save banner.');
          return;
        }
      }
      showToast('Homepage banner saved.');
    },
    [banners, canWriteCloudAsStaff, buildAuthHeaders, showToast]
  );

  const deleteBanner = useCallback(
    async (bannerId: string) => {
      const prevBanners = banners;
      setBanners((prev) => prev.filter((b) => b.id !== bannerId));
      if (canWriteCloudAsStaff) {
        try {
          const headers = await buildAuthHeaders();
          const res = await fetch(`/api/admin/banners/${encodeURIComponent(bannerId)}`, {
            method: 'DELETE',
            headers,
            credentials: 'same-origin',
          });
          if (!res.ok) {
            setBanners(prevBanners);
            showToast('Failed to delete banner on server.');
            return;
          }
        } catch {
          setBanners(prevBanners);
          showToast('Could not reach server to delete banner.');
          return;
        }
      }
      showToast('Homepage banner deleted.');
    },
    [banners, canWriteCloudAsStaff, buildAuthHeaders, showToast]
  );

  const updateStoreSettings = useCallback(
    async (next: Partial<StoreSettings>) => {
      const merged: StoreSettings = {
        ...storeSettings,
        ...next,
        updatedAt: new Date().toISOString(),
      };
      setStoreSettings(merged);
      if (canWriteCloudAsStaff) {
        const headers = await buildAuthHeaders();
        await fetch('/api/admin/settings', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(merged),
        }).catch(() => {});
      }
      await appendAuditLog(
        'STORE_SETTINGS_UPDATED',
        'store_settings',
        'default',
        'Updated store operating and payment settings'
      );
      showToast('Store settings saved.');
    },
    [storeSettings, canWriteCloudAsStaff, buildAuthHeaders, appendAuditLog, showToast]
  );

  const upsertStaffMember = useCallback(
    async (member: StaffMember) => {
      const now = new Date().toISOString();
      const docId = member.firebaseUid || member.id || makeId('staff');
      const clean: StaffMember = {
        ...member,
        id: member.id || docId,
        createdAt: member.createdAt || now,
        updatedAt: now,
      };
      const exists = staff.some((s) => s.id === clean.id);
      const nextStaff = exists
        ? staff.map((s) => (s.id === clean.id ? clean : s))
        : [...staff, clean];
      setStaff(nextStaff);
      if (canWriteCloudAsStaff && isVerifiedOwner) {
        const headers = await buildAuthHeaders();
        await fetch('/api/admin/staff', {
          method: 'POST',
          headers,
          credentials: 'same-origin',
          body: JSON.stringify(clean),
        }).catch(() => {});
      }
      await appendAuditLog(
        'STAFF_UPDATED',
        'staff',
        clean.id,
        `Updated staff ${clean.name} (${clean.role})`
      );
      showToast(`Staff member "${clean.name}" saved.`);
    },
    [staff, canWriteCloudAsStaff, isVerifiedOwner, buildAuthHeaders, appendAuditLog, showToast]
  );

  const deleteStaffMember = useCallback(
    async (staffId: string) => {
      setStaff((prev) => prev.filter((s) => s.id !== staffId));
      if (canWriteCloudAsStaff && isVerifiedOwner) {
        const headers = await buildAuthHeaders();
        await fetch(`/api/admin/staff/${encodeURIComponent(staffId)}`, {
          method: 'DELETE',
          headers,
          credentials: 'same-origin',
        }).catch(() => {});
      }
      await appendAuditLog('STAFF_REMOVED', 'staff', staffId, `Removed staff account ${staffId}`);
      showToast('Staff member removed.');
    },
    [canWriteCloudAsStaff, isVerifiedOwner, buildAuthHeaders, appendAuditLog, showToast]
  );

  // ==================== PAGINATED SERVER QUERIES & R2 MEDIA UPLOAD ====================
  const fetchProductsPage = useCallback(
    async (params: {
      category?: string;
      search?: string;
      dietary?: string;
      inStock?: boolean;
      onlyDeals?: boolean;
      brand?: string;
      subcategory?: string;
      sort?: string;
      page?: number;
      limit?: number;
      includeArchived?: boolean;
      activeOnly?: boolean;
    } = {}): Promise<ProductPageResponse> => {
      const qs = new URLSearchParams();
      if (params.category) qs.set('category', params.category);
      if (params.search) qs.set('search', params.search);
      if (params.dietary) qs.set('dietary', params.dietary);
      if (params.inStock) qs.set('inStock', '1');
      if (params.onlyDeals) qs.set('onlyDeals', '1');
      if (params.brand) qs.set('brand', params.brand);
      if (params.subcategory) qs.set('subcategory', params.subcategory);
      if (params.sort) qs.set('sort', params.sort);
      qs.set('page', String(params.page || 1));
      qs.set('limit', String(params.limit || 24));
      if (params.includeArchived) qs.set('includeArchived', '1');
      if (params.activeOnly === false) qs.set('activeOnly', '0');

      const res = await fetch(`/api/products?${qs.toString()}`);
      const data = await parseApiJsonResponse<ProductPageResponse>(
        res,
        'Could not load product catalog.'
      );
      if (!res.ok) throw new Error(data.error || 'Could not load product catalog.');
      return {
        ...data,
        items: (data.items || []).map(normalizeProductPricingAndStock),
      };
    },
    []
  );

  const fetchAdminCustomersPage = useCallback(
    async (params: { search?: string; page?: number; limit?: number } = {}) => {
      const headers = await buildAuthHeaders();
      const qs = new URLSearchParams();
      if (params.search) qs.set('search', params.search);
      qs.set('page', String(params.page || 1));
      qs.set('limit', String(params.limit || 30));
      const res = await fetch(`/api/admin/customers?${qs.toString()}`, {
        headers,
        credentials: 'same-origin',
      });
      const data = await parseApiJsonResponse<PaginatedResponse<CustomerRecord>>(
        res,
        'Could not load customers.'
      );
      if (!res.ok) throw new Error(data.error || 'Could not load customers.');
      return data;
    },
    [buildAuthHeaders]
  );

  const fetchCustomerOrdersByPhone = useCallback(
    async (phone: string): Promise<Order[]> => {
      const headers = await buildAuthHeaders();
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(phone)}/orders`, {
        headers,
        credentials: 'same-origin',
      });
      const data = await parseApiJsonResponse<{ orders?: Order[] }>(
        res,
        'Could not load customer orders.'
      );
      return data.orders || [];
    },
    [buildAuthHeaders]
  );

  const fetchAdminOrdersPage = useCallback(
    async (params: { status?: string; search?: string; page?: number; limit?: number } = {}) => {
      const headers = await buildAuthHeaders();
      const qs = new URLSearchParams();
      if (params.status) qs.set('status', params.status);
      if (params.search) qs.set('search', params.search);
      qs.set('page', String(params.page || 1));
      qs.set('limit', String(params.limit || 30));
      const res = await fetch(`/api/admin/orders?${qs.toString()}`, {
        headers,
        credentials: 'same-origin',
      });
      const data = await parseApiJsonResponse<PaginatedResponse<Order>>(res, 'Could not load orders.');
      if (!res.ok) throw new Error(data.error || 'Could not load orders.');
      return data;
    },
    [buildAuthHeaders]
  );

  const fetchAdminPaymentsPage = useCallback(
    async (params: { method?: string; status?: string; page?: number; limit?: number } = {}) => {
      const headers = await buildAuthHeaders();
      const qs = new URLSearchParams();
      if (params.method) qs.set('method', params.method);
      if (params.status) qs.set('status', params.status);
      qs.set('page', String(params.page || 1));
      qs.set('limit', String(params.limit || 30));
      const res = await fetch(`/api/admin/payments?${qs.toString()}`, {
        headers,
        credentials: 'same-origin',
      });
      const data = await parseApiJsonResponse<AdminPaymentPageResponse>(res, 'Could not load payments.');
      if (!res.ok) throw new Error(data.error || 'Could not load payments.');
      return data;
    },
    [buildAuthHeaders]
  );

  const fetchAdminMovementsPage = useCallback(
    async (params: { page?: number; limit?: number } = {}) => {
      const headers = await buildAuthHeaders();
      const qs = new URLSearchParams();
      qs.set('page', String(params.page || 1));
      qs.set('limit', String(params.limit || 30));
      const res = await fetch(`/api/admin/movements?${qs.toString()}`, {
        headers,
        credentials: 'same-origin',
      });
      const data = await parseApiJsonResponse<PaginatedResponse<InventoryMovement>>(
        res,
        'Could not load inventory movements.'
      );
      if (!res.ok) throw new Error(data.error || 'Could not load inventory movements.');
      return data;
    },
    [buildAuthHeaders]
  );

  const fetchAdminOverviewMetrics = useCallback(
    async (params: {
      range?: DashboardDateRange;
      customStart?: string;
      customEnd?: string;
    } = {}): Promise<DashboardAnalyticsResult | null> => {
      if (!canWriteCloudAsStaff) return null;
      const headers = await buildAuthHeaders();
      const qs = new URLSearchParams();
      if (params.range) qs.set('range', params.range);
      if (params.customStart) qs.set('customStart', params.customStart);
      if (params.customEnd) qs.set('customEnd', params.customEnd);
      qs.set('tzOffsetMins', String(-new Date().getTimezoneOffset()));
      const res = await fetch(`/api/admin/overview-metrics?${qs.toString()}`, {
        headers,
        credentials: 'same-origin',
      });
      return tryReadOptionalJson<DashboardAnalyticsResult>(res);
    },
    [canWriteCloudAsStaff, buildAuthHeaders]
  );

  const uploadMediaImage = useCallback(
    async (
      file: Blob,
      folder: 'products' | 'categories' | 'banners' = 'products'
    ): Promise<{ url: string; key: string }> => {
      const authHeaders = await buildAuthHeaders();
      const headers: Record<string, string> = {};
      if (authHeaders.Authorization) {
        headers.Authorization = authHeaders.Authorization;
      }
      const formData = new FormData();
      formData.append('file', file, `${folder}-image.webp`);
      const res = await fetch(`/api/admin/media/upload?folder=${encodeURIComponent(folder)}`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: formData,
      });
      const data = await parseApiJsonResponse<{ ok?: boolean; url?: string; key?: string }>(
        res,
        'Image upload failed.'
      );
      if (!res.ok || !data.url || !data.key) {
        throw new Error(data.error || 'Could not upload photo to Cloudflare R2.');
      }
      return { url: data.url, key: data.key };
    },
    [buildAuthHeaders]
  );

  const value: StoreContextValue = {
    user,
    authReady,
    authError,
    clearAuthError,
    staffRoleChecking,
    firebaseSynced,
    paymentHealth,
    activeStaffRole,
    isVerifiedOwner,
    driverToken,
    setPreviewStaffRole,
    signInWithGoogle,
    signOutUser,
    categories,
    brands,
    products,
    banners,
    coupons,
    deliveryZones,
    storeSettings,
    orders,
    payments,
    refunds,
    customers,
    movements,
    staff,
    auditLogs,
    restockDemandCounts,
    dbCounts,
    syncVersions,
    fetchProductsPage,
    fetchAdminCustomersPage,
    fetchCustomerOrdersByPhone,
    fetchAdminOrdersPage,
    fetchAdminPaymentsPage,
    fetchAdminMovementsPage,
    fetchAdminOverviewMetrics,
    uploadMediaImage,
    recipes: SEED_RECIPES,
    cart,
    cartCouponCode,
    selectedPincode,
    selectedLocation,
    selectedAddressId,
    savedAddresses,
    recentSearches,
    wishlistIds,
    notifyOutOfStockIds,
    vegOnlyPreference,
    appearanceMode,
    bookmarkedRecipeIds,
    totalLifetimeSavings,
    deliveryDriverSession,
    cartSummary,
    setSelectedPincode,
    setSelectedAddressId,
    setSelectedLocation,
    applyDeliverySelection,
    setCartCouponCode,
    addToCart,
    updateCartQty,
    removeFromCart,
    clearCart,
    reorderFromOrder,
    addRecipeToCart,
    toggleWishlist,
    toggleNotifyOutOfStock,
    setVegOnlyPreference,
    setAppearanceMode,
    toggleBookmarkRecipe,
    deliverySignInWithPin,
    deliverySignInWithGoogle,
    deliverySignOut,
    addRecentSearch,
    clearRecentSearches,
    saveAddress,
    deleteAddress,
    placeOrder,
    cancelCustomerOrder,
    verifyUpiPayment,
    upsertProduct,
    deleteOrArchiveProduct,
    bulkImportProducts,
    upsertCategory,
    reorderCategory,
    deleteCategory,
    adjustInventory,
    updateOrderStatus,
    assignOrderDriver,
    claimDeliveryOrder,
    startDeliveryOrder,
    unclaimDeliveryOrder,
    failDeliveryOrder,
    updateDeliveryOrderPin,
    completeDeliveryOrder,
    updateOrderDeliveryDetails,
    initiateOrderRefund,
    togglePaymentReconciled,
    upsertDeliveryZone,
    deleteDeliveryZone,
    upsertCoupon,
    deleteCoupon,
    upsertBanner,
    deleteBanner,
    updateStoreSettings,
    upsertStaffMember,
    deleteStaffMember,
    toastMessage,
    showToast,
  };

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
};

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
