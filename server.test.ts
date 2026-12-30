import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreApp, type FirebaseAuthIdentity } from './server.ts';
import { TEST_PRODUCTS } from './src/test/fixtures.ts';
import { generateDeliverySchedulePlan } from './src/utils/calendar.ts';
import { hashDriverPin } from './src/utils/deliveryAuth.ts';

async function startTestServer() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dk-kirana-test-'));
  const stateFilePath = path.join(tempDir, 'store-state.json');

  const verifyFirebaseToken = async (idToken: string): Promise<FirebaseAuthIdentity | null> => {
    if (idToken === 'owner-token') {
      return {
        uid: 'uid-owner-test',
        email: 'abhinavgaikwad063@gmail.com',
        emailVerified: true,
        displayName: 'Store Owner',
      };
    }
    if (idToken === 'co-owner-token') {
      return {
        uid: 'uid-co-owner-test',
        email: 'avdhutkarande007@gmail.com',
        emailVerified: true,
        displayName: 'Avdhut Karande',
      };
    }
    if (idToken === 'customer-token') {
      return {
        uid: 'uid-cust-test',
        email: 'shopper@example.com',
        emailVerified: true,
        displayName: 'Kolhapur Shopper',
      };
    }
    if (idToken === 'other-customer-token') {
      return {
        uid: 'uid-other-cust-test',
        email: 'other@example.com',
        emailVerified: true,
        displayName: 'Other Shopper',
      };
    }
    return null;
  };

  const { app, service, dbClient } = createStoreApp({
    stateFilePath,
    verifyFirebaseToken,
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    try {
      dbClient.close();
    } catch {
      // Ignore already closed client
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Windows SQLite WAL handle cleanup fallback
    }
  };

  const seedTestFixtures = async () => {
    await fetch(`${baseUrl}/api/admin/products/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ products: TEST_PRODUCTS }),
    });
    const drvPinHash = await hashDriverPin('9822011223', '1234');
    await fetch(`${baseUrl}/api/admin/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({
        id: 'staff-drv-1',
        name: 'Test Driver One',
        email: 'driver1@test.local',
        phone: '9822011223',
        role: 'delivery_driver',
        active: true,
        pinHash: drvPinHash,
      }),
    });
  };

  return { baseUrl, service, seedTestFixtures, close };
}

