/**
 * Ordered DDL statements matching server/db/schema.sql so Cloudflare Workers and tests
 * can bootstrap Turso/libSQL tables idempotently without reading local filesystem files.
 */
export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    accent_tint TEXT NOT NULL DEFAULT '',
    group_name TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_categories_sort ON categories(active, sort_order)`,

  `CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category_id TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT '',
    sku TEXT NOT NULL,
    barcode TEXT,
    image_url TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL DEFAULT '1 pack',
    mrp REAL NOT NULL,
    purchase_price REAL NOT NULL DEFAULT 0,
    selling_price REAL NOT NULL,
    tax_percent REAL NOT NULL DEFAULT 0,
    stock_qty INTEGER NOT NULL DEFAULT 0,
    min_stock_threshold INTEGER NOT NULL DEFAULT 5,
    variants_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    is_popular INTEGER NOT NULL DEFAULT 0,
    is_best_seller INTEGER NOT NULL DEFAULT 0,
    is_featured_offer INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    archived INTEGER NOT NULL DEFAULT 0,
    dietary_type TEXT DEFAULT 'veg',
    rating REAL,
    review_count INTEGER,
    attribute_badges_json TEXT,
    is_lowest_price_30d INTEGER NOT NULL DEFAULT 0,
    search_aliases_json TEXT,
    subcategory TEXT,
    search_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_products_cat_active ON products(archived, active, category_id)`,
  `CREATE INDEX IF NOT EXISTS idx_products_featured ON products(archived, active, is_popular, is_best_seller, is_featured_offer)`,
  `CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku)`,
  `CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode)`,
  `CREATE INDEX IF NOT EXISTS idx_products_low_stock ON products(archived, stock_qty, min_stock_threshold)`,

  `CREATE TABLE IF NOT EXISTS banners (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    cta_label TEXT NOT NULL DEFAULT '',
    target_category_id TEXT,
    image_url TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  )`,

  `CREATE TABLE IF NOT EXISTS coupons (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    discount_type TEXT NOT NULL,
    discount_value REAL NOT NULL,
    max_discount REAL,
    min_order_value REAL NOT NULL DEFAULT 0,
    scope_type TEXT NOT NULL DEFAULT 'store',
    scope_id TEXT,
    expires_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS delivery_zones (
    id TEXT PRIMARY KEY,
    pincode TEXT NOT NULL,
    area_name TEXT NOT NULL,
    delivery_fee REAL NOT NULL DEFAULT 0,
    free_delivery_threshold REAL NOT NULL DEFAULT 0,
    min_order_value REAL NOT NULL DEFAULT 0,
    estimated_mins INTEGER NOT NULL DEFAULT 30,
    active INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE INDEX IF NOT EXISTS idx_delivery_zones_pin ON delivery_zones(pincode, active)`,

  `CREATE TABLE IF NOT EXISTS store_settings (
    id TEXT PRIMARY KEY,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS staff (
    id TEXT PRIMARY KEY,
    firebase_uid TEXT,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    phone TEXT,
    pin_hash TEXT,
    role TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_staff_email ON staff(email)`,
  `CREATE INDEX IF NOT EXISTS idx_staff_phone ON staff(phone)`,
  `CREATE INDEX IF NOT EXISTS idx_staff_uid ON staff(firebase_uid)`,

  `CREATE TABLE IF NOT EXISTS customers (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    name TEXT NOT NULL,
    phone TEXT UNIQUE NOT NULL,
    email TEXT,
    addresses_json TEXT NOT NULL DEFAULT '[]',
    total_orders INTEGER NOT NULL DEFAULT 0,
    total_spent REAL NOT NULL DEFAULT 0,
    wallet_balance REAL NOT NULL DEFAULT 0,
    last_order_at TEXT,
    search_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_customers_uid ON customers(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone)`,
  `CREATE INDEX IF NOT EXISTS idx_customers_last_order ON customers(last_order_at DESC)`,

  `CREATE TABLE IF NOT EXISTS addresses (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    label TEXT,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL,
    house_flat TEXT NOT NULL,
    street TEXT NOT NULL,
    area TEXT NOT NULL,
    city TEXT NOT NULL,
    pincode TEXT NOT NULL,
    landmark TEXT,
    instructions TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    lat REAL,
    lng REAL,
    distance_km REAL,
    location_source TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_addresses_user ON addresses(user_id)`,

  `CREATE TABLE IF NOT EXISTS carts (
    user_id TEXT PRIMARY KEY,
    items_json TEXT NOT NULL DEFAULT '[]',
    coupon_code TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS user_preferences (
    user_id TEXT PRIMARY KEY,
    wishlist_json TEXT NOT NULL DEFAULT '[]',
    bookmarked_recipes_json TEXT NOT NULL DEFAULT '[]',
    notify_out_of_stock_json TEXT NOT NULL DEFAULT '[]',
    veg_only INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    order_number TEXT NOT NULL,
    user_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    delivery_address_json TEXT NOT NULL,
    items_snapshot_json TEXT NOT NULL,
    subtotal REAL NOT NULL,
    mrp_total REAL NOT NULL,
    discount_total REAL NOT NULL DEFAULT 0,
    coupon_code TEXT DEFAULT '',
    delivery_fee REAL NOT NULL DEFAULT 0,
    tax_total REAL NOT NULL DEFAULT 0,
    rider_tip REAL,
    wallet_used REAL,
    refunded_amount REAL,
    grand_total REAL NOT NULL,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL,
    payment_transaction_id TEXT DEFAULT '',
    gateway_order_id TEXT DEFAULT '',
    is_demo_payment INTEGER NOT NULL DEFAULT 0,
    delivery_slot TEXT,
    failure_reason TEXT,
    status TEXT NOT NULL,
    status_history_json TEXT NOT NULL,
    estimated_delivery_mins INTEGER NOT NULL DEFAULT 15,
    inventory_deducted INTEGER NOT NULL DEFAULT 0,
    idempotency_key TEXT UNIQUE NOT NULL,
    assigned_driver_id TEXT DEFAULT '',
    assigned_driver_name TEXT,
    assigned_driver_phone TEXT,
    cod_collection_method TEXT,
    collected_by_driver_id TEXT,
    collected_by_driver_name TEXT,
    collected_at TEXT,
    search_text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(customer_phone, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_driver ON orders(assigned_driver_id, status, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    order_number TEXT NOT NULL,
    user_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    method TEXT NOT NULL,
    amount REAL NOT NULL,
    status TEXT NOT NULL,
    gateway_order_id TEXT DEFAULT '',
    transaction_ref TEXT DEFAULT '',
    is_demo_mode INTEGER NOT NULL DEFAULT 0,
    reconciled INTEGER NOT NULL DEFAULT 0,
    cod_collection_method TEXT,
    collected_by_driver_id TEXT,
    collected_by_driver_name TEXT,
    failure_reason TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id)`,
  `CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status, method, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS refunds (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL,
    order_number TEXT NOT NULL,
    payment_id TEXT,
    amount REAL NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL,
    initiated_by TEXT NOT NULL,
    is_demo_mode INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_refunds_order ON refunds(order_id)`,

  `CREATE TABLE IF NOT EXISTS inventory_movements (
    id TEXT PRIMARY KEY,
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    variant_id TEXT,
    variant_label TEXT,
    type TEXT NOT NULL,
    quantity_delta INTEGER NOT NULL,
    previous_stock INTEGER NOT NULL,
    new_stock INTEGER NOT NULL,
    reason TEXT NOT NULL,
    actor_uid TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_movements_created ON inventory_movements(created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_uid TEXT NOT NULL,
    actor_email TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target_collection TEXT NOT NULL,
    target_id TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS payment_intents (
    gateway_order_id TEXT PRIMARY KEY,
    idempotency_key TEXT NOT NULL,
    order_number TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    amount_inr REAL NOT NULL,
    method TEXT NOT NULL,
    status TEXT NOT NULL,
    is_demo_mode INTEGER NOT NULL DEFAULT 1,
    demo_settlement_json TEXT,
    payment_id TEXT,
    transaction_ref TEXT,
    upi_uri TEXT NOT NULL,
    upi_app_uris_json TEXT NOT NULL,
    owner_uid TEXT,
    order_draft_json TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_intents_idem ON payment_intents(idempotency_key, method)`,

  `CREATE TABLE IF NOT EXISTS used_transaction_ids (
    tx_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS otp_challenges (
    phone TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS restock_requests (
    product_id TEXT NOT NULL,
    shopper_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (product_id, shopper_key)
  )`,

  `CREATE TABLE IF NOT EXISTS restock_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    restocked_at TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS sync_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
];
