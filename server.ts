import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import express from 'express';
import dotenv from 'dotenv';
import { createClient, type Client } from '@libsql/client';
import { createServer as createViteServer } from 'vite';
import { importLegacyJsonSnapshot } from './server/db/migrateFromJson.ts';
import { ensureDatabaseReady } from './server/db/seedAndBootstrap.ts';
import { TursoStoreService } from './server/db/tursoOrdersRepo.ts';
import type { DurableStoreState } from './server/storeEngine.ts';
import { createWorkerApp } from './src/worker/app.ts';
import type { FirebaseAuthIdentity } from './src/worker/firebaseAuth.ts';
import type { R2BucketLike, R2ObjectBodyLike, WorkerEnv } from './src/worker/types.ts';

dotenv.config();

export type { FirebaseAuthIdentity };
export type VerifyFirebaseTokenFn = (idToken: string) => Promise<FirebaseAuthIdentity | null>;

export interface CreateStoreAppOptions {
  dbUrl?: string;
  dbAuthToken?: string;
  stateFilePath?: string;
  mediaDirPath?: string;
  razorpayKeyId?: string;
  razorpayKeySecret?: string;
  razorpayWebhookSecret?: string;
  storeUpiId?: string;
  storeUpiName?: string;
  verifyFirebaseToken?: VerifyFirebaseTokenFn;
}

function createDiskR2Adapter(baseDir: string): R2BucketLike {
  return {
    async put(key, value, options) {
      const safeRel = key.replace(/^\/+/, '').replace(/\.\./g, '');
      const fullPath = path.resolve(baseDir, safeRel);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      const buf = await streamToBuffer(value);
      fs.writeFileSync(fullPath, buf);
      fs.writeFileSync(`${fullPath}.meta.json`, JSON.stringify(options?.httpMetadata || {}));
      return { key: safeRel, size: buf.byteLength };
    },
    async get(key): Promise<R2ObjectBodyLike | null> {
      const safeRel = key.replace(/^\/+/, '').replace(/\.\./g, '');
      const fullPath = path.resolve(baseDir, safeRel);
      if (!fs.existsSync(fullPath)) return null;
      const bytes = fs.readFileSync(fullPath);
      let meta: { contentType?: string; cacheControl?: string } = {};
      if (fs.existsSync(`${fullPath}.meta.json`)) {
        try {
          meta = JSON.parse(fs.readFileSync(`${fullPath}.meta.json`, 'utf8'));
        } catch {
          meta = {};
        }
      }
      return {
        body: bytes,
        httpMetadata: meta,
        httpEtag: `"${bytes.byteLength}"`,
      };
    },
  };
}

