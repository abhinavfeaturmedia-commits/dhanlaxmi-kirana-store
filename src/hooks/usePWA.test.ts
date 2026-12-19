import test from 'node:test';
import assert from 'node:assert/strict';
import { detectInstallGuideKind } from './usePWA.ts';

test('detectInstallGuideKind identifies Android Chrome, iPhone Safari, iPadOS, in-app browsers, and Desktop', () => {
  assert.equal(
    detectInstallGuideKind(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
    ),
    'android'
  );

  assert.equal(
    detectInstallGuideKind(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      'iPhone',
      5
    ),
    'ios'
  );

  // iPadOS 13+ reports Macintosh user agent with multi-touch support
  assert.equal(
    detectInstallGuideKind(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      'MacIntel',
      5
    ),
    'ios'
  );

  // WhatsApp & Instagram in-app browsers
  assert.equal(
    detectInstallGuideKind(
      'Mozilla/5.0 (Linux; Android 14; SM-S918B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 WhatsApp/2.24.22'
    ),
    'in_app_android'
  );

  assert.equal(
    detectInstallGuideKind(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 350.0.0.0',
      'iPhone',
      5
    ),
    'in_app_ios'
  );

  // Desktop Chrome
  assert.equal(
    detectInstallGuideKind(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Win32',
      0
    ),
    'desktop'
  );
});