test('Server enforces Google-only auth, removed OTP/wallet, hidden cost prices, atomic COD stock, cancel-until-Packed, bank refunds & driver flows', async () => {
  const { baseUrl, seedTestFixtures, close } = await startTestServer();
  try {
    // 1. Health, removed legacy endpoints & JSON 404 for unknown /api/* route
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { paymentMode: string };
    assert.equal(healthJson.paymentMode, 'manual_upi');
    const notFoundRes = await fetch(`${baseUrl}/api/non-existent-endpoint`);
    assert.equal(notFoundRes.status, 404);
    assert.ok((notFoundRes.headers.get('content-type') || '').includes('application/json'));

    const removedOtpRes = await fetch(`${baseUrl}/api/auth/phone/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9823456789' }),
    });
    assert.equal(removedOtpRes.status, 404);
    const removedVerifyOtpRes = await fetch(`${baseUrl}/api/auth/phone/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9823456789', code: '123456' }),
    });
    assert.equal(removedVerifyOtpRes.status, 404);
    const removedSseRes = await fetch(`${baseUrl}/api/events`);
    assert.equal(removedSseRes.status, 404);

    // Fresh DB must have zero mock products/orders/customers/coupons/zones and ONLY the 2 real owners
    const emptyCatalogRes = await fetch(`${baseUrl}/api/catalog`);
    assert.equal(emptyCatalogRes.status, 200);
    const emptyCatalog = (await emptyCatalogRes.json()) as {
      products: unknown[];
      categories: unknown[];
      banners: unknown[];
      coupons: unknown[];
      deliveryZones: unknown[];
    };
    assert.equal(emptyCatalog.products.length, 0);
    assert.equal(emptyCatalog.coupons.length, 0);
    assert.equal(emptyCatalog.deliveryZones.length, 0);
    assert.equal(emptyCatalog.categories.length, 12);
    assert.equal(emptyCatalog.banners.length, 2);

    const emptyAdminRes = await fetch(`${baseUrl}/api/admin/snapshot`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(emptyAdminRes.status, 200);
    const emptyAdmin = (await emptyAdminRes.json()) as {
      orders: unknown[];
      customers: unknown[];
      payments: unknown[];
      movements: unknown[];
      auditLogs: unknown[];
      staff: Array<{ email: string; role: string }>;
    };
    assert.equal(emptyAdmin.orders.length, 0);
    assert.equal(emptyAdmin.customers.length, 0);
    assert.equal(emptyAdmin.payments.length, 0);
    assert.equal(emptyAdmin.movements.length, 0);
    assert.equal(emptyAdmin.auditLogs.length, 0);
    assert.equal(emptyAdmin.staff.length, 2);
    assert.deepEqual(
      emptyAdmin.staff.map((s) => s.email).sort(),
      ['abhinavgaikwad063@gmail.com', 'avdhutkarande007@gmail.com']
    );

    // Now populate test-only products & driver fixture for end-to-end flow checks
    await seedTestFixtures();

    // Public catalog & products strip purchasePrice
    const catalogRes = await fetch(`${baseUrl}/api/catalog`);
    assert.equal(catalogRes.status, 200);
    const catalogJson = (await catalogRes.json()) as {
      products: Array<{ id: string; purchasePrice?: number }>;
    };
    assert.ok(catalogJson.products.length > 0);
    assert.equal('purchasePrice' in catalogJson.products[0], false);

    // 2. Unauthenticated & non-staff admin requests rejected
    const unauthAdmin = await fetch(`${baseUrl}/api/admin/snapshot`);
    assert.equal(unauthAdmin.status, 401);
    const shopperAdmin = await fetch(`${baseUrl}/api/admin/snapshot`, {
      headers: { Authorization: 'Bearer customer-token' },
    });
    assert.equal(shopperAdmin.status, 403);

    const ownerAdmin = await fetch(`${baseUrl}/api/admin/snapshot`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(ownerAdmin.status, 200);
    const adminSnap = (await ownerAdmin.json()) as {
      role: string;
      orders: unknown[];
      staff: unknown[];
    };
    assert.equal(adminSnap.role, 'owner');
    assert.ok(Array.isArray(adminSnap.orders));
    assert.ok(adminSnap.staff.length > 0);

    // 3. Reject unauthenticated create-order & order placement (Google Sign-In required)
    const atta = TEST_PRODUCTS.find((p) => p.id === 'prod-atta-5kg')!;
    const cartItems = [
      {
        productId: atta.id,
        variantId: atta.variants[0].id,
        variantLabel: atta.variants[0].label,
        quantity: 2,
      },
    ];

    const unauthIntent = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cartItems, pincode: '416012', idempotencyKey: 'no-auth-intent', method: 'UPI_QR' }),
    });
    assert.equal(unauthIntent.status, 401);

    const unauthOrder = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: 'Unauth Shopper',
        customerPhone: '9823456789',
        deliveryAddress: {
          fullName: 'Unauth Shopper',
          phone: '9823456789',
          houseFlat: '14, Laxmi Niwas',
          street: 'Mahadwar Road',
          area: 'Shivaji Peth',
          city: 'Kolhapur',
          pincode: '416012',
        },
        cartItems,
        paymentMethod: 'COD',
        idempotencyKey: 'no-auth-order',
      }),
    });
    assert.equal(unauthOrder.status, 401);

    // 4. Radius-only delivery: allow any valid 6-digit PIN when no pin is sent, reject out-of-radius coords,
    // and ignore tampered ₹1 amount / spoofed upiId on create-order
    const anyPinNoCoordsVal = await fetch(`${baseUrl}/api/orders/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cartItems, pincode: '400001' }),
    });
    assert.equal(anyPinNoCoordsVal.status, 200);

    const outOfRadiusVal = await fetch(`${baseUrl}/api/orders/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cartItems, pincode: '400001', lat: 18.5204, lng: 73.8567 }),
    });
    assert.equal(outOfRadiusVal.status, 400);

    const payIntentRes = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer customer-token',
      },
      body: JSON.stringify({
        cartItems,
        pincode: '416012',
        amount: 1, // Attacker tries to pay ₹1 instead of real cart total
        upiId: 'attacker@upi', // Attacker tries to hijack store UPI ID
        payeeName: 'Scammer',
        idempotencyKey: 'idem-tamper-check-1',
        method: 'UPI_QR',
      }),
    });
    assert.equal(payIntentRes.status, 200);
    const payIntent = (await payIntentRes.json()) as {
      gatewayOrderId: string;
      amountInr: number;
      upiId?: string;
      demoSettlementToken?: unknown;
      isDemoMode?: boolean;
    };
    assert.ok(payIntent.amountInr > 100);
    assert.notEqual(payIntent.upiId, 'attacker@upi');
    assert.equal(payIntent.isDemoMode, false);
    assert.equal('demoSettlementToken' in payIntent, false);

    // Simulated /api/payments/verify must be blocked when live Razorpay keys are unset
    const blockedDemoVerify = await fetch(`${baseUrl}/api/payments/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gatewayOrderId: payIntent.gatewayOrderId,
        paymentId: 'pay_fake_1',
        signature: 'sig_fake_1',
        simulateFailure: true,
      }),
    });
    assert.equal(blockedDemoVerify.status, 400);

    // Cross-user status & UTR submission blocked (403)
    const otherStatusRes = await fetch(`${baseUrl}/api/payments/status/${payIntent.gatewayOrderId}`, {
      headers: { Authorization: 'Bearer other-customer-token' },
    });
    assert.equal(otherStatusRes.status, 403);
    const otherUtrRes = await fetch(`${baseUrl}/api/payments/submit-utr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer other-customer-token',
      },
      body: JSON.stringify({
        gatewayOrderId: payIntent.gatewayOrderId,
        utrNumber: '412345678901',
      }),
    });
    assert.equal(otherUtrRes.status, 403);

    // 5. Reject placing UPI order with unverified / blank UTR intent
    const blankUtrOrder = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer customer-token',
      },
      body: JSON.stringify({
        customerName: 'Meera Patil',
        customerPhone: '9823456789',
        deliveryAddress: {
          fullName: 'Meera Patil',
          phone: '9823456789',
          houseFlat: '14, Laxmi Niwas',
          street: 'Mahadwar Road',
          area: 'Shivaji Peth',
          city: 'Kolhapur',
          pincode: '416012',
        },
        cartItems,
        paymentMethod: 'UPI_QR',
        gatewayOrderId: payIntent.gatewayOrderId,
        idempotencyKey: 'idem-order-1',
      }),
    });
    assert.equal(blankUtrOrder.status, 402);

    // 6. Owner submits 12-digit UTR -> order enters 'pending' paymentStatus (stock deducted only on verify)
    const submitUtrRes = await fetch(`${baseUrl}/api/payments/submit-utr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer customer-token',
      },
      body: JSON.stringify({
        gatewayOrderId: payIntent.gatewayOrderId,
        utrNumber: '412345678901',
      }),
    });
    assert.equal(submitUtrRes.status, 200);

    // Duplicate UTR across a fresh intent rejected (409)
    const intent2Res = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer other-customer-token',
      },
      body: JSON.stringify({ cartItems, pincode: '416012', idempotencyKey: 'idem-2', method: 'UPI_QR' }),
    });
    const intent2 = (await intent2Res.json()) as { gatewayOrderId: string };
    const dupUtrRes = await fetch(`${baseUrl}/api/payments/submit-utr`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer other-customer-token',
      },
      body: JSON.stringify({
        gatewayOrderId: intent2.gatewayOrderId,
        utrNumber: '412345678901',
      }),
    });
    assert.equal(dupUtrRes.status, 409);

    const createOrderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer customer-token',
      },
      body: JSON.stringify({
        customerName: 'Meera Patil',
        customerPhone: '9823456789',
        deliveryAddress: {
          fullName: 'Meera Patil',
          phone: '9823456789',
          houseFlat: '14, Laxmi Niwas',
          street: 'Mahadwar Road',
          area: 'Shivaji Peth',
          city: 'Kolhapur',
          pincode: '416012',
        },
        cartItems,
        paymentMethod: 'UPI_QR',
        gatewayOrderId: payIntent.gatewayOrderId,
        idempotencyKey: 'idem-order-1',
      }),
    });
    assert.equal(createOrderRes.status, 201);
    const createdOrderData = (await createOrderRes.json()) as {
      order: { id: string; paymentStatus: string; grandTotal: number; inventoryDeducted: boolean };
      updatedProducts: Array<{ id: string; stockQty: number }>;
    };
    assert.equal(createdOrderData.order.paymentStatus, 'pending');
    assert.equal(createdOrderData.order.inventoryDeducted, false);
    assert.equal('walletUsed' in createdOrderData.order, false);
    assert.equal(createdOrderData.updatedProducts.length, 0);

    // 7. Store owner verifies UTR -> status moves to 'paid' and inventory is deducted atomically
    const verifyPayRes = await fetch(`${baseUrl}/api/orders/${createdOrderData.order.id}/verify-payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-token',
      },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(verifyPayRes.status, 200);
    const verifyPayData = (await verifyPayRes.json()) as {
      order: { paymentStatus: string; inventoryDeducted: boolean };
      updatedProducts: Array<{ id: string; stockQty: number }>;
    };
    assert.equal(verifyPayData.order.paymentStatus, 'paid');
    assert.equal(verifyPayData.order.inventoryDeducted, true);
    const stockAfterApprove = verifyPayData.updatedProducts.find((p) => p.id === atta.id)!.stockQty;
    assert.equal(stockAfterApprove, atta.stockQty - 2);

    // 8. Partial bank refund (no wallet credit!)
    const refundRes = await fetch(`${baseUrl}/api/payments/refund`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner-token',
      },
      body: JSON.stringify({
        orderId: createdOrderData.order.id,
        amount: 25,
        reason: 'Atta bag weight adjustment',
      }),
    });
    assert.equal(refundRes.status, 200);
    const refundData = (await refundRes.json()) as {
      order: { refundedAmount: number };
    };
    assert.equal(refundData.order.refundedAmount, 25);

    // 9. Customer cancels paid UPI order during Processing -> stock restored + refund_pending bank refund created!
    const processingRes = await fetch(`${baseUrl}/api/orders/${createdOrderData.order.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ nextStatus: 'Processing' }),
    });
    assert.equal(processingRes.status, 200);

    const custCancelRes = await fetch(`${baseUrl}/api/orders/${createdOrderData.order.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({ reason: 'Changed my mind before packing' }),
    });
    assert.equal(custCancelRes.status, 200);
    const custCancelData = (await custCancelRes.json()) as {
      order: { status: string; paymentStatus: string; inventoryDeducted: boolean };
      refund?: { status: string; amount: number };
      updatedProducts: Array<{ id: string; stockQty: number }>;
    };
    assert.equal(custCancelData.order.status, 'Cancelled');
    assert.equal(custCancelData.order.paymentStatus, 'refund_pending');
    assert.equal(custCancelData.order.inventoryDeducted, false);
    assert.equal(custCancelData.refund?.status, 'pending');
    assert.equal(custCancelData.refund?.amount, createdOrderData.order.grandTotal - 25);
    assert.equal(custCancelData.updatedProducts.find((p) => p.id === atta.id)!.stockQty, atta.stockQty);

    // Owner settles pending bank refund cleanly (no double refund!)
    const settleRefundRes = await fetch(`${baseUrl}/api/payments/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({
        orderId: createdOrderData.order.id,
        amount: createdOrderData.order.grandTotal - 25,
        reason: 'Bank transfer sent via IMPS',
      }),
    });
    assert.equal(settleRefundRes.status, 200);
    const settleBody = (await settleRefundRes.json()) as {
      order: { paymentStatus: string; refundedAmount: number };
    };
    assert.equal(settleBody.order.paymentStatus, 'refunded');
    assert.equal(settleBody.order.refundedAmount, createdOrderData.order.grandTotal);

    // 10. Place COD order -> stock NOT deducted yet, unpaid COD refund rejected, cancel blocked once Packed
    const codRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer customer-token',
      },
      body: JSON.stringify({
        customerName: 'Meera Patil',
        customerPhone: '9823456789',
        deliveryAddress: {
          fullName: 'Meera Patil',
          phone: '9823456789',
          houseFlat: '14, Laxmi Niwas',
          street: 'Mahadwar Road',
          area: 'Shivaji Peth',
          city: 'Kolhapur',
          pincode: '416012',
        },
        cartItems: [
          {
            productId: atta.id,
            variantId: atta.variants[0].id,
            variantLabel: atta.variants[0].label,
            quantity: 1,
          },
        ],
        paymentMethod: 'COD',
        idempotencyKey: 'idem-cod-no-wallet-1',
      }),
    });
    assert.equal(codRes.status, 201);
    const codPayload = (await codRes.json()) as {
      order: { id: string; inventoryDeducted: boolean; grandTotal: number };
    };
    assert.equal(codPayload.order.inventoryDeducted, false);
    assert.equal('walletUsed' in codPayload.order, false);

    // Cannot refund unpaid COD order
    const codRefundRes = await fetch(`${baseUrl}/api/payments/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ orderId: codPayload.order.id, amount: 10, reason: 'Invalid COD refund' }),
    });
    assert.ok(codRefundRes.status === 400 || codRefundRes.status === 409);

    // Pack COD order -> stock is deducted & customer cancel is now BLOCKED (409)
    const packRes = await fetch(`${baseUrl}/api/orders/${codPayload.order.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ nextStatus: 'Packed' }),
    });
    assert.equal(packRes.status, 200);
    const blockedCancelRes = await fetch(`${baseUrl}/api/orders/${codPayload.order.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({ reason: 'Too late cancel' }),
    });
    assert.equal(blockedCancelRes.status, 409);

    // Advance order to Ready for Delivery, then test Rider PIN login, Claim, Unclaim, Claim, Start, Fail, Claim, Start, Cash Complete
    const readyRes = await fetch(`${baseUrl}/api/orders/${codPayload.order.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ nextStatus: 'Ready for Delivery' }),
    });
    assert.equal(readyRes.status, 200);

    const drvLoginRes = await fetch(`${baseUrl}/api/delivery/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9822011223', pin: '1234' }),
    });
    assert.equal(drvLoginRes.status, 200);
    const drvLogin = (await drvLoginRes.json()) as { token: string };

    const claim1 = await fetch(`${baseUrl}/api/delivery/orders/${codPayload.order.id}/claim`, {
      method: 'POST',
      headers: { 'x-driver-token': drvLogin.token },
    });
    assert.equal(claim1.status, 200);

    const unclaim = await fetch(`${baseUrl}/api/delivery/orders/${codPayload.order.id}/unclaim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-driver-token': drvLogin.token },
      body: JSON.stringify({ reason: 'Bike tyre puncture' }),
    });
    assert.equal(unclaim.status, 200);

    const claim2 = await fetch(`${baseUrl}/api/delivery/orders/${codPayload.order.id}/claim`, {
      method: 'POST',
      headers: { 'x-driver-token': drvLogin.token },
    });
    assert.equal(claim2.status, 200);

    const failAttempt = await fetch(`${baseUrl}/api/delivery/orders/${codPayload.order.id}/fail`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-driver-token': drvLogin.token },
      body: JSON.stringify({ reason: 'Gate locked on first ring' }),
    });
    assert.equal(failAttempt.status, 200);
    const failedOrder = (await failAttempt.json()) as { order: { status: string; failureReason: string } };
    assert.equal(failedOrder.order.status, 'Ready for Delivery');
    assert.equal(failedOrder.order.failureReason, 'Gate locked on first ring');

    // Re-start assigned failed order & complete cash COD
    const startRetry = await fetch(`${baseUrl}/api/delivery/orders/${codPayload.order.id}/start`, {
      method: 'POST',
      headers: { 'x-driver-token': drvLogin.token },
    });
    assert.equal(startRetry.status, 200);
    const completeCod = await fetch(`${baseUrl}/api/delivery/orders/${codPayload.order.id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-driver-token': drvLogin.token },
      body: JSON.stringify({ collectionMethod: 'CASH' }),
    });
    assert.equal(completeCod.status, 200);
  } finally {
    await close();
  }
});

