import type { Row } from '@libsql/client/web';
import { normalizeProductPricingAndStock } from '../../src/utils/pricing.ts';
import { sanitizeCoords, sanitizeLocationSource } from '../../src/utils/location.ts';
import type {
  AuditLogEntry,
  Banner,
  Category,
  CodCollectionMethod,
  Coupon,
  CustomerRecord,
  DeliveryAddress,
  DeliveryZone,
  InventoryMovement,
  InventoryMovementType,
  Order,
  OrderItemSnapshot,
  OrderStatus,
  OrderStatusHistoryEntry,
  PaymentMethod,
  PaymentRecord,
  PaymentRecordStatus,
  PaymentStatus,
  Product,
  ProductVariant,
  RefundRecord,
  SavedAddress,
  StaffMember,
  StaffRole,
} from '../../src/types/commerce.ts';
import type { UpiAppId } from '../../src/utils/upiIntent.ts';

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
  ownerUid?: string;
  orderDraftJson?: string;
  createdAt: string;
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function buildProductSearchText(p: Product, categoryName = ''): string {
  return [
    p.name,
    p.brand,
    p.sku,
    p.barcode || '',
    p.subcategory || '',
    categoryName,
    ...(Array.isArray(p.tags) ? p.tags : []),
    ...(Array.isArray(p.searchAliases) ? p.searchAliases : []),
    ...(Array.isArray(p.attributeBadges) ? p.attributeBadges : []),
  ]
    .join(' ')
    .toLowerCase();
}

export function buildCustomerSearchText(c: CustomerRecord): string {
  const addrParts = (c.addresses || []).flatMap((a) => [a.area, a.pincode, a.city, a.street]);
  return [c.name, c.phone, c.email || '', ...addrParts].join(' ').toLowerCase();
}

export function buildOrderSearchText(o: Order): string {
  return [
    o.orderNumber,
    o.customerName,
    o.customerPhone,
    o.deliveryAddress?.area || '',
    o.deliveryAddress?.pincode || '',
    o.paymentTransactionId || '',
  ]
    .join(' ')
    .toLowerCase();
}

