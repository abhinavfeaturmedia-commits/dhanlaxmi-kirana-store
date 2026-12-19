import { roundMoney, validateIndianPhone } from './pricing.ts';
import type {
  CodCollectionMethod,
  DeliveryAddress,
  Order,
  OrderStatus,
  OrderStatusHistoryEntry,
  PaymentMethod,
  PaymentStatus,
  StaffMember,
} from '../types/commerce';

export interface DriverBagItem {
  productName: string;
  variantLabel: string;
  quantity: number;
}

export interface DriverOrderView {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: DeliveryAddress;
  bagItems: DriverBagItem[];
  totalItemUnits: number;
  grandTotal: number;
  amountToCollect: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentTransactionId?: string;
  codCollectionMethod?: CodCollectionMethod;
  collectedByDriverId?: string;
  collectedByDriverName?: string;
  collectedAt?: string;
  isCodCollectionDue: boolean;
  deliverySlot?: string;
  status: OrderStatus;
  statusHistory: OrderStatusHistoryEntry[];
  assignedDriverId?: string;
  assignedDriverName?: string;
  assignedDriverPhone?: string;
  failureReason?: string;
  estimatedDeliveryMins: number;
  createdAt: string;
  updatedAt: string;
}

export interface DriverShiftSummary {
  activeAssignedCount: number;
  pickupShelfCount: number;
  completedCount: number;
  cashCollectedAmount: number;
  upiQrCollectedAmount: number;
  totalCodCollected: number;
}

const DRIVER_VISIBLE_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'Packed',
  'Ready for Delivery',
  'Out for Delivery',
  'Delivered',
]);

export function normalizeIndianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function isValidDriverPin(pin: string): boolean {
  return /^[0-9]{4,6}$/.test(pin.trim());
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Pure-JS SHA-256 fallback used on non-HTTPS local origins where Web Crypto subtle is unavailable.
 */
export function sha256HexFallback(bytes: Uint8Array): string {
  const rotr = (v: number, n: number) => (v >>> n) | (v << (32 - n));
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const bitLen = bytes.length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Computes a salted PBKDF2-SHA256 digest of a driver's mobile number + PIN
 * (100,000 iterations) so short numeric PINs are strongly resistant to brute force.
 * Falls back to salted SHA-256 only on non-HTTPS origins lacking Web Crypto subtle.
 */
export async function hashDriverPin(phone: string, pin: string): Promise<string> {
  const cleanPhone = normalizeIndianPhone(phone);
  const cleanPin = pin.trim();
  const payload = `dhanlaxmi-driver-v1:${cleanPhone}:${cleanPin}`;
  const encoded = new TextEncoder().encode(payload);
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return sha256HexFallback(encoded);
  }
  try {
    const saltBytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(saltBytes);
    const keyMaterial = await subtle.importKey('raw', encoded, 'PBKDF2', false, ['deriveBits']);
    const derived = await subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations: 100_000, hash: 'SHA-256' },
      keyMaterial,
      256
    );
    const saltHex = Array.from(saltBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const hashHex = Array.from(new Uint8Array(derived))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `pbkdf2-v1:${saltHex}:${hashHex}`;
  } catch {
    return sha256HexFallback(encoded);
  }
}