test('Server handles Google-verified scheduled Cash on Delivery checkout and malformed API JSON cleanly', async () => {
  const { baseUrl, service, seedTestFixtures, close } = await startTestServer();
  try {
    await seedTestFixtures();
    const prod = TEST_PRODUCTS.find((p) => p.id === 'prod-atta-5kg') || TEST_PRODUCTS[0];
    const variant = prod.variants[0];
    const unitPrice = variant?.sellingPrice ?? prod.sellingPrice ?? 100;
    const initialStock = variant?.stockQty ?? prod.stockQty;
    const validQty = Math.max(1, Math.ceil(120 / Math.max(1, unitPrice)));
    const cartItems = [
      {
        productId: prod.id,
        ...(variant ? { variantId: variant.id, variantLabel: variant.label } : {}),
        quantity: validQty,
      },
    ];

    // Choose an open scheduled slot using the shared Kolhapur schedule generator
    const schedule = generateDeliverySchedulePlan();
    const targetDay =
      schedule.days.find((d) => !d.isToday && d.slots.length > 0) ||
      schedule.days.find((d) => d.slots.length > 0);
    assert.ok(targetDay, 'Expected an open delivery day');
    const targetSlot = targetDay.slots[0];

    const validateRes = await fetch(`${baseUrl}/api/orders/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cartItems,
        pincode: '416012',
        deliveryDayIso: targetDay.iso,
        deliverySlotId: targetSlot.id,
      }),
    });
    assert.equal(validateRes.status, 200);
    const validateBody = (await validateRes.json()) as {
      valid: boolean;
      payableTotal: number;
      deliverySlotLabel: string;
    };
    assert.equal(validateBody.valid, true);
    assert.ok(validateBody.payableTotal > 0);
    assert.ok(validateBody.deliverySlotLabel.includes(targetSlot.label));

    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        customerName: 'Guest Kolhapur',
        customerPhone: '9876543210',
        deliveryAddress: {
          label: 'Home',
          fullName: 'Guest Kolhapur',
          phone: '9876543210',
          houseFlat: 'Flat 302',
          street: 'Laxmipuri Lane 2',
          area: 'Rajarampuri',
          city: 'Kolhapur',
          pincode: '416012',
          instructions: `[Delivery Slot: ${validateBody.deliverySlotLabel}]`,
        },
        cartItems,
        paymentMethod: 'COD',
        deliveryDayIso: targetDay.iso,
        deliverySlotId: targetSlot.id,
        deliverySlotLabel: validateBody.deliverySlotLabel,
        idempotencyKey: 'guest-cod-slot-1',
      }),
    });
    assert.equal(orderRes.status, 201);
    const orderData = (await orderRes.json()) as {
      order: { id: string; paymentMethod: string; paymentStatus: string; deliverySlot?: string; inventoryDeducted: boolean };
    };
    assert.equal(orderData.order.paymentMethod, 'COD');
    assert.equal(orderData.order.paymentStatus, 'cod_pending');
    assert.equal(orderData.order.deliverySlot, validateBody.deliverySlotLabel);
    assert.equal(orderData.order.inventoryDeducted, false);

    // Owner accepts the scheduled COD order -> inventory is atomically deducted
    const acceptRes = await fetch(`${baseUrl}/api/orders/${orderData.order.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ nextStatus: 'Order Accepted' }),
    });
    assert.equal(acceptRes.status, 200);
    const updatedProduct = (await service.getPublicCatalogPayload()).products.find((p) => p.id === prod.id);
    const updatedStock = variant
      ? updatedProduct?.variants.find((v) => v.id === variant.id)?.stockQty
      : updatedProduct?.stockQty;
    assert.equal(updatedStock, initialStock - validQty);

    // Malformed JSON request to /api/* must return JSON 400 rather than HTML or empty response
    const badJsonRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: '{"broken":',
    });
    assert.equal(badJsonRes.status, 400);
    assert.ok((badJsonRes.headers.get('content-type') || '').includes('application/json'));
    const badJsonBody = (await badJsonRes.json()) as { error?: string };
    assert.equal(badJsonBody.error, 'Invalid JSON request payload.');
  } finally {
    await close();
  }
});

