import type { Client, Transaction } from '@libsql/client/web';
import {
  calculateCartTotals,
  canTransitionOrderStatus,
  generateUpiUri,
  normalizeProductPricingAndStock,
  roundMoney,
  validateIndianPhone,
  validateIndianPincode,
  type CartCalculationResult,
} from '../../src/utils/pricing.ts';
import {
  canDriverClaimOrder,
  canDriverCompleteOrder,
  canDriverFailOrder,
  canDriverStartDelivery,
  canDriverUnclaimOrder,
  getDriverVisibleOrders,
  normalizeIndianPhone,
  projectOrderForDriver,
  verifyDriverPinCredentials,
} from '../../src/utils/deliveryAuth.ts';
import { buildUpiAppIntentUrl, validateUpiUtr, type UpiAppId } from '../../src/utils/upiIntent.ts';
import { generateDeliverySchedulePlan } from '../../src/utils/calendar.ts';
import {
  calculateDistanceKm,
  getStoreCoords,
  sanitizeAndComputeOrderAddress,
  sanitizeCoords,
} from '../../src/utils/location.ts';
import type {
  CartItem,
  CodCollectionMethod,
  CustomerRecord,
  DeliveryAddress,
  Order,
  OrderStatus,
  PaymentMethod,
  PaymentRecord,
  Product,
  RefundRecord,
} from '../../src/types/commerce.ts';
import {
  buildCustomerSearchText,
  buildOrderSearchText,
  rowToCustomer,
  rowToOrder,
  rowToPayment,
  rowToPaymentIntent,
  rowToProduct,
  type StoredPaymentIntent,
} from './mappers.ts';
import {
  computeHmacHex,
  encodeBasicAuth,
  makeServerId,
  randomHex,
  randomIntRange,
  safeTimingEqual,
  signSessionToken,
} from './cryptoWeb.ts';
import { ensureDatabaseReady, getOrCreateServerSecret } from './seedAndBootstrap.ts';
import { TursoCatalogRepo, type VerifiedStaffActor } from './tursoCatalogRepo.ts';

export interface VerifiedDriverSession {
  driverId: string;
  name: string;
  phone: string;
  email?: string;
  exp: number;
}

export class InsufficientStockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InsufficientStockError';
  }
}

export interface TursoServiceConfig {
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  storeUpiId?: string;
  storeUpiName?: string;
  sessionSecret?: string;
}

export class TursoStoreService extends TursoCatalogRepo {
  private readonly razorpayKeyId: string;
  private readonly razorpayKeySecret: string;
  private readonly envUpiId: string;
  private readonly envUpiName: string;
  private readonly envSessionSecret?: string;

  constructor(db: Client, config?: TursoServiceConfig) {
    super(db);
    this.razorpayKeyId = (config?.razorpayKeyId || '').trim();
    this.razorpayKeySecret = (config?.razorpayKeySecret || '').trim();
    this.envUpiId = (config?.storeUpiId || '9665335269@ybl').trim();
    this.envUpiName = (config?.storeUpiName || 'KARANDE AVDHUT DHANAJI').trim();
    this.envSessionSecret = config?.sessionSecret;
  }

  public get isLiveRazorpay(): boolean {
    return Boolean(this.razorpayKeyId && this.razorpayKeySecret);
  }

  public async getSessionSecret(): Promise<string> {
    return getOrCreateServerSecret(this.db, this.envSessionSecret);
  }

  public async getPaymentSigningSecret(): Promise<string> {
    if (this.razorpayKeySecret) return this.razorpayKeySecret;
    return this.getSessionSecret();
  }

  public async getPublicConfig() {
    const settings = await this.getStoreSettings();
    return {
      paymentMode: this.isLiveRazorpay ? ('live_razorpay' as const) : ('isolated_demo' as const),
      razorpayKeyId: this.isLiveRazorpay ? this.razorpayKeyId : null,
      storeUpiId: settings.upiId || this.envUpiId,
      storeUpiName: settings.upiPayeeName || this.envUpiName,
    };
  }

