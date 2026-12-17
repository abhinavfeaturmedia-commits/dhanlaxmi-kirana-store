import type { Client, InStatement } from '@libsql/client/web';
import type { DurableStoreState } from '../storeEngine.ts';
import { normalizeProductPricingAndStock } from '../../src/utils/pricing.ts';
import {
  buildCustomerSearchText,
  buildOrderSearchText,
  buildProductSearchText,
} from './mappers.ts';
import { bumpSyncVersion, ensureDatabaseReady } from './seedAndBootstrap.ts';

/**
 * Idempotently imports an existing `.data/store-state.json` snapshot into Turso SQL tables.
 * Safe to re-run: uses UPSERT (`ON CONFLICT DO UPDATE`) for catalog/orders/customers.
 */
export async function importLegacyJsonSnapshot(
  db: Client,
  snapshot: Partial<DurableStoreState>
): Promise<{ importedCounts: Record<string, number> }> {
  await ensureDatabaseReady(db);
  const now = new Date().toISOString();
  const catMap = new Map((snapshot.categories || []).map((c) => [c.id, c.name]));
  const stmts: InStatement[] = [];
  const counts: Record<string, number> = {};

  if (snapshot.serverSecret) {
    stmts.push({
      sql: `INSERT INTO sync_meta (key, value, updated_at) VALUES ('server_secret', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: [snapshot.serverSecret, now],
    });
  }

  for (const c of snapshot.categories || []) {
    stmts.push({
      sql: `INSERT INTO categories (id, name, slug, description, image_url, accent_tint, group_name, sort_order, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, slug = excluded.slug, description = excluded.description, image_url = excluded.image_url, accent_tint = excluded.accent_tint, group_name = excluded.group_name, sort_order = excluded.sort_order, active = excluded.active, updated_at = excluded.updated_at`,
      args: [c.id, c.name, c.slug, c.description || '', c.imageUrl || '', c.accentTint || '', c.group || null, c.sortOrder ?? 0, c.active ? 1 : 0, c.createdAt || now, c.updatedAt || now],
    });
  }
  counts.categories = snapshot.categories?.length || 0;

  for (const raw of snapshot.products || []) {
    const p = normalizeProductPricingAndStock(raw);
    stmts.push({
      sql: `INSERT INTO products (
              id, name, description, category_id, brand, sku, barcode, image_url, unit,
              mrp, purchase_price, selling_price, tax_percent, stock_qty, min_stock_threshold,
              variants_json, tags_json, is_popular, is_best_seller, is_featured_offer,
              active, archived, dietary_type, rating, review_count, attribute_badges_json,
              is_lowest_price_30d, search_aliases_json, subcategory, search_text, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, category_id = excluded.category_id, brand = excluded.brand, sku = excluded.sku, image_url = excluded.image_url, mrp = excluded.mrp, purchase_price = excluded.purchase_price, selling_price = excluded.selling_price, stock_qty = excluded.stock_qty, variants_json = excluded.variants_json, active = excluded.active, archived = excluded.archived, search_text = excluded.search_text, updated_at = excluded.updated_at`,
      args: [
        p.id, p.name, p.description || '', p.categoryId, p.brand || '', p.sku, p.barcode || null, p.imageUrl || '', p.unit,
        p.mrp, p.purchasePrice, p.sellingPrice, p.taxPercent, p.stockQty, p.minStockThreshold,
        JSON.stringify(p.variants || []), JSON.stringify(p.tags || []), p.isPopular ? 1 : 0, p.isBestSeller ? 1 : 0, p.isFeaturedOffer ? 1 : 0,
        p.active ? 1 : 0, p.archived ? 1 : 0, p.dietaryType || 'veg', p.rating ?? null, p.reviewCount ?? null,
        p.attributeBadges ? JSON.stringify(p.attributeBadges) : null, p.isLowestPrice30d ? 1 : 0,
        p.searchAliases ? JSON.stringify(p.searchAliases) : null, p.subcategory || null,
        buildProductSearchText(p, catMap.get(p.categoryId) || ''), p.createdAt || now, p.updatedAt || now,
      ],
    });
  }
  counts.products = snapshot.products?.length || 0;

  for (const cust of snapshot.customers || []) {
    stmts.push({
      sql: `INSERT INTO customers (id, user_id, name, phone, email, addresses_json, total_orders, total_spent, wallet_balance, last_order_at, search_text, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET user_id = COALESCE(excluded.user_id, customers.user_id), name = excluded.name, email = COALESCE(excluded.email, customers.email), addresses_json = excluded.addresses_json, total_orders = excluded.total_orders, total_spent = excluded.total_spent, wallet_balance = excluded.wallet_balance, last_order_at = excluded.last_order_at, search_text = excluded.search_text, updated_at = excluded.updated_at`,
      args: [
        cust.id, cust.userId || null, cust.name, cust.phone, cust.email || null,
        JSON.stringify(cust.addresses || []), cust.totalOrders, cust.totalSpent, cust.walletBalance ?? 0,
        cust.lastOrderAt || null, buildCustomerSearchText(cust), cust.createdAt || now, cust.updatedAt || now,
      ],
    });
  }
  counts.customers = snapshot.customers?.length || 0;

  for (const o of snapshot.orders || []) {
    stmts.push({
      sql: `INSERT OR IGNORE INTO orders (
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
        o.id, o.orderNumber, o.userId, o.customerName, o.customerPhone, JSON.stringify(o.deliveryAddress),
        JSON.stringify(o.itemsSnapshot), o.subtotal, o.mrpTotal, o.discountTotal, o.couponCode || '', o.deliveryFee,
        o.taxTotal, o.riderTip ?? null, o.walletUsed ?? null, o.refundedAmount ?? null, o.grandTotal, o.paymentMethod,
        o.paymentStatus, o.paymentTransactionId || '', o.gatewayOrderId || '', o.isDemoPayment ? 1 : 0, o.deliverySlot || null,
        o.failureReason || null, o.status, JSON.stringify(o.statusHistory || []), o.estimatedDeliveryMins, o.inventoryDeducted ? 1 : 0,
        o.idempotencyKey, o.assignedDriverId || '', o.assignedDriverName || null, o.assignedDriverPhone || null,
        o.codCollectionMethod || null, o.collectedByDriverId || null, o.collectedByDriverName || null, o.collectedAt || null,
        buildOrderSearchText(o), o.createdAt, o.updatedAt,
      ],
    });
  }
  counts.orders = snapshot.orders?.length || 0;

  for (const txId of snapshot.usedTransactionIds || []) {
    stmts.push({
      sql: `INSERT OR IGNORE INTO used_transaction_ids (tx_id, created_at) VALUES (?, ?)`,
      args: [txId, now],
    });
  }

  for (let i = 0; i < stmts.length; i += 80) {
    await db.batch(stmts.slice(i, i + 80), 'write');
  }
  await bumpSyncVersion(db, 'catalog_version');
  await bumpSyncVersion(db, 'orders_version');
  return { importedCounts: counts };
}