export function rowToCategory(r: Row): Category {
  return {
    id: String(r.id),
    name: String(r.name),
    slug: String(r.slug),
    description: String(r.description || ''),
    imageUrl: String(r.image_url || ''),
    accentTint: String(r.accent_tint || ''),
    ...(r.group_name ? { group: String(r.group_name) } : {}),
    sortOrder: Number(r.sort_order ?? 0),
    active: Boolean(Number(r.active ?? 1)),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function rowToProduct(r: Row): Product {
  const prod: Product = {
    id: String(r.id),
    name: String(r.name),
    description: String(r.description || ''),
    categoryId: String(r.category_id),
    brand: String(r.brand || ''),
    sku: String(r.sku),
    ...(r.barcode ? { barcode: String(r.barcode) } : {}),
    imageUrl: String(r.image_url || ''),
    unit: String(r.unit || '1 pack'),
    mrp: Number(r.mrp),
    purchasePrice: Number(r.purchase_price ?? 0),
    sellingPrice: Number(r.selling_price),
    taxPercent: Number(r.tax_percent ?? 0),
    stockQty: Number(r.stock_qty ?? 0),
    minStockThreshold: Number(r.min_stock_threshold ?? 5),
    variants: safeJsonParse<ProductVariant[]>(r.variants_json, []),
    tags: safeJsonParse<string[]>(r.tags_json, []),
    isPopular: Boolean(Number(r.is_popular ?? 0)),
    isBestSeller: Boolean(Number(r.is_best_seller ?? 0)),
    isFeaturedOffer: Boolean(Number(r.is_featured_offer ?? 0)),
    active: Boolean(Number(r.active ?? 1)),
    archived: Boolean(Number(r.archived ?? 0)),
    ...(r.dietary_type ? { dietaryType: String(r.dietary_type) as Product['dietaryType'] } : {}),
    ...(r.rating !== null && r.rating !== undefined ? { rating: Number(r.rating) } : {}),
    ...(r.review_count !== null && r.review_count !== undefined
      ? { reviewCount: Number(r.review_count) }
      : {}),
    ...(r.attribute_badges_json
      ? { attributeBadges: safeJsonParse<string[]>(r.attribute_badges_json, []) }
      : {}),
    isLowestPrice30d: Boolean(Number(r.is_lowest_price_30d ?? 0)),
    ...(r.search_aliases_json
      ? { searchAliases: safeJsonParse<string[]>(r.search_aliases_json, []) }
      : {}),
    ...(r.subcategory ? { subcategory: String(r.subcategory) } : {}),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
  return normalizeProductPricingAndStock(prod);
}

/**
 * Removes wholesale cost data (`purchasePrice`) before returning product JSON to public shoppers.
 */
export function toPublicProduct(product: Product): Omit<Product, 'purchasePrice'> {
  const { purchasePrice: _cost, ...publicFields } = product;
  void _cost;
  return publicFields;
}

export function rowToBanner(r: Row): Banner {
  return {
    id: String(r.id),
    title: String(r.title),
    subtitle: String(r.subtitle || ''),
    ctaLabel: String(r.cta_label || ''),
    ...(r.target_category_id ? { targetCategoryId: String(r.target_category_id) } : {}),
    imageUrl: String(r.image_url || ''),
    sortOrder: Number(r.sort_order ?? 0),
    active: Boolean(Number(r.active ?? 1)),
  };
}

export function rowToCoupon(r: Row): Coupon {
  return {
    id: String(r.id),
    code: String(r.code),
    title: String(r.title),
    discountType: String(r.discount_type) as Coupon['discountType'],
    discountValue: Number(r.discount_value),
    ...(r.max_discount !== null && r.max_discount !== undefined
      ? { maxDiscount: Number(r.max_discount) }
      : {}),
    minOrderValue: Number(r.min_order_value ?? 0),
    scopeType: String(r.scope_type || 'store') as Coupon['scopeType'],
    ...(r.scope_id ? { scopeId: String(r.scope_id) } : {}),
    expiresAt: String(r.expires_at),
    active: Boolean(Number(r.active ?? 1)),
    createdAt: String(r.created_at),
  };
}

export function rowToDeliveryZone(r: Row): DeliveryZone {
  return {
    id: String(r.id),
    pincode: String(r.pincode),
    areaName: String(r.area_name),
    deliveryFee: Number(r.delivery_fee ?? 0),
    freeDeliveryThreshold: Number(r.free_delivery_threshold ?? 0),
    minOrderValue: Number(r.min_order_value ?? 0),
    estimatedMins: Number(r.estimated_mins ?? 30),
    active: Boolean(Number(r.active ?? 1)),
  };
}

export function rowToStaff(r: Row): StaffMember {
  return {
    id: String(r.id),
    ...(r.firebase_uid ? { firebaseUid: String(r.firebase_uid) } : {}),
    email: String(r.email),
    name: String(r.name),
    ...(r.phone ? { phone: String(r.phone) } : {}),
    ...(r.pin_hash ? { pinHash: String(r.pin_hash) } : {}),
    role: String(r.role) as StaffRole,
    active: Boolean(Number(r.active ?? 1)),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function rowToCustomer(r: Row): CustomerRecord {
  return {
    id: String(r.id),
    ...(r.user_id ? { userId: String(r.user_id) } : {}),
    name: String(r.name),
    phone: String(r.phone),
    ...(r.email ? { email: String(r.email) } : {}),
    addresses: safeJsonParse<DeliveryAddress[]>(r.addresses_json, []),
    totalOrders: Number(r.total_orders ?? 0),
    totalSpent: Number(r.total_spent ?? 0),
    ...(r.last_order_at ? { lastOrderAt: String(r.last_order_at) } : {}),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function rowToAddress(r: Row): SavedAddress {
  const cleanCoords = sanitizeCoords(r.lat, r.lng);
  const cleanDist =
    cleanCoords && r.distance_km !== null && r.distance_km !== undefined && Number.isFinite(Number(r.distance_km)) && Number(r.distance_km) >= 0
      ? Number(r.distance_km)
      : undefined;
  const cleanSource = cleanCoords ? sanitizeLocationSource(r.location_source) : undefined;
  return {
    id: String(r.id),
    userId: String(r.user_id),
    ...(r.label ? { label: String(r.label) } : {}),
    fullName: String(r.full_name),
    phone: String(r.phone),
    houseFlat: String(r.house_flat),
    street: String(r.street),
    area: String(r.area),
    city: String(r.city),
    pincode: String(r.pincode),
    ...(r.landmark ? { landmark: String(r.landmark) } : {}),
    ...(r.instructions ? { instructions: String(r.instructions) } : {}),
    isDefault: Boolean(Number(r.is_default ?? 0)),
    ...(cleanCoords ? { lat: cleanCoords.lat, lng: cleanCoords.lng } : {}),
    ...(cleanDist !== undefined ? { distanceKm: cleanDist } : {}),
    ...(cleanSource ? { locationSource: cleanSource } : {}),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function rowToOrder(r: Row): Order {
  return {
    id: String(r.id),
    orderNumber: String(r.order_number),
    userId: String(r.user_id),
    customerName: String(r.customer_name),
    customerPhone: String(r.customer_phone),
    deliveryAddress: safeJsonParse<DeliveryAddress>(r.delivery_address_json, {
      fullName: String(r.customer_name),
      phone: String(r.customer_phone),
      houseFlat: '',
      street: '',
      area: '',
      city: 'Kolhapur',
      pincode: '416012',
    }),
    itemsSnapshot: safeJsonParse<OrderItemSnapshot[]>(r.items_snapshot_json, []),
    subtotal: Number(r.subtotal),
    mrpTotal: Number(r.mrp_total),
    discountTotal: Number(r.discount_total ?? 0),
    ...(r.coupon_code ? { couponCode: String(r.coupon_code) } : {}),
    deliveryFee: Number(r.delivery_fee ?? 0),
    taxTotal: Number(r.tax_total ?? 0),
    ...(r.rider_tip !== null && r.rider_tip !== undefined ? { riderTip: Number(r.rider_tip) } : {}),
    ...(r.refunded_amount !== null && r.refunded_amount !== undefined
      ? { refundedAmount: Number(r.refunded_amount) }
      : {}),
    grandTotal: Number(r.grand_total),
    paymentMethod: String(r.payment_method) as PaymentMethod,
    paymentStatus: String(r.payment_status) as PaymentStatus,
    ...(r.payment_transaction_id ? { paymentTransactionId: String(r.payment_transaction_id) } : {}),
    ...(r.gateway_order_id ? { gatewayOrderId: String(r.gateway_order_id) } : {}),
    isDemoPayment: Boolean(Number(r.is_demo_payment ?? 0)),
    ...(r.delivery_slot ? { deliverySlot: String(r.delivery_slot) } : {}),
    ...(r.failure_reason ? { failureReason: String(r.failure_reason) } : {}),
    status: String(r.status) as OrderStatus,
    statusHistory: safeJsonParse<OrderStatusHistoryEntry[]>(r.status_history_json, []),
    estimatedDeliveryMins: Number(r.estimated_delivery_mins ?? 15),
    inventoryDeducted: Boolean(Number(r.inventory_deducted ?? 0)),
    idempotencyKey: String(r.idempotency_key),
    assignedDriverId: String(r.assigned_driver_id || ''),
    ...(r.assigned_driver_name ? { assignedDriverName: String(r.assigned_driver_name) } : {}),
    ...(r.assigned_driver_phone ? { assignedDriverPhone: String(r.assigned_driver_phone) } : {}),
    ...(r.cod_collection_method
      ? { codCollectionMethod: String(r.cod_collection_method) as CodCollectionMethod }
      : {}),
    ...(r.collected_by_driver_id ? { collectedByDriverId: String(r.collected_by_driver_id) } : {}),
    ...(r.collected_by_driver_name
      ? { collectedByDriverName: String(r.collected_by_driver_name) }
      : {}),
    ...(r.collected_at ? { collectedAt: String(r.collected_at) } : {}),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function rowToPayment(r: Row): PaymentRecord & { failureReason?: string } {
  return {
    id: String(r.id),
    orderId: String(r.order_id),
    orderNumber: String(r.order_number),
    userId: String(r.user_id),
    customerName: String(r.customer_name),
    method: String(r.method) as PaymentMethod,
    amount: Number(r.amount),
    status: String(r.status) as PaymentRecordStatus,
    ...(r.gateway_order_id ? { gatewayOrderId: String(r.gateway_order_id) } : {}),
    ...(r.transaction_ref ? { transactionRef: String(r.transaction_ref) } : {}),
    isDemoMode: Boolean(Number(r.is_demo_mode ?? 0)),
    reconciled: Boolean(Number(r.reconciled ?? 0)),
    ...(r.cod_collection_method
      ? { codCollectionMethod: String(r.cod_collection_method) as CodCollectionMethod }
      : {}),
    ...(r.collected_by_driver_id ? { collectedByDriverId: String(r.collected_by_driver_id) } : {}),
    ...(r.collected_by_driver_name
      ? { collectedByDriverName: String(r.collected_by_driver_name) }
      : {}),
    ...(r.failure_reason ? { failureReason: String(r.failure_reason) } : {}),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function rowToRefund(r: Row): RefundRecord {
  return {
    id: String(r.id),
    orderId: String(r.order_id),
    orderNumber: String(r.order_number),
    ...(r.payment_id ? { paymentId: String(r.payment_id) } : {}),
    amount: Number(r.amount),
    reason: String(r.reason),
    status: String(r.status) as RefundRecord['status'],
    initiatedBy: String(r.initiated_by),
    isDemoMode: Boolean(Number(r.is_demo_mode ?? 0)),
    createdAt: String(r.created_at),
  };
}

export function rowToMovement(r: Row): InventoryMovement {
  return {
    id: String(r.id),
    productId: String(r.product_id),
    productName: String(r.product_name),
    ...(r.variant_id ? { variantId: String(r.variant_id) } : {}),
    ...(r.variant_label ? { variantLabel: String(r.variant_label) } : {}),
    type: String(r.type) as InventoryMovementType,
    quantityDelta: Number(r.quantity_delta),
    previousStock: Number(r.previous_stock),
    newStock: Number(r.new_stock),
    reason: String(r.reason),
    actorUid: String(r.actor_uid),
    createdAt: String(r.created_at),
  };
}

export function rowToAuditLog(r: Row): AuditLogEntry {
  return {
    id: String(r.id),
    actorUid: String(r.actor_uid),
    actorEmail: String(r.actor_email),
    actorRole: String(r.actor_role),
    action: String(r.action),
    targetCollection: String(r.target_collection),
    targetId: String(r.target_id),
    summary: String(r.summary),
    createdAt: String(r.created_at),
  };
}

export function rowToPaymentIntent(r: Row): StoredPaymentIntent {
  const demoToken = safeJsonParse<{ paymentId: string; signature: string } | undefined>(
    r.demo_settlement_json,
    undefined
  );
  return {
    gatewayOrderId: String(r.gateway_order_id),
    idempotencyKey: String(r.idempotency_key),
    orderNumber: String(r.order_number),
    amountPaise: Number(r.amount_paise),
    amountInr: Number(r.amount_inr),
    method: String(r.method) as 'UPI' | 'UPI_QR',
    status: String(r.status) as StoredPaymentIntent['status'],
    isDemoMode: Boolean(Number(r.is_demo_mode ?? 1)),
    ...(demoToken ? { demoSettlementToken: demoToken } : {}),
    ...(r.payment_id ? { paymentId: String(r.payment_id) } : {}),
    ...(r.transaction_ref ? { transactionRef: String(r.transaction_ref) } : {}),
    upiUri: String(r.upi_uri),
    upiAppUris: safeJsonParse<Record<UpiAppId, string>>(r.upi_app_uris_json, {
      gpay: String(r.upi_uri),
      phonepe: String(r.upi_uri),
      paytm: String(r.upi_uri),
      bhim: String(r.upi_uri),
      any: String(r.upi_uri),
    }),
    ...(r.owner_uid ? { ownerUid: String(r.owner_uid) } : {}),
    ...(r.order_draft_json ? { orderDraftJson: String(r.order_draft_json) } : {}),
    createdAt: String(r.created_at),
  };
}
