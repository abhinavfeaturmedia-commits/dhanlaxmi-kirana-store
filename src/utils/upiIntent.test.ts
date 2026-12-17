import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiAppIntentUrl,
  isLikelyMobileDevice,
  isSafeUpiDeepLink,
  validateUpiUtr,
} from './upiIntent';

test('buildUpiAppIntentUrl builds app-specific UPI deep links with exact 2-decimal total amount', () => {
  const gpayUrl = buildUpiAppIntentUrl({
    appId: 'gpay',
    upiId: '9665335269@ybl',
    payeeName: 'KARANDE AVDHUT DHANAJI',
    amount: 349.5,
    transactionRef: 'DK-4821',
    note: 'Dhanlaxmi Kirana Store Order DK-4821',
  });

  assert.ok(gpayUrl.startsWith('tez://upi/pay?'));
  const gpayParams = new URLSearchParams(gpayUrl.split('?')[1]);
  assert.equal(gpayParams.get('pa'), '9665335269@ybl');
  assert.equal(gpayParams.get('pn'), 'KARANDE AVDHUT DHANAJI');
  assert.equal(gpayParams.get('am'), '349.50');
  assert.equal(gpayParams.get('cu'), 'INR');
  assert.equal(gpayParams.get('tr'), 'DK-4821');

  const phonepeUrl = buildUpiAppIntentUrl({
    appId: 'phonepe',
    upiId: '9665335269@ybl',
    payeeName: 'KARANDE AVDHUT DHANAJI',
    amount: 120,
    transactionRef: 'DK-9001',
  });
  assert.ok(phonepeUrl.startsWith('phonepe://pay?'));
  assert.equal(new URLSearchParams(phonepeUrl.split('?')[1]).get('pa'), '9665335269@ybl');
  assert.equal(new URLSearchParams(phonepeUrl.split('?')[1]).get('am'), '120.00');

  const paytmUrl = buildUpiAppIntentUrl({
    appId: 'paytm',
    upiId: '9665335269@ybl',
    payeeName: 'KARANDE AVDHUT DHANAJI',
    amount: 99,
    transactionRef: 'DK-9002',
  });
  assert.ok(paytmUrl.startsWith('paytmmp://pay?'));
  assert.equal(new URLSearchParams(paytmUrl.split('?')[1]).get('pa'), '9665335269@ybl');

  const anyUrl = buildUpiAppIntentUrl({
    appId: 'any',
    upiId: '9665335269@ybl',
    payeeName: 'KARANDE AVDHUT DHANAJI',
    amount: 250,
    transactionRef: 'DK-9003',
  });
  assert.ok(anyUrl.startsWith('upi://pay?'));
  assert.equal(new URLSearchParams(anyUrl.split('?')[1]).get('pa'), '9665335269@ybl');
});

test('buildUpiAppIntentUrl rejects invalid or non-positive amounts', () => {
  assert.equal(
    buildUpiAppIntentUrl({
      appId: 'gpay',
      upiId: '9665335269@ybl',
      payeeName: 'KARANDE AVDHUT DHANAJI',
      amount: 0,
      transactionRef: 'DK-1',
    }),
    ''
  );
  assert.equal(
    buildUpiAppIntentUrl({
      appId: 'gpay',
      upiId: '   ',
      payeeName: 'Dhanlaxmi Kirana Store',
      amount: 150,
      transactionRef: 'DK-1',
    }),
    ''
  );
});

test('isSafeUpiDeepLink strictly allows only UPI app schemes and blocks dangerous schemes', () => {
  assert.equal(isSafeUpiDeepLink('upi://pay?pa=store@upi&am=100.00'), true);
  assert.equal(isSafeUpiDeepLink('tez://upi/pay?pa=store@upi&am=100.00'), true);
  assert.equal(isSafeUpiDeepLink('phonepe://pay?pa=store@upi&am=100.00'), true);
  assert.equal(isSafeUpiDeepLink('paytmmp://pay?pa=store@upi&am=100.00'), true);
  assert.equal(isSafeUpiDeepLink('bhim://upi/pay?pa=store@upi&am=100.00'), true);

  assert.equal(isSafeUpiDeepLink('javascript:alert(1)'), false);
  assert.equal(isSafeUpiDeepLink('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeUpiDeepLink('https://evil.example/pay'), false);
  assert.equal(isSafeUpiDeepLink('upi://pay?pa=a@upi\nLocation: evil'), false);
});

test('validateUpiUtr validates 12-digit UPI UTR reference numbers', () => {
  assert.equal(validateUpiUtr('412345678901'), true);
  assert.equal(validateUpiUtr(' 412345678901 '), true);
  assert.equal(validateUpiUtr('12345'), false);
  assert.equal(validateUpiUtr('41234567890A'), false);
  assert.equal(validateUpiUtr(''), false);
});

test('isLikelyMobileDevice detects Android/iOS user agents accurately', () => {
  assert.equal(
    isLikelyMobileDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36'),
    true
  );
  assert.equal(
    isLikelyMobileDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15'),
    true
  );
  assert.equal(
    isLikelyMobileDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 Chrome/126.0.0.0'),
    false
  );
});