test('Turso pagination, search, overview metrics, customer persistence, staff-role & R2 media upload work end-to-end', async () => {
  const { baseUrl, seedTestFixtures, close } = await startTestServer();
  try {
    await seedTestFixtures();
    // 1. Sync-version polling endpoint must set Cache-Control: no-store
    const verRes = await fetch(`${baseUrl}/api/sync-version`);
    assert.equal(verRes.status, 200);
    assert.equal(verRes.headers.get('cache-control'), 'no-store');
    const verBody = (await verRes.json()) as { catalogVersion: string; ordersVersion: string };
    assert.ok(verBody.catalogVersion);
    assert.ok(verBody.ordersVersion);

    // 2. Paginated /api/products search, sort & filter
    const page1Res = await fetch(`${baseUrl}/api/products?page=1&limit=5&sort=price_asc`);
    assert.equal(page1Res.status, 200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ id: string; sellingPrice: number }>;
      total: number;
      totalPages: number;
      brands: string[];
    };
    assert.equal(page1.items.length, 5);
    assert.ok(page1.total >= 5);
    assert.ok(page1.totalPages >= 1);
    assert.ok(page1.items[0].sellingPrice <= page1.items[4].sellingPrice);

    const searchRes = await fetch(`${baseUrl}/api/products?search=kanda&limit=10`);
    assert.equal(searchRes.status, 200);
    const searchData = (await searchRes.json()) as { items: Array<{ name: string }> };
    assert.ok(searchData.items.length > 0);

    // 3. Staff role resolution endpoint (no Firestore required)
    const custRoleRes = await fetch(`${baseUrl}/api/auth/staff-role`, {
      headers: { Authorization: 'Bearer customer-token' },
    });
    assert.equal(custRoleRes.status, 200);
    const custRoleBody = (await custRoleRes.json()) as { staffMember: unknown };
    assert.equal(custRoleBody.staffMember, null);

    const ownerRoleRes = await fetch(`${baseUrl}/api/auth/staff-role`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    assert.equal(ownerRoleRes.status, 200);
    const ownerRoleBody = (await ownerRoleRes.json()) as { staffMember: { role: string } | null };
    assert.equal(ownerRoleBody.staffMember?.role, 'owner');

    const coOwnerRoleRes = await fetch(`${baseUrl}/api/auth/staff-role`, {
      headers: { Authorization: 'Bearer co-owner-token' },
    });
    assert.equal(coOwnerRoleRes.status, 200);
    const coOwnerRoleBody = (await coOwnerRoleRes.json()) as {
      staffMember: { role: string; email: string } | null;
    };
    assert.equal(coOwnerRoleBody.staffMember?.role, 'owner');
    assert.equal(coOwnerRoleBody.staffMember?.email, 'avdhutkarande007@gmail.com');

    const coOwnerSnapRes = await fetch(`${baseUrl}/api/admin/snapshot`, {
      headers: { Authorization: 'Bearer co-owner-token' },
    });
    assert.equal(coOwnerSnapRes.status, 200);
    const coOwnerSnap = (await coOwnerSnapRes.json()) as {
      staff: Array<{ email: string; role: string }>;
    };
    assert.ok(
      coOwnerSnap.staff.some(
        (s) => s.email === 'avdhutkarande007@gmail.com' && s.role === 'owner'
      )
    );

    // 4. Customer cart, preferences & addresses persist cleanly across requests in Turso
    const putCartRes = await fetch(`${baseUrl}/api/customer/cart`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        items: [{ productId: TEST_PRODUCTS[0].id, variantId: 'v-default', quantity: 2 }],
        couponCode: 'DHAN10',
      }),
    });
    assert.equal(putCartRes.status, 200);

    const getCartRes = await fetch(`${baseUrl}/api/customer/cart`, {
      headers: { Authorization: 'Bearer customer-token' },
    });
    const getCartBody = (await getCartRes.json()) as {
      items: Array<{ productId: string; quantity: number }>;
      couponCode: string;
    };
    assert.equal(getCartBody.items[0]?.productId, TEST_PRODUCTS[0].id);
    assert.equal(getCartBody.items[0]?.quantity, 2);
    assert.equal(getCartBody.couponCode, 'DHAN10');

    const putPrefRes = await fetch(`${baseUrl}/api/customer/preferences`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({ wishlistIds: [TEST_PRODUCTS[0].id], vegOnlyPreference: true }),
    });
    assert.equal(putPrefRes.status, 200);
    const getPrefRes = await fetch(`${baseUrl}/api/customer/preferences`, {
      headers: { Authorization: 'Bearer customer-token' },
    });
    const getPrefBody = (await getPrefRes.json()) as {
      preferences: { wishlistIds: string[]; vegOnlyPreference: boolean };
    };
    assert.deepEqual(getPrefBody.preferences.wishlistIds, [TEST_PRODUCTS[0].id]);
    assert.equal(getPrefBody.preferences.vegOnlyPreference, true);

    const addAddrRes = await fetch(`${baseUrl}/api/customer/addresses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        label: 'Home',
        fullName: 'Kolhapur Shopper',
        phone: '9822001122',
        houseFlat: '101',
        street: 'Rajarampuri 3rd Lane',
        area: 'Rajarampuri',
        city: 'Kolhapur',
        pincode: '416012',
        isDefault: true,
      }),
    });
    assert.equal(addAddrRes.status, 200);
    const addedAddr = (await addAddrRes.json()) as { address: { id: string } };
    const listAddrRes = await fetch(`${baseUrl}/api/customer/addresses`, {
      headers: { Authorization: 'Bearer customer-token' },
    });
    const listAddrBody = (await listAddrRes.json()) as { addresses: Array<{ id: string }> };
    assert.ok(listAddrBody.addresses.some((a) => a.id === addedAddr.address.id));

    // 5. R2 Media Upload RBAC, MIME validation, & round-trip retrieval
    const sampleWebp = new Uint8Array([82, 73, 70, 70, 24, 0, 0, 0, 87, 69, 66, 80]);
    const nonStaffForm = new FormData();
    nonStaffForm.append('file', new Blob([sampleWebp], { type: 'image/webp' }), 'test.webp');
    const unauthUpload = await fetch(`${baseUrl}/api/admin/media/upload`, {
      method: 'POST',
      headers: { Authorization: 'Bearer customer-token' },
      body: nonStaffForm,
    });
    assert.equal(unauthUpload.status, 403);

    const badMimeForm = new FormData();
    badMimeForm.append('file', new Blob(['not an image'], { type: 'text/plain' }), 'bad.txt');
    const badMimeUpload = await fetch(`${baseUrl}/api/admin/media/upload`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token' },
      body: badMimeForm,
    });
    assert.equal(badMimeUpload.status, 400);

    const okForm = new FormData();
    okForm.append('file', new Blob([sampleWebp], { type: 'image/webp' }), 'photo.webp');
    const okUploadRes = await fetch(`${baseUrl}/api/admin/media/upload?folder=products`, {
      method: 'POST',
      headers: { Authorization: 'Bearer owner-token' },
      body: okForm,
    });
    assert.equal(okUploadRes.status, 201);
    const uploadBody = (await okUploadRes.json()) as { ok: boolean; key: string; url: string };
    assert.equal(uploadBody.ok, true);
    assert.ok(uploadBody.key.startsWith('products/'));

    const mediaReadRes = await fetch(`${baseUrl}/api/media/${uploadBody.key}`);
    assert.equal(mediaReadRes.status, 200);
    assert.equal(mediaReadRes.headers.get('content-type'), 'image/webp');
    const readBytes = new Uint8Array(await mediaReadRes.arrayBuffer());
    assert.equal(readBytes.length, sampleWebp.length);

    // 6. Create an order & verify paginated Admin endpoints + SQL overview-metrics
    const prod = TEST_PRODUCTS[0];
    const orderCreateRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        customerName: 'Sneha Joshi',
        customerPhone: '9822001122',
        deliveryAddress: {
          label: 'Home',
          fullName: 'Sneha Joshi',
          phone: '9822001122',
          houseFlat: '101',
          street: 'Rajarampuri 3rd Lane',
          area: 'Rajarampuri',
          city: 'Kolhapur',
          pincode: '416012',
        },
        cartItems: [{ productId: prod.id, quantity: Math.max(1, Math.ceil(120 / Math.max(1, prod.sellingPrice))) }],
        paymentMethod: 'COD',
        idempotencyKey: 'turso-paginated-test-1',
      }),
    });
    assert.equal(orderCreateRes.status, 201);

    const [custPageRes, custOrdRes, ordPageRes, payPageRes, movPageRes, metricsRes] =
      await Promise.all([
        fetch(`${baseUrl}/api/admin/customers?search=Sneha&page=1&limit=10`, {
          headers: { Authorization: 'Bearer owner-token' },
        }),
        fetch(`${baseUrl}/api/admin/customers/9822001122/orders`, {
          headers: { Authorization: 'Bearer owner-token' },
        }),
        fetch(`${baseUrl}/api/admin/orders?search=Sneha&page=1&limit=10`, {
          headers: { Authorization: 'Bearer owner-token' },
        }),
        fetch(`${baseUrl}/api/admin/payments?page=1&limit=10`, {
          headers: { Authorization: 'Bearer owner-token' },
        }),
        fetch(`${baseUrl}/api/admin/movements?page=1&limit=10`, {
          headers: { Authorization: 'Bearer owner-token' },
        }),
        fetch(`${baseUrl}/api/admin/overview-metrics?range=7d`, {
          headers: { Authorization: 'Bearer owner-token' },
        }),
      ]);

    assert.equal(custPageRes.status, 200);
    const custPage = (await custPageRes.json()) as { items: Array<{ phone: string }>; total: number };
    assert.ok(custPage.total >= 1);
    assert.ok(custPage.items.some((c) => c.phone === '9822001122'));

    assert.equal(custOrdRes.status, 200);
    const custOrds = (await custOrdRes.json()) as { orders: Array<{ customerPhone: string }> };
    assert.ok(custOrds.orders.length >= 1);

    assert.equal(ordPageRes.status, 200);
    assert.equal(payPageRes.status, 200);
    assert.equal(movPageRes.status, 200);

    assert.equal(metricsRes.status, 200);
    const metricsBody = (await metricsRes.json()) as {
      kpis: { totalOrders: number; totalCustomers: number; revenue: number };
      inventoryHealth: { totalActiveSkus: number };
    };
    assert.ok(metricsBody.kpis.totalOrders >= 1);
    assert.ok(metricsBody.kpis.totalCustomers >= 1);
    assert.ok(metricsBody.kpis.revenue > 0);
    assert.ok(metricsBody.inventoryHealth.totalActiveSkus > 0);

    // 7. Cross-user address overwrite blocked & deleted seed staff stays deleted
    const victimAddrId = addedAddr.address.id;
    const hijackAddrRes = await fetch(`${baseUrl}/api/customer/addresses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer other-customer-token' },
      body: JSON.stringify({
        id: victimAddrId,
        label: 'Hijacked',
        fullName: 'Attacker',
        phone: '9999999999',
        houseFlat: '999',
        street: 'Bad Lane',
        area: 'Nowhere',
        city: 'Kolhapur',
        pincode: '416012',
      }),
    });
    assert.equal(hijackAddrRes.status, 200);
    const victimListAfter = await fetch(`${baseUrl}/api/customer/addresses`, {
      headers: { Authorization: 'Bearer customer-token' },
    });
    const victimListBody = (await victimListAfter.json()) as {
      addresses: Array<{ id: string; fullName: string }>;
    };
    const victimSaved = victimListBody.addresses.find((a) => a.id === victimAddrId);
    assert.equal(victimSaved?.fullName, 'Kolhapur Shopper');

    // /api/products?includeArchived=1 requires staff auth (401 unauth, 403 non-staff)
    const unauthArchivedRes = await fetch(`${baseUrl}/api/products?includeArchived=1&limit=5`);
    assert.equal(unauthArchivedRes.status, 401);
    const custArchivedRes = await fetch(`${baseUrl}/api/products?includeArchived=1&limit=5`, {
      headers: { Authorization: 'Bearer customer-token' },
    });
    assert.equal(custArchivedRes.status, 403);

    // Public /api/products returns only active products and strips purchasePrice
    const pubProductsRes = await fetch(`${baseUrl}/api/products?limit=5`);
    assert.equal(pubProductsRes.status, 200);
    const pubProductsBody = (await pubProductsRes.json()) as {
      items: Array<{ purchasePrice?: number; active: boolean }>;
    };
    assert.ok(pubProductsBody.items.every((p) => !('purchasePrice' in p) && p.active));
  } finally {
    await close();
  }
});

