import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDriverClaimOrder,
  canDriverCompleteOrder,
  canDriverFailOrder,
  canDriverStartDelivery,
  canDriverUnclaimOrder,
  computeDriverShiftSummary,
  getDriverVisibleOrders,
  hashDriverPin,
  projectOrderForDriver,
  sha256HexFallback,
  verifyDriverPinCredentials,
} from './deliveryAuth';
import { SEED_ORDERS, SEED_STAFF } from '../data/seedCatalog';
import type { Order, StaffMember } from '../types/commerce';

test('hashDriverPin and verifyDriverPinCredentials verify active delivery drivers securely', async () => {
  // Client seed staff intentionally strips driver pinHash values; attach hashed PINs like the server does
  const staffWithHashes: StaffMember[] = await Promise.all(
    SEED_STAFF.map(async (s) => {
      if (s.id === 'staff-drv-1') return { ...s, pinHash: await hashDriverPin('9822011223', '1234') };
      if (s.id === 'staff-drv-2') {
        const legacyHash = sha256HexFallback(new TextEncoder().encode('dhanlaxmi-driver-v1:9823044556:5678'));
        return { ...s, pinHash: legacyHash };
      }
      return s;
    })
  );

  // Confirm PBKDF2 format with per-call random salt
  const drv1Hash = staffWithHashes.find((s) => s.id === 'staff-drv-1')!.pinHash!;
  assert.ok(drv1Hash.startsWith('pbkdf2-v1:'));
  const drv1HashSecond = await hashDriverPin('9822011223', '1234');
  assert.notEqual(drv1Hash, drv1HashSecond);

  // Confirm client SEED_STAFF never bundles raw driver pinHash values
  assert.equal(SEED_STAFF.find((s) => s.id === 'staff-drv-1')?.pinHash, undefined);
  assert.equal(SEED_STAFF.find((s) => s.id === 'staff-drv-2')?.pinHash, undefined);

  const okRes = await verifyDriverPinCredentials(staffWithHashes, '9822011223', '1234');
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.driver.id, 'staff-drv-1');
    assert.equal(okRes.driver.name, 'Kiran Patil');
  }

  // Supports +91 prefix normalization and legacy SHA-256 verification fallback
  const prefixRes = await verifyDriverPinCredentials(staffWithHashes, '+91 9823044556', '5678');
  assert.equal(prefixRes.ok, true);

  // Rejects wrong PIN
  const wrongPin = await verifyDriverPinCredentials(staffWithHashes, '9822011223', '9999');
  assert.equal(wrongPin.ok, false);

  // Rejects non-driver staff roles even if they somehow had a pinHash
  const fakeAdminStaff: StaffMember[] = [
    {
      ...SEED_STAFF[0],
      phone: '9999988888',
      pinHash: await hashDriverPin('9999988888', '1111'),
    },
  ];
  const nonDriver = await verifyDriverPinCredentials(fakeAdminStaff, '9999988888', '1111');
  assert.equal(nonDriver.ok, false);

  // Rejects suspended driver
  const suspendedStaff: StaffMember[] = staffWithHashes.map((s) =>
    s.id === 'staff-drv-1' ? { ...s, active: false } : s
  );
  const suspendedRes = await verifyDriverPinCredentials(suspendedStaff, '9822011223', '1234');
  assert.equal(suspendedRes.ok, false);
  if (!suspendedRes.ok) {
    assert.match(suspendedRes.error, /paused/i);
  }
});

test('getDriverVisibleOrders strictly isolates orders by assignment and pickup readiness', () => {
  const readyUnassigned: Order = {
    ...SEED_ORDERS[1],
    id: 'ord-ready-1',
    orderNumber: 'DK-2001',
    status: 'Ready for Delivery',
    assignedDriverId: undefined,
    assignedDriverName: undefined,
  };
  const assignedToOther: Order = {
    ...SEED_ORDERS[1],
    id: 'ord-other-drv',
    orderNumber: 'DK-2002',
    status: 'Out for Delivery',
    assignedDriverId: 'staff-drv-2',
    assignedDriverName: 'Sanket Jadhav',
  };
  const cancelledOrder: Order = {
    ...SEED_ORDERS[1],
    id: 'ord-cancelled-drv',
    orderNumber: 'DK-2003',
    status: 'Cancelled',
    assignedDriverId: 'staff-drv-1',
  };

  const ordersPool = [...SEED_ORDERS, readyUnassigned, assignedToOther, cancelledOrder];
  const visibleToKiran = getDriverVisibleOrders(ordersPool, 'staff-drv-1');
  const ids = visibleToKiran.map((o) => o.id);

  // Sees own Out for Delivery (ord-dk-1042), own Delivered (ord-dk-1040), and unassigned Ready for Delivery
  assert.ok(ids.includes('ord-dk-1042'));
  assert.ok(ids.includes('ord-dk-1040'));
  assert.ok(ids.includes('ord-ready-1'));

  // Never sees Order Placed (ord-dk-1041), Cancelled, or Sanket's assigned order
  assert.equal(ids.includes('ord-dk-1041'), false);
  assert.equal(ids.includes('ord-other-drv'), false);
  assert.equal(ids.includes('ord-cancelled-drv'), false);
});