  private async bumpTxVersion(tx: Transaction, key: 'catalog_version' | 'orders_version', now: string) {
    await tx.execute({
      sql: `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: [key, `${Date.now().toString(36)}-${randomHex(2)}`, now],
    });
  }

  private async insertAuditTx(
    tx: Transaction,
    actorUid: string,
    actorEmail: string,
    actorRole: string,
    action: string,
    targetCollection: string,
    targetId: string,
    summary: string,
    now: string
  ) {
    await tx.execute({
      sql: `INSERT INTO audit_logs (id, actor_uid, actor_email, actor_role, action, target_collection, target_id, summary, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [makeServerId('aud'), actorUid, actorEmail, actorRole, action, targetCollection, targetId, summary.slice(0, 300), now],
    });
  }

  private async applyOrderInventoryDeltaTx(
    tx: Transaction,
    order: Order,
    direction: 'deduct' | 'restock',
    actorUid: string,
    now: string
  ): Promise<Product[]> {
    const productIds = Array.from(new Set(order.itemsSnapshot.map((i) => i.productId)));
    const updatedProducts: Product[] = [];

    for (const pid of productIds) {
      const prodRes = await tx.execute({ sql: `SELECT * FROM products WHERE id = ? LIMIT 1`, args: [pid] });
      if (prodRes.rows.length === 0) continue;
      const prod = rowToProduct(prodRes.rows[0]);
      const matchingItems = order.itemsSnapshot.filter((i) => i.productId === pid);
      const prevTopStock = prod.stockQty;
      const movementRows: Array<{
        variantId: string | null;
        variantLabel: string | null;
        delta: number;
        prevStock: number;
        newStock: number;
      }> = [];

      const nextVariants = prod.variants.map((v) => {
        const qtyForVariant = matchingItems
          .filter((i) => i.variantId === v.id)
          .reduce((sum, i) => sum + i.quantity, 0);
        if (qtyForVariant === 0) return v;
        if (direction === 'deduct' && v.stockQty < qtyForVariant) {
          throw new InsufficientStockError(
            `Not enough stock for ${prod.name} (${v.label}): only ${v.stockQty} left, need ${qtyForVariant}.`
          );
        }
        const delta = direction === 'deduct' ? -qtyForVariant : qtyForVariant;
        const nextStock = Math.max(0, v.stockQty + delta);
        movementRows.push({
          variantId: v.id,
          variantLabel: v.label,
          delta,
          prevStock: v.stockQty,
          newStock: nextStock,
        });
        return { ...v, stockQty: nextStock };
      });

      const totalQty = matchingItems.reduce((sum, i) => sum + i.quantity, 0);
      if (movementRows.length === 0 && direction === 'deduct' && prevTopStock < totalQty) {
        throw new InsufficientStockError(
          `Not enough stock for ${prod.name}: only ${prevTopStock} left, need ${totalQty}.`
        );
      }

      const nextTopStock =
        nextVariants.length > 0
          ? nextVariants.reduce((maxQ, v) => Math.max(maxQ, v.stockQty), 0)
          : Math.max(
              0,
              prevTopStock + (direction === 'deduct' ? -totalQty : totalQty)
            );

      if (movementRows.length === 0) {
        movementRows.push({
          variantId: matchingItems[0]?.variantId || null,
          variantLabel: matchingItems[0]?.variantLabel || null,
          delta: direction === 'deduct' ? -totalQty : totalQty,
          prevStock: prevTopStock,
          newStock: nextTopStock,
        });
      }

      const nextProd = normalizeProductPricingAndStock({
        ...prod,
        stockQty: nextTopStock,
        variants: nextVariants,
        updatedAt: now,
      });

      await tx.execute({
        sql: `UPDATE products SET stock_qty = ?, variants_json = ?, updated_at = ? WHERE id = ?`,
        args: [nextProd.stockQty, JSON.stringify(nextProd.variants), now, nextProd.id],
      });

      for (const mv of movementRows) {
        await tx.execute({
          sql: `INSERT INTO inventory_movements (
                  id, product_id, product_name, variant_id, variant_label, type, quantity_delta,
                  previous_stock, new_stock, reason, actor_uid, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            makeServerId('mov'),
            prod.id,
            prod.name,
            mv.variantId,
            mv.variantLabel,
            direction === 'deduct' ? 'order_deduct' : 'order_restock',
            mv.delta,
            mv.prevStock,
            mv.newStock,
            direction === 'deduct'
              ? `Order ${order.orderNumber} confirmed`
              : `Order ${order.orderNumber} cancelled / restocked`,
            actorUid,
            now,
          ],
        });
      }

      if (direction === 'restock' && prevTopStock <= 0 && nextProd.stockQty > 0) {
        const waiters = await tx.execute({
          sql: `SELECT COUNT(*) AS cnt FROM restock_requests WHERE product_id = ?`,
          args: [prod.id],
        });
        if (Number(waiters.rows[0]?.cnt ?? 0) > 0) {
          await tx.execute({
            sql: `INSERT INTO restock_notices (product_id, product_name, restocked_at) VALUES (?, ?, ?)`,
            args: [prod.id, prod.name, now],
          });
        }
      }

      updatedProducts.push(nextProd);
    }

    return updatedProducts;
  }

  // ==================== RIDER AUTH ====================

  public async verifyDriverPin(phone: string, pin: string) {
    const staffList = await this.getAllStaff();
    const result = await verifyDriverPinCredentials(staffList, phone, pin);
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
    const token = await signSessionToken(
      session as unknown as Record<string, unknown>,
      await this.getSessionSecret()
    );
    return { ok: true as const, session, token };
  }

  public async createDriverSessionForGoogleActor(actor: VerifiedStaffActor): Promise<{
    ok: boolean;
    session?: VerifiedDriverSession;
    token?: string;
    error?: string;
  }> {
    if (actor.role !== 'delivery_driver') {
      return { ok: false, error: 'Account is not registered as an active delivery driver.' };
    }
    const staffList = await this.getAllStaff();
    const staffRec = staffList.find(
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
    const token = await signSessionToken(
      session as unknown as Record<string, unknown>,
      await this.getSessionSecret()
    );
    return { ok: true, session, token };
  }

  // ==================== CUSTOMER ORDERS ====================

  public async getOrdersAndFinanceForCustomer(params: { uid?: string | null; phone?: string | null }) {
    await ensureDatabaseReady(this.db);
    const cleanPhone = params.phone ? normalizeIndianPhone(params.phone) : '';
    const clauses: string[] = [];
    const args: string[] = [];
    if (params.uid) {
      clauses.push('user_id = ?');
      args.push(params.uid);
    }
    if (cleanPhone.length === 10) {
      clauses.push('customer_phone = ?');
      args.push(cleanPhone);
    }
    const orders =
      clauses.length === 0
        ? []
        : (
            await this.db.execute({
              sql: `SELECT * FROM orders WHERE ${clauses.join(' OR ')} ORDER BY created_at DESC LIMIT 80`,
              args,
            })
          ).rows.map(rowToOrder);

    return { orders };
  }

  public async getDriverOrdersSnapshot(driverId: string) {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({
      sql: `SELECT * FROM orders
            WHERE status IN ('Packed', 'Ready for Delivery', 'Out for Delivery', 'Delivered')
              AND (assigned_driver_id = ? OR ((assigned_driver_id IS NULL OR assigned_driver_id = '') AND status = 'Ready for Delivery'))
            ORDER BY updated_at DESC LIMIT 100`,
      args: [driverId],
    });
    const visible = getDriverVisibleOrders(res.rows.map(rowToOrder), driverId);
    return { orders: visible.map(projectOrderForDriver), rawCount: visible.length };
  }

  // ==================== VALIDATION & PAYMENT INTENTS ====================

  public async validateOrderRequest(params: {
    cartItems?: CartItem[];
    pincode?: string;
    couponCode?: string;
    customerPhone?: string;
    riderTip?: number;
    deliveryDayIso?: string;
    deliverySlotId?: string;
    lat?: unknown;
    lng?: unknown;
    customerIdentity?: { uid?: string | null; phone?: string | null };
  }): Promise<{
    valid: boolean;
    statusCode: number;
    error?: string;
    stockErrors?: string[];
    calculation?: CartCalculationResult;
    riderTip?: number;
    payableTotal?: number;
    deliverySlotLabel?: string;
    distanceKm?: number;
    isOutsideRadius?: boolean;
  }> {
    await ensureDatabaseReady(this.db);
    if (!Array.isArray(params.cartItems) || params.cartItems.length === 0) {
      return { valid: false, statusCode: 400, error: 'Cart is empty.' };
    }
    if (params.customerPhone && !validateIndianPhone(params.customerPhone)) {
      return { valid: false, statusCode: 400, error: 'Enter a valid 10-digit Indian mobile number.' };
    }
    if (params.pincode && !validateIndianPincode(params.pincode)) {
      return { valid: false, statusCode: 400, error: 'Enter a valid 6-digit PIN code.' };
    }

    const [activeSettings, activeZones, coupons, cartProducts] = await Promise.all([
      this.getStoreSettings(),
      this.getDeliveryZones(),
      this.getCoupons(),
      this.getProductsByIds(params.cartItems.map((c) => c.productId)),
    ]);

    if (!activeSettings.deliveryEnabled || activeSettings.holidayMode) {
      return {
        valid: false,
        statusCode: 400,
        error: 'Store delivery is currently paused. Please check store timings.',
      };
    }

    const matchedZone = params.pincode
      ? activeZones.find((z) => z.pincode === params.pincode?.trim() && z.active)
      : undefined;
    if (params.pincode && !matchedZone) {
      return {
        valid: false,
        statusCode: 400,
        error: `Sorry, we do not deliver to PIN ${params.pincode}. Supported PINs: ${activeZones
          .filter((z) => z.active)
          .map((z) => z.pincode)
          .join(', ')}.`,
      };
    }

    const cleanPinCoords = sanitizeCoords(params.lat, params.lng);
    const distanceKm = cleanPinCoords
      ? calculateDistanceKm(getStoreCoords(activeSettings), cleanPinCoords).estimatedRoadKm
      : undefined;
    const isOutsideRadius =
      distanceKm !== undefined &&
      activeSettings.deliveryRadiusKm > 0 &&
      distanceKm > activeSettings.deliveryRadiusKm;

    if (activeSettings.enforceDeliveryRadius && isOutsideRadius && distanceKm !== undefined) {
      return {
        valid: false,
        statusCode: 400,
        error: `This pinned spot is about ${distanceKm.toFixed(1)} km away, beyond our ${activeSettings.deliveryRadiusKm} km delivery radius.`,
        distanceKm,
        isOutsideRadius: true,
      };
    }

    let resolvedSlotLabel: string | undefined;
    if (params.deliveryDayIso && params.deliverySlotId) {
      const zoneLeadMins = matchedZone?.estimatedMins ?? activeSettings.estimatedDeliveryMins;
      const plan = generateDeliverySchedulePlan({
        openTime: activeSettings.openTime,
        closeTime: activeSettings.closeTime,
        minLeadHours: zoneLeadMins > 0 ? zoneLeadMins / 60 : undefined,
      });
      const matchedDay = plan.days.find((d) => d.iso === params.deliveryDayIso);
      const matchedSlot = matchedDay?.slots.find((s) => s.id === params.deliverySlotId);
      if (!matchedDay || !matchedSlot) {
        return {
          valid: false,
          statusCode: 400,
          error:
            'The selected delivery slot is no longer available for your area lead time. Please pick an open window.',
        };
      }
      resolvedSlotLabel = matchedDay.isToday
        ? `Today, ${matchedSlot.label} (Same-Day)`
        : `${matchedDay.shortLabel}, ${matchedSlot.label}`;
    } else if (params.deliveryDayIso || params.deliverySlotId) {
      return {
        valid: false,
        statusCode: 400,
        error: 'Please select both a delivery day and a time slot.',
      };
    }

    const riderTip = roundMoney(Math.max(0, Math.min(5000, Number(params.riderTip) || 0)));
    const calculation = calculateCartTotals({
      cartItems: params.cartItems,
      products: cartProducts,
      coupons,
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

    if (calculation.appliedCoupon) {
      const cpn = calculation.appliedCoupon;
      if (cpn.usageLimit && cpn.usageLimit > 0) {
        const useRes = await this.db.execute({
          sql: `SELECT COUNT(*) AS cnt FROM orders WHERE coupon_code = ? AND status != 'Cancelled'`,
          args: [cpn.code],
        });
        if (Number(useRes.rows[0]?.cnt ?? 0) >= cpn.usageLimit) {
          return {
            valid: false,
            statusCode: 400,
            error: `Coupon ${cpn.code} has reached its maximum usage limit.`,
          };
        }
      }
      if (cpn.perUserLimit && cpn.perUserLimit > 0 && params.customerIdentity?.uid) {
        const userUseRes = await this.db.execute({
          sql: `SELECT COUNT(*) AS cnt FROM orders WHERE coupon_code = ? AND user_id = ? AND status != 'Cancelled'`,
          args: [cpn.code, params.customerIdentity.uid],
        });
        if (Number(userUseRes.rows[0]?.cnt ?? 0) >= cpn.perUserLimit) {
          return {
            valid: false,
            statusCode: 400,
            error: `You have already used coupon ${cpn.code} the maximum number of times.`,
          };
        }
      }
    }

    const payableTotal = roundMoney(calculation.grandTotal + riderTip);

    return {
      valid: true,
      statusCode: 200,
      calculation,
      riderTip,
      payableTotal,
      deliverySlotLabel: resolvedSlotLabel,
      ...(distanceKm !== undefined ? { distanceKm, isOutsideRadius } : {}),
    };
  }

  public async getPaymentIntentStatus(gatewayOrderId: string): Promise<StoredPaymentIntent | null> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({
      sql: `SELECT * FROM payment_intents WHERE gateway_order_id = ? LIMIT 1`,
      args: [gatewayOrderId],
    });
    return res.rows.length > 0 ? rowToPaymentIntent(res.rows[0]) : null;
  }

  public async createPaymentIntent(params: {
    cartItems?: CartItem[];
    pincode?: string;
    couponCode?: string;
    riderTip?: number;
    lat?: unknown;
    lng?: unknown;
    customerIdentity?: { uid?: string | null; phone?: string | null };
    driverSession?: VerifiedDriverSession | null;
    orderId?: string;
    orderNumber?: string;
    idempotencyKey?: string;
    method?: 'UPI' | 'UPI_QR';
    ownerUid?: string;
    orderDraftJson?: string;
  }): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; statusCode: number; error: string }> {
    await ensureDatabaseReady(this.db);
    let safeAmount = 0;
    let resolvedOrderNumber = String(params.orderNumber || `DK-${randomIntRange(1050, 9999)}`).slice(0, 40);

    if (params.driverSession && (params.orderId || params.orderNumber)) {
      const lookupRes = params.orderId
        ? await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] })
        : await this.db.execute({
            sql: `SELECT * FROM orders WHERE order_number = ? LIMIT 1`,
            args: [params.orderNumber || ''],
          });
      if (lookupRes.rows.length === 0) {
        return { ok: false, statusCode: 404, error: 'Assigned COD order not found.' };
      }
      const assignedOrder = rowToOrder(lookupRes.rows[0]);
      if (assignedOrder.assignedDriverId !== params.driverSession.driverId) {
        return { ok: false, statusCode: 403, error: 'Only the assigned rider can create a doorstep QR for this order.' };
      }
      if (assignedOrder.paymentMethod !== 'COD' || assignedOrder.paymentStatus === 'paid') {
        return { ok: false, statusCode: 409, error: 'This order does not have a COD balance due.' };
      }
      safeAmount = roundMoney(assignedOrder.grandTotal);
      resolvedOrderNumber = assignedOrder.orderNumber;
    } else if (Array.isArray(params.cartItems) && params.cartItems.length > 0) {
      const check = await this.validateOrderRequest({
        cartItems: params.cartItems,
        pincode: params.pincode,
        couponCode: params.couponCode,
        riderTip: params.riderTip,
        lat: params.lat,
        lng: params.lng,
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
    } else {
      return {
        ok: false,
        statusCode: 400,
        error: 'Valid cart items (or an assigned COD order for a rider) are required to create a payment session.',
      };
    }

    if (!Number.isFinite(safeAmount) || safeAmount <= 0 || safeAmount > 200000) {
      return { ok: false, statusCode: 400, error: 'Invalid payment amount.' };
    }

    const paymentMethod: 'UPI' | 'UPI_QR' = params.method === 'UPI_QR' ? 'UPI_QR' : 'UPI';
    const safeOrderNumber = resolvedOrderNumber;
    const ownerUid =
      params.ownerUid ||
      (params.driverSession ? `driver:${params.driverSession.driverId}` : params.customerIdentity?.uid || '');
    const safeIdemKey = String(params.idempotencyKey || `${safeOrderNumber}-${paymentMethod}-${safeAmount}`).slice(0, 128);

    const existingRes = await this.db.execute({
      sql: `SELECT * FROM payment_intents WHERE idempotency_key = ? AND method = ? AND status != 'failed' ORDER BY created_at DESC LIMIT 1`,
      args: [safeIdemKey, paymentMethod],
    });
    if (existingRes.rows.length > 0) {
      const existing = rowToPaymentIntent(existingRes.rows[0]);
      if (
        Math.abs(existing.amountInr - safeAmount) <= 0.01 &&
        (!existing.ownerUid || !ownerUid || existing.ownerUid === ownerUid)
      ) {
        return {
          ok: true,
          data: {
            ...existing,
            keyId: this.isLiveRazorpay ? this.razorpayKeyId : 'demo_isolated_gateway',
            deduplicated: true,
          },
        };
      }
    }

    const amountPaise = Math.round(safeAmount * 100);
    let gatewayOrderId = `order_demo_${randomHex(8)}`;
    const isDemoMode = !this.isLiveRazorpay;

    if (this.isLiveRazorpay) {
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: encodeBasicAuth(this.razorpayKeyId, this.razorpayKeySecret),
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

    const settings = await this.getStoreSettings();
    const merchantVpa = (settings.upiId || this.envUpiId).trim();
    const merchantPayeeName = (settings.upiPayeeName || this.envUpiName).trim().slice(0, 60);

    const upiUri = generateUpiUri({
      upiId: merchantVpa,
      payeeName: merchantPayeeName,
      amount: safeAmount,
      transactionRef: safeOrderNumber,
      note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}`,
    });

    const upiAppUris: Record<UpiAppId, string> = {
      gpay: buildUpiAppIntentUrl({ appId: 'gpay', upiId: merchantVpa, payeeName: merchantPayeeName, amount: safeAmount, transactionRef: safeOrderNumber, note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}` }),
      phonepe: buildUpiAppIntentUrl({ appId: 'phonepe', upiId: merchantVpa, payeeName: merchantPayeeName, amount: safeAmount, transactionRef: safeOrderNumber, note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}` }),
      paytm: buildUpiAppIntentUrl({ appId: 'paytm', upiId: merchantVpa, payeeName: merchantPayeeName, amount: safeAmount, transactionRef: safeOrderNumber, note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}` }),
      bhim: buildUpiAppIntentUrl({ appId: 'bhim', upiId: merchantVpa, payeeName: merchantPayeeName, amount: safeAmount, transactionRef: safeOrderNumber, note: `Dhanlaxmi Kirana Store Order ${safeOrderNumber}` }),
      any: upiUri,
    };

    const signingSecret = await this.getPaymentSigningSecret();
    const demoPaymentId = isDemoMode ? `pay_demo_${randomHex(6)}` : undefined;
    const demoSignature =
      isDemoMode && demoPaymentId
        ? await computeHmacHex(`${gatewayOrderId}|${demoPaymentId}`, signingSecret)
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
      ...(ownerUid ? { ownerUid } : {}),
      ...(params.orderDraftJson ? { orderDraftJson: params.orderDraftJson } : {}),
      createdAt: new Date().toISOString(),
    };

    await this.db.execute({
      sql: `INSERT INTO payment_intents (
              gateway_order_id, idempotency_key, order_number, amount_paise, amount_inr, method,
              status, is_demo_mode, demo_settlement_json, payment_id, transaction_ref,
              upi_uri, upi_app_uris_json, owner_uid, order_draft_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        intent.gatewayOrderId,
        intent.idempotencyKey,
        intent.orderNumber,
        intent.amountPaise,
        intent.amountInr,
        intent.method,
        intent.status,
        intent.isDemoMode ? 1 : 0,
        intent.demoSettlementToken ? JSON.stringify(intent.demoSettlementToken) : null,
        null,
        null,
        intent.upiUri,
        JSON.stringify(intent.upiAppUris),
        intent.ownerUid || null,
        intent.orderDraftJson || null,
        intent.createdAt,
      ],
    });

    return {
      ok: true,
      data: {
        ...intent,
        keyId: this.isLiveRazorpay ? this.razorpayKeyId : 'demo_isolated_gateway',
      },
    };
  }

  public async verifyPaymentSignature(params: {
    gatewayOrderId?: string;
    paymentId?: string;
    signature?: string;
    simulateFailure?: boolean;
  }) {
    await ensureDatabaseReady(this.db);
    const { gatewayOrderId, paymentId, signature, simulateFailure } = params;
    if (!gatewayOrderId || !paymentId || !signature) {
      return { statusCode: 400, body: { verified: false, error: 'Missing payment verification fields.' } };
    }

    const intent = await this.getPaymentIntentStatus(gatewayOrderId);
    if (!intent) {
      return { statusCode: 404, body: { verified: false, error: 'Payment order not found or expired.' } };
    }

    if (simulateFailure && intent.isDemoMode) {
      await this.db.execute({
        sql: `UPDATE payment_intents SET status = 'failed' WHERE gateway_order_id = ?`,
        args: [gatewayOrderId],
      });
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

    const usedCheck = await this.db.execute({
      sql: `SELECT 1 FROM used_transaction_ids WHERE tx_id = ? LIMIT 1`,
      args: [paymentId],
    });
    if (usedCheck.rows.length > 0) {
      return { statusCode: 409, body: { verified: false, error: 'This payment reference has already been processed.' } };
    }

    const expectedSig = await computeHmacHex(
      `${gatewayOrderId}|${paymentId}`,
      await this.getPaymentSigningSecret()
    );
    if (!(await safeTimingEqual(signature, expectedSig))) {
      await this.db.execute({
        sql: `UPDATE payment_intents SET status = 'failed' WHERE gateway_order_id = ?`,
        args: [gatewayOrderId],
      });
      return { statusCode: 400, body: { verified: false, error: 'Payment signature verification failed.' } };
    }

    const utrRef = intent.isDemoMode ? `DEMO-UTR-${randomHex(4).toUpperCase()}` : paymentId;
    const now = new Date().toISOString();
    await this.db.batch(
      [
        {
          sql: `UPDATE payment_intents SET status = 'paid', payment_id = ?, transaction_ref = ? WHERE gateway_order_id = ?`,
          args: [paymentId, utrRef, gatewayOrderId],
        },
        {
          sql: `INSERT OR IGNORE INTO used_transaction_ids (tx_id, created_at) VALUES (?, ?)`,
          args: [paymentId, now],
        },
      ],
      'write'
    );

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
        verifiedAt: now,
      },
    };
  }

  public async submitUtrReference(
    gatewayOrderId: string,
    utrNumber: string,
    ownerUid?: string
  ) {
    await ensureDatabaseReady(this.db);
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

    const intent = await this.getPaymentIntentStatus(cleanOrderId);
    if (!intent) {
      return { statusCode: 404, body: { accepted: false, error: 'Payment session not found or expired.' } };
    }
    if (intent.ownerUid && (!ownerUid || intent.ownerUid !== ownerUid)) {
      return { statusCode: 403, body: { accepted: false, error: 'You do not own this payment session.' } };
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

    const usedCheck = await this.db.execute({
      sql: `SELECT 1 FROM used_transaction_ids WHERE tx_id = ? LIMIT 1`,
      args: [utrKey],
    });
    if (usedCheck.rows.length > 0) {
      return {
        statusCode: 409,
        body: { accepted: false, error: 'This UPI UTR reference has already been submitted for another order.' },
      };
    }

    await this.db.batch(
      [
        {
          sql: `UPDATE payment_intents SET status = 'pending_utr', transaction_ref = ? WHERE gateway_order_id = ?`,
          args: [utrKey, cleanOrderId],
        },
        {
          sql: `INSERT OR IGNORE INTO used_transaction_ids (tx_id, created_at) VALUES (?, ?)`,
          args: [utrKey, new Date().toISOString()],
        },
      ],
      'write'
    );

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

  public async applyWebhookEvent(event: string, gatewayOrderId?: string, paymentId?: string): Promise<void> {
    if (!gatewayOrderId) return;
    const intent = await this.getPaymentIntentStatus(gatewayOrderId);
    if (!intent) return;
    if (event === 'payment.captured' && intent.status !== 'paid') {
      const txRef = paymentId || intent.transactionRef || '';
      const stmts = [
        {
          sql: `UPDATE payment_intents SET status = 'paid', payment_id = ?, transaction_ref = ? WHERE gateway_order_id = ?`,
          args: [paymentId || null, txRef, gatewayOrderId],
        },
      ];
      if (paymentId) {
        stmts.push({
          sql: `INSERT OR IGNORE INTO used_transaction_ids (tx_id, created_at) VALUES (?, ?)`,
          args: [paymentId, new Date().toISOString()],
        });
      }
      await this.db.batch(stmts, 'write');

      // Recover order automatically if the customer closed their browser before /verify finished
      if (intent.orderDraftJson) {
        const existingOrd = await this.db.execute({
          sql: `SELECT id FROM orders WHERE gateway_order_id = ? LIMIT 1`,
          args: [gatewayOrderId],
        });
        if (existingOrd.rows.length === 0) {
          try {
            const draft = JSON.parse(intent.orderDraftJson) as {
              customerName?: string;
              customerPhone?: string;
              deliveryAddress?: DeliveryAddress;
              cartItems?: CartItem[];
              couponCode?: string;
              riderTip?: number;
              deliveryDayIso?: string;
              deliverySlotId?: string;
              deliverySlotLabel?: string;
              paymentMethod?: PaymentMethod;
              idempotencyKey?: string;
              customerIdentity?: { uid?: string | null; email?: string | null };
            };
            if (draft.deliveryAddress && Array.isArray(draft.cartItems) && draft.cartItems.length > 0 && draft.customerPhone) {
              await this.createAuthoritativeOrder({
                customerName: draft.customerName || 'Customer',
                customerPhone: draft.customerPhone,
                deliveryAddress: draft.deliveryAddress,
                cartItems: draft.cartItems,
                couponCode: draft.couponCode,
                paymentMethod: draft.paymentMethod === 'UPI_QR' ? 'UPI_QR' : 'UPI',
                gatewayOrderId,
                idempotencyKey: draft.idempotencyKey || `wh-${gatewayOrderId}`,
                riderTip: draft.riderTip,
                deliveryDayIso: draft.deliveryDayIso,
                deliverySlotId: draft.deliverySlotId,
                deliverySlotLabel: draft.deliverySlotLabel,
                customerIdentity: draft.customerIdentity,
              });
            }
          } catch (err) {
            console.error('Webhook draft order recovery failed:', gatewayOrderId, err);
          }
        }
      }
    } else if (event === 'payment.failed' && intent.status === 'created') {
      await this.db.execute({
        sql: `UPDATE payment_intents SET status = 'failed' WHERE gateway_order_id = ?`,
        args: [gatewayOrderId],
      });
    }
  }

  // ==================== ORDERS, REFUNDS & DELIVERY LIFECYCLE ====================

  public async createAuthoritativeOrder(params: {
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
    customerIdentity?: { uid?: string | null; email?: string | null; phone?: string | null };
  }) {
    await ensureDatabaseReady(this.db);
    const existingRes = await this.db.execute({
      sql: `SELECT * FROM orders WHERE idempotency_key = ? LIMIT 1`,
      args: [params.idempotencyKey],
    });
    if (existingRes.rows.length > 0) {
      const existing = rowToOrder(existingRes.rows[0]);
      const callerUid = params.customerIdentity?.uid || '';
      if (existing.userId && callerUid && existing.userId !== callerUid) {
        return {
          ok: false,
          statusCode: 409,
          error: 'This order reference key belongs to another account. Please retry checkout.',
        };
      }
      const payRes = await this.db.execute({
        sql: `SELECT * FROM payments WHERE order_id = ? LIMIT 1`,
        args: [existing.id],
      });
      return {
        ok: true,
        statusCode: 200,
        order: existing,
        payment: payRes.rows.length > 0 ? rowToPayment(payRes.rows[0]) : undefined,
        updatedProducts: [] as Product[],
      };
    }

    const cleanPhone = normalizeIndianPhone(params.customerPhone);
    const validation = await this.validateOrderRequest({
      cartItems: params.cartItems,
      pincode: params.deliveryAddress?.pincode,
      couponCode: params.couponCode,
      customerPhone: cleanPhone,
      riderTip: params.riderTip,
      deliveryDayIso: params.deliveryDayIso,
      deliverySlotId: params.deliverySlotId,
      lat: params.deliveryAddress?.lat,
      lng: params.deliveryAddress?.lng,
      customerIdentity: params.customerIdentity,
    });
    if (!validation.valid || !validation.calculation) {
      return { ok: false, statusCode: validation.statusCode, error: validation.error || 'Order validation failed.' };
    }

    const activeSettings = await this.getStoreSettings();
    const sanitizedAddress = sanitizeAndComputeOrderAddress(
      {
        ...params.deliveryAddress,
        phone: normalizeIndianPhone(params.deliveryAddress.phone || cleanPhone),
      },
      activeSettings
    );
    if (
      activeSettings.enforceDeliveryRadius &&
      typeof sanitizedAddress.distanceKm === 'number' &&
      activeSettings.deliveryRadiusKm > 0 &&
      sanitizedAddress.distanceKm > activeSettings.deliveryRadiusKm
    ) {
      return {
        ok: false,
        statusCode: 400,
        error: `This pinned spot is about ${sanitizedAddress.distanceKm.toFixed(1)} km away, beyond our ${activeSettings.deliveryRadiusKm} km delivery radius.`,
      };
    }
    const calc = validation.calculation;
    const riderTip = validation.riderTip || 0;
    const payableTotal = validation.payableTotal ?? roundMoney(calc.grandTotal + riderTip);

    let resolvedPaymentStatus: Order['paymentStatus'] = 'cod_pending';
    let paymentTransactionId = '';
    let isDemoPayment = false;
    let resolvedOrderNumber = `DK-${randomIntRange(1050, 9999)}`;
    let historyNote = 'Cash on Delivery selected (stock reserved upon store acceptance)';

    if (params.paymentMethod === 'COD') {
      if (!activeSettings.codEnabled) {
        return { ok: false, statusCode: 400, error: 'Cash on Delivery is currently disabled.' };
      }
    } else {
      if (!activeSettings.upiEnabled) {
        return { ok: false, statusCode: 400, error: 'UPI payment is currently disabled.' };
      }
      const intent = params.gatewayOrderId
        ? await this.getPaymentIntentStatus(params.gatewayOrderId)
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
        historyNote = intent.isDemoMode ? 'Verified in Isolated Demo UPI Mode' : 'Verified UPI payment received';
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
          error: 'Complete UPI payment verification or submit your 12-digit UTR before placing the order.',
        };
      }
    }

    const now = new Date().toISOString();
    const orderId = makeServerId('ord');
    const shouldDeductNow = resolvedPaymentStatus === 'paid';
    const userId = params.customerIdentity?.uid || `guest-${orderId}`;
    const costProducts = await this.getProductsByIds(calc.items.map((i) => i.productId));
    const costMap = new Map(costProducts.map((p) => [p.id, p]));

    const itemsSnapshot = calc.items.map((item, idx) => {
      const prod = costMap.get(item.productId);
      const unitCost =
        prod && prod.sellingPrice > 0
          ? roundMoney((item.unitPrice / prod.sellingPrice) * prod.purchasePrice)
          : roundMoney(item.unitPrice * 0.78);
      return {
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
        unitCost,
        taxPercent: item.taxPercent,
        lineTotal: item.lineTotal,
      };
    });

    const order: Order = {
      id: orderId,
      orderNumber: resolvedOrderNumber,
      userId,
      customerName: params.customerName.trim(),
      customerPhone: cleanPhone,
      deliveryAddress: sanitizedAddress,
      itemsSnapshot,
      subtotal: calc.subtotal,
      mrpTotal: calc.mrpTotal,
      discountTotal: calc.couponDiscount,
      couponCode: calc.appliedCoupon?.code || '',
      deliveryFee: calc.deliveryFee,
      taxTotal: calc.taxTotal,
      ...(riderTip > 0 ? { riderTip } : {}),
      refundedAmount: 0,
      grandTotal: payableTotal,
      paymentMethod: params.paymentMethod,
      paymentStatus: resolvedPaymentStatus,
      paymentTransactionId,
      gatewayOrderId: params.gatewayOrderId || '',
      isDemoPayment,
      deliverySlot: validation.deliverySlotLabel || params.deliverySlotLabel || 'Same-Day (3h+ Prior)',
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

    const tx = await this.db.transaction('write');
    try {
      await tx.execute({
        sql: `INSERT INTO orders (
                id, order_number, user_id, customer_name, customer_phone, delivery_address_json,
                items_snapshot_json, subtotal, mrp_total, discount_total, coupon_code, delivery_fee,
                tax_total, rider_tip, wallet_used, refunded_amount, grand_total, payment_method,
                payment_status, payment_transaction_id, gateway_order_id, is_demo_payment, delivery_slot,
                failure_reason, status, status_history_json, estimated_delivery_mins, inventory_deducted,
                idempotency_key, assigned_driver_id, assigned_driver_name, assigned_driver_phone,
                cod_collection_method, collected_by_driver_id, collected_by_driver_name, collected_at,
                search_text, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          order.id,
          order.orderNumber,
          order.userId,
          order.customerName,
          order.customerPhone,
          JSON.stringify(order.deliveryAddress),
          JSON.stringify(order.itemsSnapshot),
          order.subtotal,
          order.mrpTotal,
          order.discountTotal,
          order.couponCode || '',
          order.deliveryFee,
          order.taxTotal,
          order.riderTip ?? null,
          0,
          0,
          order.grandTotal,
          order.paymentMethod,
          order.paymentStatus,
          order.paymentTransactionId || '',
          order.gatewayOrderId || '',
          order.isDemoPayment ? 1 : 0,
          order.deliverySlot || null,
          null,
          order.status,
          JSON.stringify(order.statusHistory),
          order.estimatedDeliveryMins,
          order.inventoryDeducted ? 1 : 0,
          order.idempotencyKey,
          '',
          null,
          null,
          null,
          null,
          null,
          null,
          buildOrderSearchText(order),
          order.createdAt,
          order.updatedAt,
        ],
      });

      await tx.execute({
        sql: `INSERT INTO payments (
                id, order_id, order_number, user_id, customer_name, method, amount, status,
                gateway_order_id, transaction_ref, is_demo_mode, reconciled,
                cod_collection_method, collected_by_driver_id, collected_by_driver_name,
                failure_reason, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          paymentRecord.id,
          paymentRecord.orderId,
          paymentRecord.orderNumber,
          paymentRecord.userId,
          paymentRecord.customerName,
          paymentRecord.method,
          paymentRecord.amount,
          paymentRecord.status,
          paymentRecord.gatewayOrderId || '',
          paymentRecord.transactionRef || '',
          paymentRecord.isDemoMode ? 1 : 0,
          paymentRecord.reconciled ? 1 : 0,
          null,
          null,
          null,
          null,
          now,
          now,
        ],
      });

      const custRes = await tx.execute({
        sql: `SELECT * FROM customers WHERE phone = ? LIMIT 1`,
        args: [cleanPhone],
      });
      if (custRes.rows.length > 0) {
        const cur = rowToCustomer(custRes.rows[0]);
        const nextAddresses = [
          order.deliveryAddress,
          ...cur.addresses.filter((a) => a.houseFlat !== order.deliveryAddress.houseFlat),
        ].slice(0, 5);
        const updatedCust: CustomerRecord = {
          ...cur,
          userId: params.customerIdentity?.uid || cur.userId,
          name: order.customerName,
          email: params.customerIdentity?.email || cur.email,
          addresses: nextAddresses,
          totalOrders: cur.totalOrders + 1,
          totalSpent: roundMoney(cur.totalSpent + order.grandTotal),
          lastOrderAt: now,
          updatedAt: now,
        };
        await tx.execute({
          sql: `UPDATE customers SET user_id = ?, name = ?, email = ?, addresses_json = ?, total_orders = ?, total_spent = ?, last_order_at = ?, search_text = ?, updated_at = ? WHERE id = ?`,
          args: [
            updatedCust.userId || null,
            updatedCust.name,
            updatedCust.email || null,
            JSON.stringify(updatedCust.addresses),
            updatedCust.totalOrders,
            updatedCust.totalSpent,
            now,
            buildCustomerSearchText(updatedCust),
            now,
            updatedCust.id,
          ],
        });
      } else {
        const freshCust: CustomerRecord = {
          id: `cust-${cleanPhone}`,
          userId: params.customerIdentity?.uid || undefined,
          name: order.customerName,
          phone: cleanPhone,
          email: params.customerIdentity?.email || undefined,
          addresses: [order.deliveryAddress],
          totalOrders: 1,
          totalSpent: order.grandTotal,
          lastOrderAt: now,
          createdAt: now,
          updatedAt: now,
        };
        await tx.execute({
          sql: `INSERT INTO customers (id, user_id, name, phone, email, addresses_json, total_orders, total_spent, wallet_balance, last_order_at, search_text, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            freshCust.id,
            freshCust.userId || null,
            freshCust.name,
            freshCust.phone,
            freshCust.email || null,
            JSON.stringify(freshCust.addresses),
            1,
            freshCust.totalSpent,
            0,
            now,
            buildCustomerSearchText(freshCust),
            now,
            now,
          ],
        });
      }

      const updatedProducts = shouldDeductNow
        ? await this.applyOrderInventoryDeltaTx(tx, order, 'deduct', userId, now)
        : [];

      await this.bumpTxVersion(tx, 'orders_version', now);
      if (updatedProducts.length > 0) {
        await this.bumpTxVersion(tx, 'catalog_version', now);
      }
      await tx.commit();

      return {
        ok: true,
        statusCode: 201,
        order,
        payment: paymentRecord,
        updatedProducts,
      };
    } catch (err) {
      await tx.rollback().catch(() => {});
      if (err instanceof InsufficientStockError) {
        return { ok: false, statusCode: 409, error: err.message };
      }
      throw err;
    }
  }

  public async cancelOrder(params: {
    orderId: string;
    actorUid: string;
    actorLabel: string;
    actorRole: string;
    isCustomerSelf: boolean;
    customerPhone?: string | null;
    reason?: string;
  }) {
    await ensureDatabaseReady(this.db);
    // Pre-fetch order to run live Razorpay bank refund outside SQL write transaction if needed
    const preRes = await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] });
    if (preRes.rows.length === 0) {
      return { ok: false, statusCode: 404, error: 'Order not found.' };
    }
    const preOrder = rowToOrder(preRes.rows[0]);
    const customerCancellableStatuses: OrderStatus[] = ['Order Placed', 'Order Accepted', 'Processing'];
    if (params.isCustomerSelf) {
      const ownsByUid = Boolean(params.actorUid && preOrder.userId === params.actorUid);
      if (!ownsByUid) {
        return { ok: false, statusCode: 403, error: 'You can only cancel your own orders.' };
      }
      if (!customerCancellableStatuses.includes(preOrder.status)) {
        return {
          ok: false,
          statusCode: 409,
          error: 'Orders cannot be cancelled once packed for delivery.',
        };
      }
    } else if (!canTransitionOrderStatus(preOrder.status, 'Cancelled', params.actorRole === 'owner')) {
      return { ok: false, statusCode: 409, error: `Cannot cancel order in ${preOrder.status} stage.` };
    }

    const refundableBalance = roundMoney(Math.max(0, preOrder.grandTotal - (preOrder.refundedAmount || 0)));
    const needsBankRefund = preOrder.paymentStatus === 'paid' && preOrder.paymentMethod !== 'COD' && refundableBalance > 0;
    let autoRefundRecord: RefundRecord | undefined;
    let autoRefundSucceeded = false;

    if (
      needsBankRefund &&
      this.isLiveRazorpay &&
      !preOrder.isDemoPayment &&
      preOrder.paymentTransactionId?.startsWith('pay_')
    ) {
      try {
        const rzpRes = await fetch(
          `https://api.razorpay.com/v1/payments/${encodeURIComponent(preOrder.paymentTransactionId)}/refund`,
          {
            method: 'POST',
            headers: {
              Authorization: encodeBasicAuth(this.razorpayKeyId, this.razorpayKeySecret),
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              amount: Math.round(refundableBalance * 100),
              notes: { reason: params.reason || 'Order cancelled', orderNumber: preOrder.orderNumber },
            }),
          }
        );
        if (rzpRes.ok) {
          const rzpJson = (await rzpRes.json()) as { id?: string };
          autoRefundSucceeded = true;
          autoRefundRecord = {
            id: rzpJson.id || `rfnd_live_${randomHex(5)}`,
            orderId: preOrder.id,
            orderNumber: preOrder.orderNumber,
            amount: refundableBalance,
            reason: params.reason || 'Cancelled prepaid order — refunded to bank via Razorpay',
            status: 'processed',
            initiatedBy: params.actorUid,
            isDemoMode: false,
            createdAt: new Date().toISOString(),
          };
        }
      } catch {
        autoRefundSucceeded = false;
      }
    }

    const tx = await this.db.transaction('write');
    try {
      const res = await tx.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] });
      if (res.rows.length === 0) {
        await tx.rollback();
        return { ok: false, statusCode: 404, error: 'Order not found.' };
      }
      const target = rowToOrder(res.rows[0]);

      const now = new Date().toISOString();
      const updatedProducts =
        target.inventoryDeducted && target.status !== 'Cancelled'
          ? await this.applyOrderInventoryDeltaTx(tx, target, 'restock', params.actorUid, now)
          : [];

      if (target.status !== 'Cancelled') {
        await tx.execute({
          sql: `UPDATE customers SET
                  total_orders = MAX(0, total_orders - 1),
                  total_spent = ROUND(MAX(0, total_spent - ?), 2),
                  updated_at = ?
                WHERE phone = ?`,
          args: [target.grandTotal, now, target.customerPhone],
        });
      }

      let nextPaymentStatus = target.paymentStatus;
      let nextRefundedAmount = roundMoney(target.refundedAmount || 0);
      let refundRow = autoRefundRecord;
      if (needsBankRefund) {
        const payRes = await tx.execute({
          sql: `SELECT id FROM payments WHERE order_id = ? LIMIT 1`,
          args: [target.id],
        });
        const matchedPaymentId = payRes.rows[0]?.id ? String(payRes.rows[0].id) : undefined;
        if (autoRefundSucceeded && refundRow) {
          nextPaymentStatus = 'refunded';
          nextRefundedAmount = roundMoney(target.grandTotal);
          refundRow = { ...refundRow, ...(matchedPaymentId ? { paymentId: matchedPaymentId } : {}) };
          await tx.execute({
            sql: `UPDATE payments SET status = 'refunded', updated_at = ? WHERE order_id = ?`,
            args: [now, target.id],
          });
        } else {
          nextPaymentStatus = 'refund_pending';
          refundRow = {
            id: `rfnd_pend_${randomHex(5)}`,
            orderId: target.id,
            orderNumber: target.orderNumber,
            ...(matchedPaymentId ? { paymentId: matchedPaymentId } : {}),
            amount: refundableBalance,
            reason: params.reason || 'Cancelled prepaid UPI order — bank refund pending',
            status: 'pending',
            initiatedBy: params.actorUid,
            isDemoMode: Boolean(target.isDemoPayment),
            createdAt: now,
          };
        }
        await tx.execute({
          sql: `INSERT INTO refunds (id, order_id, order_number, payment_id, amount, reason, status, initiated_by, is_demo_mode, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            refundRow.id,
            refundRow.orderId,
            refundRow.orderNumber,
            refundRow.paymentId || null,
            refundRow.amount,
            refundRow.reason,
            refundRow.status,
            refundRow.initiatedBy,
            refundRow.isDemoMode ? 1 : 0,
            now,
          ],
        });
      }

      const refundSuffix =
        nextPaymentStatus === 'refunded'
          ? ' · Bank refund initiated'
          : nextPaymentStatus === 'refund_pending'
            ? ' · Bank refund marked pending'
            : '';
      const note =
        (params.reason ||
          (params.isCustomerSelf ? 'Cancelled by customer' : 'Cancelled by store admin')) +
        (target.inventoryDeducted ? ' (stock restored)' : '') +
        refundSuffix;
      const nextHistory = [
        ...target.statusHistory,
        { status: 'Cancelled' as OrderStatus, timestamp: now, note, actor: params.actorLabel },
      ];
      const updatedOrder: Order = {
        ...target,
        status: 'Cancelled',
        paymentStatus: nextPaymentStatus,
        refundedAmount: nextRefundedAmount,
        inventoryDeducted: false,
        statusHistory: nextHistory,
        updatedAt: now,
      };

      await tx.execute({
        sql: `UPDATE orders SET status = 'Cancelled', payment_status = ?, refunded_amount = ?, inventory_deducted = 0, status_history_json = ?, updated_at = ? WHERE id = ?`,
        args: [nextPaymentStatus, nextRefundedAmount, JSON.stringify(nextHistory), now, target.id],
      });

      await this.insertAuditTx(
        tx,
        params.actorUid,
        params.actorLabel,
        params.actorRole,
        'ORDER_CANCELLED',
        'orders',
        target.id,
        `Cancelled ${target.orderNumber} (${target.inventoryDeducted ? 'stock restored' : 'no deduction'}${refundSuffix})`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      if (updatedProducts.length > 0) await this.bumpTxVersion(tx, 'catalog_version', now);
      await tx.commit();
      return { ok: true, statusCode: 200, order: updatedOrder, updatedProducts, refund: refundRow };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async verifyPendingUpiPayment(params: {
    orderId: string;
    decision: 'approve' | 'reject';
    actor: VerifiedStaffActor;
    reason?: string;
  }) {
    await ensureDatabaseReady(this.db);
    const tx = await this.db.transaction('write');
    try {
      const res = await tx.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] });
      if (res.rows.length === 0) {
        await tx.rollback();
        return { ok: false, statusCode: 404, error: 'Order not found.' };
      }
      const target = rowToOrder(res.rows[0]);
      if (target.paymentStatus !== 'pending') {
        await tx.rollback();
        return { ok: false, statusCode: 409, error: `Order payment is already "${target.paymentStatus}".` };
      }

      const now = new Date().toISOString();
      let updatedProducts: Product[] = [];
      let nextOrder: Order;

      if (params.decision === 'approve') {
        if (!target.inventoryDeducted && target.status !== 'Cancelled') {
          updatedProducts = await this.applyOrderInventoryDeltaTx(tx, target, 'deduct', params.actor.uid, now);
        }
        const nextHistory = [
          ...target.statusHistory,
          {
            status: target.status,
            timestamp: now,
            note: `UPI UTR ${target.paymentTransactionId || ''} verified & marked Paid`,
            actor: params.actor.email,
          },
        ];
        nextOrder = {
          ...target,
          paymentStatus: 'paid',
          inventoryDeducted: true,
          statusHistory: nextHistory,
          updatedAt: now,
        };
        await tx.execute({
          sql: `UPDATE orders SET payment_status = 'paid', inventory_deducted = 1, status_history_json = ?, updated_at = ? WHERE id = ?`,
          args: [JSON.stringify(nextHistory), now, target.id],
        });
        await tx.execute({
          sql: `UPDATE payments SET status = 'success', reconciled = 1, updated_at = ? WHERE order_id = ?`,
          args: [now, target.id],
        });
        if (target.gatewayOrderId) {
          await tx.execute({
            sql: `UPDATE payment_intents SET status = 'paid' WHERE gateway_order_id = ?`,
            args: [target.gatewayOrderId],
          });
        }
      } else {
        const failReason = params.reason || 'UPI UTR could not be verified in store bank statement';
        const nextHistory = [
          ...target.statusHistory,
          {
            status: target.status,
            timestamp: now,
            note: `UPI UTR verification failed: ${params.reason || 'Mismatch in bank statement'}`,
            actor: params.actor.email,
          },
        ];
        nextOrder = {
          ...target,
          paymentStatus: 'failed',
          failureReason: failReason,
          statusHistory: nextHistory,
          updatedAt: now,
        };
        await tx.execute({
          sql: `UPDATE orders SET payment_status = 'failed', failure_reason = ?, status_history_json = ?, updated_at = ? WHERE id = ?`,
          args: [failReason, JSON.stringify(nextHistory), now, target.id],
        });
        await tx.execute({
          sql: `UPDATE payments SET status = 'failed', reconciled = 0, failure_reason = ?, updated_at = ? WHERE order_id = ?`,
          args: [failReason, now, target.id],
        });
        if (target.gatewayOrderId) {
          await tx.execute({
            sql: `UPDATE payment_intents SET status = 'failed' WHERE gateway_order_id = ?`,
            args: [target.gatewayOrderId],
          });
        }
      }

      await this.insertAuditTx(
        tx,
        params.actor.uid,
        params.actor.email,
        params.actor.role,
        params.decision === 'approve' ? 'PAYMENT_UTR_VERIFIED' : 'PAYMENT_UTR_REJECTED',
        'orders',
        target.id,
        `${nextOrder.orderNumber}: UTR ${params.decision}d`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      if (updatedProducts.length > 0) await this.bumpTxVersion(tx, 'catalog_version', now);
      const payRes = await tx.execute({ sql: `SELECT * FROM payments WHERE order_id = ? LIMIT 1`, args: [target.id] });
      await tx.commit();

      return {
        ok: true,
        statusCode: 200,
        order: nextOrder,
        payment: payRes.rows.length > 0 ? rowToPayment(payRes.rows[0]) : undefined,
        updatedProducts,
      };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async updateOrderStatus(params: {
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

    await ensureDatabaseReady(this.db);
    const tx = await this.db.transaction('write');
    try {
      const res = await tx.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] });
      if (res.rows.length === 0) {
        await tx.rollback();
        return { ok: false, statusCode: 404, error: 'Order not found.' };
      }
      const target = rowToOrder(res.rows[0]);
      if (target.paymentStatus === 'failed' && params.nextStatus !== 'Order Placed') {
        await tx.rollback();
        return {
          ok: false,
          statusCode: 409,
          error: 'Payment verification failed for this order. Confirm payment or cancel instead of advancing.',
        };
      }
      if (!canTransitionOrderStatus(target.status, params.nextStatus, params.actor.role === 'owner')) {
        await tx.rollback();
        return { ok: false, statusCode: 409, error: `Cannot change status from ${target.status} to ${params.nextStatus}.` };
      }

      const now = new Date().toISOString();
      const shouldDeduct =
        !target.inventoryDeducted &&
        ['Order Accepted', 'Processing', 'Packed', 'Ready for Delivery', 'Out for Delivery', 'Delivered'].includes(
          params.nextStatus
        );
      const updatedProducts = shouldDeduct
        ? await this.applyOrderInventoryDeltaTx(tx, target, 'deduct', params.actor.uid, now)
        : [];
      const nextPaymentStatus =
        params.nextStatus === 'Delivered' && target.paymentMethod === 'COD' ? 'paid' : target.paymentStatus;
      const nextHistory = [
        ...target.statusHistory,
        {
          status: params.nextStatus,
          timestamp: now,
          note: params.note || `Marked as ${params.nextStatus}`,
          actor: params.actor.email,
        },
      ];
      const nextOrder: Order = {
        ...target,
        status: params.nextStatus,
        paymentStatus: nextPaymentStatus,
        inventoryDeducted: target.inventoryDeducted || shouldDeduct,
        statusHistory: nextHistory,
        updatedAt: now,
      };

      await tx.execute({
        sql: `UPDATE orders SET status = ?, payment_status = ?, inventory_deducted = ?, status_history_json = ?, updated_at = ? WHERE id = ?`,
        args: [
          nextOrder.status,
          nextOrder.paymentStatus,
          nextOrder.inventoryDeducted ? 1 : 0,
          JSON.stringify(nextHistory),
          now,
          target.id,
        ],
      });
      if (params.nextStatus === 'Delivered' && target.paymentMethod === 'COD') {
        await tx.execute({
          sql: `UPDATE payments SET status = 'success', reconciled = 1, updated_at = ? WHERE order_id = ?`,
          args: [now, target.id],
        });
      }
      await this.insertAuditTx(
        tx,
        params.actor.uid,
        params.actor.email,
        params.actor.role,
        'ORDER_STATUS_CHANGED',
        'orders',
        target.id,
        `${target.orderNumber} updated to ${params.nextStatus}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      if (updatedProducts.length > 0) await this.bumpTxVersion(tx, 'catalog_version', now);
      await tx.commit();
      return { ok: true, statusCode: 200, order: nextOrder, updatedProducts };
    } catch (err) {
      await tx.rollback().catch(() => {});
      if (err instanceof InsufficientStockError) {
        return { ok: false, statusCode: 409, error: err.message };
      }
      throw err;
    }
  }

  public async assignOrderDriver(orderId: string, driverId: string, actor: VerifiedStaffActor) {
    await ensureDatabaseReady(this.db);
    const staffList = await this.getAllStaff();
    const driver = staffList.find(
      (s) => s.active && s.role === 'delivery_driver' && (s.id === driverId || s.firebaseUid === driverId)
    );
    if (!driver) {
      return { ok: false, statusCode: 400, error: 'Please select an active delivery partner.' };
    }

    const res = await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [orderId] });
    if (res.rows.length === 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = rowToOrder(res.rows[0]);
    const now = new Date().toISOString();
    const resolvedDriverUid = driver.firebaseUid || driver.id;
    const nextHistory = [
      ...target.statusHistory,
      {
        status: target.status,
        timestamp: now,
        note: `Assigned to delivery partner ${driver.name}`,
        actor: actor.email,
      },
    ];
    const updatedOrder: Order = {
      ...target,
      assignedDriverId: resolvedDriverUid,
      assignedDriverName: driver.name,
      assignedDriverPhone: driver.phone || '',
      statusHistory: nextHistory,
      updatedAt: now,
    };

    const tx = await this.db.transaction('write');
    try {
      await tx.execute({
        sql: `UPDATE orders SET assigned_driver_id = ?, assigned_driver_name = ?, assigned_driver_phone = ?, status_history_json = ?, updated_at = ? WHERE id = ?`,
        args: [resolvedDriverUid, driver.name, driver.phone || '', JSON.stringify(nextHistory), now, target.id],
      });
      await this.insertAuditTx(
        tx,
        actor.uid,
        actor.email,
        actor.role,
        'ORDER_DRIVER_ASSIGNED',
        'orders',
        target.id,
        `Assigned ${target.orderNumber} to delivery partner ${driver.name}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      await tx.commit();
      return { ok: true, statusCode: 200, order: updatedOrder };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async updateOrderAddress(orderId: string, address: DeliveryAddress, actor: VerifiedStaffActor) {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [orderId] });
    if (res.rows.length === 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = rowToOrder(res.rows[0]);
    const activeSettings = await this.getStoreSettings();
    const now = new Date().toISOString();
    const cleanPhone = normalizeIndianPhone(address.phone || target.customerPhone);
    const sanitizedAddress = sanitizeAndComputeOrderAddress(
      {
        ...address,
        phone: cleanPhone,
        pincode: String(address.pincode || '').trim(),
      },
      activeSettings
    );
    const nextOrder: Order = {
      ...target,
      customerName: String(address.fullName || target.customerName).trim(),
      customerPhone: cleanPhone,
      deliveryAddress: sanitizedAddress,
      updatedAt: now,
    };
    const tx = await this.db.transaction('write');
    try {
      await tx.execute({
        sql: `UPDATE orders SET customer_name = ?, customer_phone = ?, delivery_address_json = ?, search_text = ?, updated_at = ? WHERE id = ?`,
        args: [
          nextOrder.customerName,
          nextOrder.customerPhone,
          JSON.stringify(sanitizedAddress),
          buildOrderSearchText(nextOrder),
          now,
          orderId,
        ],
      });
      await this.insertAuditTx(
        tx,
        actor.uid,
        actor.email,
        actor.role,
        'ORDER_ADDRESS_EDITED',
        'orders',
        orderId,
        `Updated delivery details for ${nextOrder.orderNumber}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      await tx.commit();
      return { ok: true, statusCode: 200, order: nextOrder };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async processRefund(params: {
    orderId: string;
    amount: number;
    reason: string;
    cancelAndRestock?: boolean;
    actor: VerifiedStaffActor;
  }) {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] });
    if (res.rows.length === 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const order = rowToOrder(res.rows[0]);

    if (order.paymentStatus !== 'paid' && order.paymentStatus !== 'refund_pending') {
      return {
        ok: false,
        statusCode: 400,
        error: 'Only paid online orders or orders pending bank refund can be refunded.',
      };
    }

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

    const cleanReason = String(params.reason || 'Bank refund').trim().slice(0, 200);
    let refundId = `rfnd_${this.isLiveRazorpay && !order.isDemoPayment ? 'live' : 'demo'}_${randomHex(5)}`;
    const isDemoRefund = !this.isLiveRazorpay || Boolean(order.isDemoPayment);

    if (
      this.isLiveRazorpay &&
      !order.isDemoPayment &&
      order.paymentTransactionId &&
      order.paymentTransactionId.startsWith('pay_')
    ) {
      const rzpRes = await fetch(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(order.paymentTransactionId)}/refund`,
        {
          method: 'POST',
          headers: {
            Authorization: encodeBasicAuth(this.razorpayKeyId, this.razorpayKeySecret),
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
        return { ok: false, statusCode: 502, error: `Razorpay refund failed: ${errText.slice(0, 200)}` };
      }
      const rzpJson = (await rzpRes.json()) as { id?: string };
      if (rzpJson.id) refundId = rzpJson.id;
    }

    const now = new Date().toISOString();
    const payRes = await this.db.execute({
      sql: `SELECT id FROM payments WHERE order_id = ? LIMIT 1`,
      args: [order.id],
    });
    const matchedPaymentId = payRes.rows[0]?.id ? String(payRes.rows[0].id) : undefined;

    const refund: RefundRecord = {
      id: refundId,
      orderId: order.id,
      orderNumber: order.orderNumber,
      ...(matchedPaymentId ? { paymentId: matchedPaymentId } : {}),
      amount: safeAmount,
      reason: cleanReason,
      status: 'processed',
      initiatedBy: params.actor.uid,
      isDemoMode: isDemoRefund,
      createdAt: now,
    };

    const tx = await this.db.transaction('write');
    try {
      await tx.execute({
        sql: `UPDATE refunds SET status = 'processed', reason = ? WHERE order_id = ? AND status = 'pending'`,
        args: [`${cleanReason} (Settled to bank)`, order.id],
      });
      await tx.execute({
        sql: `INSERT INTO refunds (id, order_id, order_number, payment_id, amount, reason, status, initiated_by, is_demo_mode, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          refund.id,
          refund.orderId,
          refund.orderNumber,
          refund.paymentId || null,
          refund.amount,
          refund.reason,
          refund.status,
          refund.initiatedBy,
          refund.isDemoMode ? 1 : 0,
          now,
        ],
      });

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
          note: `Bank refund ₹${safeAmount.toFixed(2)} processed (${cleanReason})`,
          actor: params.actor.email,
        },
      ];

