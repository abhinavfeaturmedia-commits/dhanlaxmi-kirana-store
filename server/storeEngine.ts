import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  SEED_AUDIT_LOGS,
  SEED_BANNERS,
  SEED_CATEGORIES,
  SEED_COUPONS,
  SEED_CUSTOMERS,
  SEED_DELIVERY_ZONES,
  SEED_MOVEMENTS,
  SEED_ORDERS,
  SEED_PAYMENTS,
  SEED_PRODUCTS,
  SEED_STAFF,
  SEED_STORE_SETTINGS,
  isBootstrappedOwnerEmail,
} from '../src/data/seedCatalog.ts';
import {
  calculateCartTotals,
  canTransitionOrderStatus,
  generateUpiUri,
  normalizeProductPricingAndStock,
  roundMoney,
  validateIndianPhone,
  validateIndianPincode,
  type CartCalculationResult,
} from '../src/utils/pricing.ts';
import {
  canDriverClaimOrder,
  canDriverCompleteOrder,
  canDriverFailOrder,
  canDriverStartDelivery,
  canDriverUnclaimOrder,
  getDriverVisibleOrders,
  mergeStaffWithSeed,
  normalizeIndianPhone,
  projectOrderForDriver,
  verifyDriverPinCredentials,
} from '../src/utils/deliveryAuth.ts';
import { buildUpiAppIntentUrl, validateUpiUtr, type UpiAppId } from '../src/utils/upiIntent.ts';
import { generateDeliverySchedulePlan } from '../src/utils/calendar.ts';
import type {
  AuditLogEntry,
  Banner,
  CartItem,
  Category,
  CodCollectionMethod,
  Coupon,
  CustomerRecord,
  DeliveryAddress,
  DeliveryZone,
  InventoryMovement,
  InventoryMovementType,
  Order,
  OrderStatus,
  PaymentMethod,
  PaymentRecord,
  Product,
  RefundRecord,
  StaffMember,
  StaffRole,
  StoreSettings,
} from '../src/types/commerce.ts';

export const BOOTSTRAPPED_OWNER_EMAIL = 'abhinavgaikwad063@gmail.com';

export interface StoredPaymentIntent {
  gatewayOrderId: string;
  idempotencyKey: string;
  orderNumber: string;
  amountPaise: number;
  amountInr: number;
  method: 'UPI' | 'UPI_QR';
  status: 'created' | 'pending_utr' | 'paid' | 'failed' | 'refunded';
  isDemoMode: boolean;
  demoSettlementToken?: { paymentId: string; signature: string };
  paymentId?: string;
  transactionRef?: string;
  upiUri: string;
  upiAppUris: Record<UpiAppId, string>;
  createdAt: string;
}

export interface RestockNotice {
  productId: string;
  productName: string;
  restockedAt: string;
}

export interface DurableStoreState {
  serverSecret: string;
  products: Product[];
  categories: Category[];
  banners: Banner[];
  coupons: Coupon[];
  deliveryZones: DeliveryZone[];
  storeSettings: StoreSettings;
  staff: StaffMember[];
  orders: Order[];
  payments: PaymentRecord[];
  refunds: RefundRecord[];
  customers: CustomerRecord[];
  movements: InventoryMovement[];
  auditLogs: AuditLogEntry[];
  paymentIntents: StoredPaymentIntent[];
  usedTransactionIds: string[];
  restockRequests: Record<string, string[]>;
  restockedNotices: RestockNotice[];
}

export interface VerifiedStaffActor {
  uid: string;
  email: string;
  role: StaffRole;
  name: string;
}

export interface VerifiedDriverSession {
  driverId: string;
  name: string;
  phone: string;
  email?: string;
  exp: number;
}

export interface VerifiedCustomerSession {
  phone: string;
  name?: string;
  exp: number;
}

export interface OtpChallenge {
  code: string;
  expiresAt: number;
  attempts: number;
}

