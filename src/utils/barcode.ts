import type { Category, Product } from '../types/commerce';

export type ScannedCodeKind = 'barcode' | 'gs1_qr' | 'qr_structured' | 'url_only' | 'text';

export type BarcodeLookupSource =
  | 'local_store'
  | 'openfoodfacts'
  | 'openbeautyfacts'
  | 'openproductsfacts'
  | 'upcitemdb'
  | 'qr_data';

export interface BarcodeProductSuggestion {
  barcode: string;
  name?: string;
  brand?: string;
  description?: string;
  unit?: string;
  categoryId?: string;
  categoryHint?: string;
  dietaryType?: 'veg' | 'non_veg' | 'na';
  imageUrl?: string;
  mrp?: number;
  searchAliases?: string[];
  tags?: string[];
  attributeBadges?: string[];
  batchNumber?: string;
  expiryDate?: string;
}

export interface ParsedScanResult {
  raw: string;
  kind: ScannedCodeKind;
  primaryBarcode: string;
  candidates: string[];
  checkDigitValid: boolean | null;
  countryHint: string;
  urlHost?: string;
  structuredSuggestion?: BarcodeProductSuggestion;
}

export interface BarcodeLookupResponse {
  status: 'found_local' | 'found_external' | 'qr_url_only' | 'not_found' | 'invalid';
  source?: BarcodeLookupSource;
  sourceLabel?: string;
  parsed: ParsedScanResult;
  existingProduct?: Product;
  suggestion?: BarcodeProductSuggestion;
  message?: string;
  googleSearchUrl?: string;
}