async function verifyDriverPinHash(phone: string, pin: string, storedHash: string): Promise<boolean> {
  const cleanPhone = normalizeIndianPhone(phone);
  const cleanPin = pin.trim();
  const payload = `dhanlaxmi-driver-v1:${cleanPhone}:${cleanPin}`;
  const encoded = new TextEncoder().encode(payload);
  const subtle = globalThis.crypto?.subtle;

  if (storedHash.startsWith('pbkdf2-v1:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3 || !subtle) return false;
    const [, saltHex, expectedHex] = parts;
    const saltPairs = saltHex.match(/.{2}/g);
    if (!saltPairs) return false;
    const saltBytes = new Uint8Array(saltPairs.map((h) => parseInt(h, 16)));
    try {
      const keyMaterial = await subtle.importKey('raw', encoded, 'PBKDF2', false, ['deriveBits']);
      const derived = await subtle.deriveBits(
        { name: 'PBKDF2', salt: saltBytes, iterations: 100_000, hash: 'SHA-256' },
        keyMaterial,
        256
      );
      const actualHex = Array.from(new Uint8Array(derived))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return constantTimeStringEqual(actualHex, expectedHex);
    } catch {
      return false;
    }
  }

  // Legacy SHA-256 verification for pre-seeded driver records
  const legacyHash = subtle
    ? Array.from(new Uint8Array(await subtle.digest('SHA-256', encoded)))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
    : sha256HexFallback(encoded);
  return constantTimeStringEqual(legacyHash, storedHash);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyDriverPinCredentials(
  staffList: StaffMember[],
  phoneInput: string,
  pinInput: string
): Promise<{ ok: true; driver: StaffMember } | { ok: false; error: string }> {
  const cleanPhone = normalizeIndianPhone(phoneInput);
  if (!validateIndianPhone(cleanPhone)) {
    return { ok: false, error: 'Enter a valid 10-digit Indian mobile number.' };
  }
  const cleanPin = pinInput.trim();
  if (!isValidDriverPin(cleanPin)) {
    return { ok: false, error: 'Enter your 4 to 6 digit numeric delivery PIN.' };
  }

  const candidate = staffList.find(
    (s) => s.role === 'delivery_driver' && normalizeIndianPhone(s.phone || '') === cleanPhone
  );

  if (!candidate || !candidate.pinHash) {
    return { ok: false, error: 'Invalid delivery mobile number or PIN.' };
  }

  const matched = await verifyDriverPinHash(cleanPhone, cleanPin, candidate.pinHash);
  if (!matched) {
    return { ok: false, error: 'Invalid delivery mobile number or PIN.' };
  }

  if (!candidate.active) {
    return {
      ok: false,
      error: 'Your delivery partner access is currently paused. Please contact the store owner.',
    };
  }

  return { ok: true, driver: candidate };
}

/**
 * Strictly limits visible orders for a delivery driver to:
 * 1) Orders assigned to this driver in deliverable/completed statuses, or
 * 2) Unassigned orders currently marked 'Ready for Delivery' on the pickup shelf.
 */
export function getDriverVisibleOrders(orders: Order[], driverId: string): Order[] {
  if (!driverId) return [];

  const rankStatus = (order: Order): number => {
    if (order.status === 'Out for Delivery') return 0;
    if (order.status === 'Ready for Delivery' && order.assignedDriverId === driverId) return 1;
    if (order.status === 'Ready for Delivery') return 2;
    if (order.status === 'Packed') return 3;
    return 4; // Delivered
  };

  return orders
    .filter((order) => {
      if (!DRIVER_VISIBLE_STATUSES.has(order.status)) return false;
      if (order.assignedDriverId === driverId) return true;
      return !order.assignedDriverId && order.status === 'Ready for Delivery';
    })
    .sort((a, b) => {
      const rankDiff = rankStatus(a) - rankStatus(b);
      if (rankDiff !== 0) return rankDiff;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
}

/**
 * Strips internal store accounting fields (unit margins, subtotal, coupon codes,
 * tax breakdown, gateway keys) so drivers see only doorstep delivery essentials.
 */
export function projectOrderForDriver(order: Order): DriverOrderView {
  const isCodCollectionDue =
    order.paymentMethod === 'COD' &&
    order.paymentStatus !== 'paid' &&
    order.paymentStatus !== 'refunded';

  const bagItems: DriverBagItem[] = order.itemsSnapshot.map((item) => ({
    productName: item.productName,
    variantLabel: item.variantLabel,
    quantity: item.quantity,
  }));

  const totalItemUnits = bagItems.reduce((sum, item) => sum + item.quantity, 0);

  return {
    id: order.id,
    orderNumber: order.orderNumber,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    deliveryAddress: order.deliveryAddress,
    bagItems,
    totalItemUnits,
    grandTotal: roundMoney(order.grandTotal),
    amountToCollect: isCodCollectionDue ? roundMoney(order.grandTotal) : 0,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    paymentTransactionId: order.paymentTransactionId,
    codCollectionMethod: order.codCollectionMethod,
    collectedByDriverId: order.collectedByDriverId,
    collectedByDriverName: order.collectedByDriverName,
    collectedAt: order.collectedAt,
    isCodCollectionDue,
    ...(order.deliverySlot ? { deliverySlot: order.deliverySlot } : {}),
    status: order.status,
    statusHistory: order.statusHistory,
    assignedDriverId: order.assignedDriverId,
    assignedDriverName: order.assignedDriverName,
    assignedDriverPhone: order.assignedDriverPhone,
    failureReason: order.failureReason,
    estimatedDeliveryMins: order.estimatedDeliveryMins,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export function canDriverClaimOrder(order: Order, driverId: string): boolean {
  return Boolean(driverId) && !order.assignedDriverId && order.status === 'Ready for Delivery';
}

export function canDriverStartDelivery(order: Order, driverId: string): boolean {
  return (
    Boolean(driverId) &&
    order.assignedDriverId === driverId &&
    (order.status === 'Packed' || order.status === 'Ready for Delivery')
  );
}

export function canDriverUnclaimOrder(order: Order, driverId: string): boolean {
  return (
    Boolean(driverId) &&
    order.assignedDriverId === driverId &&
    (order.status === 'Ready for Delivery' || order.status === 'Out for Delivery')
  );
}

export function canDriverFailOrder(order: Order, driverId: string): boolean {
  return (
    Boolean(driverId) &&
    order.assignedDriverId === driverId &&
    order.status === 'Out for Delivery'
  );
}

export function canDriverCompleteOrder(
  order: Order,
  driverId: string
): { allowed: boolean; requiresCodCollection: boolean; reason?: string } {
  if (!driverId || order.assignedDriverId !== driverId) {
    return {
      allowed: false,
      requiresCodCollection: false,
      reason: 'Only the assigned delivery partner can complete this order.',
    };
  }
  if (order.status !== 'Out for Delivery') {
    return {
      allowed: false,
      requiresCodCollection: false,
      reason: 'Order must be Out for Delivery before marking Delivered.',
    };
  }
  const requiresCodCollection =
    order.paymentMethod === 'COD' &&
    order.paymentStatus !== 'paid' &&
    order.paymentStatus !== 'refunded';

  return { allowed: true, requiresCodCollection };
}

export function computeDriverShiftSummary(
  driverOrders: DriverOrderView[],
  driverId: string
): DriverShiftSummary {
  let activeAssignedCount = 0;
  let pickupShelfCount = 0;
  let completedCount = 0;
  let cashCollectedAmount = 0;
  let upiQrCollectedAmount = 0;

  const todayKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  for (const order of driverOrders) {
    if (!order.assignedDriverId && order.status === 'Ready for Delivery') {
      pickupShelfCount += 1;
      continue;
    }

    if (order.assignedDriverId !== driverId) continue;

    if (
      order.status === 'Packed' ||
      order.status === 'Ready for Delivery' ||
      order.status === 'Out for Delivery'
    ) {
      activeAssignedCount += 1;
    } else if (order.status === 'Delivered') {
      const completedIso = order.collectedAt || order.updatedAt;
      const completedDayKey = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(completedIso));
      if (completedDayKey !== todayKey) continue;
      completedCount += 1;
      if (order.paymentMethod === 'COD' && order.paymentStatus === 'paid') {
        if (order.codCollectionMethod === 'UPI_QR') {
          upiQrCollectedAmount = roundMoney(upiQrCollectedAmount + order.grandTotal);
        } else {
          cashCollectedAmount = roundMoney(cashCollectedAmount + order.grandTotal);
        }
      }
    }
  }

  return {
    activeAssignedCount,
    pickupShelfCount,
    completedCount,
    cashCollectedAmount,
    upiQrCollectedAmount,
    totalCodCollected: roundMoney(cashCollectedAmount + upiQrCollectedAmount),
  };
}
