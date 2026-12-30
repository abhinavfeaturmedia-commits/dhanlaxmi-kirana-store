import { Hono, type Context } from 'hono';
import { randomHex } from '../../server/db/cryptoWeb.ts';
import type { VerifiedStaffActor } from '../../server/db/tursoCatalogRepo.ts';
import type { TursoStoreService } from '../../server/db/tursoOrdersRepo.ts';
import {
  buildBarcodeGoogleSearchUrl,
  extractOpenFactsSuggestion,
  extractUpcItemDbSuggestion,
  inferDietaryType,
  matchStoreCategoryId,
  parseScannedCode,
  type BarcodeLookupResponse,
  type BarcodeLookupSource,
  type BarcodeProductSuggestion,
  type OpenFactsRawProduct,
  type UpcItemDbRawItem,
} from '../utils/barcode.ts';
import type {
  Banner,
  Category,
  Coupon,
  DeliveryAddress,
  DeliveryZone,
  InventoryMovementType,
  OrderStatus,
  Product,
  StaffMember,
  StaffRole,
  StoreSettings,
} from '../types/commerce.ts';
import type { WorkerEnv } from './types.ts';

type RequireStaffFn = (
  c: Context<{ Bindings: WorkerEnv }>,
  service: TursoStoreService,
  allowedRoles?: StaffRole[]
) => Promise<
  { ok: true; actor: VerifiedStaffActor } | { ok: false; statusCode: 401 | 403; error: string }
>;

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/avif': 'avif',
};

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB cap after browser WebP compression
const OPEN_FACTS_FIELDS =
  'code,product_name,product_name_en,product_name_hi,product_name_mr,generic_name,generic_name_en,brands,quantity,categories,categories_tags,labels_tags,ingredients_text,ingredients_text_en,image_front_url,image_url';
const BARCODE_FETCH_TIMEOUT_MS = 4500;
const BARCODE_LOOKUP_UA = 'DhanlaxmiKiranaStore/1.0 (+https://dhanlaxmikiranastore.local)';

const OPEN_FACTS_SOURCES: ReadonlyArray<{
  id: 'openfoodfacts' | 'openbeautyfacts' | 'openproductsfacts';
  label: string;
  baseUrl: string;
}> = [
  { id: 'openfoodfacts', label: 'Open Food Facts', baseUrl: 'https://world.openfoodfacts.org' },
  { id: 'openbeautyfacts', label: 'Open Beauty Facts', baseUrl: 'https://world.openbeautyfacts.org' },
  { id: 'openproductsfacts', label: 'Open Products Facts', baseUrl: 'https://world.openproductsfacts.org' },
];

