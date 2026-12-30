import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractOpenFactsSuggestion,
  extractUpcItemDbSuggestion,
  getBarcodeCandidates,
  getBarcodeCountryHint,
  inferDietaryType,
  isValidGtinCheckDigit,
  makeSkuFromBarcode,
  matchStoreCategoryId,
  parsePackQuantity,
  parseScannedCode,
} from './barcode';
import { DEFAULT_CATEGORIES } from '../data/storeConfig';

test('validates GS1 check digits on real uploaded Indian product barcodes', () => {
  // Ram Bandhu Urad Papad (photo 1)
  assert.equal(isValidGtinCheckDigit('8903553535437'), true);
  // India Gate Rozzana Choice Basmati Rice UPC-A (photo 2)
  assert.equal(isValidGtinCheckDigit('690225106993'), true);
  // Tampered digit must fail
  assert.equal(isValidGtinCheckDigit('8903553535438'), false);
});

test('generates canonical UPC-A / EAN-13 / GTIN-14 lookup candidates and smart country hints', () => {
  assert.deepEqual(getBarcodeCandidates('690225106993'), ['690225106993', '0690225106993']);
  assert.deepEqual(getBarcodeCandidates('0690225106993'), ['0690225106993', '690225106993']);
  assert.deepEqual(getBarcodeCandidates('08903553535437'), ['08903553535437', '8903553535437']);
  assert.equal(getBarcodeCountryHint('8903553535437'), 'India (GS1 890)');
  // Must NOT mislabel 12-digit UPC-A starting with 690 as Chinese EAN-13
  assert.equal(getBarcodeCountryHint('690225106993'), 'UPC-A 12-digit barcode');
});

test('parses GS1 Digital Link QR, GS1 element string QR, JSON QR, and plain webpage QR safely', () => {
  const digitalLink = parseScannedCode('https://example.in/01/08903553535437/10/BATCH42?17=271200');
  assert.equal(digitalLink.kind, 'gs1_qr');
  assert.equal(digitalLink.primaryBarcode, '8903553535437');
  assert.equal(digitalLink.structuredSuggestion?.batchNumber, 'BATCH42');
  assert.equal(digitalLink.structuredSuggestion?.expiryDate, '2027-12-31');

  const elemStr = parseScannedCode('(01)08903553535437(17)260615(10)LOT9');
  assert.equal(elemStr.kind, 'gs1_qr');
  assert.equal(elemStr.primaryBarcode, '8903553535437');
  assert.equal(elemStr.structuredSuggestion?.expiryDate, '2026-06-15');
  assert.equal(elemStr.structuredSuggestion?.batchNumber, 'LOT9');

  const jsonQr = parseScannedCode(
    JSON.stringify({
      barcode: '690225106993',
      name: 'India Gate Rozzana Choice',
      brand: 'India Gate',
      quantity: '1 kg',
      mrp: 106,
      imageUrl: 'http://insecure.example/a.jpg',
    })
  );
  assert.equal(jsonQr.kind, 'qr_structured');
  assert.equal(jsonQr.primaryBarcode, '690225106993');
  assert.equal(jsonQr.structuredSuggestion?.mrp, 106);
  assert.equal(jsonQr.structuredSuggestion?.unit, '1kg');
  assert.equal(jsonQr.structuredSuggestion?.imageUrl, undefined); // rejects non-HTTPS

  const plainUrl = parseScannedCode('https://www.krblindia.com/trace?batch=BW52D');
  assert.equal(plainUrl.kind, 'url_only');
  assert.equal(plainUrl.primaryBarcode, '');
  assert.equal(plainUrl.urlHost, 'krblindia.com');
});

test('formats pack sizes cleanly for kirana product variants', () => {
  assert.equal(parsePackQuantity('1 kg'), '1kg');
  assert.equal(parsePackQuantity('1000 g'), '1kg');
  assert.equal(parsePackQuantity('500 gm'), '500g');
  assert.equal(parsePackQuantity('200 ml'), '200ml');
  assert.equal(parsePackQuantity('1 L'), '1 litre');
  assert.equal(parsePackQuantity('1000 ml'), '1 litre');
  assert.equal(parsePackQuantity('2 pcs'), '2 pieces');
});

test('matches live store categories and dietary marks accurately', () => {
  assert.equal(
    matchStoreCategoryId({ title: 'India Gate Basmati Rice 1kg' }, DEFAULT_CATEGORIES),
    'cat-staples'
  );
  assert.equal(
    matchStoreCategoryId({ title: 'Ram Bandhu Urad Papad' }, DEFAULT_CATEGORIES),
    'cat-snacks'
  );
  assert.equal(
    matchStoreCategoryId({ title: 'Dove Bathing Soap Bar' }, DEFAULT_CATEGORIES),
    'cat-personal-care'
  );
  assert.equal(
    matchStoreCategoryId({ title: 'Surf Excel Liquid Detergent' }, DEFAULT_CATEGORIES),
    'cat-cleaning'
  );

  assert.equal(inferDietaryType({ title: 'Eggless Vanilla Cake' }), 'veg');
  assert.equal(inferDietaryType({ title: 'Chicken Instant Noodles' }), 'non_veg');
  assert.equal(
    inferDietaryType({ title: 'Clinic Plus Shampoo', matchedCategoryName: 'Personal Care' }),
    'na'
  );
});

test('normalizes Open Food Facts and UPCitemdb payloads cleanly', () => {
  const off = extractOpenFactsSuggestion(
    {
      product_name: '<b>Masala Oats</b>',
      brands: 'Saffola, Marico',
      quantity: '500 g',
      ingredients_text: 'Oats, spices',
      categories_tags: ['en:cereals'],
      image_front_url: 'https://images.openfoodfacts.org/example.jpg',
    },
    '8901088123456',
    'openfoodfacts',
    DEFAULT_CATEGORIES
  );
  assert.equal(off?.name, 'Masala Oats');
  assert.equal(off?.brand, 'Saffola');
  assert.equal(off?.unit, '500g');
  assert.equal(off?.categoryId, 'cat-staples');
  assert.equal(off?.dietaryType, 'veg');
  assert.equal(off?.imageUrl, 'https://images.openfoodfacts.org/example.jpg');

  const upc = extractUpcItemDbSuggestion(
    {
      title: 'Dettol Liquid Handwash 200ml',
      brand: 'Dettol',
      category: 'Health & Beauty',
      images: ['http://skip.example/a.jpg', 'https://cdn.example/b.jpg'],
    },
    '8901396123456',
    DEFAULT_CATEGORIES
  );
  assert.equal(upc?.name, 'Dettol Liquid Handwash 200ml');
  assert.equal(upc?.categoryId, 'cat-personal-care');
  assert.equal(upc?.dietaryType, 'na');
  assert.equal(upc?.imageUrl, 'https://cdn.example/b.jpg');
  assert.equal(makeSkuFromBarcode('8903553535437'), 'DK-535437');
});
