import type { Client, InStatement } from '@libsql/client/web';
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
} from '../../src/data/seedCatalog.ts';
import { normalizeProductPricingAndStock } from '../../src/utils/pricing.ts';
import {
  buildCustomerSearchText,
  buildOrderSearchText,
  buildProductSearchText,
} from './mappers.ts';
import { randomHex } from './cryptoWeb.ts';
import { SCHEMA_STATEMENTS } from './schemaStatements.ts';

const initPromises = new WeakMap<Client, Promise<void>>();

export async function ensureDatabaseReady(db: Client): Promise<void> {
  const existing = initPromises.get(db);
  if (existing) {
    return existing;
  }

  const p = (async () => {
    let schemaExists = false;
    try {
      const res = await db.execute({
        sql: `SELECT value FROM sync_meta WHERE key = 'schema_version' LIMIT 1`,
        args: [],
      });
      if (res.rows.length > 0) {
        schemaExists = true;
      }
    } catch {
      schemaExists = false;
    }

    if (!schemaExists) {
      for (const stmt of SCHEMA_STATEMENTS) {
        await db.execute(stmt);
      }
    }

    await ensureIncrementalMigrations(db);
    await seedDatabaseIfEmpty(db);
  })();

  initPromises.set(db, p);
  try {
    await p;
  } catch (err) {
    initPromises.delete(db);
    throw err;
  }
}

async function ensureIncrementalMigrations(db: Client): Promise<void> {
  const alterStatements = [
    `ALTER TABLE payment_intents ADD COLUMN owner_uid TEXT`,
    `ALTER TABLE payment_intents ADD COLUMN order_draft_json TEXT`,
    `ALTER TABLE coupons ADD COLUMN usage_limit INTEGER`,
    `ALTER TABLE coupons ADD COLUMN per_user_limit INTEGER`,
    `ALTER TABLE addresses ADD COLUMN lat REAL`,
    `ALTER TABLE addresses ADD COLUMN lng REAL`,
    `ALTER TABLE addresses ADD COLUMN distance_km REAL`,
    `ALTER TABLE addresses ADD COLUMN location_source TEXT`,
  ];
  for (const sql of alterStatements) {
    try {
      await db.execute(sql);
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if (!msg.includes('duplicate column') && !msg.includes('already exists')) {
        console.warn('Incremental migration skipped:', sql, msg);
      }
    }
  }
}