const MAX_RAW_LEN = 2048;

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeHttpsUrl(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/**
 * Standard GS1 Modulo-10 check digit validation for GTIN-8, UPC-A (12),
 * EAN-13, and GTIN-14 barcodes.
 */
export function isValidGtinCheckDigit(digits: string): boolean {
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(digits)) return false;
  let sum = 0;
  const checkDigit = Number(digits[digits.length - 1]);
  for (let i = digits.length - 2, posFromRight = 1; i >= 0; i--, posFromRight++) {
    const digit = Number(digits[i]);
    sum += digit * (posFromRight % 2 === 1 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return checkDigit === expected;
}

/**
 * Generates canonical lookup variants so 12-digit UPC-A, 13-digit EAN-13,
 * and 14-digit GTIN-14 barcodes match across both local DB and online APIs.
 */
export function getBarcodeCandidates(rawDigits: string): string[] {
  const digits = rawDigits.replace(/\D/g, '');
  if (!digits) return [];
  const out = new Set<string>([digits]);

  if (digits.length === 14 && digits.startsWith('0')) {
    const trimmed13 = digits.slice(1);
    out.add(trimmed13);
    if (trimmed13.startsWith('0')) {
      out.add(trimmed13.slice(1));
    }
  } else if (digits.length === 12) {
    out.add(`0${digits}`);
  } else if (digits.length === 13 && digits.startsWith('0')) {
    out.add(digits.slice(1));
  }

  return Array.from(out);
}

/**
 * Friendly GS1 country / format hint (avoids mislabeling 12-digit UPC-A codes
 * starting with 690 as Chinese EAN-13 codes — India Gate uses 690... UPC-A).
 */
export function getBarcodeCountryHint(digits: string): string {
  const clean = digits.replace(/\D/g, '');
  if (clean.length === 12) return 'UPC-A 12-digit barcode';
  const ean13 = clean.length === 14 && clean.startsWith('0') ? clean.slice(1) : clean;
  if (ean13.length !== 13) return '';
  if (ean13.startsWith('890')) return 'India (GS1 890)';
  if (ean13.startsWith('0')) return 'UPC-A / North America & Global';
  const p3 = Number(ean13.slice(0, 3));
  if (p3 >= 690 && p3 <= 699) return 'GS1 690–699 (China / Intl)';
  if (p3 >= 880 && p3 <= 880) return 'South Korea (GS1 880)';
  if (p3 >= 885 && p3 <= 885) return 'Thailand (GS1 885)';
  if (p3 >= 896 && p3 <= 896) return 'Pakistan (GS1 896)';
  if ((p3 >= 450 && p3 <= 459) || (p3 >= 490 && p3 <= 499)) return 'Japan';
  if (p3 >= 500 && p3 <= 509) return 'United Kingdom';
  if (p3 >= 400 && p3 <= 440) return 'Germany';
  if (p3 >= 300 && p3 <= 379) return 'France';
  return '';
}

function parseGs1Expiry(yymmdd: string): string | undefined {
  if (!/^\d{6}$/.test(yymmdd)) return undefined;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  let dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12) return undefined;
  const year = 2000 + yy;
  if (dd === 0) {
    // GS1 rule: day 00 means last calendar day of that month
    dd = new Date(Date.UTC(year, mm, 0)).getUTCDate();
  }
  if (dd < 1 || dd > 31) return undefined;
  return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

function normalizeGtinFromGs1(gtin: string): string {
  const digits = gtin.replace(/\D/g, '');
  if (digits.length === 14 && digits.startsWith('0')) {
    const as13 = digits.slice(1);
    return as13.startsWith('0') && isValidGtinCheckDigit(as13.slice(1)) ? as13.slice(1) : as13;
  }
  return digits;
}

function parseGs1Url(raw: string): ParsedScanResult | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const pathMatch = url.pathname.match(/(?:^|\/)01\/(\d{8,14})(?:\/|$)/);
  const queryGtin = url.searchParams.get('01') || url.searchParams.get('gtin');
  const rawGtin = pathMatch?.[1] || (queryGtin && /^\d{8,14}$/.test(queryGtin) ? queryGtin : '');
  if (!rawGtin) return null;

  const primaryBarcode = normalizeGtinFromGs1(rawGtin);
  const batchMatch = url.pathname.match(/\/10\/([^/]+)/);
  const expMatch = url.pathname.match(/\/17\/(\d{6})/);
  const batchNumber = cleanText(
    url.searchParams.get('10') || (batchMatch ? decodeURIComponent(batchMatch[1]) : ''),
    40
  );
  const rawExpiry = url.searchParams.get('17') || expMatch?.[1] || '';
  const expiryDate = parseGs1Expiry(rawExpiry);

  const suggestion: BarcodeProductSuggestion | undefined =
    batchNumber || expiryDate
      ? {
          barcode: primaryBarcode,
          ...(batchNumber ? { batchNumber } : {}),
          ...(expiryDate ? { expiryDate } : {}),
        }
      : undefined;

  return {
    raw,
    kind: 'gs1_qr',
    primaryBarcode,
    candidates: getBarcodeCandidates(primaryBarcode),
    checkDigitValid: isValidGtinCheckDigit(primaryBarcode),
    countryHint: getBarcodeCountryHint(primaryBarcode),
    urlHost: url.hostname.replace(/^www\./i, ''),
    ...(suggestion ? { structuredSuggestion: suggestion } : {}),
  };
}

function parseGs1ElementString(raw: string): ParsedScanResult | null {
  const cleaned = raw.replace(/\u001d/g, '|').trim();
  const parenMatch = cleaned.match(/\(01\)\s*(\d{8,14})/);
  const compactMatch = cleaned.match(/^01(\d{14})(.*)$/);
  const rawGtin = parenMatch?.[1] || compactMatch?.[1] || '';
  if (!rawGtin) return null;

  const primaryBarcode = normalizeGtinFromGs1(rawGtin);
  const batchMatch = cleaned.match(/\(10\)\s*([^|(]{1,30})/) || cleaned.match(/\|10([^|]{1,30})/);
  const expMatch = cleaned.match(/\(17\)\s*(\d{6})/) || cleaned.match(/(?:\||^)17(\d{6})/);
  const batchNumber = cleanText(batchMatch?.[1] || '', 40);
  const expiryDate = expMatch?.[1] ? parseGs1Expiry(expMatch[1]) : undefined;

  return {
    raw,
    kind: 'gs1_qr',
    primaryBarcode,
    candidates: getBarcodeCandidates(primaryBarcode),
    checkDigitValid: isValidGtinCheckDigit(primaryBarcode),
    countryHint: getBarcodeCountryHint(primaryBarcode),
    structuredSuggestion: {
      barcode: primaryBarcode,
      ...(batchNumber ? { batchNumber } : {}),
      ...(expiryDate ? { expiryDate } : {}),
    },
  };
}

function parseJsonQr(raw: string): ParsedScanResult | null {
  if (!raw.startsWith('{') || !raw.endsWith('}')) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const rec = obj as Record<string, unknown>;

  const rawCode = String(
    rec.barcode ?? rec.gtin ?? rec.ean ?? rec.upc ?? rec.code ?? ''
  ).replace(/\D/g, '');
  const primaryBarcode = /^\d{8,14}$/.test(rawCode) ? normalizeGtinFromGs1(rawCode) : '';

  const name = cleanText(rec.name ?? rec.productName ?? rec.title, 120);
  const brand = cleanText(rec.brand ?? rec.manufacturer, 80);
  const description = cleanText(rec.description ?? rec.details, 400);
  const unitRaw = cleanText(rec.unit ?? rec.quantity ?? rec.weight ?? rec.netWeight, 40);
  const unit = unitRaw ? parsePackQuantity(unitRaw) : '';
  const mrpNum = Number(rec.mrp ?? rec.price);
  const mrp =
    Number.isFinite(mrpNum) && mrpNum > 0 && mrpNum <= 100000
      ? Math.round(mrpNum * 100) / 100
      : undefined;
  const imageUrl = sanitizeHttpsUrl(rec.imageUrl ?? rec.image);
  const batchNumber = cleanText(rec.batch ?? rec.batchNumber, 40);
  const expiryRaw = cleanText(rec.expiry ?? rec.expiryDate, 20);
  const expiryDate = /^\d{4}-\d{2}-\d{2}$/.test(expiryRaw)
    ? expiryRaw
    : parseGs1Expiry(expiryRaw);

  if (!primaryBarcode && !name) return null;

  return {
    raw,
    kind: 'qr_structured',
    primaryBarcode,
    candidates: primaryBarcode ? getBarcodeCandidates(primaryBarcode) : [],
    checkDigitValid: primaryBarcode ? isValidGtinCheckDigit(primaryBarcode) : null,
    countryHint: primaryBarcode ? getBarcodeCountryHint(primaryBarcode) : '',
    structuredSuggestion: {
      barcode: primaryBarcode,
      ...(name ? { name } : {}),
      ...(brand ? { brand } : {}),
      ...(description ? { description } : {}),
      ...(unit ? { unit } : {}),
      ...(mrp !== undefined ? { mrp } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(batchNumber ? { batchNumber } : {}),
      ...(expiryDate ? { expiryDate } : {}),
    },
  };
}

/**
 * Safely classifies any scanned barcode or QR string without making network calls.
 * Never fetches or executes arbitrary URLs.
 */
export function parseScannedCode(rawInput: string): ParsedScanResult {
  const raw = String(rawInput || '').trim().slice(0, MAX_RAW_LEN);
  if (!raw) {
    return {
      raw: '',
      kind: 'text',
      primaryBarcode: '',
      candidates: [],
      checkDigitValid: null,
      countryHint: '',
    };
  }

  // 1. Standard numeric retail barcodes (EAN-8, UPC-A, EAN-13, GTIN-14)
  const strippedNumeric = raw.replace(/[\s-]+/g, '');
  if (/^\d{8,14}$/.test(strippedNumeric)) {
    const checkValid = [8, 12, 13, 14].includes(strippedNumeric.length)
      ? isValidGtinCheckDigit(strippedNumeric)
      : null;
    return {
      raw,
      kind: 'barcode',
      primaryBarcode: strippedNumeric,
      candidates: getBarcodeCandidates(strippedNumeric),
      checkDigitValid: checkValid,
      countryHint: getBarcodeCountryHint(strippedNumeric),
    };
  }

  // 2. GS1 Digital Link URL inside a QR code
  if (/^https?:\/\//i.test(raw)) {
    const gs1Url = parseGs1Url(raw);
    if (gs1Url) return gs1Url;
    try {
      const u = new URL(raw);
      return {
        raw,
        kind: 'url_only',
        primaryBarcode: '',
        candidates: [],
        checkDigitValid: null,
        countryHint: '',
        urlHost: u.hostname.replace(/^www\./i, ''),
      };
    } catch {
      // Fall through to text
    }
  }

  // 3. GS1 Element String (e.g. "(01)08901234567890(17)271225(10)B12")
  const gs1Str = parseGs1ElementString(raw);
  if (gs1Str) return gs1Str;

  // 4. Structured JSON QR payload
  const jsonQr = parseJsonQr(raw);
  if (jsonQr) return jsonQr;

  // 5. Alphanumeric retail / internal Code-128 SKU (no spaces, reasonable length)
  if (/^[A-Za-z0-9][A-Za-z0-9\-_/.]{3,47}$/.test(raw) && /\d/.test(raw)) {
    return {
      raw,
      kind: 'barcode',
      primaryBarcode: raw,
      candidates: [raw],
      checkDigitValid: null,
      countryHint: '',
    };
  }

  return {
    raw,
    kind: 'text',
    primaryBarcode: '',
    candidates: [],
    checkDigitValid: null,
    countryHint: '',
  };
}

/**
 * Turns noisy pack quantities like "1000 g", "200 gm", "1 L", "500 ml" into
 * crisp store pack labels ("1kg", "200g", "1 litre", "500ml").
 */
export function parsePackQuantity(rawQty?: string | null): string {
  const input = cleanText(rawQty || '', 60);
  if (!input) return '';

  const lower = input.toLowerCase();
  const match = lower.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|kilo|kilogram|kilograms|g|gm|gms|gram|grams|ml|millilitre|milliliter|l|lt|ltr|ltrs|liter|litre|liters|litres|pc|pcs|piece|pieces|pack|packs|unit|units|n)\b/);
  if (!match) return input.slice(0, 24);

  const amount = Number(match[1]);
  const unit = match[2];
  if (!Number.isFinite(amount) || amount <= 0) return input.slice(0, 24);

  if (['kg', 'kgs', 'kilo', 'kilogram', 'kilograms'].includes(unit)) {
    return `${trimTrailingZero(amount)}kg`;
  }
  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(unit)) {
    if (amount >= 1000 && amount % 100 === 0) {
      return `${trimTrailingZero(amount / 1000)}kg`;
    }
    return `${trimTrailingZero(amount)}g`;
  }
  if (['ml', 'millilitre', 'milliliter'].includes(unit)) {
    if (amount === 1000) return '1 litre';
    return `${trimTrailingZero(amount)}ml`;
  }
  if (['l', 'lt', 'ltr', 'ltrs', 'liter', 'litre', 'liters', 'litres'].includes(unit)) {
    return amount === 1 ? '1 litre' : `${trimTrailingZero(amount)} litre`;
  }
  if (['pc', 'pcs', 'piece', 'pieces', 'unit', 'units', 'n'].includes(unit)) {
    return amount === 1 ? '1 piece' : `${trimTrailingZero(amount)} pieces`;
  }
  if (['pack', 'packs'].includes(unit)) {
    return amount === 1 ? '1 pack' : `${trimTrailingZero(amount)} packs`;
  }
  return input.slice(0, 24);
}