test('projectOrderForDriver omits internal store accounting fields, copies deliverySlot, and flags COD due accurately', () => {
  const codOrder: Order = {
    ...SEED_ORDERS[1],
    status: 'Out for Delivery',
    deliverySlot: 'Tomorrow, 9 AM - 12 PM',
    assignedDriverId: 'staff-drv-1',
    assignedDriverName: 'Kiran Patil',
  };
  const codView = projectOrderForDriver(codOrder);
  assert.equal(codView.isCodCollectionDue, true);
  assert.equal(codView.amountToCollect, 470);
  assert.equal(codView.deliverySlot, 'Tomorrow, 9 AM - 12 PM');
  assert.equal(codView.bagItems.length, 2);
  assert.equal('mrpTotal' in codView, false);
  assert.equal('discountTotal' in codView, false);
  assert.equal('taxTotal' in codView, false);

  const prepaidOrder = SEED_ORDERS[0]; // UPI paid
  const prepaidView = projectOrderForDriver(prepaidOrder);
  assert.equal(prepaidView.isCodCollectionDue, false);
  assert.equal(prepaidView.amountToCollect, 0);
});

test('driver status transitions enforce claim, dispatch, and COD collection checks', () => {
  const readyOrder: Order = {
    ...SEED_ORDERS[1],
    status: 'Ready for Delivery',
    assignedDriverId: undefined,
  };
  assert.equal(canDriverClaimOrder(readyOrder, 'staff-drv-1'), true);
  assert.equal(canDriverStartDelivery(readyOrder, 'staff-drv-1'), false);

  const outCodOrder: Order = {
    ...SEED_ORDERS[1],
    status: 'Out for Delivery',
    assignedDriverId: 'staff-drv-1',
  };
  const codCompletion = canDriverCompleteOrder(outCodOrder, 'staff-drv-1');
  assert.equal(codCompletion.allowed, true);
  assert.equal(codCompletion.requiresCodCollection, true);

  const otherDriverCheck = canDriverCompleteOrder(outCodOrder, 'staff-drv-2');
  assert.equal(otherDriverCheck.allowed, false);
});

test('computeDriverShiftSummary separates today IST Cash vs UPI QR COD collections accurately', () => {
  const nowIso = new Date().toISOString();
  const yesterdayIso = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const cashDelivered = projectOrderForDriver({
    ...SEED_ORDERS[1],
    id: 'ord-cash-done',
    status: 'Delivered',
    paymentMethod: 'COD',
    paymentStatus: 'paid',
    codCollectionMethod: 'CASH',
    assignedDriverId: 'staff-drv-1',
    grandTotal: 470,
    collectedAt: nowIso,
    updatedAt: nowIso,
  });
  const qrDelivered = projectOrderForDriver({
    ...SEED_ORDERS[1],
    id: 'ord-qr-done',
    status: 'Delivered',
    paymentMethod: 'COD',
    paymentStatus: 'paid',
    codCollectionMethod: 'UPI_QR',
    assignedDriverId: 'staff-drv-1',
    grandTotal: 325.5,
    collectedAt: nowIso,
    updatedAt: nowIso,
  });
  const oldDelivered = projectOrderForDriver({
    ...SEED_ORDERS[1],
    id: 'ord-old-done',
    status: 'Delivered',
    paymentMethod: 'COD',
    paymentStatus: 'paid',
    codCollectionMethod: 'CASH',
    assignedDriverId: 'staff-drv-1',
    grandTotal: 999,
    collectedAt: yesterdayIso,
    updatedAt: yesterdayIso,
  });
  const activeUpi = projectOrderForDriver(SEED_ORDERS[0]); // assigned to staff-drv-1, Out for Delivery

  const summary = computeDriverShiftSummary(
    [cashDelivered, qrDelivered, oldDelivered, activeUpi],
    'staff-drv-1'
  );
  assert.equal(summary.activeAssignedCount, 1);
  assert.equal(summary.completedCount, 2);
  assert.equal(summary.cashCollectedAmount, 470);
  assert.equal(summary.upiQrCollectedAmount, 325.5);
  assert.equal(summary.totalCodCollected, 795.5);
});

test('sha256HexFallback produces deterministic legacy SHA-256 digest', () => {
  const pureJsDigest = sha256HexFallback(new TextEncoder().encode('dhanlaxmi-driver-v1:9822011223:1234'));
  assert.equal(pureJsDigest, '6d7b3146784fde8bdf4ef45962424331ebd94d99665cf6f6cb29db9b2e637576');
});

test('driver unclaim and failed-attempt checks guard order ownership cleanly', () => {
  const outOrder: Order = {
    ...SEED_ORDERS[1],
    status: 'Out for Delivery',
    assignedDriverId: 'staff-drv-1',
    failureReason: 'Gate locked',
  };
  assert.equal(canDriverUnclaimOrder(outOrder, 'staff-drv-1'), true);
  assert.equal(canDriverFailOrder(outOrder, 'staff-drv-1'), true);
  assert.equal(canDriverFailOrder(outOrder, 'staff-drv-2'), false);
  const view = projectOrderForDriver(outOrder);
  assert.equal(view.failureReason, 'Gate locked');
});