export function computeHmacHex(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function makeServerId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

export function signSessionToken(payload: Record<string, unknown>, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = computeHmacHex(body, secret);
  return `${body}.${sig}`;
}

export function verifySessionToken<T extends { exp?: number }>(
  token: string | null | undefined,
  secret: string
): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = computeHmacHex(body, secret);
  if (!safeTimingEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
    if (typeof parsed.exp === 'number' && parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const chunks = cookieHeader.split(';');
  for (const chunk of chunks) {
    const idx = chunk.indexOf('=');
    if (idx === -1) continue;
    const key = chunk.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(chunk.slice(idx + 1).trim());
    }
  }
  return null;
}

function createInitialState(fixedSecret?: string): DurableStoreState {
  return {
    serverSecret: fixedSecret || crypto.randomBytes(32).toString('hex'),
    products: SEED_PRODUCTS.map(normalizeProductPricingAndStock),
    categories: SEED_CATEGORIES.map((c) => ({ ...c })),
    banners: SEED_BANNERS.map((b) => ({ ...b })),
    coupons: SEED_COUPONS.map((c) => ({ ...c })),
    deliveryZones: SEED_DELIVERY_ZONES.map((z) => ({ ...z })),
    storeSettings: { ...SEED_STORE_SETTINGS },
    staff: SEED_STAFF.map((s) => ({ ...s })),
    orders: SEED_ORDERS.map((o) => ({ ...o })),
    payments: SEED_PAYMENTS.map((p) => ({ ...p })),
    refunds: [],
    customers: SEED_CUSTOMERS.map((c) => ({ ...c })),
    movements: SEED_MOVEMENTS.map((m) => ({ ...m })),
    auditLogs: SEED_AUDIT_LOGS.map((a) => ({ ...a })),
    paymentIntents: [],
    usedTransactionIds: [],
    restockRequests: {},
    restockedNotices: [],
  };
}

/**
 * Coordinates durable disk persistence, authoritative price/slot/payment validation,
 * order lifecycle state transitions, stock deduction/restocking, and role-scoped visibility.
 */
export class StoreEngine {
  private readonly stateFilePath: string;
  private state: DurableStoreState;
  private readonly otpChallenges = new Map<string, OtpChallenge>();
  private readonly listeners = new Set<(event: { type: string; updatedAt: string }) => void>();
  private readonly envUpiId: string;
  private readonly envUpiName: string;
  private readonly razorpayKeyId: string;
  private readonly razorpayKeySecret: string;

  constructor(options?: {
    stateFilePath?: string;
    razorpayKeyId?: string;
    razorpayKeySecret?: string;
    storeUpiId?: string;
    storeUpiName?: string;
  }) {
    this.stateFilePath =
      options?.stateFilePath || path.resolve(process.cwd(), '.data', 'store-state.json');
    this.razorpayKeyId = (options?.razorpayKeyId || '').trim();
    this.razorpayKeySecret = (options?.razorpayKeySecret || '').trim();
    this.envUpiId = (options?.storeUpiId || SEED_STORE_SETTINGS.upiId).trim();
    this.envUpiName = (
      options?.storeUpiName ||
      SEED_STORE_SETTINGS.upiPayeeName ||
      SEED_STORE_SETTINGS.storeName
    ).trim();

    this.state = this.loadStateFromDisk();
  }

  public get isLiveRazorpay(): boolean {
    return Boolean(this.razorpayKeyId && this.razorpayKeySecret);
  }

  public get paymentSigningSecret(): string {
    return this.razorpayKeySecret || this.state.serverSecret;
  }

  public get sessionSecret(): string {
    return this.state.serverSecret;
  }

  public get publicConfig() {
    return {
      paymentMode: this.isLiveRazorpay ? ('live_razorpay' as const) : ('isolated_demo' as const),
      razorpayKeyId: this.isLiveRazorpay ? this.razorpayKeyId : null,
      storeUpiId: this.state.storeSettings.upiId || this.envUpiId,
      storeUpiName: this.state.storeSettings.upiPayeeName || this.envUpiName,
    };
  }

  public subscribe(fn: (event: { type: string; updatedAt: string }) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(type: string): void {
    const evt = { type, updatedAt: new Date().toISOString() };
    for (const fn of this.listeners) {
      try {
        fn(evt);
      } catch {
        // Ignore closed SSE client callbacks
      }
    }
  }

  private loadStateFromDisk(): DurableStoreState {
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const raw = fs.readFileSync(this.stateFilePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<DurableStoreState>;
        const defaults = createInitialState(parsed.serverSecret);
        return {
          ...defaults,
          ...parsed,
          serverSecret: parsed.serverSecret || defaults.serverSecret,
          products: (parsed.products?.length ? parsed.products : defaults.products).map(
            normalizeProductPricingAndStock
          ),
          categories: parsed.categories?.length ? parsed.categories : defaults.categories,
          banners: parsed.banners?.length ? parsed.banners : defaults.banners,
          coupons: parsed.coupons?.length ? parsed.coupons : defaults.coupons,
          deliveryZones: parsed.deliveryZones?.length
            ? parsed.deliveryZones
            : defaults.deliveryZones,
          storeSettings: parsed.storeSettings || defaults.storeSettings,
          staff: mergeStaffWithSeed(parsed.staff || [], defaults.staff),
          orders: parsed.orders || defaults.orders,
          payments: parsed.payments || defaults.payments,
          refunds: parsed.refunds || [],
          customers: parsed.customers || defaults.customers,
          movements: parsed.movements || defaults.movements,
          auditLogs: parsed.auditLogs || defaults.auditLogs,
          paymentIntents: parsed.paymentIntents || [],
          usedTransactionIds: parsed.usedTransactionIds || [],
          restockRequests: parsed.restockRequests || {},
          restockedNotices: parsed.restockedNotices || [],
        };
      }
    } catch (err) {
      console.warn('Could not load durable store state; initializing fresh seed ledger:', err);
    }
    const fresh = createInitialState();
    this.state = fresh;
    this.saveStateToDisk();
    return fresh;
  }

  private saveStateToDisk(): void {
    const dir = path.dirname(this.stateFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.stateFilePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.stateFilePath);
  }

  public getPublicCatalogPayload() {
    const restockDemandCounts: Record<string, number> = {};
    for (const [productId, list] of Object.entries(this.state.restockRequests)) {
      if (list.length > 0) restockDemandCounts[productId] = list.length;
    }
    return {
      products: this.state.products,
      categories: this.state.categories,
      banners: this.state.banners,
      coupons: this.state.coupons,
      deliveryZones: this.state.deliveryZones,
      storeSettings: this.state.storeSettings,
      restockDemandCounts,
      restockedNotices: this.state.restockedNotices.slice(0, 20),
    };
  }

  public resolveStaffActor(authUser: {
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName?: string;
  }): VerifiedStaffActor | null {
    const email = authUser.email.trim().toLowerCase();
    if (!authUser.emailVerified || !email) return null;
    if (isBootstrappedOwnerEmail(email)) {
      const matchedOwner = SEED_STAFF.find((s) => s.email.toLowerCase() === email);
      return {
        uid: authUser.uid,
        email,
        role: 'owner',
        name: authUser.displayName || matchedOwner?.name || 'Store Owner',
      };
    }
    const matched = this.state.staff.find(
      (s) => s.active && (s.firebaseUid === authUser.uid || s.email.toLowerCase() === email)
    );
    if (!matched) return null;
    if (matched.firebaseUid !== authUser.uid) {
      matched.firebaseUid = authUser.uid;
      matched.updatedAt = new Date().toISOString();
      this.saveStateToDisk();
    }
    return {
      uid: authUser.uid,
      email,
      role: matched.role,
      name: matched.name,
    };
  }

  public getStaffForActor(actor: VerifiedStaffActor): StaffMember[] {
    if (actor.role === 'owner') {
      return this.state.staff.map((m) => ({ ...m }));
    }
    return this.state.staff.map(({ pinHash: _omit, ...rest }) => rest);
  }

  public getCustomerWalletBalance(params: { uid?: string | null; phone?: string | null }): number {
    const cleanPhone = params.phone ? normalizeIndianPhone(params.phone) : '';
    const match = this.state.customers.find(
      (c) => (params.uid && c.userId === params.uid) || (cleanPhone && c.phone === cleanPhone)
    );
    return roundMoney(Math.max(0, match?.walletBalance || 0));
  }

  public getOrdersAndFinanceForCustomer(params: {
    uid?: string | null;
    phone?: string | null;
  }): { orders: Order[]; walletBalance: number } {
    const cleanPhone = params.phone ? normalizeIndianPhone(params.phone) : '';
    const visible = this.state.orders.filter(
      (o) =>
        (params.uid && o.userId === params.uid) ||
        (cleanPhone.length === 10 && normalizeIndianPhone(o.customerPhone) === cleanPhone)
    );
    return {
      orders: visible,
      walletBalance: this.getCustomerWalletBalance(params),
    };
  }

  public getAdminSnapshotForStaff(actor: VerifiedStaffActor) {
    const canSeeFinance =
      actor.role === 'owner' || actor.role === 'manager' || actor.role === 'order_manager';
    const canSeeCustomers = canSeeFinance;
    const canSeeInventory =
      actor.role === 'owner' || actor.role === 'manager' || actor.role === 'inventory_manager';

    return {
      role: actor.role,
      orders: canSeeFinance ? this.state.orders : [],
      payments: canSeeFinance ? this.state.payments : [],
      refunds: canSeeFinance ? this.state.refunds : [],
      customers: canSeeCustomers ? this.state.customers : [],
      movements: canSeeInventory ? this.state.movements : [],
      auditLogs: actor.role === 'owner' || actor.role === 'manager' ? this.state.auditLogs : [],
      staff: this.getStaffForActor(actor),
      restockRequests: this.state.restockRequests,
    };
  }

  public getDriverOrdersSnapshot(driverId: string) {
    const visible = getDriverVisibleOrders(this.state.orders, driverId);
    return {
      orders: visible.map(projectOrderForDriver),
      rawCount: visible.length,
    };
  }

  public requestPhoneOtp(phoneInput: string): {
    ok: true;
    phone: string;
    previewOtp: string;
    expiresInSeconds: number;
  } | { ok: false; error: string } {
    const phone = normalizeIndianPhone(phoneInput);
    if (!validateIndianPhone(phone)) {
      return { ok: false, error: 'Enter a valid 10-digit Indian mobile number starting with 6–9.' };
    }
    const code = String(crypto.randomInt(100000, 1000000));
    this.otpChallenges.set(phone, {
      code,
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0,
    });
    return {
      ok: true,
      phone,
      previewOtp: code,
      expiresInSeconds: 300,
    };
  }

  public verifyPhoneOtp(
    phoneInput: string,
    codeInput: string,
    nameInput?: string
  ): { ok: true; session: VerifiedCustomerSession; token: string } | { ok: false; error: string } {
    const phone = normalizeIndianPhone(phoneInput);
    const code = codeInput.trim();
    const challenge = this.otpChallenges.get(phone);
    if (!challenge || challenge.expiresAt < Date.now()) {
      this.otpChallenges.delete(phone);
      return { ok: false, error: 'Verification code expired. Please request a new OTP.' };
    }
    challenge.attempts += 1;
    if (challenge.attempts > 5) {
      this.otpChallenges.delete(phone);
      return { ok: false, error: 'Too many invalid attempts. Request a fresh OTP.' };
    }
    if (!safeTimingEqual(code, challenge.code)) {
      return { ok: false, error: 'Incorrect 6-digit OTP code. Please check and try again.' };
    }
    this.otpChallenges.delete(phone);
    const session: VerifiedCustomerSession = {
      phone,
      ...(nameInput?.trim() ? { name: nameInput.trim().slice(0, 80) } : {}),
      exp: Date.now() + 14 * 24 * 60 * 60 * 1000,
    };
    const token = signSessionToken(session as unknown as Record<string, unknown>, this.sessionSecret);
    return { ok: true, session, token };
  }

  public async verifyDriverPin(phone: string, pin: string) {
    const result = await verifyDriverPinCredentials(this.state.staff, phone, pin);
    if (!result.ok) {
      return { ok: false as const, error: result.error };
    }
    const driverId = result.driver.firebaseUid || result.driver.id;
    const session: VerifiedDriverSession = {
      driverId,
      name: result.driver.name,
      phone: result.driver.phone || '',
      email: result.driver.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    };
    const token = signSessionToken(session as unknown as Record<string, unknown>, this.sessionSecret);
    return { ok: true as const, session, token };
  }

  public createDriverSessionForGoogleActor(actor: VerifiedStaffActor): {
    ok: boolean;
    session?: VerifiedDriverSession;
    token?: string;
    error?: string;
  } {
    if (actor.role !== 'delivery_driver') {
      return { ok: false, error: 'Account is not registered as an active delivery driver.' };
    }
    const staffRec = this.state.staff.find(
      (s) => s.active && (s.firebaseUid === actor.uid || s.email.toLowerCase() === actor.email)
    );
    if (!staffRec) {
      return { ok: false, error: 'Active driver record not found.' };
    }
    const session: VerifiedDriverSession = {
      driverId: staffRec.firebaseUid || staffRec.id,
      name: staffRec.name,
      phone: staffRec.phone || '',
      email: staffRec.email,
      exp: Date.now() + 24 * 60 * 60 * 1000,
    };
    const token = signSessionToken(session as unknown as Record<string, unknown>, this.sessionSecret);
    return { ok: true, session, token };
  }

  public validateOrderRequest(params: {
    cartItems?: CartItem[];
    pincode?: string;
    couponCode?: string;
    customerPhone?: string;
    riderTip?: number;
    deliveryDayIso?: string;
    deliverySlotId?: string;
    walletUseRequested?: boolean;
    customerIdentity?: { uid?: string | null; phone?: string | null };
  }): {
    valid: boolean;
    statusCode: number;
    error?: string;
    stockErrors?: string[];
    calculation?: CartCalculationResult;
    riderTip?: number;
    walletApplied?: number;
    payableTotal?: number;
    deliverySlotLabel?: string;
  } {
    if (!Array.isArray(params.cartItems) || params.cartItems.length === 0) {
      return { valid: false, statusCode: 400, error: 'Cart is empty.' };
    }

    if (params.customerPhone && !validateIndianPhone(params.customerPhone)) {
      return {
        valid: false,
        statusCode: 400,
        error: 'Enter a valid 10-digit Indian mobile number.',
      };
    }

    if (params.pincode && !validateIndianPincode(params.pincode)) {
      return { valid: false, statusCode: 400, error: 'Enter a valid 6-digit PIN code.' };
    }

    const activeSettings = this.state.storeSettings;
    if (!activeSettings.deliveryEnabled || activeSettings.holidayMode) {
      return {
        valid: false,
        statusCode: 400,
        error: 'Store delivery is currently paused. Please check store timings.',
      };
    }

    const activeZones = this.state.deliveryZones;
    if (params.pincode) {
      const supported = activeZones.some(
        (z) => z.pincode === params.pincode?.trim() && z.active
      );
      if (!supported) {
        return {
          valid: false,
          statusCode: 400,
          error: `Sorry, we do not deliver to PIN ${params.pincode}. Supported PINs: ${activeZones
            .filter((z) => z.active)
            .map((z) => z.pincode)
            .join(', ')}.`,
        };
      }
    }

    // Validate scheduled delivery slot against live 3h+ Kolhapur schedule plan when supplied
    let resolvedSlotLabel: string | undefined;
    if (params.deliveryDayIso && params.deliverySlotId) {
      const plan = generateDeliverySchedulePlan({
        openTime: activeSettings.openTime,
        closeTime: activeSettings.closeTime,
      });
      const matchedDay = plan.days.find((d) => d.iso === params.deliveryDayIso);
      const matchedSlot = matchedDay?.slots.find((s) => s.id === params.deliverySlotId);
      if (!matchedDay || !matchedSlot) {
        return {
          valid: false,
          statusCode: 400,
          error:
            'The selected delivery slot is no longer available (3+ hours advance notice required). Please pick an open window.',
        };
      }
      resolvedSlotLabel = matchedDay.isToday
        ? `Today, ${matchedSlot.label} (Same-Day 3h+)`
        : `${matchedDay.shortLabel}, ${matchedSlot.label}`;
    }

    const riderTip = roundMoney(Math.max(0, Math.min(5000, Number(params.riderTip) || 0)));

    const calculation = calculateCartTotals({
      cartItems: params.cartItems,
      products: this.state.products,
      coupons: this.state.coupons,
      storeSettings: activeSettings,
      deliveryZones: activeZones,
      pincode: params.pincode,
      couponCode: params.couponCode,
    });

    if (calculation.stockErrors.length > 0) {
      return {
        valid: false,
        statusCode: 409,
        error: calculation.stockErrors[0],
        stockErrors: calculation.stockErrors,
        calculation,
      };
    }

    if (!calculation.meetsMinOrder) {
      return {
        valid: false,
        statusCode: 400,
        error: `Minimum order value is ₹${calculation.minOrderValue}.`,
        calculation,
      };
    }

    const totalBeforeWallet = roundMoney(calculation.grandTotal + riderTip);
    let walletApplied = 0;
    if (params.walletUseRequested && params.customerIdentity) {
      const availableWallet = this.getCustomerWalletBalance(params.customerIdentity);
      walletApplied = roundMoney(Math.min(availableWallet, totalBeforeWallet));
    }
    const payableTotal = roundMoney(Math.max(0, totalBeforeWallet - walletApplied));

    return {
      valid: true,
      statusCode: 200,
      calculation,
      riderTip,
      walletApplied,
      payableTotal,
      deliverySlotLabel: resolvedSlotLabel,
    };
  }

  public async createPaymentIntent(params: {
    cartItems?: CartItem[];
    pincode?: string;
    couponCode?: string;
    riderTip?: number;
    walletUseRequested?: boolean;
    customerIdentity?: { uid?: string | null; phone?: string | null };
    orderNumber?: string;
    idempotencyKey?: string;
    method?: 'UPI' | 'UPI_QR';
    upiId?: string;
    payeeName?: string;
    fallbackAmount?: number;
  }): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; statusCode: number; error: string }> {
    let safeAmount = roundMoney(Number(params.fallbackAmount) || 0);
    if (Array.isArray(params.cartItems) && params.cartItems.length > 0) {
      const check = this.validateOrderRequest({
        cartItems: params.cartItems,
        pincode: params.pincode,
        couponCode: params.couponCode,
        riderTip: params.riderTip,
        walletUseRequested: params.walletUseRequested,
        customerIdentity: params.customerIdentity,
      });
      if (!check.valid || check.payableTotal === undefined) {
        return {
          ok: false,
          statusCode: check.statusCode,
          error: check.error || 'Unable to compute authoritative order total.',
        };
      }
      safeAmount = check.payableTotal;
    }

    if (!Number.isFinite(safeAmount) || safeAmount <= 0 || safeAmount > 200000) {
      return { ok: false, statusCode: 400, error: 'Invalid payment amount.' };
    }

    const paymentMethod: 'UPI' | 'UPI_QR' = params.method === 'UPI_QR' ? 'UPI_QR' : 'UPI';
    const safeOrderNumber = String(
      params.orderNumber || `DK-${crypto.randomInt(1050, 9999)}`
    ).slice(0, 40);
    const safeIdemKey = String(
      params.idempotencyKey || `${safeOrderNumber}-${paymentMethod}-${safeAmount}`
    ).slice(0, 128);

    // Include method + amount in lookup so switching UPI <-> UPI_QR or changing total never serves stale intent
    const existing = this.state.paymentIntents.find(
      (i) =>
        i.idempotencyKey === safeIdemKey &&
        i.method === paymentMethod &&
        Math.abs(i.amountInr - safeAmount) <= 0.01 &&
        i.status !== 'failed'
    );
    if (existing) {
      return {
        ok: true,
        data: {
          ...existing,
          keyId: this.isLiveRazorpay ? this.razorpayKeyId : 'demo_isolated_gateway',
          deduplicated: true,
        },
      };
    }

    const amountPaise = Math.round(safeAmount * 100);
    let gatewayOrderId = `order_demo_${crypto.randomBytes(8).toString('hex')}`;
    const isDemoMode = !this.isLiveRazorpay;

    if (this.isLiveRazorpay) {
      const basicAuth = Buffer.from(
        `${this.razorpayKeyId}:${this.razorpayKeySecret}`
      ).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: safeOrderNumber,
          notes: { idempotencyKey: safeIdemKey, method: paymentMethod },
        }),
      });
      if (!rzpRes.ok) {
        const errText = await rzpRes.text();
        return {
          ok: false,
          statusCode: 502,
          error: `Razorpay order creation failed: ${errText.slice(0, 200)}`,
        };
      }
      const rzpData = (await rzpRes.json()) as { id: string };
      gatewayOrderId = rzpData.id;
    }

    const requestedVpa = typeof params.upiId === 'string' ? params.upiId.trim() : '';
    const storeVpa = this.state.storeSettings.upiId || this.envUpiId;
    const merchantVpa =
      requestedVpa && requestedVpa.toLowerCase() !== 'taazamart@upi' ? requestedVpa : storeVpa;
    const merchantPayeeName =
      typeof params.payeeName === 'string' && params.payeeName.trim().length > 0
        ? params.payeeName.trim().slice(0, 60)
        : this.state.storeSettings.upiPayeeName || this.envUpiName;

    const upiUri = generateUpiUri({
      upiId: merchantVpa,
      payeeName: merchantPayeeName,
      amount: safeAmount,
      transactionRef: safeOrderNumber,
      note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}`,
    });

    const upiAppUris: Record<UpiAppId, string> = {
      gpay: buildUpiAppIntentUrl({
        appId: 'gpay',
        upiId: merchantVpa,
        payeeName: merchantPayeeName,
        amount: safeAmount,
        transactionRef: safeOrderNumber,
        note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}`,
      }),
      phonepe: buildUpiAppIntentUrl({
        appId: 'phonepe',
        upiId: merchantVpa,
        payeeName: merchantPayeeName,
        amount: safeAmount,
        transactionRef: safeOrderNumber,
        note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}`,
      }),
      paytm: buildUpiAppIntentUrl({
        appId: 'paytm',
        upiId: merchantVpa,
        payeeName: merchantPayeeName,
        amount: safeAmount,
        transactionRef: safeOrderNumber,
        note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}`,
      }),
      bhim: buildUpiAppIntentUrl({
        appId: 'bhim',
        upiId: merchantVpa,
        payeeName: merchantPayeeName,
        amount: safeAmount,
        transactionRef: safeOrderNumber,
        note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}`,
      }),
      any: upiUri,
    };

    const demoPaymentId = isDemoMode
      ? `pay_demo_${crypto.randomBytes(6).toString('hex')}`
      : undefined;
    const demoSignature =
      isDemoMode && demoPaymentId
        ? computeHmacHex(`${gatewayOrderId}|${demoPaymentId}`, this.paymentSigningSecret)
        : undefined;

    const intent: StoredPaymentIntent = {
      gatewayOrderId,
      idempotencyKey: safeIdemKey,
      orderNumber: safeOrderNumber,
      amountPaise,
      amountInr: safeAmount,
      method: paymentMethod,
      status: 'created',
      isDemoMode,
      ...(demoPaymentId && demoSignature
        ? { demoSettlementToken: { paymentId: demoPaymentId, signature: demoSignature } }
        : {}),
      upiUri,
      upiAppUris,
      createdAt: new Date().toISOString(),
    };

    this.state.paymentIntents.unshift(intent);
    if (this.state.paymentIntents.length > 500) {
      this.state.paymentIntents.length = 500;
    }
    this.saveStateToDisk();

    return {
      ok: true,
      data: {
        ...intent,
        keyId: this.isLiveRazorpay ? this.razorpayKeyId : 'demo_isolated_gateway',
      },
    };
  }

  public getPaymentIntentStatus(gatewayOrderId: string) {
    return this.state.paymentIntents.find((i) => i.gatewayOrderId === gatewayOrderId) || null;
  }

  public verifyPaymentSignature(params: {
    gatewayOrderId?: string;
    paymentId?: string;
    signature?: string;
    simulateFailure?: boolean;
  }) {
    const { gatewayOrderId, paymentId, signature, simulateFailure } = params;
    if (!gatewayOrderId || !paymentId || !signature) {
      return {
        statusCode: 400,
        body: { verified: false, error: 'Missing payment verification fields.' },
      };
    }

    const intent = this.state.paymentIntents.find((i) => i.gatewayOrderId === gatewayOrderId);
    if (!intent) {
      return {
        statusCode: 404,
        body: { verified: false, error: 'Payment order not found or expired.' },
      };
    }

    if (simulateFailure && intent.isDemoMode) {
      intent.status = 'failed';
      this.saveStateToDisk();
      return {
        statusCode: 402,
        body: {
          verified: false,
          status: 'failed',
          error: 'Simulated UPI bank decline in Demo Mode. You can retry payment safely.',
        },
      };
    }

    if (intent.status === 'paid' && intent.transactionRef) {
      return {
        statusCode: 200,
        body: {
          verified: true,
          duplicatePrevented: true,
          transactionRef: intent.transactionRef,
          gatewayOrderId: intent.gatewayOrderId,
          orderNumber: intent.orderNumber,
          isDemoMode: intent.isDemoMode,
        },
      };
    }

    if (this.state.usedTransactionIds.includes(paymentId)) {
      return {
        statusCode: 409,
        body: { verified: false, error: 'This payment reference has already been processed.' },
      };
    }

    const expectedSig = computeHmacHex(`${gatewayOrderId}|${paymentId}`, this.paymentSigningSecret);
    if (!safeTimingEqual(signature, expectedSig)) {
      intent.status = 'failed';
      this.saveStateToDisk();
      return {
        statusCode: 400,
        body: { verified: false, error: 'Payment signature verification failed.' },
      };
    }

    const utrRef = intent.isDemoMode
      ? `DEMO-UTR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
      : paymentId;

    intent.status = 'paid';
    intent.paymentId = paymentId;
    intent.transactionRef = utrRef;
    this.state.usedTransactionIds.push(paymentId);
    this.saveStateToDisk();

    return {
      statusCode: 200,
      body: {
        verified: true,
        status: 'paid',
        gatewayOrderId: intent.gatewayOrderId,
        orderNumber: intent.orderNumber,
        transactionRef: utrRef,
        amountInr: intent.amountInr,
        isDemoMode: intent.isDemoMode,
        verifiedAt: new Date().toISOString(),
      },
    };
  }

  public submitUtrReference(gatewayOrderId: string, utrNumber: string) {
    const cleanOrderId = gatewayOrderId.trim();
    const cleanUtr = utrNumber.trim();
    if (!cleanOrderId || !validateUpiUtr(cleanUtr)) {
      return {
        statusCode: 400,
        body: {
          accepted: false,
          error: 'Please enter a valid 12-digit UPI UTR / Reference number from your UPI app.',
        },
      };
    }

    const intent = this.state.paymentIntents.find((i) => i.gatewayOrderId === cleanOrderId);
    if (!intent) {
      return {
        statusCode: 404,
        body: { accepted: false, error: 'Payment session not found or expired.' },
      };
    }

    const utrKey = `UTR-${cleanUtr}`;
    if (intent.status === 'pending_utr' && intent.transactionRef === utrKey) {
      return {
        statusCode: 200,
        body: {
          accepted: true,
          paymentStatus: 'pending',
          transactionRef: utrKey,
          gatewayOrderId: intent.gatewayOrderId,
          orderNumber: intent.orderNumber,
          amountInr: intent.amountInr,
          awaitingStoreVerification: true,
        },
      };
    }

    if (this.state.usedTransactionIds.includes(utrKey)) {
      return {
        statusCode: 409,
        body: {
          accepted: false,
          error: 'This UPI UTR reference has already been submitted for another order.',
        },
      };
    }

    intent.status = 'pending_utr';
    intent.transactionRef = utrKey;
    this.state.usedTransactionIds.push(utrKey);
    this.saveStateToDisk();

    return {
      statusCode: 200,
      body: {
        accepted: true,
        paymentStatus: 'pending',
        transactionRef: utrKey,
        gatewayOrderId: intent.gatewayOrderId,
        orderNumber: intent.orderNumber,
        amountInr: intent.amountInr,
        awaitingStoreVerification: true,
      },
    };
  }

  public applyWebhookEvent(event: string, gatewayOrderId?: string, paymentId?: string): void {
    if (!gatewayOrderId) return;
    const intent = this.state.paymentIntents.find((i) => i.gatewayOrderId === gatewayOrderId);
    if (!intent) return;
    if (event === 'payment.captured' && intent.status !== 'paid') {
      intent.status = 'paid';
      intent.paymentId = paymentId;
      intent.transactionRef = paymentId || intent.transactionRef;
      if (paymentId && !this.state.usedTransactionIds.includes(paymentId)) {
        this.state.usedTransactionIds.push(paymentId);
      }
      this.saveStateToDisk();
    } else if (event === 'payment.failed' && intent.status === 'created') {
      intent.status = 'failed';
      this.saveStateToDisk();
    }
  }

  private applyOrderInventoryDelta(
    order: Order,
    direction: 'deduct' | 'restock',
    actorUid: string
  ): Product[] {
    const now = new Date().toISOString();
    const updatedProducts: Product[] = [];

    this.state.products = this.state.products.map((prod) => {
      const matchingItems = order.itemsSnapshot.filter((i) => i.productId === prod.id);
      if (matchingItems.length === 0) return prod;

      const prevTopStock = prod.stockQty;
      const nextVariants = prod.variants.map((v) => {
        const qtyForVariant = matchingItems
          .filter((i) => i.variantId === v.id)
          .reduce((sum, i) => sum + i.quantity, 0);
        if (qtyForVariant === 0) return v;
        const delta = direction === 'deduct' ? -qtyForVariant : qtyForVariant;
        return { ...v, stockQty: Math.max(0, v.stockQty + delta) };
      });

      const nextTopStock =
        nextVariants.length > 0
          ? nextVariants.reduce((maxQ, v) => Math.max(maxQ, v.stockQty), 0)
          : Math.max(
              0,
              prevTopStock +
                matchingItems.reduce(
                  (sum, i) => sum + (direction === 'deduct' ? -i.quantity : i.quantity),
                  0
                )
            );

      const totalQty = matchingItems.reduce((sum, i) => sum + i.quantity, 0);
      const movement: InventoryMovement = {
        id: makeServerId('mov'),
        productId: prod.id,
        productName: prod.name,
        variantId: matchingItems[0]?.variantId,
        variantLabel: matchingItems[0]?.variantLabel,
        type: direction === 'deduct' ? 'order_deduct' : 'order_restock',
        quantityDelta: direction === 'deduct' ? -totalQty : totalQty,
        previousStock: prevTopStock,
        newStock: nextTopStock,
        reason:
          direction === 'deduct'
            ? `Order ${order.orderNumber} confirmed`
            : `Order ${order.orderNumber} cancelled / restocked`,
        actorUid,
        createdAt: now,
      };
      this.state.movements.unshift(movement);

      if (direction === 'restock' && prevTopStock <= 0 && nextTopStock > 0) {
        this.recordRestockNotice(prod.id, prod.name, now);
      }

      const nextProd = normalizeProductPricingAndStock({
        ...prod,
        stockQty: nextTopStock,
        variants: nextVariants,
        updatedAt: now,
      });
      updatedProducts.push(nextProd);
      return nextProd;
    });

    return updatedProducts;
  }

  private recordRestockNotice(productId: string, productName: string, when: string): void {
    const waiters = this.state.restockRequests[productId];
    if (waiters && waiters.length > 0) {
      this.state.restockedNotices.unshift({
        productId,
        productName,
        restockedAt: when,
      });
      this.state.restockedNotices = this.state.restockedNotices.slice(0, 30);
    }
  }

  public createAuthoritativeOrder(params: {
    customerName: string;
    customerPhone: string;
    deliveryAddress: DeliveryAddress;
    cartItems: CartItem[];
    couponCode?: string;
    paymentMethod: PaymentMethod;
    gatewayOrderId?: string;
    idempotencyKey: string;
    riderTip?: number;
    deliveryDayIso?: string;
    deliverySlotId?: string;
    deliverySlotLabel?: string;
    walletUseRequested?: boolean;
    customerIdentity?: { uid?: string | null; email?: string | null; phone?: string | null };
  }): {
    ok: boolean;
    statusCode: number;
    error?: string;
    order?: Order;
    payment?: PaymentRecord;
    updatedProducts?: Product[];
    walletBalance?: number;
  } {
    const existing = this.state.orders.find((o) => o.idempotencyKey === params.idempotencyKey);
    if (existing) {
      const payment = this.state.payments.find((p) => p.orderId === existing.id);
      return {
        ok: true,
        statusCode: 200,
        order: existing,
        payment,
        updatedProducts: [],
        walletBalance: this.getCustomerWalletBalance(params.customerIdentity || { phone: existing.customerPhone }),
      };
    }

    const cleanPhone = normalizeIndianPhone(params.customerPhone);
    const validation = this.validateOrderRequest({
      cartItems: params.cartItems,
      pincode: params.deliveryAddress?.pincode,
      couponCode: params.couponCode,
      customerPhone: cleanPhone,
      riderTip: params.riderTip,
      deliveryDayIso: params.deliveryDayIso,
      deliverySlotId: params.deliverySlotId,
      walletUseRequested: params.walletUseRequested,
      customerIdentity: params.customerIdentity,
    });

    if (!validation.valid || !validation.calculation) {
      return {
        ok: false,
        statusCode: validation.statusCode,
        error: validation.error || 'Order validation failed.',
      };
    }

    const calc = validation.calculation;
    const riderTip = validation.riderTip || 0;
    const walletUsed = validation.walletApplied || 0;
    const payableTotal = validation.payableTotal ?? roundMoney(calc.grandTotal + riderTip);

    let resolvedPaymentStatus: Order['paymentStatus'] = 'cod_pending';
    let paymentTransactionId = '';
    let isDemoPayment = false;
    let resolvedOrderNumber = `DK-${crypto.randomInt(1050, 9999)}`;
    let historyNote = 'Cash on Delivery selected';

    if (params.paymentMethod === 'COD') {
      if (!this.state.storeSettings.codEnabled) {
        return {
          ok: false,
          statusCode: 400,
          error: 'Cash on Delivery is currently disabled.',
        };
      }
      resolvedPaymentStatus = 'cod_pending';
      historyNote = 'Cash on Delivery selected';
    } else {
      if (!this.state.storeSettings.upiEnabled) {
        return {
          ok: false,
          statusCode: 400,
          error: 'UPI payment is currently disabled.',
        };
      }

      if (payableTotal === 0 && walletUsed > 0) {
        resolvedPaymentStatus = 'paid';
        paymentTransactionId = `WALLET-${makeServerId('tx').slice(-8).toUpperCase()}`;
        historyNote = 'Paid in full using Dhanlaxmi Money Store Credit';
      } else {
        const intent = params.gatewayOrderId
          ? this.getPaymentIntentStatus(params.gatewayOrderId)
          : null;
        if (!intent) {
          return {
            ok: false,
            statusCode: 402,
            error: 'Missing verified UPI payment session. Please retry UPI verification.',
          };
        }
        if (Math.abs(intent.amountInr - payableTotal) > 0.05) {
          return {
            ok: false,
            statusCode: 409,
            error: `Payment amount mismatch (expected ₹${payableTotal.toFixed(2)}, got ₹${intent.amountInr.toFixed(2)}). Please refresh payment session.`,
          };
        }
        if (intent.status === 'paid') {
          resolvedPaymentStatus = 'paid';
          paymentTransactionId = intent.transactionRef || '';
          isDemoPayment = intent.isDemoMode;
          resolvedOrderNumber = intent.orderNumber || resolvedOrderNumber;
          historyNote = intent.isDemoMode
            ? 'Verified in Isolated Demo UPI Mode'
            : 'Verified UPI payment received';
        } else if (intent.status === 'pending_utr') {
          resolvedPaymentStatus = 'pending';
          paymentTransactionId = intent.transactionRef || '';
          isDemoPayment = false;
          resolvedOrderNumber = intent.orderNumber || resolvedOrderNumber;
          historyNote = 'UPI app payment UTR submitted — awaiting store verification';
        } else {
          return {
            ok: false,
            statusCode: 402,
            error:
              'Complete UPI payment verification or submit your 12-digit UTR before placing the order.',
          };
        }
      }
    }

    const now = new Date().toISOString();
    const orderId = makeServerId('ord');
    const shouldDeductNow = resolvedPaymentStatus === 'paid';
    const userId = params.customerIdentity?.uid || `cust-${cleanPhone}`;

    const itemsSnapshot = calc.items.map((item, idx) => ({
      id: `${orderId}-li-${idx + 1}`,
      orderId,
      productId: item.productId,
      productName: item.productName,
      brand: item.brand,
      variantId: item.variantId,
      variantLabel: item.variantLabel,
      imageUrl: item.imageUrl,
      quantity: item.quantity,
      mrp: item.mrp,
      unitPrice: item.unitPrice,
      taxPercent: item.taxPercent,
      lineTotal: item.lineTotal,
    }));

    const order: Order = {
      id: orderId,
      orderNumber: resolvedOrderNumber,
      userId,
      customerName: params.customerName.trim(),
      customerPhone: cleanPhone,
      deliveryAddress: {
        ...params.deliveryAddress,
        phone: normalizeIndianPhone(params.deliveryAddress.phone || cleanPhone),
      },
      itemsSnapshot,
      subtotal: calc.subtotal,
      mrpTotal: calc.mrpTotal,
      discountTotal: calc.couponDiscount,
      couponCode: calc.appliedCoupon?.code || '',
      deliveryFee: calc.deliveryFee,
      taxTotal: calc.taxTotal,
      ...(riderTip > 0 ? { riderTip } : {}),
      ...(walletUsed > 0 ? { walletUsed } : {}),
      grandTotal: payableTotal,
      paymentMethod: params.paymentMethod,
      paymentStatus: resolvedPaymentStatus,
      paymentTransactionId,
      gatewayOrderId: params.gatewayOrderId || '',
      isDemoPayment,
      deliverySlot:
        validation.deliverySlotLabel || params.deliverySlotLabel || 'Same-Day (3h+ Prior)',
      status: 'Order Placed',
      statusHistory: [{ status: 'Order Placed', timestamp: now, note: historyNote }],
      estimatedDeliveryMins: calc.estimatedDeliveryMins,
      inventoryDeducted: shouldDeductNow,
      idempotencyKey: params.idempotencyKey,
      assignedDriverId: '',
      createdAt: now,
      updatedAt: now,
    };

    const paymentRecord: PaymentRecord = {
      id: makeServerId('pay'),
      orderId: order.id,
      orderNumber: order.orderNumber,
      userId: order.userId,
      customerName: order.customerName,
      method: order.paymentMethod,
      amount: order.grandTotal,
      status:
        order.paymentStatus === 'paid'
          ? 'success'
          : order.paymentStatus === 'failed'
            ? 'failed'
            : 'pending',
      gatewayOrderId: order.gatewayOrderId || '',
      transactionRef: order.paymentTransactionId || '',
      isDemoMode: Boolean(order.isDemoPayment),
      reconciled: order.paymentStatus === 'paid',
      createdAt: now,
      updatedAt: now,
    };

    this.state.orders.unshift(order);
    this.state.payments.unshift(paymentRecord);

    // Upsert customer record & deduct used wallet balance atomically
    const existingCustIdx = this.state.customers.findIndex((c) => c.phone === cleanPhone);
    if (existingCustIdx >= 0) {
      const cur = this.state.customers[existingCustIdx];
      this.state.customers[existingCustIdx] = {
        ...cur,
        userId: params.customerIdentity?.uid || cur.userId,
        name: order.customerName,
        ...(params.customerIdentity?.email ? { email: params.customerIdentity.email } : {}),
        totalOrders: cur.totalOrders + 1,
        totalSpent: roundMoney(cur.totalSpent + order.grandTotal),
        walletBalance: roundMoney(Math.max(0, (cur.walletBalance || 0) - walletUsed)),
        lastOrderAt: now,
        updatedAt: now,
        addresses: [
          order.deliveryAddress,
          ...cur.addresses.filter((a) => a.houseFlat !== order.deliveryAddress.houseFlat),
        ].slice(0, 5),
      };
    } else {
      this.state.customers.unshift({
        id: `cust-${cleanPhone}`,
        userId: params.customerIdentity?.uid || undefined,
        name: order.customerName,
        phone: cleanPhone,
        email: params.customerIdentity?.email || undefined,
        addresses: [order.deliveryAddress],
        totalOrders: 1,
        totalSpent: order.grandTotal,
        walletBalance: 0,
        lastOrderAt: now,
        createdAt: now,
        updatedAt: now,
      });
    }

    const updatedProducts = shouldDeductNow
      ? this.applyOrderInventoryDelta(order, 'deduct', userId)
      : [];

    this.saveStateToDisk();
    this.emit('orders_updated');

    return {
      ok: true,
      statusCode: 201,
      order,
      payment: paymentRecord,
      updatedProducts,
      walletBalance: this.getCustomerWalletBalance({ uid: userId, phone: cleanPhone }),
    };
  }

  public cancelOrder(params: {
    orderId: string;
    actorUid: string;
    actorLabel: string;
    actorRole: string;
    isCustomerSelf: boolean;
    customerPhone?: string | null;
    reason?: string;
  }) {
    const idx = this.state.orders.findIndex((o) => o.id === params.orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = this.state.orders[idx];

    if (params.isCustomerSelf) {
      const ownsByUid = Boolean(params.actorUid && target.userId === params.actorUid);
      const ownsByPhone = Boolean(
        params.customerPhone &&
          normalizeIndianPhone(target.customerPhone) === normalizeIndianPhone(params.customerPhone)
      );
      if (!ownsByUid && !ownsByPhone) {
        return { ok: false, statusCode: 403, error: 'You can only cancel your own orders.' };
      }
      if (target.status !== 'Order Placed') {
        return {
          ok: false,
          statusCode: 409,
          error: 'Only newly placed orders can be cancelled by customers.',
        };
      }
    } else if (!canTransitionOrderStatus(target.status, 'Cancelled', params.actorRole === 'owner')) {
      return {
        ok: false,
        statusCode: 409,
        error: `Cannot cancel order in ${target.status} stage.`,
      };
    }

    const now = new Date().toISOString();
    let updatedProducts: Product[] = [];
    if (target.inventoryDeducted && target.status !== 'Cancelled') {
      updatedProducts = this.applyOrderInventoryDelta(target, 'restock', params.actorUid);
    }

    // Roll back customer lifetime totals and refund wallet credit if any was spent
    const custIdx = this.state.customers.findIndex((c) => c.phone === target.customerPhone);
    if (custIdx >= 0 && target.status !== 'Cancelled') {
      const c = this.state.customers[custIdx];
      this.state.customers[custIdx] = {
        ...c,
        totalOrders: Math.max(0, c.totalOrders - 1),
        totalSpent: roundMoney(Math.max(0, c.totalSpent - target.grandTotal)),
        walletBalance: roundMoney((c.walletBalance || 0) + (target.walletUsed || 0)),
        updatedAt: now,
      };
    }

    const note =
      params.reason ||
      (params.isCustomerSelf ? 'Cancelled by customer (stock restored)' : 'Cancelled by store admin');

    const updatedOrder: Order = {
      ...target,
      status: 'Cancelled',
      inventoryDeducted: false,
      statusHistory: [
        ...target.statusHistory,
        { status: 'Cancelled', timestamp: now, note, actor: params.actorLabel },
      ],
      updatedAt: now,
    };

    this.state.orders[idx] = updatedOrder;
    this.recordAudit(
      params.actorUid,
      params.actorLabel,
      params.actorRole,
      'ORDER_CANCELLED',
      'orders',
      target.id,
      `Cancelled ${target.orderNumber} (${target.inventoryDeducted ? 'stock restored' : 'no deduction'})`
    );
    this.saveStateToDisk();
    this.emit('orders_updated');

    return { ok: true, statusCode: 200, order: updatedOrder, updatedProducts };
  }

  public verifyPendingUpiPayment(params: {
    orderId: string;
    decision: 'approve' | 'reject';
    actor: VerifiedStaffActor;
    reason?: string;
  }) {
    const idx = this.state.orders.findIndex((o) => o.id === params.orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = this.state.orders[idx];
    if (target.paymentStatus !== 'pending') {
      return {
        ok: false,
        statusCode: 409,
        error: `Order payment is already "${target.paymentStatus}".`,
      };
    }

    const now = new Date().toISOString();
    let updatedProducts: Product[] = [];
    let nextOrder: Order;

    if (params.decision === 'approve') {
      if (!target.inventoryDeducted && target.status !== 'Cancelled') {
        updatedProducts = this.applyOrderInventoryDelta(target, 'deduct', params.actor.uid);
      }
      nextOrder = {
        ...target,
        paymentStatus: 'paid',
        inventoryDeducted: true,
        statusHistory: [
          ...target.statusHistory,
          {
            status: target.status,
            timestamp: now,
            note: `UPI UTR ${target.paymentTransactionId || ''} verified & marked Paid`,
            actor: params.actor.email,
          },
        ],
        updatedAt: now,
      };
      this.state.payments = this.state.payments.map((p) =>
        p.orderId === target.id
          ? { ...p, status: 'success', reconciled: true, updatedAt: now }
          : p
      );
      if (target.gatewayOrderId) {
        const intent = this.getPaymentIntentStatus(target.gatewayOrderId);
        if (intent) intent.status = 'paid';
      }
    } else {
      nextOrder = {
        ...target,
        paymentStatus: 'failed',
        failureReason: params.reason || 'UPI UTR could not be verified in store bank statement',
        statusHistory: [
          ...target.statusHistory,
          {
            status: target.status,
            timestamp: now,
            note: `UPI UTR verification failed: ${params.reason || 'Mismatch in bank statement'}`,
            actor: params.actor.email,
          },
        ],
        updatedAt: now,
      };
      this.state.payments = this.state.payments.map((p) =>
        p.orderId === target.id
          ? {
              ...p,
              status: 'failed',
              reconciled: false,
              failureReason: nextOrder.failureReason,
              updatedAt: now,
            }
          : p
      );
      if (target.gatewayOrderId) {
        const intent = this.getPaymentIntentStatus(target.gatewayOrderId);
        if (intent) intent.status = 'failed';
      }
    }

    this.state.orders[idx] = nextOrder;
    this.recordAudit(
      params.actor.uid,
      params.actor.email,
      params.actor.role,
      params.decision === 'approve' ? 'PAYMENT_UTR_VERIFIED' : 'PAYMENT_UTR_REJECTED',
      'orders',
      target.id,
      `${nextOrder.orderNumber}: UTR ${params.decision}d`
    );
    this.saveStateToDisk();
    this.emit('orders_updated');

    return {
      ok: true,
      statusCode: 200,
      order: nextOrder,
      payment: this.state.payments.find((p) => p.orderId === target.id),
      updatedProducts,
    };
  }

  public updateOrderStatus(params: {
    orderId: string;
    nextStatus: OrderStatus;
    note?: string;
    actor: VerifiedStaffActor;
  }) {
    if (params.nextStatus === 'Cancelled') {
      return this.cancelOrder({
        orderId: params.orderId,
        actorUid: params.actor.uid,
        actorLabel: params.actor.email,
        actorRole: params.actor.role,
        isCustomerSelf: false,
        reason: params.note,
      });
    }

    const idx = this.state.orders.findIndex((o) => o.id === params.orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = this.state.orders[idx];

    if (!canTransitionOrderStatus(target.status, params.nextStatus, params.actor.role === 'owner')) {
      return {
        ok: false,
        statusCode: 409,
        error: `Cannot change status from ${target.status} to ${params.nextStatus}.`,
      };
    }

    const now = new Date().toISOString();
    const shouldDeduct =
      !target.inventoryDeducted &&
      (params.nextStatus === 'Order Accepted' ||
        params.nextStatus === 'Processing' ||
        params.nextStatus === 'Packed' ||
        params.nextStatus === 'Ready for Delivery' ||
        params.nextStatus === 'Out for Delivery' ||
        params.nextStatus === 'Delivered');

    const updatedProducts = shouldDeduct
      ? this.applyOrderInventoryDelta(target, 'deduct', params.actor.uid)
      : [];

    const nextPaymentStatus =
      params.nextStatus === 'Delivered' && target.paymentMethod === 'COD'
        ? 'paid'
        : target.paymentStatus;

    const nextOrder: Order = {
      ...target,
      status: params.nextStatus,
      paymentStatus: nextPaymentStatus,
      inventoryDeducted: target.inventoryDeducted || shouldDeduct,
      statusHistory: [
        ...target.statusHistory,
        {
          status: params.nextStatus,
          timestamp: now,
          note: params.note || `Marked as ${params.nextStatus}`,
          actor: params.actor.email,
        },
      ],
      updatedAt: now,
    };

    this.state.orders[idx] = nextOrder;
    if (params.nextStatus === 'Delivered' && target.paymentMethod === 'COD') {
      this.state.payments = this.state.payments.map((p) =>
        p.orderId === target.id ? { ...p, status: 'success', reconciled: true, updatedAt: now } : p
      );
    }

    this.recordAudit(
      params.actor.uid,
      params.actor.email,
      params.actor.role,
      'ORDER_STATUS_CHANGED',
      'orders',
      target.id,
      `${target.orderNumber} updated to ${params.nextStatus}`
    );
    this.saveStateToDisk();
    this.emit('orders_updated');

    return { ok: true, statusCode: 200, order: nextOrder, updatedProducts };
  }

  public assignOrderDriver(orderId: string, driverId: string, actor: VerifiedStaffActor) {
    const idx = this.state.orders.findIndex((o) => o.id === orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const driver = this.state.staff.find(
      (s) =>
        s.active &&
        s.role === 'delivery_driver' &&
        (s.id === driverId || s.firebaseUid === driverId)
    );
    if (!driver) {
      return { ok: false, statusCode: 400, error: 'Please select an active delivery partner.' };
    }

    const now = new Date().toISOString();
    const target = this.state.orders[idx];
    const resolvedDriverUid = driver.firebaseUid || driver.id;
    const updatedOrder: Order = {
      ...target,
      assignedDriverId: resolvedDriverUid,
      assignedDriverName: driver.name,
      assignedDriverPhone: driver.phone || '',
      statusHistory: [
        ...target.statusHistory,
        {
          status: target.status,
          timestamp: now,
          note: `Assigned to delivery partner ${driver.name}`,
          actor: actor.email,
        },
      ],
      updatedAt: now,
    };

    this.state.orders[idx] = updatedOrder;
    this.recordAudit(
      actor.uid,
      actor.email,
      actor.role,
      'ORDER_DRIVER_ASSIGNED',
      'orders',
      target.id,
      `Assigned ${target.orderNumber} to delivery partner ${driver.name}`
    );
    this.saveStateToDisk();
    this.emit('orders_updated');
    return { ok: true, statusCode: 200, order: updatedOrder };
  }

  public updateOrderAddress(orderId: string, address: DeliveryAddress, actor: VerifiedStaffActor) {
    const idx = this.state.orders.findIndex((o) => o.id === orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const now = new Date().toISOString();
    const nextOrder: Order = {
      ...this.state.orders[idx],
      customerName: address.fullName,
      customerPhone: normalizeIndianPhone(address.phone),
      deliveryAddress: address,
      updatedAt: now,
    };
    this.state.orders[idx] = nextOrder;
    this.recordAudit(
      actor.uid,
      actor.email,
      actor.role,
      'ORDER_ADDRESS_EDITED',
      'orders',
      orderId,
      `Updated delivery details for ${nextOrder.orderNumber}`
    );
    this.saveStateToDisk();
    this.emit('orders_updated');
    return { ok: true, statusCode: 200, order: nextOrder };
  }

  public async processRefund(params: {
    orderId: string;
    amount: number;
    reason: string;
    cancelAndRestock?: boolean;
    creditToWallet?: boolean;
    actor: VerifiedStaffActor;
  }): Promise<{
    ok: boolean;
    statusCode: number;
    error?: string;
    refund?: RefundRecord;
    order?: Order;
    updatedProducts?: Product[];
  }> {
    const idx = this.state.orders.findIndex((o) => o.id === params.orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const order = this.state.orders[idx];

    const safeAmount = roundMoney(Number(params.amount));
    const alreadyRefunded = roundMoney(order.refundedAmount || 0);
    const maxRefundable = roundMoney(Math.max(0, order.grandTotal - alreadyRefunded));

    if (!Number.isFinite(safeAmount) || safeAmount <= 0 || safeAmount > maxRefundable) {
      return {
        ok: false,
        statusCode: 400,
        error: `Invalid refund amount. Maximum refundable remaining is ₹${maxRefundable.toFixed(2)}.`,
      };
    }

    const cleanReason = String(params.reason || 'Order refund').trim().slice(0, 200);
    let refundId = `rfnd_${this.isLiveRazorpay && !order.isDemoPayment ? 'live' : 'demo'}_${crypto
      .randomBytes(5)
      .toString('hex')}`;
    const isDemoRefund = !this.isLiveRazorpay || Boolean(order.isDemoPayment);

    // Call Razorpay live Refunds API when live payment key & real payment ID exist
    if (
      this.isLiveRazorpay &&
      !order.isDemoPayment &&
      order.paymentTransactionId &&
      order.paymentTransactionId.startsWith('pay_')
    ) {
      const basicAuth = Buffer.from(
        `${this.razorpayKeyId}:${this.razorpayKeySecret}`
      ).toString('base64');
      const rzpRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(order.paymentTransactionId)}/refund`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: Math.round(safeAmount * 100),
            notes: { reason: cleanReason, orderNumber: order.orderNumber },
          }),
        }
      );
      if (!rzpRes.ok) {
        const errText = await rzpRes.text();
        return {
          ok: false,
          statusCode: 502,
          error: `Razorpay refund failed: ${errText.slice(0, 200)}`,
        };
      }
      const rzpJson = (await rzpRes.json()) as { id?: string };
      if (rzpJson.id) refundId = rzpJson.id;
    }

    const now = new Date().toISOString();
    const matchedPayment = this.state.payments.find((p) => p.orderId === order.id);
    const refund: RefundRecord = {
      id: refundId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      ...(matchedPayment ? { paymentId: matchedPayment.id } : {}),
      amount: safeAmount,
      reason: cleanReason,
      status: 'processed',
      initiatedBy: params.actor.uid,
      isDemoMode: isDemoRefund,
      createdAt: now,
    };
    this.state.refunds.unshift(refund);

    const nextRefundedTotal = roundMoney(alreadyRefunded + safeAmount);
    const isFullRefund = nextRefundedTotal >= order.grandTotal - 0.01;
    let updatedProducts: Product[] = [];
    let nextStatus = order.status;
    let nextInventoryDeducted = order.inventoryDeducted;
    const nextHistory = [
      ...order.statusHistory,
      {
        status: order.status,
        timestamp: now,
        note: `Refund ₹${safeAmount.toFixed(2)} processed (${cleanReason})${params.creditToWallet ? ' -> Credited to Dhanlaxmi Money' : ''}`,
        actor: params.actor.email,
      },
    ];

    if (params.cancelAndRestock && !['Delivered', 'Cancelled'].includes(order.status)) {
      nextStatus = 'Cancelled';
      if (order.inventoryDeducted) {
        updatedProducts = this.applyOrderInventoryDelta(order, 'restock', params.actor.uid);
        nextInventoryDeducted = false;
      }
      nextHistory.push({
        status: 'Cancelled',
        timestamp: now,
        note: `Cancelled along with refund (${cleanReason})`,
        actor: params.actor.email,
      });
    }

    const updatedOrder: Order = {
      ...order,
      status: nextStatus,
      inventoryDeducted: nextInventoryDeducted,
      refundedAmount: nextRefundedTotal,
      paymentStatus: isFullRefund ? 'refunded' : order.paymentStatus,
      statusHistory: nextHistory,
      updatedAt: now,
    };
    this.state.orders[idx] = updatedOrder;

    if (matchedPayment && isFullRefund) {
      matchedPayment.status = 'refunded';
      matchedPayment.updatedAt = now;
    }

    if (params.creditToWallet) {
      const custIdx = this.state.customers.findIndex((c) => c.phone === order.customerPhone);
      if (custIdx >= 0) {
        const cur = this.state.customers[custIdx];
        this.state.customers[custIdx] = {
          ...cur,
          walletBalance: roundMoney((cur.walletBalance || 0) + safeAmount),
          updatedAt: now,
        };
      }
    }

    this.recordAudit(
      params.actor.uid,
      params.actor.email,
      params.actor.role,
      'REFUND_PROCESSED',
      'refunds',
      refund.id,
      `Refunded ₹${safeAmount} for ${order.orderNumber}`
    );
    this.saveStateToDisk();
    this.emit('orders_updated');

    return { ok: true, statusCode: 200, refund, order: updatedOrder, updatedProducts };
  }

  public togglePaymentReconciled(paymentId: string, actor: VerifiedStaffActor) {
    const idx = this.state.payments.findIndex((p) => p.id === paymentId);
    if (idx < 0) return null;
    const now = new Date().toISOString();
    const updated: PaymentRecord = {
      ...this.state.payments[idx],
      reconciled: !this.state.payments[idx].reconciled,
      updatedAt: now,
    };
    this.state.payments[idx] = updated;
    this.recordAudit(
      actor.uid,
      actor.email,
      actor.role,
      'PAYMENT_RECONCILED',
      'payments',
      paymentId,
      `Marked payment ${paymentId} as ${updated.reconciled ? 'Reconciled' : 'Unreconciled'}`
    );
    this.saveStateToDisk();
    this.emit('orders_updated');
    return updated;
  }

  public driverClaimOrder(orderId: string, driver: VerifiedDriverSession) {
    const idx = this.state.orders.findIndex((o) => o.id === orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = this.state.orders[idx];
    if (!canDriverClaimOrder(target, driver.driverId)) {
      return {
        ok: false,
        statusCode: 409,
        error: 'This order is no longer available for pickup.',
      };
    }

    const now = new Date().toISOString();
    const updatedProducts = !target.inventoryDeducted
      ? this.applyOrderInventoryDelta(target, 'deduct', driver.driverId)
      : [];

    const nextOrder: Order = {
      ...target,
      status: 'Out for Delivery',
      inventoryDeducted: true,
      assignedDriverId: driver.driverId,
      assignedDriverName: driver.name,
      assignedDriverPhone: driver.phone,
      statusHistory: [
        ...target.statusHistory,
        {
          status: 'Out for Delivery',
          timestamp: now,
          note: `Picked up & Out for Delivery with ${driver.name}`,
          actor: driver.name,
        },
      ],
      updatedAt: now,
    };

    this.state.orders[idx] = nextOrder;
    this.saveStateToDisk();
    this.emit('orders_updated');
    return {
      ok: true,
      statusCode: 200,
      order: nextOrder,
      driverOrder: projectOrderForDriver(nextOrder),
      updatedProducts,
    };
  }

  public driverStartOrder(orderId: string, driver: VerifiedDriverSession) {
    const idx = this.state.orders.findIndex((o) => o.id === orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = this.state.orders[idx];
    if (!canDriverStartDelivery(target, driver.driverId)) {
      return { ok: false, statusCode: 409, error: 'Cannot start delivery for this order.' };
    }

    const now = new Date().toISOString();
    const updatedProducts = !target.inventoryDeducted
      ? this.applyOrderInventoryDelta(target, 'deduct', driver.driverId)
      : [];

    const nextOrder: Order = {
      ...target,
      status: 'Out for Delivery',
      inventoryDeducted: true,
      statusHistory: [
        ...target.statusHistory,
        {
          status: 'Out for Delivery',
          timestamp: now,
          note: `Out for Delivery with ${driver.name}`,
          actor: driver.name,
        },
      ],
      updatedAt: now,
    };

    this.state.orders[idx] = nextOrder;
    this.saveStateToDisk();
    this.emit('orders_updated');
    return {
      ok: true,
      statusCode: 200,
      order: nextOrder,
      driverOrder: projectOrderForDriver(nextOrder),
      updatedProducts,
    };
  }

  public driverUnclaimOrder(orderId: string, driver: VerifiedDriverSession, reason?: string) {
    const idx = this.state.orders.findIndex((o) => o.id === orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = this.state.orders[idx];
    if (!canDriverUnclaimOrder(target, driver.driverId)) {
      return { ok: false, statusCode: 409, error: 'Only your active pickup can be returned.' };
    }

    const now = new Date().toISOString();
    const nextOrder: Order = {
      ...target,
      status: 'Ready for Delivery',
      assignedDriverId: '',
      assignedDriverName: '',
      assignedDriverPhone: '',
      statusHistory: [
        ...target.statusHistory,
        {
          status: 'Ready for Delivery',
          timestamp: now,
          note: reason
            ? `Returned to Pickup Shelf by ${driver.name} (${reason})`
            : `Returned to Pickup Shelf by ${driver.name}`,
          actor: driver.name,
        },
      ],
      updatedAt: now,
    };

    this.state.orders[idx] = nextOrder;
    this.saveStateToDisk();
    this.emit('orders_updated');
    return {
      ok: true,
      statusCode: 200,
      order: nextOrder,
      driverOrder: projectOrderForDriver(nextOrder),
    };
  }

  public driverFailOrder(orderId: string, driver: VerifiedDriverSession, reason: string) {
    const idx = this.state.orders.findIndex((o) => o.id === orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = this.state.orders[idx];
    if (!canDriverFailOrder(target, driver.driverId)) {
      return { ok: false, statusCode: 409, error: 'Cannot record failed delivery attempt here.' };
    }

    const cleanReason = String(reason || 'Customer unreachable at doorstep').trim().slice(0, 200);
    const now = new Date().toISOString();
    const nextOrder: Order = {
      ...target,
      status: 'Ready for Delivery',
      failureReason: cleanReason,
      statusHistory: [
        ...target.statusHistory,
        {
          status: 'Ready for Delivery',
          timestamp: now,
          note: `Delivery attempt failed: ${cleanReason}`,
          actor: driver.name,
        },
      ],
      updatedAt: now,
    };

    this.state.orders[idx] = nextOrder;
    this.saveStateToDisk();
    this.emit('orders_updated');
    return {
      ok: true,
      statusCode: 200,
      order: nextOrder,
      driverOrder: projectOrderForDriver(nextOrder),
    };
  }

  public driverVerifyCodQr(params: {
    driver: VerifiedDriverSession;
    gatewayOrderId?: string;
    orderNumber?: string;
    expectedAmount: number;
    utrNumber?: string;
    driverConfirmed?: boolean;
    paymentId?: string;
    signature?: string;
  }) {
    const safeAmount = roundMoney(Number(params.expectedAmount));
    if (!Number.isFinite(safeAmount) || safeAmount <= 0 || safeAmount > 200000) {
      return { statusCode: 400, body: { verified: false, error: 'Invalid COD order amount.' } };
    }

    const cleanGatewayId = String(params.gatewayOrderId || '').trim();
    const intent = cleanGatewayId ? this.getPaymentIntentStatus(cleanGatewayId) : null;
    if (intent && Math.abs(intent.amountInr - safeAmount) > 0.01) {
      return {
        statusCode: 409,
        body: {
          verified: false,
          error: `QR amount mismatch: expected ₹${safeAmount.toFixed(2)} but session is ₹${intent.amountInr.toFixed(2)}.`,
        },
      };
    }

    if (intent?.status === 'paid' && intent.transactionRef) {
      return {
        statusCode: 200,
        body: {
          verified: true,
          mode: 'already_paid',
          gatewayOrderId: intent.gatewayOrderId,
          transactionRef: intent.transactionRef,
          amountInr: intent.amountInr,
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    if (cleanGatewayId && params.paymentId && params.signature) {
      const expectedSig = computeHmacHex(
        `${cleanGatewayId}|${params.paymentId}`,
        this.paymentSigningSecret
      );
      if (!safeTimingEqual(params.signature, expectedSig)) {
        return {
          statusCode: 400,
          body: { verified: false, error: 'Payment signature verification failed.' },
        };
      }
      const txRef = intent?.isDemoMode
        ? `DEMO-QR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`
        : params.paymentId;
      if (intent) {
        intent.status = 'paid';
        intent.transactionRef = txRef;
      }
      this.state.usedTransactionIds.push(params.paymentId);
      this.saveStateToDisk();
      return {
        statusCode: 200,
        body: {
          verified: true,
          mode: intent?.isDemoMode ? 'demo_hmac_verified' : 'gateway_verified',
          gatewayOrderId: cleanGatewayId,
          transactionRef: txRef,
          amountInr: safeAmount,
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    const cleanUtr = String(params.utrNumber || '').trim();
    if (cleanUtr.length > 0) {
      if (!validateUpiUtr(cleanUtr)) {
        return {
          statusCode: 400,
          body: {
            verified: false,
            error: 'Please enter a valid 12-digit UPI UTR / Reference number from the customer receipt.',
          },
        };
      }
      const utrRef = `UTR-${cleanUtr}`;
      if (this.state.usedTransactionIds.includes(utrRef)) {
        return {
          statusCode: 409,
          body: {
            verified: false,
            error: 'This 12-digit UPI UTR has already been used for another order.',
          },
        };
      }
      this.state.usedTransactionIds.push(utrRef);
      if (intent) {
        intent.status = 'paid';
        intent.transactionRef = utrRef;
      }
      this.saveStateToDisk();
      return {
        statusCode: 200,
        body: {
          verified: true,
          mode: 'utr_verified',
          gatewayOrderId: intent?.gatewayOrderId || cleanGatewayId || null,
          transactionRef: utrRef,
          amountInr: safeAmount,
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    if (params.driverConfirmed) {
      const safeOrd = String(params.orderNumber || 'COD')
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 24);
      const txRef = `QR-${safeOrd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      if (intent) {
        intent.status = 'paid';
        intent.transactionRef = txRef;
      }
      this.saveStateToDisk();
      return {
        statusCode: 200,
        body: {
          verified: true,
          mode: intent?.isDemoMode ? 'demo_qr_confirmed' : 'driver_qr_confirmed',
          gatewayOrderId: intent?.gatewayOrderId || cleanGatewayId || null,
          transactionRef: txRef,
          amountInr: safeAmount,
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    return {
      statusCode: 400,
      body: {
        verified: false,
        error: 'Enter the 12-digit UPI UTR or confirm payment received on the customer phone.',
      },
    };
  }

  public driverCompleteOrder(params: {
    orderId: string;
    driver: VerifiedDriverSession;
    collectionMethod?: CodCollectionMethod;
    transactionRef?: string;
    gatewayOrderId?: string;
    isDemoPayment?: boolean;
  }) {
    const idx = this.state.orders.findIndex((o) => o.id === params.orderId);
    if (idx < 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = this.state.orders[idx];

    const eligibility = canDriverCompleteOrder(target, params.driver.driverId);
    if (!eligibility.allowed) {
      return {
        ok: false,
        statusCode: 409,
        error: eligibility.reason || 'Order cannot be completed.',
      };
    }
    if (eligibility.requiresCodCollection && !params.collectionMethod) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Choose Cash Received or UPI QR payment confirmation for this COD order.',
      };
    }
    if (params.collectionMethod === 'UPI_QR' && !params.transactionRef) {
      return {
        ok: false,
        statusCode: 400,
        error: 'Payment confirmation reference is required for doorstep UPI QR.',
      };
    }

    const now = new Date().toISOString();
    const updatedProducts = !target.inventoryDeducted
      ? this.applyOrderInventoryDelta(target, 'deduct', params.driver.driverId)
      : [];

    const isCodOrder = target.paymentMethod === 'COD';
    const resolvedTxRef =
      params.transactionRef ||
      (params.collectionMethod === 'CASH'
        ? `CASH-${target.orderNumber}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
        : target.paymentTransactionId || '');

    const deliveryNote = isCodOrder
      ? params.collectionMethod === 'UPI_QR'
        ? `Delivered · Doorstep UPI QR paid (Ref: ${resolvedTxRef}) · Collected by ${params.driver.name}`
        : `Delivered · ₹${target.grandTotal.toFixed(2)} Cash received by ${params.driver.name}`
      : `Delivered to customer by ${params.driver.name} (Prepaid)`;

    const nextOrder: Order = {
      ...target,
      status: 'Delivered',
      paymentStatus: isCodOrder ? 'paid' : target.paymentStatus,
      paymentTransactionId: resolvedTxRef || target.paymentTransactionId,
      gatewayOrderId: params.gatewayOrderId || target.gatewayOrderId,
      isDemoPayment: params.isDemoPayment ?? target.isDemoPayment,
      codCollectionMethod: isCodOrder ? params.collectionMethod : target.codCollectionMethod,
      collectedByDriverId: isCodOrder ? params.driver.driverId : target.collectedByDriverId,
      collectedByDriverName: isCodOrder ? params.driver.name : target.collectedByDriverName,
      collectedAt: now,
      inventoryDeducted: true,
      failureReason: undefined,
      statusHistory: [
        ...target.statusHistory,
        {
          status: 'Delivered',
          timestamp: now,
          note: deliveryNote,
          actor: params.driver.name,
        },
      ],
      updatedAt: now,
    };

    this.state.orders[idx] = nextOrder;
    if (isCodOrder) {
      this.state.payments = this.state.payments.map((p) =>
        p.orderId === params.orderId
          ? {
              ...p,
              status: 'success',
              transactionRef: resolvedTxRef,
              reconciled: true,
              codCollectionMethod: params.collectionMethod,
              collectedByDriverId: params.driver.driverId,
              collectedByDriverName: params.driver.name,
              updatedAt: now,
            }
          : p
      );
    }

    this.recordAudit(
      params.driver.driverId,
      params.driver.email || params.driver.phone || params.driver.driverId,
      'delivery_driver',
      isCodOrder ? 'COD_PAYMENT_COLLECTED' : 'ORDER_DELIVERED',
      'orders',
      params.orderId,
      deliveryNote
    );
    this.saveStateToDisk();
    this.emit('orders_updated');

    return {
      ok: true,
      statusCode: 200,
      order: nextOrder,
      driverOrder: projectOrderForDriver(nextOrder),
      payment: this.state.payments.find((p) => p.orderId === params.orderId),
      updatedProducts,
    };
  }

  public toggleRestockInterest(productId: string, shopperKey: string): {
    subscribed: boolean;
    count: number;
  } {
    const existing = this.state.restockRequests[productId] || [];
    const has = existing.includes(shopperKey);
    const next = has ? existing.filter((k) => k !== shopperKey) : [...existing, shopperKey];
    if (next.length === 0) {
      delete this.state.restockRequests[productId];
    } else {
      this.state.restockRequests[productId] = next.slice(-200);
    }
    this.saveStateToDisk();
    return { subscribed: !has, count: next.length };
  }

  public syncAdminState(
    actor: VerifiedStaffActor,
    payload: {
      products?: Product[];
      categories?: Category[];
      banners?: Banner[];
      coupons?: Coupon[];
      deliveryZones?: DeliveryZone[];
      storeSettings?: StoreSettings;
      staff?: StaffMember[];
      movements?: InventoryMovement[];
    }
  ): { ok: true; updated: string[] } {
    const now = new Date().toISOString();
    const updated: string[] = [];
    const canInventory =
      actor.role === 'owner' || actor.role === 'manager' || actor.role === 'inventory_manager';
    const canManageStore = actor.role === 'owner' || actor.role === 'manager';

    if (canInventory && Array.isArray(payload.products)) {
      const prevStockMap = new Map(this.state.products.map((p) => [p.id, p.stockQty]));
      this.state.products = payload.products.map(normalizeProductPricingAndStock);
      for (const nextProd of this.state.products) {
        if ((prevStockMap.get(nextProd.id) ?? 0) <= 0 && nextProd.stockQty > 0) {
          this.recordRestockNotice(nextProd.id, nextProd.name, now);
        }
      }
      updated.push('products');
    }
    if (canInventory && Array.isArray(payload.categories)) {
      this.state.categories = payload.categories;
      updated.push('categories');
    }
    if (canInventory && Array.isArray(payload.movements)) {
      const existingIds = new Set(this.state.movements.map((m) => m.id));
      const fresh = payload.movements.filter((m) => !existingIds.has(m.id));
      if (fresh.length > 0) {
        this.state.movements = [...fresh, ...this.state.movements].slice(0, 300);
        updated.push('movements');
      }
    }
    if (canManageStore && Array.isArray(payload.banners)) {
      this.state.banners = payload.banners;
      updated.push('banners');
    }
    if (canManageStore && Array.isArray(payload.coupons)) {
      this.state.coupons = payload.coupons;
      updated.push('coupons');
    }
    if (canManageStore && Array.isArray(payload.deliveryZones)) {
      this.state.deliveryZones = payload.deliveryZones;
      updated.push('deliveryZones');
    }
    if (canManageStore && payload.storeSettings?.storeName) {
      this.state.storeSettings = payload.storeSettings;
      updated.push('storeSettings');
    }
    if (actor.role === 'owner' && Array.isArray(payload.staff)) {
      this.state.staff = mergeStaffWithSeed(payload.staff, SEED_STAFF);
      updated.push('staff');
    }

    if (updated.length > 0) {
      this.saveStateToDisk();
      this.emit('catalog_updated');
    }
    return { ok: true, updated };
  }

  public recordAudit(
    actorUid: string,
    actorEmail: string,
    actorRole: string,
    action: string,
    targetCollection: string,
    targetId: string,
    summary: string
  ): void {
    this.state.auditLogs.unshift({
      id: makeServerId('aud'),
      actorUid,
      actorEmail,
      actorRole,
      action,
      targetCollection,
      targetId,
      summary: summary.slice(0, 300),
      createdAt: new Date().toISOString(),
    });
    if (this.state.auditLogs.length > 200) {
      this.state.auditLogs.length = 200;
    }
  }
}