async function streamToBuffer(
  value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null
): Promise<Buffer> {
  if (!value) return Buffer.alloc(0);
  if (typeof value === 'string') return Buffer.from(value, 'utf8');
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof Blob) return Buffer.from(await value.arrayBuffer());
  const chunks: Uint8Array[] = [];
  const reader = value.getReader();
  while (true) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    if (chunk) chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createStoreApp(options?: CreateStoreAppOptions) {
  const defaultDbPath = path.resolve(process.cwd(), '.data', 'dhanlaxmi.db');
  const resolvedUrl =
    options?.dbUrl ||
    (options?.stateFilePath
      ? `file:${path.join(path.dirname(options.stateFilePath), 'store.db')}`
      : process.env.TURSO_DATABASE_URL || `file:${defaultDbPath}`);

  if (resolvedUrl.startsWith('file:')) {
    const filePart = resolvedUrl.slice(5);
    if (filePart !== ':memory:' && filePart) {
      fs.mkdirSync(path.dirname(path.resolve(filePart)), { recursive: true });
    }
  }

  const dbClient: Client = createClient({
    url: resolvedUrl,
    authToken: options?.dbAuthToken || process.env.TURSO_AUTH_TOKEN || undefined,
  });

  // One-time import of legacy `.data/store-state.json` if present and DB not yet migrated
  const legacyJsonPath =
    options?.stateFilePath || path.resolve(process.cwd(), '.data', 'store-state.json');
  let legacyImportPromise: Promise<void> | null = null;
  const ensureReadyWithMigration = async () => {
    await ensureDatabaseReady(dbClient);
    if (!legacyImportPromise && fs.existsSync(legacyJsonPath)) {
      legacyImportPromise = (async () => {
        try {
          const check = await dbClient.execute({
            sql: `SELECT value FROM sync_meta WHERE key = 'legacy_json_imported' LIMIT 1`,
            args: [],
          });
          if (check.rows.length > 0) return;
          const parsed = JSON.parse(
            fs.readFileSync(legacyJsonPath, 'utf8')
          ) as Partial<DurableStoreState>;
          await importLegacyJsonSnapshot(dbClient, parsed);
          await dbClient.execute({
            sql: `INSERT OR IGNORE INTO sync_meta (key, value, updated_at) VALUES ('legacy_json_imported', 'true', ?)`,
            args: [new Date().toISOString()],
          });
        } catch (err) {
          console.warn('Legacy store-state.json import skipped:', err);
        }
      })();
    }
    if (legacyImportPromise) await legacyImportPromise;
  };

  const mediaDir =
    options?.mediaDirPath ||
    (options?.stateFilePath
      ? path.join(path.dirname(options.stateFilePath), 'media')
      : path.resolve(process.cwd(), '.data', 'media'));
  const diskR2 = createDiskR2Adapter(mediaDir);

  const workerEnv: WorkerEnv = {
    TURSO_DATABASE_URL: resolvedUrl,
    TURSO_AUTH_TOKEN: options?.dbAuthToken ?? process.env.TURSO_AUTH_TOKEN,
    SESSION_SECRET: process.env.SESSION_SECRET,
    RAZORPAY_KEY_ID: options?.razorpayKeyId ?? process.env.RAZORPAY_KEY_ID,
    RAZORPAY_KEY_SECRET: options?.razorpayKeySecret ?? process.env.RAZORPAY_KEY_SECRET,
    RAZORPAY_WEBHOOK_SECRET: options?.razorpayWebhookSecret ?? process.env.RAZORPAY_WEBHOOK_SECRET,
    STORE_UPI_ID: options?.storeUpiId ?? process.env.STORE_UPI_ID,
    STORE_UPI_NAME: options?.storeUpiName ?? process.env.STORE_UPI_NAME,
    SMS_API_KEY: process.env.SMS_API_KEY,
    R2_PUBLIC_URL: '',
    PRODUCT_IMAGES: diskR2,
  };

  const workerApp = createWorkerApp({
    getDbClient: () => dbClient,
    verifyFirebaseToken: options?.verifyFirebaseToken
      ? (token) => options.verifyFirebaseToken!(token)
      : undefined,
  });

  const service = new TursoStoreService(dbClient, {
    razorpayKeyId: workerEnv.RAZORPAY_KEY_ID,
    razorpayKeySecret: workerEnv.RAZORPAY_KEY_SECRET,
    storeUpiId: workerEnv.STORE_UPI_ID,
    storeUpiName: workerEnv.STORE_UPI_NAME,
    sessionSecret: workerEnv.SESSION_SECRET,
  });

  const app = express();

  // Forward all /api/* requests through the exact Hono Worker router
  app.use('/api', async (req, res) => {
    try {
      await ensureReadyWithMigration();
      const protocol = req.protocol || 'http';
      const host = req.get('host') || '127.0.0.1:3000';
      const fullUrl = `${protocol}://${host}${req.originalUrl}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }

      const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
      const bodyChunks: Buffer[] = [];
      if (hasBody) {
        for await (const chunk of req) {
          bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
      }
      const bodyBuf = hasBody ? Buffer.concat(bodyChunks) : undefined;

      const webReq = new Request(fullUrl, {
        method: req.method,
        headers,
        body: hasBody && bodyBuf && bodyBuf.length > 0 ? bodyBuf : undefined,
      });

      const webRes = await workerApp.fetch(webReq, workerEnv);
      res.status(webRes.status);
      webRes.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') {
          res.append('Set-Cookie', value);
        } else if (key.toLowerCase() !== 'content-encoding' && key.toLowerCase() !== 'transfer-encoding') {
          res.setHeader(key, value);
        }
      });

      if (webRes.body) {
        const nodeStream = Readable.fromWeb(webRes.body as unknown as import('stream/web').ReadableStream);
        nodeStream.pipe(res);
      } else {
        res.end();
      }
    } catch (err) {
      console.error('Node-to-Worker bridge error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error.' });
      }
    }
  });

  return { app, service, dbClient, workerEnv };
}

async function startServer() {
  const PORT = Number(process.env.PORT || 3000);
  const { app, service } = createStoreApp();
  const cfg = await service.getPublicConfig();

  if (process.env.NODE_ENV !== 'production') {
    // Express already bridges /api/* directly to createWorkerApp in Node; skip spawning workerd inside Vite middleware.
    process.env.DISABLE_CLOUDFLARE_VITE_PLUGIN = 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distClient = path.resolve(process.cwd(), 'dist', 'client');
    const distPath = fs.existsSync(distClient) ? distClient : path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Dhanlaxmi Kirana Store server listening on http://localhost:${PORT} (paymentMode=${cfg.paymentMode})`
    );
  });
}

const isEntryScript =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryScript) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
