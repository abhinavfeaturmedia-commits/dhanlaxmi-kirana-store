import type { Client, InStatement } from '@libsql/client/web';
import {
  DEFAULT_BANNERS,
  DEFAULT_CATEGORIES,
  DEFAULT_OWNERS,
  DEFAULT_STORE_SETTINGS,
} from '../../src/data/storeConfig.ts';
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

import { randomHex } from './cryptoWeb.ts';

async function seedDatabaseIfEmpty(db: Client): Promise<void> {
  const check = await db.execute({
    sql: `SELECT value FROM sync_meta WHERE key = 'seeded_v1' LIMIT 1`,
    args: [],
  });
  if (check.rows.length > 0) {
    return;
  }

  const now = new Date().toISOString();
  const statements: InStatement[] = [];

  for (const c of DEFAULT_CATEGORIES) {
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

  for (const b of DEFAULT_BANNERS) {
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

  statements.push({
    sql: `INSERT OR IGNORE INTO store_settings (id, data_json, updated_at) VALUES ('default', ?, ?)`,
    args: [JSON.stringify(DEFAULT_STORE_SETTINGS), DEFAULT_STORE_SETTINGS.updatedAt || now],
  });

  // Bootstrap only real store owners — never seed mock staff, drivers, customers, products, orders, or logs.
  for (const s of DEFAULT_OWNERS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO staff (id, firebase_uid, email, name, phone, pin_hash, role, active, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        s.id,
        s.firebaseUid || null,
        s.email.toLowerCase(),
        s.name,
        s.phone || null,
        null,
        s.role,
        s.active ? 1 : 0,
        s.createdAt,
        s.updatedAt,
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