      if (params.cancelAndRestock && !['Delivered', 'Cancelled'].includes(order.status)) {
        nextStatus = 'Cancelled';
        if (order.inventoryDeducted) {
          updatedProducts = await this.applyOrderInventoryDeltaTx(tx, order, 'restock', params.actor.uid, now);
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

      await tx.execute({
        sql: `UPDATE orders SET status = ?, inventory_deducted = ?, refunded_amount = ?, payment_status = ?, status_history_json = ?, updated_at = ? WHERE id = ?`,
        args: [
          updatedOrder.status,
          updatedOrder.inventoryDeducted ? 1 : 0,
          updatedOrder.refundedAmount ?? 0,
          updatedOrder.paymentStatus,
          JSON.stringify(nextHistory),
          now,
          order.id,
        ],
      });

      if (matchedPaymentId && isFullRefund) {
        await tx.execute({
          sql: `UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ?`,
          args: [now, matchedPaymentId],
        });
      }

      await this.insertAuditTx(
        tx,
        params.actor.uid,
        params.actor.email,
        params.actor.role,
        'REFUND_PROCESSED',
        'refunds',
        refund.id,
        `Bank refunded ₹${safeAmount} for ${order.orderNumber}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      if (updatedProducts.length > 0) await this.bumpTxVersion(tx, 'catalog_version', now);
      await tx.commit();

      return { ok: true, statusCode: 200, refund, order: updatedOrder, updatedProducts };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async togglePaymentReconciled(paymentId: string, actor: VerifiedStaffActor) {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM payments WHERE id = ? LIMIT 1`, args: [paymentId] });
    if (res.rows.length === 0) return null;
    const current = rowToPayment(res.rows[0]);
    const now = new Date().toISOString();
    const updated: PaymentRecord = { ...current, reconciled: !current.reconciled, updatedAt: now };
    const tx = await this.db.transaction('write');
    try {
      await tx.execute({
        sql: `UPDATE payments SET reconciled = ?, updated_at = ? WHERE id = ?`,
        args: [updated.reconciled ? 1 : 0, now, paymentId],
      });
      await this.insertAuditTx(
        tx,
        actor.uid,
        actor.email,
        actor.role,
        'PAYMENT_RECONCILED',
        'payments',
        paymentId,
        `Marked payment ${paymentId} as ${updated.reconciled ? 'Reconciled' : 'Unreconciled'}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      await tx.commit();
      return updated;
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async driverClaimOrder(orderId: string, driver: VerifiedDriverSession) {
    await ensureDatabaseReady(this.db);
    const tx = await this.db.transaction('write');
    try {
      const res = await tx.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [orderId] });
      if (res.rows.length === 0) {
        await tx.rollback();
        return { ok: false, statusCode: 404, error: 'Order not found.' };
      }
      const target = rowToOrder(res.rows[0]);
      if (!canDriverClaimOrder(target, driver.driverId)) {
        await tx.rollback();
        return { ok: false, statusCode: 409, error: 'This order is no longer available for pickup.' };
      }
      const now = new Date().toISOString();
      const updatedProducts = !target.inventoryDeducted
        ? await this.applyOrderInventoryDeltaTx(tx, target, 'deduct', driver.driverId, now)
        : [];
      const nextHistory = [
        ...target.statusHistory,
        { status: 'Out for Delivery' as OrderStatus, timestamp: now, note: `Picked up & Out for Delivery with ${driver.name}`, actor: driver.name },
      ];
      const nextOrder: Order = {
        ...target,
        status: 'Out for Delivery',
        inventoryDeducted: true,
        assignedDriverId: driver.driverId,
        assignedDriverName: driver.name,
        assignedDriverPhone: driver.phone,
        statusHistory: nextHistory,
        updatedAt: now,
      };
      await tx.execute({
        sql: `UPDATE orders SET status = 'Out for Delivery', inventory_deducted = 1, assigned_driver_id = ?, assigned_driver_name = ?, assigned_driver_phone = ?, status_history_json = ?, updated_at = ? WHERE id = ?`,
        args: [driver.driverId, driver.name, driver.phone, JSON.stringify(nextHistory), now, orderId],
      });
      await this.insertAuditTx(
        tx,
        driver.driverId,
        driver.email || driver.phone || driver.driverId,
        'delivery_driver',
        'DRIVER_CLAIMED_ORDER',
        'orders',
        orderId,
        `${driver.name} claimed ${target.orderNumber}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      if (updatedProducts.length > 0) await this.bumpTxVersion(tx, 'catalog_version', now);
      await tx.commit();
      return { ok: true, statusCode: 200, order: nextOrder, driverOrder: projectOrderForDriver(nextOrder), updatedProducts };
    } catch (err) {
      await tx.rollback().catch(() => {});
      if (err instanceof InsufficientStockError) {
        return { ok: false, statusCode: 409, error: err.message };
      }
      throw err;
    }
  }

  public async driverStartOrder(orderId: string, driver: VerifiedDriverSession) {
    await ensureDatabaseReady(this.db);
    const tx = await this.db.transaction('write');
    try {
      const res = await tx.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [orderId] });
      if (res.rows.length === 0) {
        await tx.rollback();
        return { ok: false, statusCode: 404, error: 'Order not found.' };
      }
      const target = rowToOrder(res.rows[0]);
      if (!canDriverStartDelivery(target, driver.driverId)) {
        await tx.rollback();
        return { ok: false, statusCode: 409, error: 'Cannot start delivery for this order.' };
      }
      const now = new Date().toISOString();
      const updatedProducts = !target.inventoryDeducted
        ? await this.applyOrderInventoryDeltaTx(tx, target, 'deduct', driver.driverId, now)
        : [];
      const nextHistory = [
        ...target.statusHistory,
        { status: 'Out for Delivery' as OrderStatus, timestamp: now, note: `Out for Delivery with ${driver.name}`, actor: driver.name },
      ];
      const nextOrder: Order = {
        ...target,
        status: 'Out for Delivery',
        inventoryDeducted: true,
        statusHistory: nextHistory,
        updatedAt: now,
      };
      await tx.execute({
        sql: `UPDATE orders SET status = 'Out for Delivery', inventory_deducted = 1, status_history_json = ?, updated_at = ? WHERE id = ?`,
        args: [JSON.stringify(nextHistory), now, orderId],
      });
      await this.insertAuditTx(
        tx,
        driver.driverId,
        driver.email || driver.phone || driver.driverId,
        'delivery_driver',
        'DRIVER_STARTED_DELIVERY',
        'orders',
        orderId,
        `${driver.name} started delivery for ${target.orderNumber}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      if (updatedProducts.length > 0) await this.bumpTxVersion(tx, 'catalog_version', now);
      await tx.commit();
      return { ok: true, statusCode: 200, order: nextOrder, driverOrder: projectOrderForDriver(nextOrder), updatedProducts };
    } catch (err) {
      await tx.rollback().catch(() => {});
      if (err instanceof InsufficientStockError) {
        return { ok: false, statusCode: 409, error: err.message };
      }
      throw err;
    }
  }

  public async driverUnclaimOrder(orderId: string, driver: VerifiedDriverSession, reason?: string) {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [orderId] });
    if (res.rows.length === 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = rowToOrder(res.rows[0]);
    if (!canDriverUnclaimOrder(target, driver.driverId)) {
      return { ok: false, statusCode: 409, error: 'Only your active pickup can be returned.' };
    }
    const now = new Date().toISOString();
    const nextHistory = [
      ...target.statusHistory,
      {
        status: 'Ready for Delivery' as OrderStatus,
        timestamp: now,
        note: reason ? `Returned to Pickup Shelf by ${driver.name} (${reason})` : `Returned to Pickup Shelf by ${driver.name}`,
        actor: driver.name,
      },
    ];
    const nextOrder: Order = {
      ...target,
      status: 'Ready for Delivery',
      assignedDriverId: '',
      assignedDriverName: '',
      assignedDriverPhone: '',
      statusHistory: nextHistory,
      updatedAt: now,
    };
    const tx = await this.db.transaction('write');
    try {
      await tx.execute({
        sql: `UPDATE orders SET status = 'Ready for Delivery', assigned_driver_id = '', assigned_driver_name = '', assigned_driver_phone = '', status_history_json = ?, updated_at = ? WHERE id = ?`,
        args: [JSON.stringify(nextHistory), now, orderId],
      });
      await this.insertAuditTx(
        tx,
        driver.driverId,
        driver.email || driver.phone || driver.driverId,
        'delivery_driver',
        'DRIVER_UNCLAIMED_ORDER',
        'orders',
        orderId,
        `${driver.name} returned ${target.orderNumber}${reason ? ` (${reason})` : ''}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      await tx.commit();
      return { ok: true, statusCode: 200, order: nextOrder, driverOrder: projectOrderForDriver(nextOrder) };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async driverFailOrder(orderId: string, driver: VerifiedDriverSession, reason: string) {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [orderId] });
    if (res.rows.length === 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = rowToOrder(res.rows[0]);
    if (!canDriverFailOrder(target, driver.driverId)) {
      return { ok: false, statusCode: 409, error: 'Cannot record failed delivery attempt here.' };
    }
    const cleanReason = String(reason || 'Customer unreachable at doorstep').trim().slice(0, 200);
    const now = new Date().toISOString();
    const nextHistory = [
      ...target.statusHistory,
      { status: 'Ready for Delivery' as OrderStatus, timestamp: now, note: `Delivery attempt failed: ${cleanReason}`, actor: driver.name },
    ];
    const nextOrder: Order = {
      ...target,
      status: 'Ready for Delivery',
      failureReason: cleanReason,
      statusHistory: nextHistory,
      updatedAt: now,
    };
    const tx = await this.db.transaction('write');
    try {
      await tx.execute({
        sql: `UPDATE orders SET status = 'Ready for Delivery', failure_reason = ?, status_history_json = ?, updated_at = ? WHERE id = ?`,
        args: [cleanReason, JSON.stringify(nextHistory), now, orderId],
      });
      await this.insertAuditTx(
        tx,
        driver.driverId,
        driver.email || driver.phone || driver.driverId,
        'delivery_driver',
        'DRIVER_DELIVERY_FAILED',
        'orders',
        orderId,
        `${driver.name} reported failed attempt for ${target.orderNumber}: ${cleanReason}`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      await tx.commit();
      return { ok: true, statusCode: 200, order: nextOrder, driverOrder: projectOrderForDriver(nextOrder) };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  /**
   * Blinkit-style doorstep pin correction: lets the assigned delivery partner record
   * the exact gate coordinates, recomputes authoritative distanceKm, and optionally
   * updates the customer's matching saved address so future deliveries hit the exact gate.
   */
  public async driverUpdateOrderPin(params: {
    orderId: string;
    driver: VerifiedDriverSession;
    lat: unknown;
    lng: unknown;
    saveToCustomerAddress?: boolean;
  }) {
    await ensureDatabaseReady(this.db);
    const coords = sanitizeCoords(params.lat, params.lng);
    if (!coords) {
      return { ok: false, statusCode: 400, error: 'Valid GPS coordinates (latitude and longitude) are required.' };
    }
    const res = await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] });
    if (res.rows.length === 0) return { ok: false, statusCode: 404, error: 'Order not found.' };
    const target = rowToOrder(res.rows[0]);
    if (target.assignedDriverId !== params.driver.driverId) {
      return { ok: false, statusCode: 403, error: 'Only the assigned delivery partner can update this gate pin.' };
    }
    if (target.status === 'Cancelled') {
      return { ok: false, statusCode: 409, error: 'Cannot update gate pin for a cancelled order.' };
    }

    const activeSettings = await this.getStoreSettings();
    const distanceKm = calculateDistanceKm(getStoreCoords(activeSettings), coords).estimatedRoadKm;
    const now = new Date().toISOString();
    const cleanPin = String(target.deliveryAddress.pincode || '').trim();
    const cleanHouse = String(target.deliveryAddress.houseFlat || '').trim().toLowerCase();
    const nextAddress: DeliveryAddress = {
      ...target.deliveryAddress,
      lat: coords.lat,
      lng: coords.lng,
      distanceKm,
      locationSource: 'driver_verified',
    };
    const nextOrder: Order = {
      ...target,
      deliveryAddress: nextAddress,
      updatedAt: now,
    };

    const tx = await this.db.transaction('write');
    try {
      await tx.execute({
        sql: `UPDATE orders SET delivery_address_json = ?, updated_at = ? WHERE id = ?`,
        args: [JSON.stringify(nextAddress), now, target.id],
      });

      let savedAddressUpdated = false;
      if (params.saveToCustomerAddress !== false && target.userId && !target.userId.startsWith('guest-')) {
        const updateRes = await tx.execute({
          sql: `UPDATE addresses
                SET lat = ?, lng = ?, distance_km = ?, location_source = 'driver_verified', updated_at = ?
                WHERE user_id = ? AND TRIM(pincode) = ? AND LOWER(TRIM(house_flat)) = ?`,
          args: [
            coords.lat,
            coords.lng,
            distanceKm,
            now,
            target.userId,
            cleanPin,
            cleanHouse,
          ],
        });
        savedAddressUpdated = (updateRes.rowsAffected ?? 0) > 0;
      }

      // Also sync the matching entry inside customers.addresses_json so Admin sees the verified gate pin
      if (params.saveToCustomerAddress !== false && target.customerPhone) {
        const custRes = await tx.execute({
          sql: `SELECT id, addresses_json FROM customers WHERE phone = ? LIMIT 1`,
          args: [target.customerPhone],
        });
        if (custRes.rows.length > 0) {
          const curCustId = String(custRes.rows[0].id);
          let curAddrs: DeliveryAddress[] = [];
          try {
            const parsed = JSON.parse(String(custRes.rows[0].addresses_json || '[]'));
            if (Array.isArray(parsed)) curAddrs = parsed as DeliveryAddress[];
          } catch {
            curAddrs = [];
          }
          let touched = false;
          const updatedAddrs = curAddrs.map((a) => {
            if (
              String(a.pincode || '').trim() === cleanPin &&
              String(a.houseFlat || '').trim().toLowerCase() === cleanHouse
            ) {
              touched = true;
              return {
                ...a,
                lat: coords.lat,
                lng: coords.lng,
                distanceKm,
                locationSource: 'driver_verified' as const,
              };
            }
            return a;
          });
          if (touched) {
            await tx.execute({
              sql: `UPDATE customers SET addresses_json = ?, updated_at = ? WHERE id = ?`,
              args: [JSON.stringify(updatedAddrs), now, curCustId],
            });
          }
        }
      }

      await this.insertAuditTx(
        tx,
        params.driver.driverId,
        params.driver.email || params.driver.phone || params.driver.driverId,
        'delivery_driver',
        'DRIVER_GATE_PIN_SAVED',
        'orders',
        target.id,
        `${params.driver.name} verified exact gate pin for ${target.orderNumber} (${distanceKm.toFixed(1)} km)`,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      await tx.commit();
      return {
        ok: true,
        statusCode: 200,
        order: nextOrder,
        driverOrder: projectOrderForDriver(nextOrder),
        savedAddressUpdated,
      };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async driverVerifyCodQr(params: {
    driver: VerifiedDriverSession;
    orderId?: string;
    gatewayOrderId?: string;
    orderNumber?: string;
    expectedAmount: number;
    utrNumber?: string;
    driverConfirmed?: boolean;
    paymentId?: string;
    signature?: string;
  }) {
    await ensureDatabaseReady(this.db);
    if (!params.orderId && !params.orderNumber) {
      return { statusCode: 400, body: { verified: false, error: 'Order ID is required to verify doorstep QR payment.' } };
    }
    const orderRes = params.orderId
      ? await this.db.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] })
      : await this.db.execute({ sql: `SELECT * FROM orders WHERE order_number = ? LIMIT 1`, args: [params.orderNumber || ''] });
    if (orderRes.rows.length === 0) {
      return { statusCode: 404, body: { verified: false, error: 'COD order not found.' } };
    }
    const targetOrder = rowToOrder(orderRes.rows[0]);
    if (targetOrder.assignedDriverId !== params.driver.driverId) {
      return { statusCode: 403, body: { verified: false, error: 'Only the assigned delivery partner can verify payment for this order.' } };
    }
    if (targetOrder.paymentMethod !== 'COD' || targetOrder.paymentStatus === 'paid') {
      return { statusCode: 409, body: { verified: false, error: 'This order does not have a pending COD balance.' } };
    }

    const safeAmount = roundMoney(targetOrder.grandTotal);
    if (!Number.isFinite(safeAmount) || safeAmount <= 0 || safeAmount > 200000) {
      return { statusCode: 400, body: { verified: false, error: 'Invalid COD order amount.' } };
    }

    const cleanGatewayId = String(params.gatewayOrderId || '').trim();
    const intent = cleanGatewayId ? await this.getPaymentIntentStatus(cleanGatewayId) : null;
    if (intent && intent.ownerUid && intent.ownerUid !== `driver:${params.driver.driverId}`) {
      return { statusCode: 403, body: { verified: false, error: 'This QR payment session belongs to another rider.' } };
    }
    if (intent && Math.abs(intent.amountInr - safeAmount) > 0.01) {
      return {
        statusCode: 409,
        body: {
          verified: false,
          error: `QR amount mismatch: expected ₹${safeAmount.toFixed(2)} but session is ₹${intent.amountInr.toFixed(2)}.`,
        },
      };
    }

    const now = new Date().toISOString();
    if (intent?.status === 'paid' && intent.transactionRef) {
      return {
        statusCode: 200,
        body: {
          verified: true,
          mode: 'already_paid',
          gatewayOrderId: intent.gatewayOrderId,
          transactionRef: intent.transactionRef,
          amountInr: intent.amountInr,
          verifiedAt: now,
        },
      };
    }

    if (cleanGatewayId && params.paymentId && params.signature) {
      const usedSigCheck = await this.db.execute({
        sql: `SELECT 1 FROM used_transaction_ids WHERE tx_id = ? LIMIT 1`,
        args: [params.paymentId],
      });
      if (usedSigCheck.rows.length > 0) {
        return {
          statusCode: 409,
          body: { verified: false, error: 'This payment reference has already been used for another order.' },
        };
      }
      const expectedSig = await computeHmacHex(
        `${cleanGatewayId}|${params.paymentId}`,
        await this.getPaymentSigningSecret()
      );
      if (!(await safeTimingEqual(params.signature, expectedSig))) {
        return { statusCode: 400, body: { verified: false, error: 'Payment signature verification failed.' } };
      }
      const txRef = intent?.isDemoMode ? `DEMO-QR-${randomHex(4).toUpperCase()}` : params.paymentId;
      await this.db.batch(
        [
          ...(intent
            ? [
                {
                  sql: `UPDATE payment_intents SET status = 'paid', transaction_ref = ? WHERE gateway_order_id = ?`,
                  args: [txRef, cleanGatewayId],
                },
              ]
            : []),
          {
            sql: `INSERT OR IGNORE INTO used_transaction_ids (tx_id, created_at) VALUES (?, ?)`,
            args: [params.paymentId, now],
          },
        ],
        'write'
      );
      return {
        statusCode: 200,
        body: {
          verified: true,
          mode: intent?.isDemoMode ? 'demo_hmac_verified' : 'gateway_verified',
          gatewayOrderId: cleanGatewayId,
          transactionRef: txRef,
          amountInr: safeAmount,
          verifiedAt: now,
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
      const usedCheck = await this.db.execute({
        sql: `SELECT 1 FROM used_transaction_ids WHERE tx_id = ? LIMIT 1`,
        args: [utrRef],
      });
      if (usedCheck.rows.length > 0) {
        return {
          statusCode: 409,
          body: { verified: false, error: 'This 12-digit UPI UTR has already been used for another order.' },
        };
      }
      await this.db.batch(
        [
          {
            sql: `INSERT OR IGNORE INTO used_transaction_ids (tx_id, created_at) VALUES (?, ?)`,
            args: [utrRef, now],
          },
          ...(intent
            ? [
                {
                  sql: `UPDATE payment_intents SET status = 'pending_utr', transaction_ref = ? WHERE gateway_order_id = ?`,
                  args: [utrRef, intent.gatewayOrderId],
                },
              ]
            : []),
        ],
        'write'
      );
      return {
        statusCode: 200,
        body: {
          verified: true,
          mode: 'utr_recorded_pending_check',
          gatewayOrderId: intent?.gatewayOrderId || cleanGatewayId || null,
          transactionRef: utrRef,
          amountInr: safeAmount,
          verifiedAt: now,
        },
      };
    }

    if (params.driverConfirmed && intent?.isDemoMode) {
      const safeOrd = targetOrder.orderNumber.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
      const txRef = `QR-UNVERIFIED-${safeOrd}-${randomHex(3).toUpperCase()}`;
      await this.db.execute({
        sql: `UPDATE payment_intents SET status = 'pending_utr', transaction_ref = ? WHERE gateway_order_id = ?`,
        args: [txRef, intent.gatewayOrderId],
      });
      return {
        statusCode: 200,
        body: {
          verified: true,
          mode: 'demo_qr_pending_check',
          gatewayOrderId: intent.gatewayOrderId,
          transactionRef: txRef,
          amountInr: safeAmount,
          verifiedAt: now,
        },
      };
    }

    return {
      statusCode: 400,
      body: { verified: false, error: 'Enter the 12-digit UPI UTR from the customer receipt before completing doorstep QR collection.' },
    };
  }

  public async driverCompleteOrder(params: {
    orderId: string;
    driver: VerifiedDriverSession;
    collectionMethod?: CodCollectionMethod;
    transactionRef?: string;
    gatewayOrderId?: string;
    isDemoPayment?: boolean;
  }) {
    await ensureDatabaseReady(this.db);
    const tx = await this.db.transaction('write');
    try {
      const res = await tx.execute({ sql: `SELECT * FROM orders WHERE id = ? LIMIT 1`, args: [params.orderId] });
      if (res.rows.length === 0) {
        await tx.rollback();
        return { ok: false, statusCode: 404, error: 'Order not found.' };
      }
      const target = rowToOrder(res.rows[0]);
      const eligibility = canDriverCompleteOrder(target, params.driver.driverId);
      if (!eligibility.allowed) {
        await tx.rollback();
        return { ok: false, statusCode: 409, error: eligibility.reason || 'Order cannot be completed.' };
      }
      if (eligibility.requiresCodCollection && !params.collectionMethod) {
        await tx.rollback();
        return { ok: false, statusCode: 400, error: 'Choose Cash Received or UPI QR payment confirmation for this COD order.' };
      }
      if (params.collectionMethod === 'UPI_QR' && !params.transactionRef) {
        await tx.rollback();
        return { ok: false, statusCode: 400, error: 'Payment confirmation reference is required for doorstep UPI QR.' };
      }

      const now = new Date().toISOString();
      const updatedProducts = !target.inventoryDeducted
        ? await this.applyOrderInventoryDeltaTx(tx, target, 'deduct', params.driver.driverId, now)
        : [];
      const isCodOrder = target.paymentMethod === 'COD';
      const resolvedTxRef =
        params.transactionRef ||
        (params.collectionMethod === 'CASH'
          ? `CASH-${target.orderNumber}-${randomHex(2).toUpperCase()}`
          : target.paymentTransactionId || '');
      const deliveryNote = isCodOrder
        ? params.collectionMethod === 'UPI_QR'
          ? `Delivered · Doorstep UPI QR paid (Ref: ${resolvedTxRef}) · Collected by ${params.driver.name}`
          : `Delivered · ₹${target.grandTotal.toFixed(2)} Cash received by ${params.driver.name}`
        : `Delivered to customer by ${params.driver.name} (Prepaid)`;

      const nextHistory = [
        ...target.statusHistory,
        { status: 'Delivered' as OrderStatus, timestamp: now, note: deliveryNote, actor: params.driver.name },
      ];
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
        statusHistory: nextHistory,
        updatedAt: now,
      };

      await tx.execute({
        sql: `UPDATE orders SET
                status = 'Delivered', payment_status = ?, payment_transaction_id = ?,
                gateway_order_id = ?, is_demo_payment = ?, cod_collection_method = ?,
                collected_by_driver_id = ?, collected_by_driver_name = ?, collected_at = ?,
                inventory_deducted = 1, failure_reason = NULL, status_history_json = ?, updated_at = ?
              WHERE id = ?`,
        args: [
          nextOrder.paymentStatus,
          nextOrder.paymentTransactionId || '',
          nextOrder.gatewayOrderId || '',
          nextOrder.isDemoPayment ? 1 : 0,
          nextOrder.codCollectionMethod || null,
          nextOrder.collectedByDriverId || null,
          nextOrder.collectedByDriverName || null,
          now,
          JSON.stringify(nextHistory),
          now,
          params.orderId,
        ],
      });

      if (isCodOrder) {
        const autoReconciled =
          params.collectionMethod === 'UPI_QR' &&
          (resolvedTxRef.startsWith('pay_') || resolvedTxRef.startsWith('DEMO-QR-'));
        await tx.execute({
          sql: `UPDATE payments SET status = 'success', transaction_ref = ?, reconciled = ?, cod_collection_method = ?, collected_by_driver_id = ?, collected_by_driver_name = ?, updated_at = ? WHERE order_id = ?`,
          args: [
            resolvedTxRef,
            autoReconciled ? 1 : 0,
            params.collectionMethod || null,
            params.driver.driverId,
            params.driver.name,
            now,
            params.orderId,
          ],
        });
      }

      await this.insertAuditTx(
        tx,
        params.driver.driverId,
        params.driver.email || params.driver.phone || params.driver.driverId,
        'delivery_driver',
        isCodOrder ? 'COD_PAYMENT_COLLECTED' : 'ORDER_DELIVERED',
        'orders',
        params.orderId,
        deliveryNote,
        now
      );
      await this.bumpTxVersion(tx, 'orders_version', now);
      if (updatedProducts.length > 0) await this.bumpTxVersion(tx, 'catalog_version', now);
      const payRes = await tx.execute({ sql: `SELECT * FROM payments WHERE order_id = ? LIMIT 1`, args: [params.orderId] });
      await tx.commit();

      return {
        ok: true,
        statusCode: 200,
        order: nextOrder,
        driverOrder: projectOrderForDriver(nextOrder),
        payment: payRes.rows.length > 0 ? rowToPayment(payRes.rows[0]) : undefined,
        updatedProducts,
      };
    } catch (err) {
      await tx.rollback().catch(() => {});
      if (err instanceof InsufficientStockError) {
        return { ok: false, statusCode: 409, error: err.message };
      }
      throw err;
    }
  }
}
