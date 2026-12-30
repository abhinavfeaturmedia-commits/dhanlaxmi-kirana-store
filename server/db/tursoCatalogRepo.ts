import type { Client, InValue } from '@libsql/client/web';
import {
  DEFAULT_OWNERS,
  DEFAULT_STORE_SETTINGS,
  isBootstrappedOwnerEmail,
} from '../../src/data/storeConfig.ts';
import {
  makeCategorySlug,
  normalizeProductPricingAndStock,
  roundMoney,
} from '../../src/utils/pricing.ts';
import { sanitizeAndComputeOrderAddress, sanitizeCoords } from '../../src/utils/location.ts';
import type {
  AuditLogEntry,
  Banner,
  Category,
  Coupon,
  CustomerRecord,
  DeliveryZone,
  InventoryMovement,
  InventoryMovementType,
  Order,
  PaymentRecord,
  Product,
  RefundRecord,
  SavedAddress,
  CartItem,
  StaffMember,
  StoreSettings,
} from '../../src/types/commerce.ts';
import {
  buildCustomerSearchText,
  buildProductSearchText,
  rowToAddress,
  rowToAuditLog,
  rowToBanner,
  rowToCategory,
  rowToCoupon,
  rowToCustomer,
  rowToDeliveryZone,
  rowToMovement,
  rowToOrder,
  rowToPayment,
  rowToProduct,
  rowToRefund,
  rowToStaff,
  safeJsonParse,
  toPublicProduct,
} from './mappers.ts';
import { makeServerId } from './cryptoWeb.ts';
import { bumpSyncVersion, ensureDatabaseReady } from './seedAndBootstrap.ts';
import { queryAdminOverviewMetrics } from './overviewMetrics.ts';
import type { DashboardDateRange } from '../../src/utils/dashboardAnalytics.ts';

export interface VerifiedStaffActor {
  uid: string;
  email: string;
  role: StaffMember['role'];
  name: string;
}

export interface ProductQueryParams {
  categoryId?: string;
  search?: string;
  dietary?: string;
  inStock?: boolean;
  onlyDeals?: boolean;
  includeArchived?: boolean;
  activeOnly?: boolean;
  brand?: string;
  subcategory?: string;
  sort?: string;
  page?: number;
  limit?: number;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export class TursoCatalogRepo {
  constructor(protected readonly db: Client) {}

  public async getSyncVersions(): Promise<{ catalogVersion: string; ordersVersion: string }> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({
      sql: `SELECT key, value FROM sync_meta WHERE key IN ('catalog_version', 'orders_version')`,
      args: [],
    });
    let catalogVersion = '1';
    let ordersVersion = '1';
    for (const r of res.rows) {
      if (r.key === 'catalog_version') catalogVersion = String(r.value);
      if (r.key === 'orders_version') ordersVersion = String(r.value);
    }
    return { catalogVersion, ordersVersion };
  }