async function seedDatabaseIfEmpty(db: Client): Promise<void> {
  const check = await db.execute({
    sql: `SELECT value FROM sync_meta WHERE key = 'seeded_v1' LIMIT 1`,
    args: [],
  });
  if (check.rows.length > 0) {
    return;
  }

  const now = new Date().toISOString();
  const catNameMap = new Map(SEED_CATEGORIES.map((c) => [c.id, c.name]));
  const statements: InStatement[] = [];

  for (const c of SEED_CATEGORIES) {
    statements.push({
      sql: `INSERT OR IGNORE INTO categories (id, name, slug, description, image_url, accent_tint, group_name, sort_order, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        c.id,
        c.name,
        c.slug,
        c.description || '',
        c.imageUrl || '',
        c.accentTint || '',
        c.group || null,
        c.sortOrder ?? 0,
        c.active ? 1 : 0,
        c.createdAt,
        c.updatedAt,
      ],
    });
  }

  for (const rawProd of SEED_PRODUCTS) {
    const p = normalizeProductPricingAndStock(rawProd);
    statements.push({
      sql: `INSERT OR IGNORE INTO products (
              id, name, description, category_id, brand, sku, barcode, image_url, unit,
              mrp, purchase_price, selling_price, tax_percent, stock_qty, min_stock_threshold,
              variants_json, tags_json, is_popular, is_best_seller, is_featured_offer,
              active, archived, dietary_type, rating, review_count, attribute_badges_json,
              is_lowest_price_30d, search_aliases_json, subcategory, search_text, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        p.id,
        p.name,
        p.description || '',
        p.categoryId,
        p.brand || '',
        p.sku,
        p.barcode || null,
        p.imageUrl || '',
        p.unit,
        p.mrp,
        p.purchasePrice,
        p.sellingPrice,
        p.taxPercent,
        p.stockQty,
        p.minStockThreshold,
        JSON.stringify(p.variants || []),
        JSON.stringify(p.tags || []),
        p.isPopular ? 1 : 0,
        p.isBestSeller ? 1 : 0,
        p.isFeaturedOffer ? 1 : 0,
        p.active ? 1 : 0,
        p.archived ? 1 : 0,
        p.dietaryType || 'veg',
        p.rating ?? null,
        p.reviewCount ?? null,
        p.attributeBadges ? JSON.stringify(p.attributeBadges) : null,
        p.isLowestPrice30d ? 1 : 0,
        p.searchAliases ? JSON.stringify(p.searchAliases) : null,
        p.subcategory || null,
        buildProductSearchText(p, catNameMap.get(p.categoryId) || ''),
        p.createdAt,
        p.updatedAt,
      ],
    });
  }

  for (const b of SEED_BANNERS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO banners (id, title, subtitle, cta_label, target_category_id, image_url, sort_order, active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        b.id,
        b.title,
        b.subtitle,
        b.ctaLabel,
        b.targetCategoryId || null,
        b.imageUrl || '',
        b.sortOrder ?? 0,
        b.active ? 1 : 0,
      ],
    });
  }

  for (const cpn of SEED_COUPONS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO coupons (id, code, title, discount_type, discount_value, max_discount, min_order_value, scope_type, scope_id, expires_at, active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        cpn.id,
        cpn.code,
        cpn.title,
        cpn.discountType,
        cpn.discountValue,
        cpn.maxDiscount ?? null,
        cpn.minOrderValue,
        cpn.scopeType,
        cpn.scopeId || null,
        cpn.expiresAt,
        cpn.active ? 1 : 0,
        cpn.createdAt,
      ],
    });
  }

  for (const z of SEED_DELIVERY_ZONES) {
    statements.push({
      sql: `INSERT OR IGNORE INTO delivery_zones (id, pincode, area_name, delivery_fee, free_delivery_threshold, min_order_value, estimated_mins, active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        z.id,
        z.pincode,
        z.areaName,
        z.deliveryFee,
        z.freeDeliveryThreshold,
        z.minOrderValue,
        z.estimatedMins,
        z.active ? 1 : 0,
      ],
    });
  }

  statements.push({
    sql: `INSERT OR IGNORE INTO store_settings (id, data_json, updated_at) VALUES ('default', ?, ?)`,
    args: [JSON.stringify(SEED_STORE_SETTINGS), SEED_STORE_SETTINGS.updatedAt || now],
  });

  const SERVER_SEED_DRIVER_PIN_HASHES: Record<string, string> = {
    'staff-drv-1': '6d7b3146784fde8bdf4ef45962424331ebd94d99665cf6f6cb29db9b2e637576',
    'staff-drv-2': '60730820f9b7cd84f65cbad45b039c6dfeaf7efe97469e8fb3d2f127d35bca3a',
  };

  for (const s of SEED_STAFF) {
    const resolvedPinHash = s.pinHash || SERVER_SEED_DRIVER_PIN_HASHES[s.id] || null;
    statements.push({
      sql: `INSERT OR IGNORE INTO staff (id, firebase_uid, email, name, phone, pin_hash, role, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        s.id,
        s.firebaseUid || null,
        s.email.toLowerCase(),
        s.name,
        s.phone || null,
        resolvedPinHash,
        s.role,
        s.active ? 1 : 0,
        s.createdAt,
        s.updatedAt,
      ],
    });
  }

  for (const cust of SEED_CUSTOMERS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO customers (id, user_id, name, phone, email, addresses_json, total_orders, total_spent, wallet_balance, last_order_at, search_text, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        cust.id,
        cust.userId || null,
        cust.name,
        cust.phone,
        cust.email || null,
        JSON.stringify(cust.addresses || []),
        cust.totalOrders,
        cust.totalSpent,
        0,
        cust.lastOrderAt || null,
        buildCustomerSearchText(cust),
        cust.createdAt,
        cust.updatedAt,
      ],
    });
  }

  for (const o of SEED_ORDERS) {
    statements.push({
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
        o.id,
        o.orderNumber,
        o.userId,
        o.customerName,
        o.customerPhone,
        JSON.stringify(o.deliveryAddress),
        JSON.stringify(o.itemsSnapshot),
        o.subtotal,
        o.mrpTotal,
        o.discountTotal,
        o.couponCode || '',
        o.deliveryFee,
        o.taxTotal,
        o.riderTip ?? null,
        0,
        o.refundedAmount ?? 0,
        o.grandTotal,
        o.paymentMethod,
        o.paymentStatus,
        o.paymentTransactionId || '',
        o.gatewayOrderId || '',
        o.isDemoPayment ? 1 : 0,
        o.deliverySlot || null,
        o.failureReason || null,
        o.status,
        JSON.stringify(o.statusHistory || []),
        o.estimatedDeliveryMins,
        o.inventoryDeducted ? 1 : 0,
        o.idempotencyKey,
        o.assignedDriverId || '',
        o.assignedDriverName || null,
        o.assignedDriverPhone || null,
        o.codCollectionMethod || null,
        o.collectedByDriverId || null,
        o.collectedByDriverName || null,
        o.collectedAt || null,
        buildOrderSearchText(o),
        o.createdAt,
        o.updatedAt,
      ],
    });
  }

  for (const pay of SEED_PAYMENTS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO payments (
              id, order_id, order_number, user_id, customer_name, method, amount, status,
              gateway_order_id, transaction_ref, is_demo_mode, reconciled,
              cod_collection_method, collected_by_driver_id, collected_by_driver_name,
              failure_reason, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        pay.id,
        pay.orderId,
        pay.orderNumber,
        pay.userId,
        pay.customerName,
        pay.method,
        pay.amount,
        pay.status,
        pay.gatewayOrderId || '',
        pay.transactionRef || '',
        pay.isDemoMode ? 1 : 0,
        pay.reconciled ? 1 : 0,
        pay.codCollectionMethod || null,
        pay.collectedByDriverId || null,
        pay.collectedByDriverName || null,
        null,
        pay.createdAt,
        pay.updatedAt,
      ],
    });
  }

  for (const m of SEED_MOVEMENTS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO inventory_movements (
              id, product_id, product_name, variant_id, variant_label, type, quantity_delta,
              previous_stock, new_stock, reason, actor_uid, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        m.id,
        m.productId,
        m.productName,
        m.variantId || null,
        m.variantLabel || null,
        m.type,
        m.quantityDelta,
        m.previousStock,
        m.newStock,
        m.reason,
        m.actorUid,
        m.createdAt,
      ],
    });
  }

  for (const a of SEED_AUDIT_LOGS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO audit_logs (
              id, actor_uid, actor_email, actor_role, action, target_collection, target_id, summary, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        a.id,
        a.actorUid,
        a.actorEmail,
        a.actorRole,
        a.action,
        a.targetCollection,
        a.targetId,
        a.summary,
        a.createdAt,
      ],
    });
  }

  const initialVersion = Date.now().toString(36);
  statements.push(
    {
      sql: `INSERT OR IGNORE INTO sync_meta (key, value, updated_at) VALUES ('schema_version', '1', ?)`,
      args: [now],
    },
    {
      sql: `INSERT OR IGNORE INTO sync_meta (key, value, updated_at) VALUES ('seeded_v1', 'true', ?)`,
      args: [now],
    },
    {
      sql: `INSERT OR IGNORE INTO sync_meta (key, value, updated_at) VALUES ('catalog_version', ?, ?)`,
      args: [initialVersion, now],
    },
    {
      sql: `INSERT OR IGNORE INTO sync_meta (key, value, updated_at) VALUES ('orders_version', ?, ?)`,
      args: [initialVersion, now],
    },
    {
      sql: `INSERT OR IGNORE INTO sync_meta (key, value, updated_at) VALUES ('server_secret', ?, ?)`,
      args: [randomHex(32), now],
    }
  );

  await db.batch(statements, 'write');
}

