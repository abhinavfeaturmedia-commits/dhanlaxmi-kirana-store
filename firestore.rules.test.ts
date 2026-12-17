import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');

function readRules(): string {
  const target = fs.existsSync(rulesPath) ? rulesPath : draftPath;
  return fs.readFileSync(target, 'utf8');
}

const REQUIRED_COLLECTIONS = [
  'users',
  'customers',
  'addresses',
  'categories',
  'brands',
  'products',
  'inventory',
  'inventory_movements',
  'carts',
  'orders',
  'order_items',
  'payments',
  'refunds',
  'coupons',
  'banners',
  'delivery_zones',
  'store_settings',
  'staff',
  'notifications',
  'audit_logs',
];

test('Phase 0 Dirty Dozen & Eight Pillars structural verification on Firestore rules', () => {
  const rules = readRules();

  // 1. Default deny catch-all at top
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);

  // 2. All 20 collections have explicit match blocks
  for (const col of REQUIRED_COLLECTIONS) {
    const pattern = new RegExp(`match \\/${col}\\/\\{`);
    assert.match(rules, pattern, `Missing match block for collection: ${col}`);
  }

  // 3. Bootstrapped owner checks email_verified == true (Email Spoofing Test)
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(rules, /abhinavgaikwad063@gmail\.com/);

  // 4. Strict ID poisoning guard regex
  assert.match(rules, /id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);

  // 5. Shadow field protection (hasOnly) and update action allowlisting (affectedKeys().hasOnly)
  assert.match(rules, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);

  // 6. Immutable logs: audit_logs and inventory_movements forbid update & delete
  assert.match(rules, /match \/audit_logs\/\{logId\}[\s\S]*?allow update, delete: if false;/);
  assert.match(rules, /match \/inventory_movements\/\{movementId\}[\s\S]*?allow update, delete: if false;/);

  // 7. Terminal state lock on orders (Delivered / Cancelled)
  assert.match(rules, /!\(existing\(\)\.status in \['Delivered', 'Cancelled'\]\)/);

  // 8. PII Isolation: no blanket allow list: if isSignedIn(); on PII collections
  assert.doesNotMatch(rules, /allow list:\s*if\s+isSignedIn\(\)\s*;/);

  // 9. Delivery driver least-privilege isolation
  assert.match(rules, /function isDeliveryDriver\(\)/);
  assert.match(rules, /staffRole\(\) == 'delivery_driver'/);
  assert.match(rules, /'codCollectionMethod'/);
  assert.match(rules, /'assignedDriverId'/);
});
