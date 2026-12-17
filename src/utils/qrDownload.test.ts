import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildQrDownloadFilename,
  determineQrSaveStrategy,
  inferImageExtensionFromMime,
  isAppleMobileDevice,
  isSafeQrImageSrc,
} from './qrDownload';

test('isSafeQrImageSrc strictly permits root-relative assets and HTTPS URLs', () => {
  assert.equal(isSafeQrImageSrc('/assets/aistudio/IMG-20261207-WA0000_8125218f.jpg'), true);
  assert.equal(isSafeQrImageSrc('https://firebasestorage.googleapis.com/qr.png'), true);

  assert.equal(isSafeQrImageSrc('//evil.example/qr.jpg'), false);
  assert.equal(isSafeQrImageSrc('http://insecure.example/qr.jpg'), false);
  assert.equal(isSafeQrImageSrc('javascript:alert(1)'), false);
  assert.equal(isSafeQrImageSrc('data:image/svg+xml,<svg/>'), false);
  assert.equal(isSafeQrImageSrc('/assets/qr.jpg\nLocation: evil'), false);
  assert.equal(isSafeQrImageSrc(''), false);
  assert.equal(isSafeQrImageSrc(null), false);
});

test('inferImageExtensionFromMime resolves image types and URL fallbacks accurately', () => {
  assert.equal(inferImageExtensionFromMime('image/png'), 'png');
  assert.equal(inferImageExtensionFromMime('image/png; charset=utf-8'), 'png');
  assert.equal(inferImageExtensionFromMime('image/webp'), 'webp');
  assert.equal(inferImageExtensionFromMime('image/jpeg'), 'jpg');
  assert.equal(inferImageExtensionFromMime('', '/static/qr-code.png?v=2'), 'png');
  assert.equal(inferImageExtensionFromMime(undefined, 'https://cdn.example/store.webp'), 'webp');
  assert.equal(inferImageExtensionFromMime('', undefined), 'jpg');
});

test('buildQrDownloadFilename formats safe, readable mobile filenames with amount', () => {
  assert.equal(
    buildQrDownloadFilename('Dhanlaxmi Kirana Store', 289.5, 'jpg'),
    'dhanlaxmi-kirana-store-upi-qr-rs290.jpg'
  );
  assert.equal(
    buildQrDownloadFilename('Shree Store @ Kolhapur!', 0, 'png'),
    'shree-store-kolhapur-upi-qr.png'
  );
  assert.equal(buildQrDownloadFilename('   ', 150, 'webp'), 'store-upi-qr-rs150.webp');
});

test('isAppleMobileDevice detects iPhone, iPad, and touch-enabled iPadOS Macs', () => {
  assert.equal(
    isAppleMobileDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 5),
    true
  );
  assert.equal(
    isAppleMobileDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5),
    true
  );
  assert.equal(
    isAppleMobileDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0),
    false
  );
  assert.equal(
    isAppleMobileDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8)', 5),
    false
  );
});

test('determineQrSaveStrategy routes iOS share, Android direct download, and external CORS fallback', () => {
  assert.equal(
    determineQrSaveStrategy({
      hasBlob: true,
      hasSafeImageUrl: true,
      canNativeShareFiles: true,
      isAppleMobile: true,
    }),
    'native-share'
  );

  assert.equal(
    determineQrSaveStrategy({
      hasBlob: true,
      hasSafeImageUrl: true,
      canNativeShareFiles: true,
      isAppleMobile: false,
      preferShare: false,
    }),
    'blob-download'
  );

  assert.equal(
    determineQrSaveStrategy({
      hasBlob: true,
      hasSafeImageUrl: true,
      canNativeShareFiles: true,
      isAppleMobile: false,
      preferShare: true,
    }),
    'native-share'
  );

  assert.equal(
    determineQrSaveStrategy({
      hasBlob: false,
      hasSafeImageUrl: true,
      canNativeShareFiles: false,
      isAppleMobile: false,
    }),
    'new-tab'
  );

  assert.equal(
    determineQrSaveStrategy({
      hasBlob: false,
      hasSafeImageUrl: false,
      canNativeShareFiles: false,
      isAppleMobile: false,
    }),
    'unavailable'
  );
});