async function fetchExternalJson<T>(url: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BARCODE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': BARCODE_LOOKUP_UA,
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function mergeQrHints(
  base: BarcodeProductSuggestion,
  qr?: BarcodeProductSuggestion
): BarcodeProductSuggestion {
  if (!qr) return base;
  return {
    ...base,
    name: base.name || qr.name,
    brand: base.brand || qr.brand,
    description: base.description || qr.description,
    unit: base.unit || qr.unit,
    imageUrl: base.imageUrl || qr.imageUrl,
    mrp: base.mrp ?? qr.mrp,
    batchNumber: qr.batchNumber || base.batchNumber,
    expiryDate: qr.expiryDate || base.expiryDate,
  };
}

export function registerAdminRoutes(
  app: Hono<{ Bindings: WorkerEnv }>,
  getService: (env: WorkerEnv) => TursoStoreService,
  requireStaff: RequireStaffFn
) {
  app.get('/api/admin/snapshot', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, [
      'owner',
      'manager',
      'inventory_manager',
      'order_manager',
    ]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    return c.json(await service.getAdminSnapshotForStaff(auth.actor));
  });

  app.get('/api/admin/customers', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const result = await service.listAdminCustomers({
      search: c.req.query('search') || '',
      page: Number(c.req.query('page') || 1),
      limit: Number(c.req.query('limit') || 30),
    });
    return c.json(result);
  });

  app.get('/api/admin/customers/:phone/orders', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const orders = await service.getCustomerOrdersByPhone(c.req.param('phone'), 50);
    return c.json({ orders });
  });

  app.get('/api/admin/orders', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const result = await service.listAdminOrders({
      status: c.req.query('status') || 'all',
      search: c.req.query('search') || '',
      page: Number(c.req.query('page') || 1),
      limit: Number(c.req.query('limit') || 30),
    });
    return c.json(result);
  });

  app.get('/api/admin/payments', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const result = await service.listAdminPayments({
      method: c.req.query('method') || 'all',
      status: c.req.query('status') || 'all',
      page: Number(c.req.query('page') || 1),
      limit: Number(c.req.query('limit') || 30),
    });
    return c.json(result);
  });

  app.get('/api/admin/overview-metrics', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, [
      'owner',
      'manager',
      'inventory_manager',
      'order_manager',
    ]);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const rawRange = (c.req.query('range') || '7d') as
      | 'today'
      | 'yesterday'
      | '7d'
      | '30d'
      | 'all'
      | 'custom';
    const rawTz = c.req.query('tzOffsetMins');
    const result = await service.getAdminOverviewMetrics({
      range: rawRange,
      customStart: c.req.query('customStart') || undefined,
      customEnd: c.req.query('customEnd') || undefined,
      tzOffsetMins: rawTz !== undefined ? Number(rawTz) : 330,
    });
    return c.json(result);
  });

  app.get('/api/admin/movements', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const result = await service.listAdminMovements({
      page: Number(c.req.query('page') || 1),
      limit: Number(c.req.query('limit') || 30),
    });
    return c.json(result);
  });

  app.post('/api/admin/sync', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const body = await c.req.json();
    return c.json(await service.syncAdminState(auth.actor, body || {}));
  });

  app.post('/api/admin/products', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const product = (await c.req.json()) as Product;
    if (!product?.name?.trim()) return c.json({ error: 'Product name is required.' }, 400);
    const saved = await service.upsertProduct(product, auth.actor);
    return c.json({ product: saved });
  });

  app.post('/api/admin/products/bulk', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const body = (await c.req.json()) as { products?: Product[] };
    const list = Array.isArray(body?.products) ? body.products : [];
    const imported = await service.bulkImportProducts(list, auth.actor);
    return c.json({ imported });
  });

  app.delete('/api/admin/products/:productId', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const archiveOnly = c.req.query('archive') !== 'false';
    const result = await service.deleteOrArchiveProduct(
      c.req.param('productId'),
      archiveOnly,
      auth.actor
    );
    if (!result) return c.json({ error: 'Product not found.' }, 404);
    return c.json(result);
  });

  app.post('/api/admin/inventory/adjust', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const body = (await c.req.json()) as {
      productId?: string;
      variantId?: string;
      type?: InventoryMovementType;
      quantity?: number;
      reason?: string;
    };
    if (!body?.productId || !body?.type || !body?.quantity) {
      return c.json({ error: 'productId, type, and positive quantity are required.' }, 400);
    }
    const result = await service.adjustInventory(
      {
        productId: body.productId,
        variantId: body.variantId,
        type: body.type,
        quantity: Number(body.quantity),
        reason: String(body.reason || ''),
      },
      auth.actor
    );
    if (!result) return c.json({ error: 'Product not found.' }, 404);
    return c.json(result);
  });

  app.post('/api/admin/categories', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const category = (await c.req.json()) as Category;
    if (!category?.name?.trim()) return c.json({ error: 'Category name is required.' }, 400);
    return c.json({ category: await service.upsertCategory(category, auth.actor) });
  });

  app.post('/api/admin/categories/:categoryId/reorder', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const body = (await c.req.json()) as { direction?: 'up' | 'down' };
    const categories = await service.reorderCategory(
      c.req.param('categoryId'),
      body?.direction === 'up' ? 'up' : 'down'
    );
    return c.json({ categories });
  });

  app.delete('/api/admin/categories/:categoryId', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const deleted = await service.deleteCategory(c.req.param('categoryId'), auth.actor);
    if (!deleted) return c.json({ error: 'Move products out of this category before deleting.' }, 409);
    return c.json({ deleted: true });
  });

  app.post('/api/admin/zones', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const zone = (await c.req.json()) as DeliveryZone;
    if (!/^[1-9][0-9]{5}$/.test(String(zone?.pincode || '').replace(/\D/g, ''))) {
      return c.json({ error: 'Enter a valid 6-digit Indian PIN code.' }, 400);
    }
    return c.json({ zone: await service.upsertDeliveryZone(zone) });
  });

  app.delete('/api/admin/zones/:zoneId', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    await service.deleteDeliveryZone(c.req.param('zoneId'));
    return c.json({ deleted: true });
  });

  app.post('/api/admin/coupons', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const coupon = (await c.req.json()) as Coupon;
    return c.json({ coupon: await service.upsertCoupon(coupon) });
  });

  app.delete('/api/admin/coupons/:couponId', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    await service.deleteCoupon(c.req.param('couponId'));
    return c.json({ deleted: true });
  });

  app.post('/api/admin/banners', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const banner = (await c.req.json()) as Banner;
    return c.json({ banner: await service.upsertBanner(banner) });
  });

  app.delete('/api/admin/banners/:bannerId', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    await service.deleteBanner(c.req.param('bannerId'));
    return c.json({ deleted: true });
  });

  app.post('/api/admin/settings', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const next = (await c.req.json()) as Partial<StoreSettings>;
    return c.json({ storeSettings: await service.updateStoreSettings(next, auth.actor) });
  });

  app.post('/api/admin/staff', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const member = (await c.req.json()) as StaffMember;
    return c.json({ member: await service.upsertStaffMember(member, auth.actor) });
  });

  app.delete('/api/admin/staff/:staffId', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    await service.deleteStaffMember(c.req.param('staffId'), auth.actor);
    return c.json({ deleted: true });
  });

  // Order management routes
  app.post('/api/orders/:orderId/status', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const { nextStatus, note } = (await c.req.json()) as {
      nextStatus?: OrderStatus;
      note?: string;
    };
    if (!nextStatus) return c.json({ error: 'nextStatus is required.' }, 400);
    const result = await service.updateOrderStatus({
      orderId: c.req.param('orderId'),
      nextStatus,
      note,
      actor: auth.actor,
    });
    if (!result.ok) {
      return c.json(
        { error: 'error' in result ? result.error : 'Unable to update order status.' },
        result.statusCode as 400
      );
    }
    return c.json({ order: result.order, updatedProducts: result.updatedProducts });
  });

  app.post('/api/orders/:orderId/assign-driver', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const { driverId } = (await c.req.json()) as { driverId?: string };
    if (!driverId) return c.json({ error: 'driverId is required.' }, 400);
    const result = await service.assignOrderDriver(c.req.param('orderId'), driverId, auth.actor);
    if (!result.ok) {
      return c.json(
        { error: 'error' in result ? result.error : 'Unable to assign delivery partner.' },
        result.statusCode as 400
      );
    }
    return c.json({ order: result.order });
  });

  app.post('/api/orders/:orderId/address', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const { address } = (await c.req.json()) as { address?: DeliveryAddress };
    if (!address) return c.json({ error: 'address payload is required.' }, 400);
    const result = await service.updateOrderAddress(c.req.param('orderId'), address, auth.actor);
    if (!result.ok) {
      return c.json(
        { error: 'error' in result ? result.error : 'Unable to update delivery address.' },
        result.statusCode as 400
      );
    }
    return c.json({ order: result.order });
  });

  app.post('/api/orders/:orderId/verify-payment', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const { decision, reason } = (await c.req.json()) as {
      decision?: 'approve' | 'reject';
      reason?: string;
    };
    const result = await service.verifyPendingUpiPayment({
      orderId: c.req.param('orderId'),
      decision: decision === 'reject' ? 'reject' : 'approve',
      actor: auth.actor,
      reason,
    });
    if (!result.ok) {
      return c.json(
        { error: 'error' in result ? result.error : 'Unable to verify payment.' },
        result.statusCode as 400
      );
    }
    return c.json({
      order: result.order,
      payment: result.payment,
      updatedProducts: result.updatedProducts,
    });
  });

  app.post('/api/payments/refund', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const body = (await c.req.json()) as {
      orderId?: string;
      amount?: number;
      reason?: string;
      cancelAndRestock?: boolean;
    };
    if (!body?.orderId) return c.json({ error: 'orderId is required.' }, 400);
    const result = await service.processRefund({
      orderId: body.orderId,
      amount: Number(body.amount),
      reason: String(body.reason || 'Bank refund'),
      cancelAndRestock: Boolean(body.cancelAndRestock),
      actor: auth.actor,
    });
    if (!result.ok) {
      return c.json(
        { error: 'error' in result ? result.error : 'Unable to process bank refund.' },
        result.statusCode as 400
      );
    }
    return c.json({
      refund: result.refund,
      order: result.order,
      updatedProducts: result.updatedProducts,
    });
  });

  app.post('/api/payments/:paymentId/toggle-reconciled', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'order_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);
    const updated = await service.togglePaymentReconciled(c.req.param('paymentId'), auth.actor);
    if (!updated) return c.json({ error: 'Payment record not found.' }, 404);
    return c.json({ payment: updated });
  });

  // ==================== CLOUDFLARE R2 MEDIA UPLOAD ====================
  app.post('/api/admin/media/upload', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);

    const bucket = c.env.PRODUCT_IMAGES;
    if (!bucket) {
      return c.json({ error: 'R2 media bucket binding (PRODUCT_IMAGES) is not configured.' }, 503);
    }

    const folderRaw = (c.req.query('folder') || 'products').replace(/[^a-z0-9_-]/gi, '').toLowerCase();
    const folder = ['products', 'categories', 'banners'].includes(folderRaw) ? folderRaw : 'products';

    const contentTypeHeader = (c.req.header('content-type') || '').toLowerCase();
    let contentType = '';
    let uploadBody: ReadableStream | ArrayBuffer | Blob | null = null;
    let byteLength = 0;

    if (contentTypeHeader.includes('multipart/form-data')) {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!file || !(file instanceof Blob)) {
        return c.json({ error: 'Upload a valid image file under form field "file".' }, 400);
      }
      contentType = (file.type || '').toLowerCase();
      byteLength = file.size;
      uploadBody = file.stream();
    } else {
      contentType = contentTypeHeader.split(';')[0].trim();
      const lenHeader = Number(c.req.header('content-length') || 0);
      if (lenHeader > MAX_IMAGE_BYTES) {
        return c.json({ error: 'Image must be 2 MB or smaller after compression.' }, 413);
      }
      const buf = await c.req.arrayBuffer();
      byteLength = buf.byteLength;
      uploadBody = buf;
    }

    const ext = ALLOWED_IMAGE_MIMES[contentType];
    if (!ext) {
      return c.json(
        { error: 'Unsupported image format. Please upload WebP, JPEG, PNG, or AVIF.' },
        400
      );
    }
    if (byteLength <= 0 || byteLength > MAX_IMAGE_BYTES) {
      return c.json({ error: 'Image size must be between 1 byte and 2 MB.' }, 413);
    }

    const objectKey = `${folder}/${Date.now().toString(36)}-${randomHex(6)}.${ext}`;
    await bucket.put(objectKey, uploadBody, {
      httpMetadata: {
        contentType,
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });

    const publicBase = (c.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/g, '');
    const url = publicBase ? `${publicBase}/${objectKey}` : `/api/media/${objectKey}`;
    await service.recordAudit(
      auth.actor.uid,
      auth.actor.email,
      auth.actor.role,
      'MEDIA_UPLOADED',
      'r2_media',
      objectKey,
      `Uploaded ${folder} photo (${Math.round(byteLength / 1024)} KB)`
    );

    return c.json({ ok: true, key: objectKey, url, sizeBytes: byteLength, contentType }, 201);
  });

  // ==================== BARCODE & QR PRODUCT AUTO-FILL LOOKUP ====================
  app.post('/api/admin/barcode-lookup', async (c) => {
    const service = getService(c.env);
    const auth = await requireStaff(c, service, ['owner', 'manager', 'inventory_manager']);
    if (!auth.ok) return c.json({ error: auth.error }, auth.statusCode);

    const body = (await c.req.json().catch(() => ({}))) as { rawCode?: unknown };
    const rawCode = typeof body?.rawCode === 'string' ? body.rawCode : '';
    const parsed = parseScannedCode(rawCode);

    if (!parsed.raw) {
      const invalidPayload: BarcodeLookupResponse = {
        status: 'invalid',
        parsed,
        message: 'Scan or enter a valid barcode or QR code first.',
      };
      return c.json(invalidPayload, 400);
    }

    // Never fetch arbitrary URLs embedded inside plain brand/info QR codes (SSRF defense).
    if (parsed.kind === 'url_only') {
      const urlPayload: BarcodeLookupResponse = {
        status: 'qr_url_only',
        parsed,
        message: `This QR opens a brand webpage (${parsed.urlHost || 'external site'}), not a product barcode. Scan the straight barcode lines printed below it instead!`,
      };
      return c.json(urlPayload);
    }

    // 1. Always check the store's own Turso database first (instant duplicate & restock detection).
    if (parsed.candidates.length > 0) {
      const existingProduct = await service.findProductByBarcodeCandidates(parsed.candidates);
      if (existingProduct) {
        const localPayload: BarcodeLookupResponse = {
          status: 'found_local',
          source: 'local_store',
          sourceLabel: 'Your Store Catalog',
          parsed,
          existingProduct,
          message: `Already in your catalog: ${existingProduct.name}.`,
        };
        return c.json(localPayload);
      }
    }

    const categories = await service.getCategories();
    const numericCandidates = parsed.candidates.filter((code) => /^\d{8,14}$/.test(code)).slice(0, 2);

    // 2. If QR itself already carries structured product JSON with a name and no numeric barcode, return it directly.
    if (parsed.kind === 'qr_structured' && parsed.structuredSuggestion?.name && numericCandidates.length === 0) {
      const base = parsed.structuredSuggestion;
      const categoryId = matchStoreCategoryId({ title: `${base.name || ''} ${base.brand || ''}` }, categories);
      const matchedCatName = categoryId ? categories.find((cat) => cat.id === categoryId)?.name : undefined;
      const qrPayload: BarcodeLookupResponse = {
        status: 'found_external',
        source: 'qr_data',
        sourceLabel: 'QR Product Data',
        parsed,
        suggestion: {
          ...base,
          ...(categoryId ? { categoryId } : {}),
          dietaryType: inferDietaryType({ title: base.name, matchedCategoryName: matchedCatName, source: 'qr_data' }),
        },
        message: 'Loaded product details directly from the QR code.',
      };
      return c.json(qrPayload);
    }

    // 3. Query hardcoded HTTPS free global product databases (Open Food/Beauty/Products Facts -> UPCitemdb).
    let partialSuggestion: BarcodeProductSuggestion | null = null;
    let partialSource: BarcodeLookupSource | undefined;
    let partialSourceLabel: string | undefined;

    for (const src of OPEN_FACTS_SOURCES) {
      for (const code of numericCandidates) {
        const data = await fetchExternalJson<{ status?: number; product?: OpenFactsRawProduct }>(
          `${src.baseUrl}/api/v2/product/${encodeURIComponent(code)}.json?fields=${OPEN_FACTS_FIELDS}`
        );
        if (!data || data.status !== 1 || !data.product) continue;
        const extracted = extractOpenFactsSuggestion(data.product, parsed.primaryBarcode || code, src.id, categories);
        if (!extracted) continue;
        const merged = mergeQrHints(extracted, parsed.structuredSuggestion);
        if (merged.name) {
          const foundPayload: BarcodeLookupResponse = {
            status: 'found_external',
            source: parsed.structuredSuggestion?.name ? 'qr_data' : src.id,
            sourceLabel: src.label,
            parsed,
            suggestion: merged,
            message: `Auto-filled from ${src.label}. Verify printed MRP, selling price & stock before saving.`,
          };
          return c.json(foundPayload);
        }
        if (!partialSuggestion && (merged.brand || merged.imageUrl || merged.unit)) {
          partialSuggestion = merged;
          partialSource = src.id;
          partialSourceLabel = src.label;
        }
      }
    }

    for (const code of numericCandidates) {
      const upcData = await fetchExternalJson<{ code?: string; total?: number; items?: UpcItemDbRawItem[] }>(
        `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(code)}`
      );
      const firstItem = upcData?.items?.[0];
      if (!firstItem) continue;
      const extracted = extractUpcItemDbSuggestion(firstItem, parsed.primaryBarcode || code, categories);
      if (!extracted) continue;
      const merged = mergeQrHints(extracted, parsed.structuredSuggestion);
      if (merged.name) {
        const upcPayload: BarcodeLookupResponse = {
          status: 'found_external',
          source: 'upcitemdb',
          sourceLabel: 'UPCitemdb',
          parsed,
          suggestion: merged,
          message: 'Auto-filled from UPCitemdb. Verify printed MRP, selling price & stock before saving.',
        };
        return c.json(upcPayload);
      }
    }

    // 4. Fallback: structured QR data with a name beats partial/empty external hit.
    if (parsed.structuredSuggestion?.name) {
      const base = mergeQrHints(parsed.structuredSuggestion, partialSuggestion || undefined);
      const categoryId = matchStoreCategoryId({ title: `${base.name || ''} ${base.brand || ''}` }, categories);
      const matchedCatName = categoryId ? categories.find((cat) => cat.id === categoryId)?.name : undefined;
      const qrPayload: BarcodeLookupResponse = {
        status: 'found_external',
        source: 'qr_data',
        sourceLabel: 'QR Product Data',
        parsed,
        suggestion: {
          ...base,
          ...(categoryId ? { categoryId } : {}),
          dietaryType: inferDietaryType({ title: base.name, matchedCategoryName: matchedCatName, source: 'qr_data' }),
        },
        message: 'Loaded product details directly from the QR code.',
      };
      return c.json(qrPayload);
    }

    if (partialSuggestion && partialSource) {
      const partialPayload: BarcodeLookupResponse = {
        status: 'found_external',
        source: partialSource,
        sourceLabel: partialSourceLabel,
        parsed,
        suggestion: partialSuggestion,
        message: `Partial info found on ${partialSourceLabel}. Please enter the product name and printed MRP.`,
      };
      return c.json(partialPayload);
    }

    // 5. Not listed online yet — return barcode cleanly so owner enters once and store remembers forever!
    const fallbackBarcode = parsed.primaryBarcode || '';
    const notFoundPayload: BarcodeLookupResponse = {
      status: 'not_found',
      parsed,
      ...(fallbackBarcode
        ? {
            suggestion: {
              barcode: fallbackBarcode,
              ...(parsed.structuredSuggestion || {}),
            },
            googleSearchUrl: buildBarcodeGoogleSearchUrl(fallbackBarcode),
          }
        : {}),
      message: fallbackBarcode
        ? `Barcode ${fallbackBarcode} is not listed in free online databases yet. Enter the details once — next time you scan this pack, it will load instantly from your own store!`
        : 'Could not find a product barcode in that QR text. Try scanning the straight barcode lines on the packet.',
    };
    return c.json(notFoundPayload);
  });
}