  public async getStoreSettings(): Promise<StoreSettings> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({
      sql: `SELECT data_json FROM store_settings WHERE id = 'default' LIMIT 1`,
      args: [],
    });
    if (res.rows.length === 0) return { ...DEFAULT_STORE_SETTINGS };
    return safeJsonParse<StoreSettings>(res.rows[0].data_json, { ...DEFAULT_STORE_SETTINGS });
  }

  public async getDeliveryZones(): Promise<DeliveryZone[]> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM delivery_zones`, args: [] });
    return res.rows.map(rowToDeliveryZone);
  }

  public async getCoupons(): Promise<Coupon[]> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM coupons`, args: [] });
    return res.rows.map(rowToCoupon);
  }

  public async getCategories(): Promise<Category[]> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({
      sql: `SELECT * FROM categories ORDER BY sort_order ASC`,
      args: [],
    });
    return res.rows.map(rowToCategory);
  }

  public async getAllStaff(): Promise<StaffMember[]> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM staff`, args: [] });
    return res.rows.map(rowToStaff);
  }

  public async getPublicCatalogPayload(productLimit = 120) {
    await ensureDatabaseReady(this.db);
    const safeLimit = Math.max(20, Math.min(300, productLimit));
    const nowIso = new Date().toISOString();
    const [
      catRes,
      prodRes,
      prodCountRes,
      banRes,
      cpnRes,
      zoneRes,
      setRes,
      reqRes,
      notRes,
      verRes,
    ] = await Promise.all([
      this.db.execute({ sql: `SELECT * FROM categories WHERE active = 1 ORDER BY sort_order ASC`, args: [] }),
      this.db.execute({
        sql: `SELECT * FROM products WHERE archived = 0 AND active = 1 ORDER BY is_popular DESC, is_best_seller DESC, is_featured_offer DESC, created_at ASC LIMIT ?`,
        args: [safeLimit],
      }),
      this.db.execute({ sql: `SELECT COUNT(*) AS cnt FROM products WHERE archived = 0 AND active = 1`, args: [] }),
      this.db.execute({ sql: `SELECT * FROM banners WHERE active = 1 ORDER BY sort_order ASC`, args: [] }),
      this.db.execute({ sql: `SELECT * FROM coupons WHERE active = 1 AND expires_at > ?`, args: [nowIso] }),
      this.db.execute({ sql: `SELECT * FROM delivery_zones WHERE active = 1`, args: [] }),
      this.db.execute({ sql: `SELECT data_json FROM store_settings WHERE id = 'default' LIMIT 1`, args: [] }),
      this.db.execute({
        sql: `SELECT product_id, COUNT(*) AS cnt FROM restock_requests GROUP BY product_id`,
        args: [],
      }),
      this.db.execute({
        sql: `SELECT product_id, product_name, restocked_at FROM restock_notices ORDER BY id DESC LIMIT 20`,
        args: [],
      }),
      this.db.execute({
        sql: `SELECT value FROM sync_meta WHERE key = 'catalog_version' LIMIT 1`,
        args: [],
      }),
    ]);

    const restockDemandCounts: Record<string, number> = {};
    for (const r of reqRes.rows) {
      restockDemandCounts[String(r.product_id)] = Number(r.cnt ?? 0);
    }

    return {
      products: prodRes.rows.map((r) => toPublicProduct(rowToProduct(r))),
      totalProducts: Number(prodCountRes.rows[0]?.cnt ?? prodRes.rows.length),
      categories: catRes.rows.map(rowToCategory),
      banners: banRes.rows.map(rowToBanner),
      coupons: cpnRes.rows.map(rowToCoupon),
      deliveryZones: zoneRes.rows.map(rowToDeliveryZone),
      storeSettings:
        setRes.rows.length > 0
          ? safeJsonParse<StoreSettings>(setRes.rows[0].data_json, DEFAULT_STORE_SETTINGS)
          : DEFAULT_STORE_SETTINGS,
      restockDemandCounts,
      restockedNotices: notRes.rows.map((r) => ({
        productId: String(r.product_id),
        productName: String(r.product_name),
        restockedAt: String(r.restocked_at),
      })),
      catalogVersion: String(verRes.rows[0]?.value || '1'),
    };
  }

  public async queryProducts(
    params: ProductQueryParams
  ): Promise<PaginatedResult<Product> & { brands: string[]; subcategories: string[] }> {
    await ensureDatabaseReady(this.db);
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 24));
    const offset = (page - 1) * limit;

    const clauses: string[] = [];
    const args: InValue[] = [];

    if (!params.includeArchived) clauses.push('archived = 0');
    if (params.activeOnly !== false) clauses.push('active = 1');

    if (params.categoryId && params.categoryId !== 'all') {
      if (params.categoryId === 'deals') {
        clauses.push('(is_featured_offer = 1 OR selling_price < mrp)');
      } else {
        clauses.push('category_id = ?');
        args.push(params.categoryId);
      }
    }

    if (params.dietary === 'veg') {
      clauses.push("(dietary_type IS NULL OR dietary_type != 'non_veg')");
    }
    if (params.inStock) {
      clauses.push('stock_qty > 0');
    }
    if (params.brand && params.brand !== 'all') {
      clauses.push('brand = ?');
      args.push(params.brand);
    }
    if (params.subcategory && params.subcategory !== 'all') {
      clauses.push('subcategory = ?');
      args.push(params.subcategory);
    }

    const q = (params.search || '').trim().toLowerCase();
    if (q) {
      const tokens = q.split(/\s+/).filter(Boolean).slice(0, 5);
      for (const t of tokens) {
        clauses.push('search_text LIKE ?');
        args.push(`%${t}%`);
      }
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    let orderSql = 'ORDER BY is_popular DESC, is_best_seller DESC, created_at DESC';
    if (params.sort === 'price_asc') orderSql = 'ORDER BY selling_price ASC';
    else if (params.sort === 'price_desc') orderSql = 'ORDER BY selling_price DESC';
    else if (params.sort === 'discount') {
      orderSql = 'ORDER BY CASE WHEN mrp > 0 THEN (mrp - selling_price) / mrp ELSE 0 END DESC';
    } else if (params.sort === 'newest') {
      orderSql = 'ORDER BY created_at DESC';
    }

    const [countRes, itemsRes, facetsRes] = await Promise.all([
      this.db.execute({ sql: `SELECT COUNT(*) AS cnt FROM products ${whereSql}`, args }),
      this.db.execute({
        sql: `SELECT * FROM products ${whereSql} ${orderSql} LIMIT ? OFFSET ?`,
        args: [...args, limit, offset],
      }),
      this.db.execute({
        sql: `SELECT DISTINCT brand, subcategory FROM products WHERE archived = 0 AND active = 1 ${
          params.categoryId && params.categoryId !== 'all' && params.categoryId !== 'deals'
            ? 'AND category_id = ?'
            : ''
        }`,
        args:
          params.categoryId && params.categoryId !== 'all' && params.categoryId !== 'deals'
            ? [params.categoryId]
            : [],
      }),
    ]);

    const brands = Array.from(
      new Set(facetsRes.rows.map((r) => String(r.brand || '')).filter(Boolean))
    ).sort();
    const subcategories = Array.from(
      new Set(facetsRes.rows.map((r) => String(r.subcategory || '')).filter(Boolean))
    ).sort();

    const total = Number(countRes.rows[0]?.cnt ?? 0);
    return {
      items: itemsRes.rows.map(rowToProduct),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      brands,
      subcategories,
    };
  }

  public async getProductsByIds(ids: string[]): Promise<Product[]> {
    await ensureDatabaseReady(this.db);
    const clean = Array.from(new Set(ids.map((i) => i.trim()).filter(Boolean))).slice(0, 100);
    if (clean.length === 0) return [];
    const placeholders = clean.map(() => '?').join(', ');
    const res = await this.db.execute({
      sql: `SELECT * FROM products WHERE id IN (${placeholders})`,
      args: clean,
    });
    return res.rows.map(rowToProduct);
  }

  public async findProductByBarcodeCandidates(candidates: string[]): Promise<Product | null> {
    await ensureDatabaseReady(this.db);
    const clean = Array.from(
      new Set(candidates.map((c) => c.trim()).filter((c) => c.length > 0 && c.length <= 64))
    ).slice(0, 10);
    if (clean.length === 0) return null;
    const placeholders = clean.map(() => '?').join(', ');
    const res = await this.db.execute({
      sql: `SELECT * FROM products WHERE barcode IN (${placeholders}) ORDER BY archived ASC, updated_at DESC LIMIT 1`,
      args: clean,
    });
    return res.rows.length > 0 ? rowToProduct(res.rows[0]) : null;
  }

  public async resolveStaffActor(authUser: {
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName?: string;
  }): Promise<VerifiedStaffActor | null> {
    await ensureDatabaseReady(this.db);
    const email = authUser.email.trim().toLowerCase();
    if (!authUser.emailVerified || !email) return null;
    if (isBootstrappedOwnerEmail(email)) {
      const matchedOwner = DEFAULT_OWNERS.find((s) => s.email.toLowerCase() === email);
      return {
        uid: authUser.uid,
        email,
        role: 'owner',
        name: authUser.displayName || matchedOwner?.name || 'Store Owner',
      };
    }

    const res = await this.db.execute({
      sql: `SELECT * FROM staff WHERE active = 1 AND (firebase_uid = ? OR LOWER(email) = ?) LIMIT 1`,
      args: [authUser.uid, email],
    });
    const staffRow = res.rows[0];
    if (!staffRow) return null;
    const matched = rowToStaff(staffRow);
    if (matched.firebaseUid !== authUser.uid) {
      await this.db.execute({
        sql: `UPDATE staff SET firebase_uid = ?, updated_at = ? WHERE id = ?`,
        args: [authUser.uid, new Date().toISOString(), matched.id],
      });
    }
    return {
      uid: authUser.uid,
      email,
      role: matched.role,
      name: matched.name,
    };
  }

  public async getStaffForActor(actor: VerifiedStaffActor): Promise<StaffMember[]> {
    const all = await this.getAllStaff();
    if (actor.role === 'owner') return all;
    return all.map(({ pinHash: _omit, ...rest }) => rest);
  }

  public async listAdminCustomers(params: {
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<CustomerRecord>> {
    await ensureDatabaseReady(this.db);
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 30));
    const offset = (page - 1) * limit;
    const q = (params.search || '').trim().toLowerCase();

    const clauses: string[] = [];
    const args: InValue[] = [];
    if (q) {
      clauses.push('search_text LIKE ?');
      args.push(`%${q}%`);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const [countRes, rowsRes] = await Promise.all([
      this.db.execute({ sql: `SELECT COUNT(*) AS cnt FROM customers ${whereSql}`, args }),
      this.db.execute({
        sql: `SELECT * FROM customers ${whereSql} ORDER BY COALESCE(last_order_at, created_at) DESC LIMIT ? OFFSET ?`,
        args: [...args, limit, offset],
      }),
    ]);

    const total = Number(countRes.rows[0]?.cnt ?? 0);
    return {
      items: rowsRes.rows.map(rowToCustomer),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  public async getCustomerOrdersByPhone(phone: string, limit = 50): Promise<Order[]> {
    await ensureDatabaseReady(this.db);
    const clean = phone.replace(/\D/g, '').slice(-10);
    if (!clean) return [];
    const res = await this.db.execute({
      sql: `SELECT * FROM orders WHERE customer_phone = ? ORDER BY created_at DESC LIMIT ?`,
      args: [clean, Math.max(1, Math.min(100, limit))],
    });
    return res.rows.map(rowToOrder);
  }

  public async listAdminOrders(params: {
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResult<Order> & { statusCounts: Record<string, number> }> {
    await ensureDatabaseReady(this.db);
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 30));
    const offset = (page - 1) * limit;

    const clauses: string[] = [];
    const args: InValue[] = [];
    if (params.status && params.status !== 'all') {
      clauses.push('status = ?');
      args.push(params.status);
    }
    const q = (params.search || '').trim().toLowerCase();
    if (q) {
      clauses.push('search_text LIKE ?');
      args.push(`%${q}%`);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const [countRes, rowsRes, statusGroupRes] = await Promise.all([
      this.db.execute({ sql: `SELECT COUNT(*) AS cnt FROM orders ${whereSql}`, args }),
      this.db.execute({
        sql: `SELECT * FROM orders ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        args: [...args, limit, offset],
      }),
      this.db.execute({ sql: `SELECT status, COUNT(*) AS cnt FROM orders GROUP BY status`, args: [] }),
    ]);

    const statusCounts: Record<string, number> = {};
    for (const r of statusGroupRes.rows) {
      statusCounts[String(r.status)] = Number(r.cnt ?? 0);
    }
    const total = Number(countRes.rows[0]?.cnt ?? 0);
    return {
      items: rowsRes.rows.map(rowToOrder),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      statusCounts,
    };
  }

  public async listAdminPayments(params: {
    method?: string;
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<
    PaginatedResult<PaymentRecord> & {
      summary: { verifiedUpiAmount: number; codAmount: number; refundedAmount: number };
    }
  > {
    await ensureDatabaseReady(this.db);
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 30));
    const offset = (page - 1) * limit;

    const clauses: string[] = [];
    const args: InValue[] = [];
    if (params.method && params.method !== 'all') {
      clauses.push('method = ?');
      args.push(params.method);
    }
    if (params.status && params.status !== 'all') {
      clauses.push('status = ?');
      args.push(params.status);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const [countRes, rowsRes, sumPayRes, sumRefRes] = await Promise.all([
      this.db.execute({ sql: `SELECT COUNT(*) AS cnt FROM payments ${whereSql}`, args }),
      this.db.execute({
        sql: `SELECT * FROM payments ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        args: [...args, limit, offset],
      }),
      this.db.execute({
        sql: `SELECT
                COALESCE(SUM(CASE WHEN method IN ('UPI', 'UPI_QR') AND status = 'success' THEN amount ELSE 0 END), 0) AS upi_total,
                COALESCE(SUM(CASE WHEN method = 'COD' THEN amount ELSE 0 END), 0) AS cod_total
              FROM payments`,
        args: [],
      }),
      this.db.execute({
        sql: `SELECT COALESCE(SUM(amount), 0) AS refunded_total FROM refunds`,
        args: [],
      }),
    ]);

    const total = Number(countRes.rows[0]?.cnt ?? 0);
    return {
      items: rowsRes.rows.map(rowToPayment),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      summary: {
        verifiedUpiAmount: roundMoney(Number(sumPayRes.rows[0]?.upi_total ?? 0)),
        codAmount: roundMoney(Number(sumPayRes.rows[0]?.cod_total ?? 0)),
        refundedAmount: roundMoney(Number(sumRefRes.rows[0]?.refunded_total ?? 0)),
      },
    };
  }

  public async listAdminMovements(params: { page?: number; limit?: number }): Promise<PaginatedResult<InventoryMovement>> {
    await ensureDatabaseReady(this.db);
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(params.limit) || 30));
    const offset = (page - 1) * limit;
    const [countRes, rowsRes] = await Promise.all([
      this.db.execute({ sql: `SELECT COUNT(*) AS cnt FROM inventory_movements`, args: [] }),
      this.db.execute({
        sql: `SELECT * FROM inventory_movements ORDER BY created_at DESC LIMIT ? OFFSET ?`,
        args: [limit, offset],
      }),
    ]);
    const total = Number(countRes.rows[0]?.cnt ?? 0);
    return {
      items: rowsRes.rows.map(rowToMovement),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  public async getAdminOverviewMetrics(params: {
    range?: DashboardDateRange;
    customStart?: string;
    customEnd?: string;
    tzOffsetMins?: number;
  }) {
    return queryAdminOverviewMetrics(this.db, params);
  }

  public async getAdminSnapshotForStaff(actor: VerifiedStaffActor) {
    await ensureDatabaseReady(this.db);
    const canSeeFinance =
      actor.role === 'owner' || actor.role === 'manager' || actor.role === 'order_manager';
    const canSeeInventory =
      actor.role === 'owner' || actor.role === 'manager' || actor.role === 'inventory_manager';
    const canSeeAudit = actor.role === 'owner' || actor.role === 'manager';

    const [
      ordersRes,
      paymentsRes,
      refundsRes,
      customersRes,
      movementsRes,
      auditRes,
      reqRes,
      custCountRes,
      ordCountRes,
      staff,
    ] = await Promise.all([
      canSeeFinance
        ? this.db.execute({ sql: `SELECT * FROM orders ORDER BY created_at DESC LIMIT 150`, args: [] })
        : Promise.resolve({ rows: [] }),
      canSeeFinance
        ? this.db.execute({ sql: `SELECT * FROM payments ORDER BY created_at DESC LIMIT 150`, args: [] })
        : Promise.resolve({ rows: [] }),
      canSeeFinance
        ? this.db.execute({ sql: `SELECT * FROM refunds ORDER BY created_at DESC LIMIT 100`, args: [] })
        : Promise.resolve({ rows: [] }),
      canSeeFinance
        ? this.db.execute({
            sql: `SELECT * FROM customers ORDER BY COALESCE(last_order_at, created_at) DESC LIMIT 150`,
            args: [],
          })
        : Promise.resolve({ rows: [] }),
      canSeeInventory
        ? this.db.execute({
            sql: `SELECT * FROM inventory_movements ORDER BY created_at DESC LIMIT 120`,
            args: [],
          })
        : Promise.resolve({ rows: [] }),
      canSeeAudit
        ? this.db.execute({ sql: `SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100`, args: [] })
        : Promise.resolve({ rows: [] }),
      this.db.execute({ sql: `SELECT product_id, shopper_key FROM restock_requests`, args: [] }),
      canSeeFinance
        ? this.db.execute({ sql: `SELECT COUNT(*) AS cnt FROM customers`, args: [] })
        : Promise.resolve({ rows: [{ cnt: 0 }] }),
      canSeeFinance
        ? this.db.execute({ sql: `SELECT COUNT(*) AS cnt FROM orders`, args: [] })
        : Promise.resolve({ rows: [{ cnt: 0 }] }),
      this.getStaffForActor(actor),
    ]);

    const restockRequests: Record<string, string[]> = {};
    for (const r of reqRes.rows) {
      const pid = String(r.product_id);
      if (!restockRequests[pid]) restockRequests[pid] = [];
      restockRequests[pid].push(String(r.shopper_key));
    }

    return {
      role: actor.role,
      orders: ordersRes.rows.map(rowToOrder),
      payments: paymentsRes.rows.map(rowToPayment),
      refunds: refundsRes.rows.map(rowToRefund),
      customers: customersRes.rows.map(rowToCustomer),
      movements: movementsRes.rows.map(rowToMovement),
      auditLogs: auditRes.rows.map(rowToAuditLog),
      staff,
      restockRequests,
      counts: {
        totalCustomers: Number(custCountRes.rows[0]?.cnt ?? 0),
        totalOrders: Number(ordCountRes.rows[0]?.cnt ?? 0),
      },
    };
  }

  // ==================== CATALOG & STAFF MUTATIONS ====================

  public async upsertProduct(product: Product, actor: VerifiedStaffActor): Promise<Product> {
    await ensureDatabaseReady(this.db);
    const now = new Date().toISOString();
    const id = product.id?.trim() || makeServerId('prod');
    const clean = normalizeProductPricingAndStock({
      ...product,
      id,
      createdAt: product.createdAt || now,
      updatedAt: now,
    });

    const prevRes = await this.db.execute({
      sql: `SELECT stock_qty FROM products WHERE id = ? LIMIT 1`,
      args: [id],
    });
    const prevStock = prevRes.rows.length > 0 ? Number(prevRes.rows[0].stock_qty ?? 0) : 0;

    const catRes = await this.db.execute({
      sql: `SELECT name FROM categories WHERE id = ? LIMIT 1`,
      args: [clean.categoryId],
    });
    const catName = String(catRes.rows[0]?.name || '');

    await this.db.execute({
      sql: `INSERT INTO products (
              id, name, description, category_id, brand, sku, barcode, image_url, unit,
              mrp, purchase_price, selling_price, tax_percent, stock_qty, min_stock_threshold,
              variants_json, tags_json, is_popular, is_best_seller, is_featured_offer,
              active, archived, dietary_type, rating, review_count, attribute_badges_json,
              is_lowest_price_30d, search_aliases_json, subcategory, search_text, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name, description = excluded.description, category_id = excluded.category_id,
              brand = excluded.brand, sku = excluded.sku, barcode = excluded.barcode, image_url = excluded.image_url,
              unit = excluded.unit, mrp = excluded.mrp, purchase_price = excluded.purchase_price,
              selling_price = excluded.selling_price, tax_percent = excluded.tax_percent,
              stock_qty = excluded.stock_qty, min_stock_threshold = excluded.min_stock_threshold,
              variants_json = excluded.variants_json, tags_json = excluded.tags_json,
              is_popular = excluded.is_popular, is_best_seller = excluded.is_best_seller,
              is_featured_offer = excluded.is_featured_offer, active = excluded.active, archived = excluded.archived,
              dietary_type = excluded.dietary_type, rating = excluded.rating, review_count = excluded.review_count,
              attribute_badges_json = excluded.attribute_badges_json, is_lowest_price_30d = excluded.is_lowest_price_30d,
              search_aliases_json = excluded.search_aliases_json, subcategory = excluded.subcategory,
              search_text = excluded.search_text, updated_at = excluded.updated_at`,
      args: [
        clean.id,
        clean.name,
        clean.description || '',
        clean.categoryId,
        clean.brand || '',
        clean.sku,
        clean.barcode || null,
        clean.imageUrl || '',
        clean.unit,
        clean.mrp,
        clean.purchasePrice,
        clean.sellingPrice,
        clean.taxPercent,
        clean.stockQty,
        clean.minStockThreshold,
        JSON.stringify(clean.variants || []),
        JSON.stringify(clean.tags || []),
        clean.isPopular ? 1 : 0,
        clean.isBestSeller ? 1 : 0,
        clean.isFeaturedOffer ? 1 : 0,
        clean.active ? 1 : 0,
        clean.archived ? 1 : 0,
        clean.dietaryType || 'veg',
        clean.rating ?? null,
        clean.reviewCount ?? null,
        clean.attributeBadges ? JSON.stringify(clean.attributeBadges) : null,
        clean.isLowestPrice30d ? 1 : 0,
        clean.searchAliases ? JSON.stringify(clean.searchAliases) : null,
        clean.subcategory || null,
        buildProductSearchText(clean, catName),
        clean.createdAt,
        clean.updatedAt,
      ],
    });

    if (prevRes.rows.length > 0 && prevStock <= 0 && clean.stockQty > 0) {
      await this.recordRestockNoticeIfNeeded(clean.id, clean.name, now);
    }
    await this.recordAudit(
      actor.uid,
      actor.email,
      actor.role,
      'PRODUCT_SAVED',
      'products',
      clean.id,
      `Saved product ${clean.name} (₹${clean.sellingPrice})`
    );
    await bumpSyncVersion(this.db, 'catalog_version');
    return clean;
  }

  public async deleteOrArchiveProduct(
    productId: string,
    archiveOnly: boolean,
    actor: VerifiedStaffActor
  ): Promise<{ archived?: boolean; deleted?: boolean; product?: Product } | null> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM products WHERE id = ? LIMIT 1`, args: [productId] });
    if (res.rows.length === 0) return null;
    const existing = rowToProduct(res.rows[0]);
    const now = new Date().toISOString();

    if (archiveOnly) {
      const nextArchived = !existing.archived;
      await this.db.execute({
        sql: `UPDATE products SET archived = ?, active = ?, updated_at = ? WHERE id = ?`,
        args: [nextArchived ? 1 : 0, nextArchived ? 0 : 1, now, productId],
      });
      await this.recordAudit(
        actor.uid,
        actor.email,
        actor.role,
        'PRODUCT_ARCHIVED',
        'products',
        productId,
        `${nextArchived ? 'Archived' : 'Restored'} ${existing.name}`
      );
      await bumpSyncVersion(this.db, 'catalog_version');
      return {
        archived: nextArchived,
        product: { ...existing, archived: nextArchived, active: !nextArchived, updatedAt: now },
      };
    }

    await this.db.execute({ sql: `DELETE FROM products WHERE id = ?`, args: [productId] });
    await this.recordAudit(
      actor.uid,
      actor.email,
      actor.role,
      'PRODUCT_DELETED',
      'products',
      productId,
      `Deleted product ${existing.name}`
    );
    await bumpSyncVersion(this.db, 'catalog_version');
    return { deleted: true };
  }

  public async bulkImportProducts(products: Product[], actor: VerifiedStaffActor): Promise<number> {
    await ensureDatabaseReady(this.db);
    if (products.length === 0) return 0;
    const catRes = await this.db.execute({ sql: `SELECT id, name FROM categories`, args: [] });
    const catMap = new Map(catRes.rows.map((r) => [String(r.id), String(r.name)]));
    const now = new Date().toISOString();

    const stmts = products.map((raw) => {
      const p = normalizeProductPricingAndStock({
        ...raw,
        id: raw.id || makeServerId('prod'),
        createdAt: raw.createdAt || now,
        updatedAt: now,
      });
      return {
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
          buildProductSearchText(p, catMap.get(p.categoryId) || ''),
          p.createdAt,
          p.updatedAt,
        ],
      };
    });

    await this.db.batch(stmts, 'write');
    await this.recordAudit(
      actor.uid,
      actor.email,
      actor.role,
      'PRODUCTS_BULK_IMPORT',
      'products',
      'csv-import',
      `Imported ${products.length} products via CSV`
    );
    await bumpSyncVersion(this.db, 'catalog_version');
    return products.length;
  }

  public async adjustInventory(
    params: {
      productId: string;
      variantId?: string;
      type: InventoryMovementType;
      quantity: number;
      reason: string;
    },
    actor: VerifiedStaffActor
  ): Promise<{ product: Product; movement: InventoryMovement } | null> {
    await ensureDatabaseReady(this.db);
    const qty = Math.max(1, Math.floor(Number(params.quantity) || 0));
    const tx = await this.db.transaction('write');
    try {
      const prodRes = await tx.execute({
        sql: `SELECT * FROM products WHERE id = ? LIMIT 1`,
        args: [params.productId],
      });
      if (prodRes.rows.length === 0) {
        await tx.rollback();
        return null;
      }
      const prod = rowToProduct(prodRes.rows[0]);
      const delta = params.type === 'stock_in' ? qty : -qty;
      const now = new Date().toISOString();

      let targetVariantLabel = prod.unit;
      const nextVariants = prod.variants.map((v, idx) => {
        if (params.variantId ? v.id === params.variantId : idx === 0) {
          targetVariantLabel = v.label;
          return { ...v, stockQty: Math.max(0, v.stockQty + delta) };
        }
        return v;
      });
      const nextTopStock =
        nextVariants.length > 0
          ? nextVariants.reduce((maxQ, v) => Math.max(maxQ, v.stockQty), 0)
          : Math.max(0, prod.stockQty + delta);

      const updatedProd = normalizeProductPricingAndStock({
        ...prod,
        stockQty: nextTopStock,
        variants: nextVariants,
        updatedAt: now,
      });

      const movement: InventoryMovement = {
        id: makeServerId('mov'),
        productId: prod.id,
        productName: prod.name,
        variantId: params.variantId || prod.variants[0]?.id,
        variantLabel: targetVariantLabel,
        type: params.type,
        quantityDelta: delta,
        previousStock: prod.stockQty,
        newStock: updatedProd.stockQty,
        reason: params.reason.trim() || params.type,
        actorUid: actor.uid,
        createdAt: now,
      };

      await tx.execute({
        sql: `UPDATE products SET stock_qty = ?, variants_json = ?, updated_at = ? WHERE id = ?`,
        args: [updatedProd.stockQty, JSON.stringify(updatedProd.variants), now, prod.id],
      });
      await tx.execute({
        sql: `INSERT INTO inventory_movements (
                id, product_id, product_name, variant_id, variant_label, type, quantity_delta,
                previous_stock, new_stock, reason, actor_uid, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          movement.id,
          movement.productId,
          movement.productName,
          movement.variantId || null,
          movement.variantLabel || null,
          movement.type,
          movement.quantityDelta,
          movement.previousStock,
          movement.newStock,
          movement.reason,
          movement.actorUid,
          movement.createdAt,
        ],
      });
      await tx.commit();

      if (prod.stockQty <= 0 && updatedProd.stockQty > 0) {
        await this.recordRestockNoticeIfNeeded(prod.id, prod.name, now);
      }
      await this.recordAudit(
        actor.uid,
        actor.email,
        actor.role,
        'INVENTORY_ADJUSTED',
        'inventory_movements',
        movement.id,
        `${prod.name} (${delta > 0 ? `+${delta}` : delta}): ${movement.reason}`
      );
      await bumpSyncVersion(this.db, 'catalog_version');
      return { product: updatedProd, movement };
    } catch (err) {
      await tx.rollback().catch(() => {});
      throw err;
    }
  }

  public async upsertCategory(category: Category, actor: VerifiedStaffActor): Promise<Category> {
    await ensureDatabaseReady(this.db);
    const now = new Date().toISOString();
    const id = category.id?.trim() || makeServerId('cat');
    const clean: Category = {
      ...category,
      id,
      slug: makeCategorySlug(category.name, category.slug, id),
      createdAt: category.createdAt || now,
      updatedAt: now,
    };
    await this.db.execute({
      sql: `INSERT INTO categories (id, name, slug, description, image_url, accent_tint, group_name, sort_order, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name, slug = excluded.slug, description = excluded.description,
              image_url = excluded.image_url, accent_tint = excluded.accent_tint, group_name = excluded.group_name,
              sort_order = excluded.sort_order, active = excluded.active, updated_at = excluded.updated_at`,
      args: [
        clean.id,
        clean.name,
        clean.slug,
        clean.description || '',
        clean.imageUrl || '',
        clean.accentTint || '',
        clean.group || null,
        clean.sortOrder ?? 0,
        clean.active ? 1 : 0,
        clean.createdAt,
        clean.updatedAt,
      ],
    });
    await this.recordAudit(actor.uid, actor.email, actor.role, 'CATEGORY_SAVED', 'categories', clean.id, `Saved category ${clean.name}`);
    await bumpSyncVersion(this.db, 'catalog_version');
    return clean;
  }

  public async reorderCategory(categoryId: string, direction: 'up' | 'down'): Promise<Category[]> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({ sql: `SELECT * FROM categories ORDER BY sort_order ASC`, args: [] });
    const sorted = res.rows.map(rowToCategory);
    const idx = sorted.findIndex((c) => c.id === categoryId);
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sorted.length) return sorted;

    const a = sorted[idx];
    const b = sorted[swapIdx];
    const now = new Date().toISOString();
    await this.db.batch(
      [
        { sql: `UPDATE categories SET sort_order = ?, updated_at = ? WHERE id = ?`, args: [b.sortOrder, now, a.id] },
        { sql: `UPDATE categories SET sort_order = ?, updated_at = ? WHERE id = ?`, args: [a.sortOrder, now, b.id] },
      ],
      'write'
    );
    await bumpSyncVersion(this.db, 'catalog_version');
    const nextRes = await this.db.execute({ sql: `SELECT * FROM categories ORDER BY sort_order ASC`, args: [] });
    return nextRes.rows.map(rowToCategory);
  }

  public async deleteCategory(categoryId: string, actor: VerifiedStaffActor): Promise<boolean> {
    await ensureDatabaseReady(this.db);
    const prodCheck = await this.db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM products WHERE category_id = ? AND archived = 0`,
      args: [categoryId],
    });
    if (Number(prodCheck.rows[0]?.cnt ?? 0) > 0) return false;
    await this.db.execute({ sql: `DELETE FROM categories WHERE id = ?`, args: [categoryId] });
    await this.recordAudit(actor.uid, actor.email, actor.role, 'CATEGORY_DELETED', 'categories', categoryId, `Deleted category ${categoryId}`);
    await bumpSyncVersion(this.db, 'catalog_version');
    return true;
  }

  public async upsertDeliveryZone(zone: DeliveryZone): Promise<DeliveryZone> {
    await ensureDatabaseReady(this.db);
    const cleanPin = String(zone.pincode || '').replace(/\D/g, '').slice(0, 6);
    if (!/^[1-9][0-9]{5}$/.test(cleanPin)) {
      throw new Error('Enter a valid 6-digit Indian PIN code.');
    }
    const existingByPin = await this.db.execute({
      sql: `SELECT id FROM delivery_zones WHERE pincode = ? LIMIT 1`,
      args: [cleanPin],
    });
    const matchedId = existingByPin.rows[0]?.id ? String(existingByPin.rows[0].id) : '';
    const clean: DeliveryZone = {
      ...zone,
      id: matchedId || zone.id?.trim() || `zone-${cleanPin}`,
      pincode: cleanPin,
      areaName: String(zone.areaName || `PIN ${cleanPin}`).trim(),
      deliveryFee: Math.max(0, Number(zone.deliveryFee) || 0),
      freeDeliveryThreshold: Math.max(0, Number(zone.freeDeliveryThreshold) || 0),
      minOrderValue: Math.max(0, Number(zone.minOrderValue) || 0),
      estimatedMins: Math.max(5, Math.round(Number(zone.estimatedMins) || 180)),
      active: Boolean(zone.active),
    };
    await this.db.execute({
      sql: `INSERT INTO delivery_zones (id, pincode, area_name, delivery_fee, free_delivery_threshold, min_order_value, estimated_mins, active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              pincode = excluded.pincode, area_name = excluded.area_name, delivery_fee = excluded.delivery_fee,
              free_delivery_threshold = excluded.free_delivery_threshold, min_order_value = excluded.min_order_value,
              estimated_mins = excluded.estimated_mins, active = excluded.active`,
      args: [
        clean.id,
        clean.pincode,
        clean.areaName,
        clean.deliveryFee,
        clean.freeDeliveryThreshold,
        clean.minOrderValue,
        clean.estimatedMins,
        clean.active ? 1 : 0,
      ],
    });
    await bumpSyncVersion(this.db, 'catalog_version');
    return clean;
  }

  public async deleteDeliveryZone(zoneId: string): Promise<void> {
    await ensureDatabaseReady(this.db);
    await this.db.execute({ sql: `DELETE FROM delivery_zones WHERE id = ?`, args: [zoneId] });
    await bumpSyncVersion(this.db, 'catalog_version');
  }

  public async upsertCoupon(coupon: Coupon): Promise<Coupon> {
    await ensureDatabaseReady(this.db);
    const clean: Coupon = {
      ...coupon,
      id: coupon.id?.trim() || makeServerId('cpn'),
      code: coupon.code.toUpperCase().trim(),
      createdAt: coupon.createdAt || new Date().toISOString(),
    };
    await this.db.execute({
      sql: `INSERT INTO coupons (id, code, title, discount_type, discount_value, max_discount, min_order_value, scope_type, scope_id, expires_at, active, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              code = excluded.code, title = excluded.title, discount_type = excluded.discount_type,
              discount_value = excluded.discount_value, max_discount = excluded.max_discount,
              min_order_value = excluded.min_order_value, scope_type = excluded.scope_type,
              scope_id = excluded.scope_id, expires_at = excluded.expires_at, active = excluded.active`,
      args: [
        clean.id,
        clean.code,
        clean.title,
        clean.discountType,
        clean.discountValue,
        clean.maxDiscount ?? null,
        clean.minOrderValue,
        clean.scopeType,
        clean.scopeId || null,
        clean.expiresAt,
        clean.active ? 1 : 0,
        clean.createdAt,
      ],
    });
    await bumpSyncVersion(this.db, 'catalog_version');
    return clean;
  }

  public async deleteCoupon(couponId: string): Promise<void> {
    await ensureDatabaseReady(this.db);
    await this.db.execute({ sql: `DELETE FROM coupons WHERE id = ?`, args: [couponId] });
    await bumpSyncVersion(this.db, 'catalog_version');
  }

  public async upsertBanner(banner: Banner): Promise<Banner> {
    await ensureDatabaseReady(this.db);
    const clean: Banner = { ...banner, id: banner.id?.trim() || makeServerId('ban') };
    await this.db.execute({
      sql: `INSERT INTO banners (id, title, subtitle, cta_label, target_category_id, image_url, sort_order, active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title, subtitle = excluded.subtitle, cta_label = excluded.cta_label,
              target_category_id = excluded.target_category_id, image_url = excluded.image_url,
              sort_order = excluded.sort_order, active = excluded.active`,
      args: [
        clean.id,
        clean.title,
        clean.subtitle,
        clean.ctaLabel,
        clean.targetCategoryId || null,
        clean.imageUrl,
        clean.sortOrder ?? 0,
        clean.active ? 1 : 0,
      ],
    });
    await bumpSyncVersion(this.db, 'catalog_version');
    return clean;
  }

  public async deleteBanner(bannerId: string): Promise<void> {
    await ensureDatabaseReady(this.db);
    await this.db.execute({ sql: `DELETE FROM banners WHERE id = ?`, args: [bannerId] });
    await bumpSyncVersion(this.db, 'catalog_version');
  }

  public async updateStoreSettings(next: Partial<StoreSettings>, actor: VerifiedStaffActor): Promise<StoreSettings> {
    await ensureDatabaseReady(this.db);
    const current = await this.getStoreSettings();
    const rawRadius = next.deliveryRadiusKm !== undefined ? Number(next.deliveryRadiusKm) : current.deliveryRadiusKm;
    const safeRadius = Number.isFinite(rawRadius) && rawRadius >= 0.5 ? Math.round(rawRadius * 10) / 10 : Math.max(0.5, Number(current.deliveryRadiusKm) || 5);
    const hasIncomingCoords = next.storeLat !== undefined || next.storeLng !== undefined;
    const cleanIncomingCoords = hasIncomingCoords
      ? sanitizeCoords(
          next.storeLat !== undefined ? next.storeLat : current.storeLat,
          next.storeLng !== undefined ? next.storeLng : current.storeLng
        )
      : null;
    const fallbackCoords = sanitizeCoords(current.storeLat, current.storeLng);
    const resolvedCoords = cleanIncomingCoords || fallbackCoords;

    const merged: StoreSettings = {
      ...current,
      ...next,
      deliveryRadiusKm: safeRadius,
      ...(resolvedCoords ? { storeLat: resolvedCoords.lat, storeLng: resolvedCoords.lng } : {}),
      enforceDeliveryRadius:
        next.enforceDeliveryRadius !== undefined
          ? Boolean(next.enforceDeliveryRadius)
          : Boolean(current.enforceDeliveryRadius),
      updatedAt: new Date().toISOString(),
    };
    await this.db.execute({
      sql: `INSERT INTO store_settings (id, data_json, updated_at) VALUES ('default', ?, ?)
            ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`,
      args: [JSON.stringify(merged), merged.updatedAt],
    });
    await this.recordAudit(actor.uid, actor.email, actor.role, 'SETTINGS_UPDATED', 'store_settings', 'default', `Updated store settings (${merged.storeName})`);
    await bumpSyncVersion(this.db, 'catalog_version');
    return merged;
  }

  public async upsertStaffMember(member: StaffMember, actor: VerifiedStaffActor): Promise<StaffMember> {
    await ensureDatabaseReady(this.db);
    const now = new Date().toISOString();
    const id = member.id?.trim() || makeServerId('staff');
    const clean: StaffMember = {
      ...member,
      id,
      email: member.email.toLowerCase().trim(),
      createdAt: member.createdAt || now,
      updatedAt: now,
    };
    await this.db.execute({
      sql: `INSERT INTO staff (id, firebase_uid, email, name, phone, pin_hash, role, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              firebase_uid = excluded.firebase_uid, email = excluded.email, name = excluded.name,
              phone = excluded.phone, pin_hash = COALESCE(excluded.pin_hash, staff.pin_hash),
              role = excluded.role, active = excluded.active, updated_at = excluded.updated_at`,
      args: [
        clean.id,
        clean.firebaseUid || null,
        clean.email,
        clean.name,
        clean.phone || null,
        clean.pinHash || null,
        clean.role,
        clean.active ? 1 : 0,
        clean.createdAt,
        clean.updatedAt,
      ],
    });
    await this.recordAudit(actor.uid, actor.email, actor.role, 'STAFF_SAVED', 'staff', clean.id, `Updated staff ${clean.email} (${clean.role})`);
    await bumpSyncVersion(this.db, 'orders_version');
    return clean;
  }

  public async deleteStaffMember(staffId: string, actor: VerifiedStaffActor): Promise<void> {
    await ensureDatabaseReady(this.db);
    await this.db.execute({ sql: `DELETE FROM staff WHERE id = ?`, args: [staffId] });
    await this.recordAudit(actor.uid, actor.email, actor.role, 'STAFF_REMOVED', 'staff', staffId, `Removed staff ${staffId}`);
    await bumpSyncVersion(this.db, 'orders_version');
  }

  // ==================== USER ADDRESSES, CARTS, PREFS, RESTOCK ====================

  public async getCustomerAddresses(userId: string): Promise<SavedAddress[]> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({
      sql: `SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC LIMIT 30`,
      args: [userId],
    });
    return res.rows.map(rowToAddress);
  }

  public async upsertCustomerAddress(
    userId: string,
    address: Omit<SavedAddress, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): Promise<SavedAddress> {
    await ensureDatabaseReady(this.db);
    const now = new Date().toISOString();
    const id = address.id?.trim() || makeServerId('addr');
    const settings = await this.getStoreSettings();
    const sanitized = sanitizeAndComputeOrderAddress(address, settings);
    const clean: SavedAddress = {
      ...sanitized,
      id,
      userId,
      createdAt: now,
      updatedAt: now,
    };
    const stmts = [];
    if (clean.isDefault) {
      stmts.push({ sql: `UPDATE addresses SET is_default = 0 WHERE user_id = ?`, args: [userId] });
    }
    stmts.push({
      sql: `INSERT INTO addresses (id, user_id, label, full_name, phone, house_flat, street, area, city, pincode, landmark, instructions, is_default, lat, lng, distance_km, location_source, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              label = excluded.label, full_name = excluded.full_name, phone = excluded.phone,
              house_flat = excluded.house_flat, street = excluded.street, area = excluded.area,
              city = excluded.city, pincode = excluded.pincode, landmark = excluded.landmark,
              instructions = excluded.instructions, is_default = excluded.is_default,
              lat = excluded.lat, lng = excluded.lng, distance_km = excluded.distance_km,
              location_source = excluded.location_source, updated_at = excluded.updated_at
            WHERE addresses.user_id = excluded.user_id`,
      args: [
        clean.id,
        clean.userId,
        clean.label || 'Home',
        clean.fullName,
        clean.phone,
        clean.houseFlat,
        clean.street,
        clean.area,
        clean.city,
        clean.pincode,
        clean.landmark || null,
        clean.instructions || null,
        clean.isDefault ? 1 : 0,
        clean.lat ?? null,
        clean.lng ?? null,
        clean.distanceKm ?? null,
        clean.locationSource || null,
        clean.createdAt,
        clean.updatedAt,
      ],
    });
    await this.db.batch(stmts, 'write');
    return clean;
  }

  public async deleteCustomerAddress(userId: string, addressId: string): Promise<void> {
    await ensureDatabaseReady(this.db);
    await this.db.execute({
      sql: `DELETE FROM addresses WHERE id = ? AND user_id = ?`,
      args: [addressId, userId],
    });
  }

  public async getCustomerCart(userId: string): Promise<{ items: CartItem[]; couponCode: string }> {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({
      sql: `SELECT items_json, coupon_code FROM carts WHERE user_id = ? LIMIT 1`,
      args: [userId],
    });
    if (res.rows.length === 0) return { items: [], couponCode: '' };
    return {
      items: safeJsonParse<CartItem[]>(res.rows[0].items_json, []),
      couponCode: String(res.rows[0].coupon_code || ''),
    };
  }

  public async saveCustomerCart(userId: string, items: CartItem[], couponCode: string): Promise<void> {
    await ensureDatabaseReady(this.db);
    await this.db.execute({
      sql: `INSERT INTO carts (user_id, items_json, coupon_code, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET items_json = excluded.items_json, coupon_code = excluded.coupon_code, updated_at = excluded.updated_at`,
      args: [userId, JSON.stringify(items), couponCode || '', new Date().toISOString()],
    });
  }

  public async getUserPreferences(userId: string) {
    await ensureDatabaseReady(this.db);
    const res = await this.db.execute({
      sql: `SELECT * FROM user_preferences WHERE user_id = ? LIMIT 1`,
      args: [userId],
    });
    if (res.rows.length === 0) return null;
    const r = res.rows[0];
    return {
      wishlistIds: safeJsonParse<string[]>(r.wishlist_json, []),
      bookmarkedRecipeIds: safeJsonParse<string[]>(r.bookmarked_recipes_json, []),
      notifyOutOfStockIds: safeJsonParse<string[]>(r.notify_out_of_stock_json, []),
      vegOnlyPreference: Boolean(Number(r.veg_only ?? 0)),
    };
  }

  public async saveUserPreferences(
    userId: string,
    prefs: {
      wishlistIds?: string[];
      bookmarkedRecipeIds?: string[];
      notifyOutOfStockIds?: string[];
      vegOnlyPreference?: boolean;
    }
  ): Promise<void> {
    await ensureDatabaseReady(this.db);
    const existing = await this.getUserPreferences(userId);
    const merged = {
      wishlistIds: prefs.wishlistIds ?? existing?.wishlistIds ?? [],
      bookmarkedRecipeIds: prefs.bookmarkedRecipeIds ?? existing?.bookmarkedRecipeIds ?? [],
      notifyOutOfStockIds: prefs.notifyOutOfStockIds ?? existing?.notifyOutOfStockIds ?? [],
      vegOnlyPreference: prefs.vegOnlyPreference ?? existing?.vegOnlyPreference ?? false,
    };
    await this.db.execute({
      sql: `INSERT INTO user_preferences (user_id, wishlist_json, bookmarked_recipes_json, notify_out_of_stock_json, veg_only, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
              wishlist_json = excluded.wishlist_json,
              bookmarked_recipes_json = excluded.bookmarked_recipes_json,
              notify_out_of_stock_json = excluded.notify_out_of_stock_json,
              veg_only = excluded.veg_only,
              updated_at = excluded.updated_at`,
      args: [
        userId,
        JSON.stringify(merged.wishlistIds),
        JSON.stringify(merged.bookmarkedRecipeIds),
        JSON.stringify(merged.notifyOutOfStockIds),
        merged.vegOnlyPreference ? 1 : 0,
        new Date().toISOString(),
      ],
    });
  }

  public async toggleRestockInterest(
    productId: string,
    shopperKey: string
  ): Promise<{ subscribed: boolean; count: number }> {
    await ensureDatabaseReady(this.db);
    const existing = await this.db.execute({
      sql: `SELECT 1 FROM restock_requests WHERE product_id = ? AND shopper_key = ? LIMIT 1`,
      args: [productId, shopperKey],
    });
    const subscribed = existing.rows.length === 0;
    if (subscribed) {
      await this.db.execute({
        sql: `INSERT OR IGNORE INTO restock_requests (product_id, shopper_key, created_at) VALUES (?, ?, ?)`,
        args: [productId, shopperKey, new Date().toISOString()],
      });
    } else {
      await this.db.execute({
        sql: `DELETE FROM restock_requests WHERE product_id = ? AND shopper_key = ?`,
        args: [productId, shopperKey],
      });
    }
    const countRes = await this.db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM restock_requests WHERE product_id = ?`,
      args: [productId],
    });
    return { subscribed, count: Number(countRes.rows[0]?.cnt ?? 0) };
  }

  protected async recordRestockNoticeIfNeeded(
    productId: string,
    productName: string,
    when: string
  ): Promise<void> {
    const waiters = await this.db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM restock_requests WHERE product_id = ?`,
      args: [productId],
    });
    if (Number(waiters.rows[0]?.cnt ?? 0) > 0) {
      await this.db.execute({
        sql: `INSERT INTO restock_notices (product_id, product_name, restocked_at) VALUES (?, ?, ?)`,
        args: [productId, productName, when],
      });
    }
  }

  public async syncAdminState(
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
  ): Promise<{ ok: true; updated: string[] }> {
    await ensureDatabaseReady(this.db);
    const updated: string[] = [];
    const canInventory =
      actor.role === 'owner' || actor.role === 'manager' || actor.role === 'inventory_manager';
    const canManageStore = actor.role === 'owner' || actor.role === 'manager';

    if (canInventory && Array.isArray(payload.categories)) {
      for (const c of payload.categories) {
        await this.upsertCategory(c, actor);
      }
      updated.push('categories');
    }
    if (canInventory && Array.isArray(payload.products)) {
      for (const p of payload.products) {
        await this.upsertProduct(p, actor);
      }
      updated.push('products');
    }
    if (canInventory && Array.isArray(payload.movements)) {
      const stmts = payload.movements.map((m) => ({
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
      }));
      if (stmts.length > 0) await this.db.batch(stmts, 'write');
      updated.push('movements');
    }
    if (canManageStore && Array.isArray(payload.banners)) {
      for (const b of payload.banners) await this.upsertBanner(b);
      updated.push('banners');
    }
    if (canManageStore && Array.isArray(payload.coupons)) {
      for (const c of payload.coupons) await this.upsertCoupon(c);
      updated.push('coupons');
    }
    if (canManageStore && Array.isArray(payload.deliveryZones)) {
      for (const z of payload.deliveryZones) await this.upsertDeliveryZone(z);
      updated.push('deliveryZones');
    }
    if (canManageStore && payload.storeSettings?.storeName) {
      await this.updateStoreSettings(payload.storeSettings, actor);
      updated.push('storeSettings');
    }
    if (actor.role === 'owner' && Array.isArray(payload.staff)) {
      for (const s of payload.staff) {
        await this.upsertStaffMember(s, actor);
      }
      updated.push('staff');
    }

    if (updated.length > 0) {
      await bumpSyncVersion(this.db, 'catalog_version');
    }
    return { ok: true, updated };
  }

  public async recordAudit(
    actorUid: string,
    actorEmail: string,
    actorRole: string,
    action: string,
    targetCollection: string,
    targetId: string,
    summary: string
  ): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO audit_logs (id, actor_uid, actor_email, actor_role, action, target_collection, target_id, summary, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        makeServerId('aud'),
        actorUid,
        actorEmail,
        actorRole,
        action,
        targetCollection,
        targetId,
        summary.slice(0, 300),
        new Date().toISOString(),
      ],
    });
  }
}