function trimTrailingZero(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

const CATEGORY_KEYWORD_RULES: ReadonlyArray<{
  categoryKeywords: string[];
  productKeywords: string[];
}> = [
  {
    categoryKeywords: ['baby'],
    productKeywords: ['diaper', 'pampers', 'wipes', 'baby', 'cerelac', 'infant', 'feeding'],
  },
  {
    categoryKeywords: ['clean', 'laundry', 'detergent'],
    productKeywords: ['detergent', 'surf', 'ariel', 'tide', 'vim', 'dishwash', 'harpic', 'lizol', 'floor cleaner', 'bleach', 'phenyl', 'fabric softener', 'rin'],
  },
  {
    categoryKeywords: ['household', 'tissue', 'essential'],
    productKeywords: ['tissue', 'napkin', 'foil', 'aluminium', 'battery', 'garbage bag', 'matchbox', 'agarbatti', 'incense', 'candle', 'cling wrap'],
  },
  {
    categoryKeywords: ['personal', 'care', 'beauty', 'hygiene'],
    productKeywords: ['soap', 'shampoo', 'conditioner', 'toothpaste', 'toothbrush', 'colgate', 'pepsodent', 'face wash', 'lotion', 'cream', 'deodorant', 'perfume', 'hair oil', 'sanitary', 'shaving', 'handwash', 'sanitizer', 'body wash'],
  },
  {
    categoryKeywords: ['frozen'],
    productKeywords: ['frozen', 'green peas', 'ice cream', 'parotta', 'nugget', 'french fries', 'sweet corn'],
  },
  {
    categoryKeywords: ['dairy', 'bakery', 'milk'],
    productKeywords: ['milk', 'paneer', 'curd', 'dahi', 'yogurt', 'butter', 'cheese', 'bread', 'bun', 'pav', 'rusk', 'lassi', 'buttermilk', 'cream', 'egg'],
  },
  {
    categoryKeywords: ['biscuit', 'chocolate', 'cookie'],
    productKeywords: ['biscuit', 'cookie', 'chocolate', 'wafer', 'bourbon', 'oreo', 'parle', 'good day', 'marie', 'cracker', 'candy', 'toffee', 'cake', 'brownie'],
  },
  {
    categoryKeywords: ['beverage', 'drink', 'tea', 'coffee'],
    productKeywords: ['tea', 'chai', 'coffee', 'juice', 'cola', 'soda', 'soft drink', 'water', 'squash', 'syrup', 'energy drink', 'horlicks', 'bournvita', 'complan', 'cocoa', 'coconut water'],
  },
  {
    categoryKeywords: ['snack', 'namkeen', 'chips'],
    productKeywords: ['chips', 'crisps', 'namkeen', 'bhujia', 'sev', 'mixture', 'farsan', 'popcorn', 'makhana', 'roasted', 'noodle', 'maggi', 'pasta', 'vermicelli', 'khakhra', 'murukku', 'papad', 'nachos'],
  },
  {
    categoryKeywords: ['rice', 'atta', 'pulse', 'staple', 'grain', 'oil'],
    productKeywords: ['rice', 'basmati', 'atta', 'flour', 'wheat', 'maida', 'besan', 'sooji', 'rava', 'poha', 'dal', 'lentil', 'pulse', 'chana', 'rajma', 'moong', 'toor', 'urad', 'sugar', 'salt', 'jaggery', 'gul', 'oil', 'ghee', 'oats', 'cereal'],
  },
  {
    categoryKeywords: ['spice', 'masala', 'condiment'],
    productKeywords: ['masala', 'spice', 'turmeric', 'haldi', 'chilli', 'chili', 'coriander powder', 'cumin', 'jeera', 'garam', 'pepper', 'mustard seed', 'hing', 'asafoetida', 'pickle', 'achar', 'chutney', 'ketchup', 'sauce', 'vinegar'],
  },
  {
    categoryKeywords: ['fruit', 'vegetable', 'produce'],
    productKeywords: ['apple', 'banana', 'mango', 'orange', 'potato', 'onion', 'tomato', 'vegetable', 'fresh fruit'],
  },
];

/**
 * Matches Open Food Facts / UPCitemdb hints onto one of the store's real live categories.
 * Weights official category tags higher than title words so "Masala Oats" picks Staples
 * and "Masala Chai" picks Beverages instead of Spices.
 */
export function matchStoreCategoryId(
  hints: { categoriesTags?: string[]; categoriesText?: string; title?: string },
  categories: Pick<Category, 'id' | 'name' | 'slug' | 'active'>[]
): string | undefined {
  const activeCats = categories.filter((c) => c.active);
  if (activeCats.length === 0) return undefined;

  const tagHaystack = [
    ...(hints.categoriesTags || []).map((t) => t.replace(/^[a-z]{2}:/i, '').replace(/[-_]/g, ' ')),
    hints.categoriesText || '',
  ]
    .join(' ')
    .toLowerCase();
  const titleHaystack = (hints.title || '').toLowerCase();

  if (!tagHaystack.trim() && !titleHaystack.trim()) return undefined;

  let bestCatId: string | undefined;
  let bestScore = 0;

  for (const rule of CATEGORY_KEYWORD_RULES) {
    const matchedCategory = activeCats.find((c) => {
      const catText = `${c.name} ${c.slug}`.toLowerCase();
      return rule.categoryKeywords.some((ck) => catText.includes(ck));
    });
    if (!matchedCategory) continue;

    let score = 0;
    for (const kw of rule.productKeywords) {
      if (tagHaystack.includes(kw)) score += 3;
      if (titleHaystack.includes(kw)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestCatId = matchedCategory.id;
    }
  }

  return bestCatId;
}

/**
 * Infers Indian dietary mark carefully:
 * - Household / cleaning / personal care / baby items -> 'na'
 * - Explicit non-veg keywords (ignoring 'eggless') -> 'non_veg'
 * - Explicit veg/vegan or grocery food -> 'veg'
 */
export function inferDietaryType(hints: {
  labelsTags?: string[];
  categoriesTags?: string[];
  title?: string;
  matchedCategoryName?: string;
  source?: BarcodeLookupSource;
}): 'veg' | 'non_veg' | 'na' {
  if (hints.source === 'openbeautyfacts') return 'na';
  const catName = (hints.matchedCategoryName || '').toLowerCase();
  if (/personal care|baby care|household|cleaning/.test(catName)) {
    return 'na';
  }

  const combined = [
    ...(hints.labelsTags || []),
    ...(hints.categoriesTags || []),
    hints.title || '',
  ]
    .join(' ')
    .toLowerCase()
    .replace(/\begg[\s-]?less\b/g, '')
    .replace(/\bnon[\s-]?dairy\b/g, '');

  if (/\b(chicken|mutton|beef|pork|fish|prawn|shrimp|salmon|tuna|meat|gelatin|non[\s-]?veg|eggs?)\b/.test(combined)) {
    return 'non_veg';
  }
  if (hints.source === 'openproductsfacts') return 'na';
  return 'veg';
}

export interface OpenFactsRawProduct {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  product_name_hi?: string;
  product_name_mr?: string;
  generic_name?: string;
  generic_name_en?: string;
  brands?: string;
  quantity?: string;
  categories?: string;
  categories_tags?: string[];
  labels_tags?: string[];
  ingredients_text?: string;
  ingredients_text_en?: string;
  image_front_url?: string;
  image_url?: string;
}

export function extractOpenFactsSuggestion(
  rawProduct: OpenFactsRawProduct | null | undefined,
  barcode: string,
  source: 'openfoodfacts' | 'openbeautyfacts' | 'openproductsfacts',
  categories: Pick<Category, 'id' | 'name' | 'slug' | 'active'>[]
): BarcodeProductSuggestion | null {
  if (!rawProduct) return null;

  const name = cleanText(
    rawProduct.product_name_en ||
      rawProduct.product_name ||
      rawProduct.product_name_mr ||
      rawProduct.product_name_hi ||
      rawProduct.generic_name_en ||
      rawProduct.generic_name,
    120
  );

  const brand = cleanText((rawProduct.brands || '').split(',')[0] || '', 80);
  const unit = parsePackQuantity(rawProduct.quantity);
  const ingredients = cleanText(
    rawProduct.ingredients_text_en || rawProduct.ingredients_text || '',
    220
  );
  const genericDesc = cleanText(rawProduct.generic_name_en || rawProduct.generic_name || '', 200);
  const description = genericDesc
    ? genericDesc
    : ingredients
      ? `Ingredients: ${ingredients}`
      : '';
  const categoryId = matchStoreCategoryId(
    {
      categoriesTags: rawProduct.categories_tags,
      categoriesText: rawProduct.categories,
      title: `${name} ${brand}`,
    },
    categories
  );
  const matchedCatName = categoryId
    ? categories.find((c) => c.id === categoryId)?.name
    : undefined;
  const dietaryType = inferDietaryType({
    labelsTags: rawProduct.labels_tags,
    categoriesTags: rawProduct.categories_tags,
    title: `${name} ${rawProduct.categories || ''}`,
    matchedCategoryName: matchedCatName,
    source,
  });
  const imageUrl = sanitizeHttpsUrl(rawProduct.image_front_url || rawProduct.image_url);

  const rawCategoryHint = cleanText(
    (rawProduct.categories || '').split(',').slice(-1)[0] || '',
    60
  );

  const aliasSet = new Set<string>();
  for (const token of [brand, name.split(' ')[0]]) {
    const clean = token.toLowerCase().trim();
    if (clean.length >= 3) aliasSet.add(clean);
  }

  return {
    barcode,
    ...(name ? { name } : {}),
    ...(brand ? { brand } : {}),
    ...(description ? { description } : {}),
    ...(unit ? { unit } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(rawCategoryHint ? { categoryHint: rawCategoryHint } : {}),
    dietaryType,
    ...(imageUrl ? { imageUrl } : {}),
    ...(aliasSet.size > 0 ? { searchAliases: Array.from(aliasSet).slice(0, 8) } : {}),
  };
}

export interface UpcItemDbRawItem {
  title?: string;
  brand?: string;
  description?: string;
  category?: string;
  size?: string;
  weight?: string;
  images?: string[];
}

export function extractUpcItemDbSuggestion(
  item: UpcItemDbRawItem | null | undefined,
  barcode: string,
  categories: Pick<Category, 'id' | 'name' | 'slug' | 'active'>[]
): BarcodeProductSuggestion | null {
  if (!item) return null;
  const name = cleanText(item.title, 120);
  if (!name) return null;
  const brand = cleanText(item.brand, 80);
  const description = cleanText(item.description, 320);
  const unit = parsePackQuantity(item.size || item.weight || name);
  const categoryId = matchStoreCategoryId(
    { categoriesText: item.category, title: `${name} ${brand}` },
    categories
  );
  const matchedCatName = categoryId
    ? categories.find((c) => c.id === categoryId)?.name
    : undefined;
  const dietaryType = inferDietaryType({
    title: `${name} ${item.category || ''}`,
    matchedCategoryName: matchedCatName,
    source: 'upcitemdb',
  });
  const firstHttpsImage = Array.isArray(item.images)
    ? item.images.map((u) => sanitizeHttpsUrl(u)).find(Boolean)
    : undefined;

  return {
    barcode,
    name,
    ...(brand ? { brand } : {}),
    ...(description ? { description } : {}),
    ...(unit && unit !== name.slice(0, 24) ? { unit } : {}),
    ...(categoryId ? { categoryId } : {}),
    ...(item.category ? { categoryHint: cleanText(item.category, 60) } : {}),
    dietaryType,
    ...(firstHttpsImage ? { imageUrl: firstHttpsImage } : {}),
  };
}

export function makeSkuFromBarcode(barcode: string): string {
  const clean = barcode.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!clean) return `DK-${Math.floor(1000 + Math.random() * 9000)}`;
  const tail = clean.slice(-6);
  return `DK-${tail}`;
}

export function buildBarcodeGoogleSearchUrl(barcode: string): string {
  const clean = barcode.trim().slice(0, 64);
  return `https://www.google.com/search?q=${encodeURIComponent(`${clean} product india`)}`;
}
