import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateContainedDimensions, formatBytesCompact } from './imageCompression.ts';

test('calculateContainedDimensions scales large photos while preserving aspect ratio', () => {
  assert.deepEqual(calculateContainedDimensions(4000, 3000, 1000), { width: 1000, height: 750 });
  assert.deepEqual(calculateContainedDimensions(1200, 2400, 1000), { width: 500, height: 1000 });
  assert.deepEqual(calculateContainedDimensions(800, 600, 1000), { width: 800, height: 600 });
});

test('formatBytesCompact formats bytes cleanly in KB or MB', () => {
  assert.equal(formatBytesCompact(0), '0 KB');
  assert.equal(formatBytesCompact(42000), '41 KB');
  assert.equal(formatBytesCompact(2 * 1024 * 1024), '2.0 MB');
});
