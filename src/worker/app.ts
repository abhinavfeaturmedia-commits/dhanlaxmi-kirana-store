import { Hono, type Context } from 'hono';
import { createClient } from '@libsql/client/web';
import {
  computeHmacHex,
  parseCookieValue,
  safeTimingEqual,
  verifySessionToken,
} from '../../server/db/cryptoWeb.ts';
import type { VerifiedStaffActor } from '../../server/db/tursoCatalogRepo.ts';
import {
  TursoStoreService,
  type VerifiedCustomerSession,
  type VerifiedDriverSession,
} from '../../server/db/tursoOrdersRepo.ts';
import type {
  CartItem,
  CodCollectionMethod,
  DeliveryAddress,
  PaymentMethod,
  StaffRole,
} from '../types/commerce.ts';
import { registerAdminRoutes } from './adminRoutes.ts';
import { verifyFirebaseIdToken, type FirebaseAuthIdentity } from './firebaseAuth.ts';
import type { WorkerDeps, WorkerEnv } from './types.ts';

class BadJsonError extends Error {
  constructor() {
    super('Invalid JSON request payload.');
  }
}

async function parseJsonBody<T>(c: Context): Promise<T> {
  const raw = await c.req.text();
  if (!raw.trim()) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new BadJsonError();
  }
}

function formatSessionCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  isHttps: boolean
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function createWorkerApp(deps?: WorkerDeps) {
  const app = new Hono<{ Bindings: WorkerEnv }>();

  const getDbClient = (env: WorkerEnv) => {
    if (deps?.getDbClient) return deps.getDbClient(env);
    const url = (env.TURSO_DATABASE_URL || '').trim();
    if (!url) {
      throw new Error(
        'TURSO_DATABASE_URL is not configured. Add it in .dev.vars (local) or Wrangler secrets (production).'
      );
    }
    return createClient({
      url,
      authToken: (env.TURSO_AUTH_TOKEN || '').trim() || undefined,
    });
  };

  const getService = (env: WorkerEnv) =>
    new TursoStoreService(getDbClient(env), {
      razorpayKeyId: env.RAZORPAY_KEY_ID,
      razorpayKeySecret: env.RAZORPAY_KEY_SECRET,
      storeUpiId: env.STORE_UPI_ID,
      storeUpiName: env.STORE_UPI_NAME,
      sessionSecret: env.SESSION_SECRET,
    });

  const verifyFirebaseToken = async (
    idToken: string,
    env: WorkerEnv
  ): Promise<FirebaseAuthIdentity | null> => {
    if (deps?.verifyFirebaseToken) return deps.verifyFirebaseToken(idToken, env);
    return verifyFirebaseIdToken(idToken, env);
  };

  async function resolveFirebaseIdentity(c: Context<{ Bindings: WorkerEnv }>) {
    const authHeader = c.req.header('authorization') || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    if (!token) return null;
    return verifyFirebaseToken(token, c.env);
  }

  async function resolveDriverSession(
    c: Context<{ Bindings: WorkerEnv }>,
    service: TursoStoreService
  ): Promise<VerifiedDriverSession | null> {
    const headerToken = (c.req.header('x-driver-token') || '').trim();
    const cookieToken = parseCookieValue(c.req.header('cookie'), 'dk_driver_session');
    return verifySessionToken<VerifiedDriverSession>(
      headerToken || cookieToken,
      await service.getSessionSecret()
    );
  }

  async function resolveCustomerSession(
    c: Context<{ Bindings: WorkerEnv }>,
    service: TursoStoreService
  ): Promise<VerifiedCustomerSession | null> {
    const headerToken = (c.req.header('x-customer-token') || '').trim();
    const cookieToken = parseCookieValue(c.req.header('cookie'), 'dk_customer_session');
    return verifySessionToken<VerifiedCustomerSession>(
      headerToken || cookieToken,
      await service.getSessionSecret()
    );
  }

  async function requireStaff(
    c: Context<{ Bindings: WorkerEnv }>,
    service: TursoStoreService,
    allowedRoles?: StaffRole[]
  ): Promise<
    { ok: true; actor: VerifiedStaffActor } | { ok: false; statusCode: 401 | 403; error: string }
  > {
    const fb = await resolveFirebaseIdentity(c);
    if (!fb) {
      return { ok: false, statusCode: 401, error: 'Verified staff Google sign-in is required.' };
    }
    const actor = await service.resolveStaffActor(fb);
    if (!actor) {
      return {
        ok: false,
        statusCode: 403,
        error: 'This account is not registered as active store staff.',
      };
    }
    if (allowedRoles && !allowedRoles.includes(actor.role)) {
      return {
        ok: false,
        statusCode: 403,
        error: `Staff role "${actor.role}" is not permitted for this action.`,
      };
    }
    return { ok: true, actor };
  }

  app.onError((err, c) => {
    if (err instanceof BadJsonError || err instanceof SyntaxError) {
      return c.json({ error: 'Invalid JSON request payload.' }, 400);
    }
    const message = err instanceof Error && err.message ? err.message : 'Unexpected server API error.';
    console.error(
      JSON.stringify({
        message: 'api_error',
        path: new URL(c.req.url).pathname,
        error: message,
      })
    );
    return c.json({ error: message }, 500);
  });

  // ==================== HEALTH, SYNC VERSION & PUBLIC CATALOG ====================

  app.get('/api/health', async (c) => {
    const service = getService(c.env);
    const cfg = await service.getPublicConfig();
    return c.json({
      status: 'ok',
      paymentMode: cfg.paymentMode,
      razorpayKeyId: cfg.razorpayKeyId,
      storeUpiId: cfg.storeUpiId,
      r2PublicUrl: c.env.R2_PUBLIC_URL || null,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/sync-version', async (c) => {
    const service = getService(c.env);
    const versions = await service.getSyncVersions();
    return c.json(versions, 200, { 'Cache-Control': 'no-store' });
  });

  // Backward-compatible minimal event stream endpoint
  app.get('/api/events', () => {
    const payload = `data: ${JSON.stringify({ type: 'connected', updatedAt: new Date().toISOString() })}\n\n`;
    return new Response(payload, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
      },
    });
  });

  app.get('/api/catalog', async (c) => {
    const service = getService(c.env);
    const limitParam = Number(c.req.query('limit') || 120);
    const payload = await service.getPublicCatalogPayload(limitParam);
    return c.json(payload, 200, {
      'Cache-Control': 'public, max-age=15, stale-while-revalidate=60',
    });
  });

  app.get('/api/products', async (c) => {
    const service = getService(c.env);
    const includeArchived = c.req.query('includeArchived') === '1';
    const activeOnly = c.req.query('activeOnly') !== '0';
    const result = await service.queryProducts({
      categoryId: c.req.query('category') || 'all',
      search: c.req.query('search') || '',
      dietary: c.req.query('dietary') || 'all',
      inStock: c.req.query('inStock') === '1',
      brand: c.req.query('brand') || 'all',
      subcategory: c.req.query('subcategory') || 'all',
      sort: c.req.query('sort') || 'popular',
      page: Number(c.req.query('page') || 1),
      limit: Number(c.req.query('limit') || 24),
      includeArchived,
      activeOnly,
    });
    return c.json(result, 200, {
      'Cache-Control': includeArchived ? 'no-store' : 'public, max-age=10, stale-while-revalidate=30',
    });
  });

  app.get('/api/products/by-ids', async (c) => {
    const service = getService(c.env);
    const rawIds = (c.req.query('ids') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const items = await service.getProductsByIds(rawIds);
    return c.json({ items });
  });

  app.post('/api/catalog/notify', async (c) => {
    const service = getService(c.env);
    const body = await parseJsonBody<{ productId?: string }>(c);
    if (!body.productId || typeof body.productId !== 'string') {
      return c.json({ error: 'Valid productId is required.' }, 400);
    }
    const fb = await resolveFirebaseIdentity(c);
    const cust = await resolveCustomerSession(c, service);
    const clientIp = c.req.header('cf-connecting-ip') || 'web';
    const shopperKey = fb?.uid || (cust?.phone ? `phone-${cust.phone}` : `anon-${clientIp}`);
    return c.json(await service.toggleRestockInterest(body.productId, shopperKey));
  });

  // Public R2 fallback media reader (used locally when R2_PUBLIC_URL isn't reachable)
  app.get('/api/media/*', async (c) => {
    const bucket = c.env.PRODUCT_IMAGES;
    if (!bucket) return c.json({ error: 'Media storage unavailable.' }, 404);
    const key = c.req.path.replace(/^\/api\/media\//, '');
    if (!key || key.includes('..')) return c.json({ error: 'Invalid media key.' }, 400);
    const obj = await bucket.get(key);
    if (!obj || !obj.body) return c.json({ error: 'Media not found.' }, 404);
    const headers = new Headers();
    headers.set('Content-Type', obj.httpMetadata?.contentType || 'image/webp');
    headers.set('Cache-Control', obj.httpMetadata?.cacheControl || 'public, max-age=31536000, immutable');
    if (obj.httpEtag) headers.set('ETag', obj.httpEtag);
    const responseBody: BodyInit =
      obj.body instanceof Uint8Array ? obj.body.slice() : (obj.body as BodyInit);
    return new Response(responseBody, { status: 200, headers });
  });

  // ==================== PHONE OTP AUTH ====================

  app.post('/api/auth/phone/request-otp', async (c) => {
    const service = getService(c.env);
    const { phone } = await parseJsonBody<{ phone?: string }>(c);
    const result = await service.requestPhoneOtp(String(phone || ''));
    if (!result.ok) {
      return c.json({ sent: false, error: result.error }, 400);
    }
    const smsConfigured = Boolean((c.env.SMS_API_KEY || '').trim());
    return c.json({
      sent: true,
      phone: result.phone,
      deliveryMode: smsConfigured ? 'sms' : 'demo_preview',
      ...(smsConfigured ? {} : { previewOtp: result.previewOtp }),
      expiresInSeconds: result.expiresInSeconds,
    });
  });

  app.post('/api/auth/phone/verify-otp', async (c) => {
    const service = getService(c.env);
    const { phone, code, name } = await parseJsonBody<{
      phone?: string;
      code?: string;
      name?: string;
    }>(c);
    const result = await service.verifyPhoneOtp(String(phone || ''), String(code || ''), name);
    if (!result.ok) {
      return c.json({ verified: false, error: result.error }, 401);
    }
    const isHttps = new URL(c.req.url).protocol === 'https:';
    c.header(
      'Set-Cookie',
      formatSessionCookie('dk_customer_session', result.token, 14 * 24 * 60 * 60, isHttps)
    );
    return c.json({
      verified: true,
      phone: result.session.phone,
      name: result.session.name,
      token: result.token,
    });
  });

  app.get('/api/auth/staff-role', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    if (!fb) return c.json({ staffMember: null });
    const actor = await service.resolveStaffActor(fb);
    if (!actor) return c.json({ staffMember: null });
    const now = new Date().toISOString();
    return c.json({
      staffMember: {
        id: actor.uid,
        firebaseUid: actor.uid,
        email: actor.email,
        name: actor.name,
        role: actor.role,
        active: true,
        createdAt: now,
        updatedAt: now,
      },
    });
  });

  app.post('/api/auth/phone/logout', (c) => {
    const isHttps = new URL(c.req.url).protocol === 'https:';
    c.header('Set-Cookie', formatSessionCookie('dk_customer_session', '', 0, isHttps));
    return c.json({ ok: true });
  });

  // ==================== CUSTOMER DATA & ORDERS ====================

  app.get('/api/customer/orders', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    if (!fb && !phoneSession) {
      return c.json({ error: 'Customer sign-in required to fetch synced orders.' }, 401);
    }
    return c.json(
      await service.getOrdersAndFinanceForCustomer({
        uid: fb?.uid || null,
        phone: phoneSession?.phone || null,
      })
    );
  });

  app.get('/api/customer/addresses', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const uid = fb?.uid || (phoneSession ? `cust-${phoneSession.phone}` : null);
    if (!uid) return c.json({ error: 'Sign in required.' }, 401);
    return c.json({ addresses: await service.getCustomerAddresses(uid) });
  });

  app.post('/api/customer/addresses', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const uid = fb?.uid || (phoneSession ? `cust-${phoneSession.phone}` : null);
    if (!uid) return c.json({ error: 'Sign in required.' }, 401);
    const address = await parseJsonBody<DeliveryAddress & { id?: string }>(c);
    const saved = await service.upsertCustomerAddress(uid, address);
    return c.json({ address: saved });
  });

  app.delete('/api/customer/addresses/:addressId', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const uid = fb?.uid || (phoneSession ? `cust-${phoneSession.phone}` : null);
    if (!uid) return c.json({ error: 'Sign in required.' }, 401);
    await service.deleteCustomerAddress(uid, c.req.param('addressId'));
    return c.json({ deleted: true });
  });

  app.get('/api/customer/cart', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const uid = fb?.uid || (phoneSession ? `cust-${phoneSession.phone}` : null);
    if (!uid) return c.json({ error: 'Sign in required.' }, 401);
    return c.json(await service.getCustomerCart(uid));
  });

  app.put('/api/customer/cart', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const uid = fb?.uid || (phoneSession ? `cust-${phoneSession.phone}` : null);
    if (!uid) return c.json({ error: 'Sign in required.' }, 401);
    const body = await parseJsonBody<{ items?: CartItem[]; couponCode?: string }>(c);
    await service.saveCustomerCart(uid, Array.isArray(body.items) ? body.items : [], body.couponCode || '');
    return c.json({ ok: true });
  });

  app.get('/api/customer/preferences', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const uid = fb?.uid || (phoneSession ? `cust-${phoneSession.phone}` : null);
    if (!uid) return c.json({ error: 'Sign in required.' }, 401);
    return c.json({ preferences: await service.getUserPreferences(uid) });
  });

  app.put('/api/customer/preferences', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const uid = fb?.uid || (phoneSession ? `cust-${phoneSession.phone}` : null);
    if (!uid) return c.json({ error: 'Sign in required.' }, 401);
    const body = await parseJsonBody<{
      wishlistIds?: string[];
      bookmarkedRecipeIds?: string[];
      notifyOutOfStockIds?: string[];
      vegOnlyPreference?: boolean;
    }>(c);
    await service.saveUserPreferences(uid, body);
    return c.json({ ok: true });
  });

  app.post('/api/orders/validate', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const body = await parseJsonBody<{
      cartItems?: CartItem[];
      pincode?: string;
      couponCode?: string;
      customerPhone?: string;
      riderTip?: number;
      deliveryDayIso?: string;
      deliverySlotId?: string;
      walletUseRequested?: boolean;
    }>(c);

    const check = await service.validateOrderRequest({
      cartItems: body.cartItems,
      pincode: body.pincode,
      couponCode: body.couponCode,
      customerPhone: body.customerPhone,
      riderTip: body.riderTip,
      deliveryDayIso: body.deliveryDayIso,
      deliverySlotId: body.deliverySlotId,
      walletUseRequested: body.walletUseRequested,
      customerIdentity: { uid: fb?.uid || null, phone: phoneSession?.phone || null },
    });

    if (!check.valid) {
      return c.json(
        {
          valid: false,
          error: check.error,
          ...(check.stockErrors ? { stockErrors: check.stockErrors } : {}),
          ...(check.calculation ? { calculation: check.calculation } : {}),
        },
        check.statusCode as 400
      );
    }

    return c.json({
      valid: true,
      calculation: check.calculation,
      riderTip: check.riderTip || 0,
      walletApplied: check.walletApplied || 0,
      payableTotal: check.payableTotal,
      deliverySlotLabel: check.deliverySlotLabel,
      validatedAt: new Date().toISOString(),
    });
  });

  app.post('/api/orders', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const body = await parseJsonBody<{
      customerName?: string;
      customerPhone?: string;
      deliveryAddress?: DeliveryAddress;
      cartItems?: CartItem[];
      couponCode?: string;
      paymentMethod?: PaymentMethod;
      gatewayOrderId?: string;
      idempotencyKey?: string;
      riderTip?: number;
      deliveryDayIso?: string;
      deliverySlotId?: string;
      deliverySlotLabel?: string;
      walletUseRequested?: boolean;
    }>(c);

    if (!body.deliveryAddress || !body.customerName?.trim() || !body.customerPhone) {
      return c.json({ error: 'Customer name, phone, and delivery address are required.' }, 400);
    }
    if (!Array.isArray(body.cartItems) || body.cartItems.length === 0) {
      return c.json({ error: 'Cart is empty.' }, 400);
    }
    if (!body.idempotencyKey) {
      return c.json({ error: 'Missing order idempotency key.' }, 400);
    }

    const result = await service.createAuthoritativeOrder({
      customerName: body.customerName,
      customerPhone: body.customerPhone,
      deliveryAddress: body.deliveryAddress,
      cartItems: body.cartItems,
      couponCode: body.couponCode,
      paymentMethod: body.paymentMethod || 'COD',
      gatewayOrderId: body.gatewayOrderId,
      idempotencyKey: body.idempotencyKey,
      riderTip: body.riderTip,
      deliveryDayIso: body.deliveryDayIso,
      deliverySlotId: body.deliverySlotId,
      deliverySlotLabel: body.deliverySlotLabel,
      walletUseRequested: body.walletUseRequested,
      customerIdentity: {
        uid: fb?.uid || null,
        email: fb?.email || null,
        phone: phoneSession?.phone || null,
      },
    });

    if (!result.ok) {
      return c.json({ error: result.error }, result.statusCode as 400);
    }

    return c.json(
      {
        order: result.order,
        payment: result.payment,
        updatedProducts: result.updatedProducts,
        walletBalance: result.walletBalance,
      },
      result.statusCode as 201
    );
  });

  app.post('/api/orders/:orderId/cancel', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const staffActor = fb ? await service.resolveStaffActor(fb) : null;
    const isStaffOrderMgr =
      staffActor &&
      (staffActor.role === 'owner' ||
        staffActor.role === 'manager' ||
        staffActor.role === 'order_manager');

    if (!isStaffOrderMgr && !fb && !phoneSession) {
      return c.json({ error: 'Sign in required to cancel orders.' }, 401);
    }

    const body = await parseJsonBody<{ reason?: string }>(c);
    const result = await service.cancelOrder({
      orderId: c.req.param('orderId'),
      actorUid: staffActor?.uid || fb?.uid || `cust-${phoneSession?.phone}`,
      actorLabel: staffActor?.email || fb?.email || phoneSession?.phone || 'customer',
      actorRole: staffActor?.role || 'customer',
      isCustomerSelf: !isStaffOrderMgr,
      customerPhone: phoneSession?.phone || null,
      reason: body.reason,
    });

    if (!result.ok) return c.json({ error: result.error }, result.statusCode as 400);
    return c.json({ order: result.order, updatedProducts: result.updatedProducts });
  });

  // ==================== PAYMENTS ====================

  app.post('/api/payments/create-order', async (c) => {
    const service = getService(c.env);
    const fb = await resolveFirebaseIdentity(c);
    const phoneSession = await resolveCustomerSession(c, service);
    const driver = await resolveDriverSession(c, service);
    const body = await parseJsonBody<{
      cartItems?: CartItem[];
      pincode?: string;
      couponCode?: string;
      riderTip?: number;
      walletUseRequested?: boolean;
      amount?: number;
      orderNumber?: string;
      idempotencyKey?: string;
      method?: 'UPI' | 'UPI_QR';
      upiId?: string;
      payeeName?: string;
    }>(c);

    const fallbackAmount = driver || !body.cartItems ? body.amount : undefined;
    const result = await service.createPaymentIntent({
      cartItems: body.cartItems,
      pincode: body.pincode,
      couponCode: body.couponCode,
      riderTip: body.riderTip,
      walletUseRequested: body.walletUseRequested,
      customerIdentity: { uid: fb?.uid || null, phone: phoneSession?.phone || null },
      fallbackAmount,
      orderNumber: body.orderNumber,
      idempotencyKey: body.idempotencyKey,
      method: body.method,
      upiId: body.upiId,
      payeeName: body.payeeName,
    });

    if (!result.ok) return c.json({ error: result.error }, result.statusCode as 400);
    return c.json(result.data);
  });

  app.post('/api/payments/verify', async (c) => {
    const service = getService(c.env);
    const body = await parseJsonBody<{
      gatewayOrderId?: string;
      paymentId?: string;
      signature?: string;
      simulateFailure?: boolean;
    }>(c);
    const result = await service.verifyPaymentSignature(body);
    return c.json(result.body, result.statusCode as 200);
  });

  app.get('/api/payments/status/:gatewayOrderId', async (c) => {
    const service = getService(c.env);
    const gatewayOrderId = (c.req.param('gatewayOrderId') || '').trim();
    if (!gatewayOrderId || gatewayOrderId.length > 120) {
      return c.json({ error: 'Invalid payment order reference.' }, 400);
    }
    const intent = await service.getPaymentIntentStatus(gatewayOrderId);
    if (!intent) return c.json({ error: 'Payment session not found or expired.' }, 404);
    return c.json({
      gatewayOrderId: intent.gatewayOrderId,
      orderNumber: intent.orderNumber,
      amountInr: intent.amountInr,
      status: intent.status,
      transactionRef: intent.transactionRef || null,
      isDemoMode: intent.isDemoMode,
    });
  });

  app.post('/api/payments/submit-utr', async (c) => {
    const service = getService(c.env);
    const body = await parseJsonBody<{ gatewayOrderId?: string; utrNumber?: string }>(c);
    const result = await service.submitUtrReference(
      String(body.gatewayOrderId || ''),
      String(body.utrNumber || '')
    );
    return c.json(result.body, result.statusCode as 200);
  });

  app.post('/api/payments/webhook', async (c) => {
    const service = getService(c.env);
    const rawBody = await c.req.text();
    const sigHeader = c.req.header('x-razorpay-signature') || '';
    const secret =
      (c.env.RAZORPAY_WEBHOOK_SECRET || '').trim() || (await service.getPaymentSigningSecret());

    if (!sigHeader) {
      return c.json({ received: false, error: 'Missing webhook signature header.' }, 401);
    }

    const expected = await computeHmacHex(rawBody, secret);
    if (!(await safeTimingEqual(sigHeader, expected))) {
      return c.json({ received: false, error: 'Invalid webhook signature.' }, 401);
    }

    let parsed: { event?: string; payload?: { payment?: { entity?: { order_id?: string; id?: string } } } };
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return c.json({ received: false, error: 'Invalid JSON request payload.' }, 400);
    }
    const event = String(parsed?.event || '');
    const orderId = parsed?.payload?.payment?.entity?.order_id;
    const paymentId = parsed?.payload?.payment?.entity?.id;
    await service.applyWebhookEvent(event, orderId, paymentId);
    return c.json({ received: true, event });
  });

  // ==================== ADMIN & R2 MEDIA ROUTES ====================
  registerAdminRoutes(app, getService, requireStaff);

  // ==================== DELIVERY PARTNER ROUTES ====================

  app.post('/api/delivery/login', async (c) => {
    const service = getService(c.env);
    const { phone, pin } = await parseJsonBody<{ phone?: string; pin?: string }>(c);
    const result = await service.verifyDriverPin(String(phone || ''), String(pin || ''));
    if (!result.ok) {
      return c.json({ authenticated: false, error: result.error }, 401);
    }
    const isHttps = new URL(c.req.url).protocol === 'https:';
    c.header('Set-Cookie', formatSessionCookie('dk_driver_session', result.token, 24 * 60 * 60, isHttps));
    return c.json({
      authenticated: true,
      token: result.token,
      driver: {
        driverId: result.session.driverId,
        name: result.session.name,
        phone: result.session.phone,
        email: result.session.email,
        role: 'delivery_driver',
      },
    });
  });

  app.post('/api/delivery/google-session', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['delivery_driver']);
    if (!auth.ok) return c.json({ authenticated: false, error: auth.error }, auth.statusCode);
    const result = await service.createDriverSessionForGoogleActor(auth.actor);
    if (!result.ok || !result.session || !result.token) {
      return c.json({ authenticated: false, error: result.error }, 403);
    }
    const isHttps = new URL(c.req.url).protocol === 'https:';
    c.header('Set-Cookie', formatSessionCookie('dk_driver_session', result.token, 24 * 60 * 60, isHttps));
    return c.json({
      authenticated: true,
      token: result.token,
      driver: {
        driverId: result.session.driverId,
        name: result.session.name,
        phone: result.session.phone,
        email: result.session.email,
        role: 'delivery_driver',
      },
    });
  });

  app.post('/api/delivery/logout', (c) => {
    const isHttps = new URL(c.req.url).protocol === 'https:';
    c.header('Set-Cookie', formatSessionCookie('dk_driver_session', '', 0, isHttps));
    return c.json({ ok: true });
  });

  app.get('/api/delivery/orders', async (c) => {
    const service = getService(c.env);
    const driver = await resolveDriverSession(c, service);
    if (!driver) return c.json({ error: 'Delivery partner sign-in required.' }, 401);
    return c.json(await service.getDriverOrdersSnapshot(driver.driverId));
  });

  app.post('/api/delivery/orders/:orderId/claim', async (c) => {
    const service = getService(c.env);
    const driver = await resolveDriverSession(c, service);
    if (!driver) return c.json({ error: 'Delivery partner sign-in required.' }, 401);
    const result = await service.driverClaimOrder(c.req.param('orderId'), driver);
    if (!result.ok) return c.json({ error: result.error }, result.statusCode as 400);
    return c.json(result);
  });

  app.post('/api/delivery/orders/:orderId/start', async (c) => {
    const service = getService(c.env);
    const driver = await resolveDriverSession(c, service);
    if (!driver) return c.json({ error: 'Delivery partner sign-in required.' }, 401);
    const result = await service.driverStartOrder(c.req.param('orderId'), driver);
    if (!result.ok) return c.json({ error: result.error }, result.statusCode as 400);
    return c.json(result);
  });

  app.post('/api/delivery/orders/:orderId/unclaim', async (c) => {
    const service = getService(c.env);
    const driver = await resolveDriverSession(c, service);
    if (!driver) return c.json({ error: 'Delivery partner sign-in required.' }, 401);
    const body = await parseJsonBody<{ reason?: string }>(c);
    const result = await service.driverUnclaimOrder(c.req.param('orderId'), driver, body.reason);
    if (!result.ok) return c.json({ error: result.error }, result.statusCode as 400);
    return c.json(result);
  });

  app.post('/api/delivery/orders/:orderId/fail', async (c) => {
    const service = getService(c.env);
    const driver = await resolveDriverSession(c, service);
    if (!driver) return c.json({ error: 'Delivery partner sign-in required.' }, 401);
    const body = await parseJsonBody<{ reason?: string }>(c);
    const result = await service.driverFailOrder(
      c.req.param('orderId'),
      driver,
      body.reason || 'Customer unreachable at doorstep'
    );
    if (!result.ok) return c.json({ error: result.error }, result.statusCode as 400);
    return c.json(result);
  });

  app.post('/api/delivery/verify-cod-qr', async (c) => {
    const service = getService(c.env);
    const driver = await resolveDriverSession(c, service);
    if (!driver) {
      return c.json(
        { verified: false, error: 'Authenticated delivery partner session is required.' },
        401
      );
    }
    const body = await parseJsonBody<{
      gatewayOrderId?: string;
      orderNumber?: string;
      expectedAmount?: number;
      utrNumber?: string;
      driverConfirmed?: boolean;
      paymentId?: string;
      signature?: string;
    }>(c);
    const result = await service.driverVerifyCodQr({
      driver,
      gatewayOrderId: body.gatewayOrderId,
      orderNumber: body.orderNumber,
      expectedAmount: Number(body.expectedAmount),
      utrNumber: body.utrNumber,
      driverConfirmed: body.driverConfirmed,
      paymentId: body.paymentId,
      signature: body.signature,
    });
    return c.json(result.body, result.statusCode as 200);
  });

  app.post('/api/delivery/orders/:orderId/complete', async (c) => {
    const service = getService(c.env);
    const driver = await resolveDriverSession(c, service);
    if (!driver) return c.json({ ok: false, error: 'Delivery partner sign-in required.' }, 401);
    const body = await parseJsonBody<{
      collectionMethod?: CodCollectionMethod;
      transactionRef?: string;
      gatewayOrderId?: string;
      isDemoPayment?: boolean;
    }>(c);
    const result = await service.driverCompleteOrder({
      orderId: c.req.param('orderId'),
      driver,
      collectionMethod: body.collectionMethod,
      transactionRef: body.transactionRef,
      gatewayOrderId: body.gatewayOrderId,
      isDemoPayment: body.isDemoPayment,
    });
    if (!result.ok) return c.json({ ok: false, error: result.error }, result.statusCode as 400);
    return c.json(result);
  });

  // Always return clean JSON 404 for unknown /api/* paths
  app.all('/api/*', (c) => c.json({ error: 'API endpoint not found.' }, 404));

  // Serve static SPA assets from Workers Static Assets binding when present
  app.all('*', async (c) => {
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.json({ error: 'Not found.' }, 404);
  });

  return app;
}