test('Enforces delivery radius pre-payment, rejects Null Island rider pins, syncs customer records, sanitizes coords & prevents duplicate PIN zones', async () => {
  const { baseUrl, seedTestFixtures, close } = await startTestServer();
  try {
    await seedTestFixtures();
    const prod = TEST_PRODUCTS[0];
    const cartItems = [
      { productId: prod.id, quantity: Math.max(1, Math.ceil(150 / Math.max(1, prod.sellingPrice))) },
    ];

    // 1. Owner saves settings with invalid storeLat/storeLng/radius -> sanitized cleanly & keeps real Kolhapur coords
    // Also set enforceDeliveryRadius=false to prove radius delivery is ALWAYS enforced regardless of legacy flag.
    const badSettingsRes = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({
        storeLat: 0,
        storeLng: 0,
        deliveryRadiusKm: -5,
        enforceDeliveryRadius: false,
      }),
    });
    assert.equal(badSettingsRes.status, 200);
    const badSettingsBody = (await badSettingsRes.json()) as {
      storeSettings: { storeLat: number; storeLng: number; deliveryRadiusKm: number; enforceDeliveryRadius: boolean };
    };
    assert.ok(badSettingsBody.storeSettings.storeLat > 16 && badSettingsBody.storeSettings.storeLat < 17);
    assert.ok(badSettingsBody.storeSettings.storeLng > 74 && badSettingsBody.storeSettings.storeLng < 75);
    assert.ok(badSettingsBody.storeSettings.deliveryRadiusKm >= 0.5);

    // 1b. Any valid 6-digit PIN (even unlisted 416008) inside the store radius is ACCEPTED!
    const unlistedPinValidate = await fetch(`${baseUrl}/api/orders/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        cartItems,
        pincode: '416008',
        lat: 16.6951,
        lng: 74.2165,
      }),
    });
    assert.equal(unlistedPinValidate.status, 200);
    const unlistedPinJson = (await unlistedPinValidate.json()) as { valid: boolean; isOutsideRadius?: boolean };
    assert.equal(unlistedPinJson.valid, true);
    assert.equal(unlistedPinJson.isOutsideRadius, false);

    // 2. /api/orders/validate and /api/payments/create-order block out-of-radius pins BEFORE payment (Pune coords!)
    const puneCoords = { lat: 18.5204, lng: 73.8567 };
    const farValidateRes = await fetch(`${baseUrl}/api/orders/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        cartItems,
        pincode: '416012',
        lat: puneCoords.lat,
        lng: puneCoords.lng,
      }),
    });
    assert.equal(farValidateRes.status, 400);
    const farValidateJson = (await farValidateRes.json()) as { valid: boolean; isOutsideRadius?: boolean };
    assert.equal(farValidateJson.valid, false);
    assert.equal(farValidateJson.isOutsideRadius, true);

    const farPayRes = await fetch(`${baseUrl}/api/payments/create-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        cartItems,
        pincode: '416012',
        method: 'UPI',
        orderDraft: {
          customerName: 'Far Shopper',
          customerPhone: '9822334455',
          deliveryAddress: {
            fullName: 'Far Shopper',
            phone: '9822334455',
            houseFlat: '12',
            street: 'MG Road',
            area: 'Shivaji Peth',
            city: 'Kolhapur',
            pincode: '416012',
            lat: puneCoords.lat,
            lng: puneCoords.lng,
          },
        },
      }),
    });
    assert.equal(farPayRes.status, 400);

    // 3. Adding duplicate PIN with a different id updates the existing row instead of duplicating
    const zone1Res = await fetch(`${baseUrl}/api/admin/zones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({
        id: 'custom-zone-dup-test',
        pincode: '416012',
        areaName: 'Shivaji Peth Updated',
        deliveryFee: 10,
        freeDeliveryThreshold: 250,
        minOrderValue: 99,
        estimatedMins: 180,
        active: true,
      }),
    });
    assert.equal(zone1Res.status, 200);
    const catAfterZone = await fetch(`${baseUrl}/api/catalog`);
    const catAfterZoneJson = (await catAfterZone.json()) as {
      deliveryZones: Array<{ pincode: string; areaName: string }>;
    };
    const matches416012 = catAfterZoneJson.deliveryZones.filter((z) => z.pincode === '416012');
    assert.equal(matches416012.length, 1);
    assert.equal(matches416012[0].areaName, 'Shivaji Peth Updated');

    // Invalid PIN rejected cleanly with 400
    const badZoneRes = await fetch(`${baseUrl}/api/admin/zones`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ pincode: '000123', areaName: 'Bad', active: true }),
    });
    assert.equal(badZoneRes.status, 400);

    // 4. Create nearby customer saved address + order, update order address with spoofed distanceKm, verify sanitization
    const saveAddrRes = await fetch(`${baseUrl}/api/customer/addresses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        label: 'Home',
        fullName: 'Riya Kulkarni',
        phone: '9822445566',
        houseFlat: 'Flat 202',
        street: 'Rankala Road',
        area: 'Shivaji Peth',
        city: 'Kolhapur',
        pincode: '416012',
        lat: 16.6951,
        lng: 74.2165,
        locationSource: 'map_pin',
      }),
    });
    assert.equal(saveAddrRes.status, 200);

    const nearbyOrderRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer customer-token' },
      body: JSON.stringify({
        customerName: 'Riya Kulkarni',
        customerPhone: '9822445566',
        deliveryAddress: {
          label: 'Home',
          fullName: 'Riya Kulkarni',
          phone: '9822445566',
          houseFlat: 'Flat 202',
          street: 'Rankala Road',
          area: 'Shivaji Peth',
          city: 'Kolhapur',
          pincode: '416012',
          lat: 16.6951,
          lng: 74.2165,
          distanceKm: 0.01,
          locationSource: 'gps',
        },
        cartItems,
        paymentMethod: 'COD',
        idempotencyKey: 'loc-test-nearby-1',
      }),
    });
    assert.equal(nearbyOrderRes.status, 201);
    const nearbyOrder = ((await nearbyOrderRes.json()) as { order: { id: string; deliveryAddress: { distanceKm?: number } } }).order;
    assert.ok(typeof nearbyOrder.deliveryAddress.distanceKm === 'number' && nearbyOrder.deliveryAddress.distanceKm > 0.1);

    // Admin address edit recomputes authoritative distanceKm (never trusts client 0.01)
    const editAddrRes = await fetch(`${baseUrl}/api/orders/${nearbyOrder.id}/address`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({
        address: {
          label: 'Home',
          fullName: 'Riya Kulkarni',
          phone: '9822445566',
          houseFlat: 'Flat 202',
          street: 'Rankala Road',
          area: 'Shivaji Peth',
          city: 'Kolhapur',
          pincode: '416012',
          lat: 16.696,
          lng: 74.22,
          distanceKm: 0.01,
        },
      }),
    });
    assert.equal(editAddrRes.status, 200);
    const editedOrder = ((await editAddrRes.json()) as { order: { deliveryAddress: { distanceKm?: number } } }).order;
    assert.ok(typeof editedOrder.deliveryAddress.distanceKm === 'number' && editedOrder.deliveryAddress.distanceKm > 0.5);

    // 5. Create rider, assign order, reject Null Island (null / "" / 0,0), accept real pin & sync customer record
    const { hashDriverPin } = await import('./src/utils/deliveryAuth.ts');
    const hashedPin = await hashDriverPin('9822990011', '1234');
    const driverStaffRes = await fetch(`${baseUrl}/api/admin/staff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({
        id: 'drv-loc-test',
        name: 'Kiran Rider',
        email: 'kiran.rider@dhanlaxmikirana.in',
        phone: '9822990011',
        role: 'delivery_driver',
        active: true,
        pinHash: hashedPin,
      }),
    });
    assert.equal(driverStaffRes.status, 200);

    const assignRes = await fetch(`${baseUrl}/api/orders/${nearbyOrder.id}/assign-driver`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-token' },
      body: JSON.stringify({ driverId: 'drv-loc-test' }),
    });
    assert.equal(assignRes.status, 200);

    const loginRes = await fetch(`${baseUrl}/api/delivery/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9822990011', pin: '1234' }),
    });
    assert.equal(loginRes.status, 200);
    const { token: driverToken } = (await loginRes.json()) as { token: string };

    // Blank / null / (0, 0) must be rejected with 400!
    for (const badPayload of [
      { lat: null, lng: null },
      { lat: '', lng: '' },
      { lat: 0, lng: 0 },
    ]) {
      const badPinRes = await fetch(`${baseUrl}/api/delivery/orders/${nearbyOrder.id}/location-pin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Driver-Token': driverToken },
        body: JSON.stringify(badPayload),
      });
      assert.equal(badPinRes.status, 400, `Expected 400 for payload ${JSON.stringify(badPayload)}`);
    }

    // Valid gate pin updates order + saved addresses + customers.addresses_json
    const goodPinRes = await fetch(`${baseUrl}/api/delivery/orders/${nearbyOrder.id}/location-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Driver-Token': driverToken },
      body: JSON.stringify({ lat: 16.6955, lng: 74.2172, saveToCustomerAddress: true }),
    });
    assert.equal(goodPinRes.status, 200);
    const goodPinBody = (await goodPinRes.json()) as {
      ok: boolean;
      savedAddressUpdated: boolean;
      order: { deliveryAddress: { locationSource?: string; lat?: number } };
    };
    assert.equal(goodPinBody.ok, true);
    assert.equal(goodPinBody.savedAddressUpdated, true);
    assert.equal(goodPinBody.order.deliveryAddress.locationSource, 'driver_verified');

    const custSearchRes = await fetch(`${baseUrl}/api/admin/customers?search=9822445566`, {
      headers: { Authorization: 'Bearer owner-token' },
    });
    const custSearchJson = (await custSearchRes.json()) as {
      items: Array<{ addresses: Array<{ locationSource?: string; lat?: number }> }>;
    };
    assert.equal(custSearchJson.items[0]?.addresses[0]?.locationSource, 'driver_verified');
    assert.equal(custSearchJson.items[0]?.addresses[0]?.lat, 16.6955);
  } finally {
    await close();
  }
});