export async function getOrCreateServerSecret(db: Client, envSecret?: string): Promise<string> {
  if (envSecret && envSecret.trim().length >= 16) {
    return envSecret.trim();
  }
  await ensureDatabaseReady(db);
  const res = await db.execute({
    sql: `SELECT value FROM sync_meta WHERE key = 'server_secret' LIMIT 1`,
    args: [],
  });
  if (res.rows.length > 0 && typeof res.rows[0].value === 'string' && res.rows[0].value.length > 0) {
    return res.rows[0].value;
  }
  const fresh = randomHex(32);
  await db.execute({
    sql: `INSERT OR IGNORE INTO sync_meta (key, value, updated_at) VALUES ('server_secret', ?, ?)`,
    args: [fresh, new Date().toISOString()],
  });
  const check = await db.execute({
    sql: `SELECT value FROM sync_meta WHERE key = 'server_secret' LIMIT 1`,
    args: [],
  });
  return String(check.rows[0]?.value || fresh);
}

export async function bumpSyncVersion(
  db: Client,
  key: 'catalog_version' | 'orders_version'
): Promise<string> {
  const next = `${Date.now().toString(36)}-${randomHex(2)}`;
  const now = new Date().toISOString();
  await db.execute({
    sql: `INSERT INTO sync_meta (key, value, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key, next, now],
  });
  return next;
}
