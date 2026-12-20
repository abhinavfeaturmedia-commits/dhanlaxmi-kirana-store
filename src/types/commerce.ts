export type OrderStatus =
  | 'Order Placed'
  | 'Order Accepted'
  | 'Processing'
  | 'Packed'
  | 'Ready for Delivery'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled';

export type PaymentMethod = 'UPI' | 'UPI_QR' | 'COD';
export type PaymentStatus =
  | 'pending'
  | 'paid'
  | 'failed'
  | 'refund_pending'
  | 'refunded'
  | 'cod_pending';
export type PaymentRecordStatus = 'pending' | 'success' | 'failed' | 'refunded';
export type StaffRole =
  | 'owner'
  | 'manager'
  | 'inventory_manager'
  | 'order_manager'
  | 'delivery_driver';
export type CodCollectionMethod = 'CASH' | 'UPI_QR';

export interface ProductVariant {
  id: string;
  label: string; // e.g., 500g, 1kg, 500ml, 1 litre, 1 pack
  mrp: number;
  sellingPrice: number;
  stockQty: number;
  skuSuffix?: string;
}

export interface Product {
  id: string;
  name: string;
  description: string;
  categoryId: string;
  brand: string;
  sku: string;
  barcode?: string;
  imageUrl: string;
  unit: string;
  mrp: number;
  purchasePrice: number;
  sellingPrice: number;
  taxPercent: number;
  stockQty: number;
  minStockThreshold: number;
  variants: ProductVariant[];
  tags: string[];
  isPopular: boolean;
  isBestSeller: boolean;
  isFeaturedOffer: boolean;
  active: boolean;
  archived: boolean;
  dietaryType?: 'veg' | 'non_veg' | 'na';
  rating?: number;
  reviewCount?: number;
  attributeBadges?: string[];
  isLowestPrice30d?: boolean;
  searchAliases?: string[];
  subcategory?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string;
  imageUrl: string;
  accentTint: string;
  group?: string;
  sortOrder: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecipeIdea {
  id: string;
  title: string;
  cuisine: string;
  prepMins: number;
  imageUrl: string;
  productIds: string[];
  tag: string;
  dietaryType: 'veg' | 'non_veg';
}

export interface Brand {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
}

export interface InventoryItem {
  productId: string;
  currentStock: number;
  minStockThreshold: number;
  damagedStock: number;
  expiredStock: number;
  unitCost: number;
  updatedAt: string;
}

export type InventoryMovementType =
  | 'stock_in'
  | 'stock_out'
  | 'order_deduct'
  | 'order_restock'
  | 'damaged'
  | 'expired'
  | 'adjustment';

export interface InventoryMovement {
  id: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantLabel?: string;
  type: InventoryMovementType;
  quantityDelta: number;
  previousStock: number;
  newStock: number;
  reason: string;
  actorUid: string;
  createdAt: string;
}

export interface CartItem {
  productId: string;
  variantId: string;
  variantLabel: string;
  quantity: number;
}

export interface OrderItemSnapshot {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  brand: string;
  variantId: string;
  variantLabel: string;
  imageUrl: string;
  quantity: number;
  mrp: number;
  unitPrice: number;
  unitCost?: number;
  taxPercent: number;
  lineTotal: number;
}

export type LocationSource = 'gps' | 'map_pin' | 'driver_verified';

export interface DeliveryAddress {
  id?: string;
  label?: string;
  fullName: string;
  phone: string;
  houseFlat: string;
  street: string;
  area: string;
  city: string;
  pincode: string;
  landmark?: string;
  instructions?: string;
  isDefault?: boolean;
  lat?: number;
  lng?: number;
  distanceKm?: number;
  locationSource?: LocationSource;
}

export interface SavedAddress extends DeliveryAddress {
  id: string;
  userId: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  timestamp: string;
  note?: string;
  actor?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: DeliveryAddress;
  itemsSnapshot: OrderItemSnapshot[];
  subtotal: number;
  mrpTotal: number;
  discountTotal: number;
  couponCode?: string;
  deliveryFee: number;
  taxTotal: number;
  riderTip?: number;
  refundedAmount?: number;
  grandTotal: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paymentTransactionId?: string;
  gatewayOrderId?: string;
  isDemoPayment?: boolean;
  deliverySlot?: string;
  failureReason?: string;
  status: OrderStatus;
  statusHistory: OrderStatusHistoryEntry[];
  estimatedDeliveryMins: number;
  inventoryDeducted: boolean;
  idempotencyKey: string;
  assignedDriverId?: string;
  assignedDriverName?: string;
  assignedDriverPhone?: string;
  codCollectionMethod?: CodCollectionMethod;
  collectedByDriverId?: string;
  collectedByDriverName?: string;
  collectedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  method: PaymentMethod;
  amount: number;
  status: PaymentRecordStatus;
  gatewayOrderId?: string;
  transactionRef?: string;
  isDemoMode: boolean;
  reconciled: boolean;
  codCollectionMethod?: CodCollectionMethod;
  collectedByDriverId?: string;
  collectedByDriverName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RefundRecord {
  id: string;
  orderId: string;
  orderNumber: string;
  paymentId?: string;
  amount: number;
  reason: string;
  status: 'pending' | 'initiated' | 'processed' | 'failed';
  initiatedBy: string;
  isDemoMode?: boolean;
  createdAt: string;
}

export interface Coupon {
  id: string;
  code: string;
  title: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  maxDiscount?: number;
  minOrderValue: number;
  scopeType: 'store' | 'category' | 'product';
  scopeId?: string;
  expiresAt: string;
  usageLimit?: number;
  perUserLimit?: number;
  active: boolean;
  createdAt: string;
}

export const CATEGORY_GROUPS = [
  'Grocery & Kitchen',
  'Snacks & Drinks',
  'Beauty & Personal Care',
  'Household Essentials',
] as const;

export interface Banner {
  id: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  targetCategoryId?: string;
  imageUrl: string;
  sortOrder: number;
  active: boolean;
}

export interface DeliveryZone {
  id: string;
  pincode: string;
  areaName: string;
  deliveryFee: number;
  freeDeliveryThreshold: number;
  minOrderValue: number;
  estimatedMins: number;
  active: boolean;
}

export interface StoreSettings {
  storeName: string;
  tagline: string;
  address: string;
  phone: string;
  whatsapp: string;
  openTime: string;
  closeTime: string;
  holidayMode: boolean;
  deliveryEnabled: boolean;
  deliveryRadiusKm: number;
  storeLat?: number;
  storeLng?: number;
  enforceDeliveryRadius?: boolean;
  defaultDeliveryFee: number;
  freeDeliveryThreshold: number;
  minOrderValue: number;
  estimatedDeliveryMins: number;
  codEnabled: boolean;
  upiEnabled: boolean;
  upiId: string;
  upiPayeeName?: string;
  upiQrImageUrl?: string;
  gstNumber: string;
  taxRatePercent: number;
  invoiceFooter: string;
  updatedAt: string;
}

export interface StaffMember {
  id: string;
  firebaseUid?: string;
  email: string;
  name: string;
  phone?: string;
  pinHash?: string;
  role: StaffRole;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryDriverSession {
  driverId: string;
  name: string;
  phone: string;
  email?: string;
  authMode: 'pin' | 'google';
}

export interface CustomerRecord {
  id: string;
  userId?: string;
  name: string;
  phone: string;
  email?: string;
  addresses: DeliveryAddress[];
  totalOrders: number;
  totalSpent: number;
  lastOrderAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetCollection: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  userId?: string;
  audience: 'customer' | 'staff';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export type PaginatedResponse<T> = {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  error?: string;
};

export type ProductPageResponse = PaginatedResponse<Product> & {
  brands: string[];
  subcategories: string[];
};

export type AdminPaymentSummary = {
  totalPayments: number;
  collectedAmount: number;
  pendingCount: number;
  unreconciledCount: number;
  verifiedUpiAmount: number;
  codAmount: number;
  refundedAmount: number;
};

export type AdminPaymentPageResponse = PaginatedResponse<PaymentRecord> & {
  summary: AdminPaymentSummary;
};
