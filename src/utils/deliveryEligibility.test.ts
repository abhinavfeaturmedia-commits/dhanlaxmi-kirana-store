import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCATION_PROMPT_COOLDOWN_MS,
  evaluateDeliveryEligibility,
  shouldAutoPromptLocation,
} from './deliveryEligibility';
import { DEFAULT_STORE_SETTINGS } from '../data/storeConfig';

// Rankala Tower (store default): 16.69449, 74.21441
const NEARBY_SHIVAJI_PETH = { lat: 16.6949, lng: 74.2229 }; // ~1.2 km road
const FAR_OUTSIDE_5KM = { lat: 16.695, lng: 74.265 }; // ~7 km road
const PUNE_FAR_AWAY = { lat: 18.5204, lng: 73.8567 }; // > 200 km

test('returns no_location prompt state when no coordinates are set yet', () => {
  const res = evaluateDeliveryEligibility({
    storeSettings: DEFAULT_STORE_SETTINGS,
    location: null,
  });
  assert.equal(res.status, 'no_location');
  assert.equal(res.isDeliverable, false);
  assert.equal(res.badgeLabel, 'Check free delivery');
  assert.match(res.detail, /299/);
  assert.match(res.detail, /5 km/);
});

test('marks nearby location as eligible for free delivery with empty cart', () => {
  const res = evaluateDeliveryEligibility({
    storeSettings: DEFAULT_STORE_SETTINGS,
    location: NEARBY_SHIVAJI_PETH,
    cartItemCount: 0,
  });
  assert.equal(res.status, 'eligible');
  assert.equal(res.isDeliverable, true);
  assert.equal(res.isFreeDeliveryUnlocked, false);
  assert.equal(res.tone, 'success');
  assert.equal(res.badgeLabel, 'Free delivery ₹299+');
  assert.match(res.detail, /₹299\+/);
  assert.match(res.detail, /₹20/);
});

test('shows remaining amount when cart has items below free delivery threshold', () => {
  const res = evaluateDeliveryEligibility({
    storeSettings: DEFAULT_STORE_SETTINGS,
    location: NEARBY_SHIVAJI_PETH,
    cartItemCount: 2,
    cartDeliveryFee: 20,
    freeDeliveryRemaining: 120,
  });
  assert.equal(res.status, 'eligible');
  assert.equal(res.freeDeliveryRemaining, 120);
  assert.equal(res.freeDeliveryProgress, 60);
  assert.match(res.detail, /Add ₹120 more/i);
});

test('celebrates unlocked FREE delivery when cart meets threshold inside radius', () => {
  const res = evaluateDeliveryEligibility({
    storeSettings: DEFAULT_STORE_SETTINGS,
    location: NEARBY_SHIVAJI_PETH,
    cartItemCount: 3,
    cartDeliveryFee: 0,
    freeDeliveryRemaining: 0,
  });
  assert.equal(res.status, 'eligible_free_unlocked');
  assert.equal(res.isDeliverable, true);
  assert.equal(res.isFreeDeliveryUnlocked, true);
  assert.equal(res.freeDeliveryProgress, 100);
  assert.equal(res.badgeLabel, 'FREE delivery unlocked');
});

test('handles always-free store settings cleanly (threshold or fee = 0)', () => {
  const res = evaluateDeliveryEligibility({
    storeSettings: { ...DEFAULT_STORE_SETTINGS, freeDeliveryThreshold: 0 },
    location: NEARBY_SHIVAJI_PETH,
  });
  assert.equal(res.status, 'eligible_free_unlocked');
  assert.equal(res.isFreeDeliveryUnlocked, true);
  assert.equal(res.badgeLabel, 'FREE delivery');
});

test('flags locations outside delivery radius without marking them far from town', () => {
  const res = evaluateDeliveryEligibility({
    storeSettings: DEFAULT_STORE_SETTINGS,
    location: FAR_OUTSIDE_5KM,
  });
  assert.equal(res.status, 'outside_radius');
  assert.equal(res.isDeliverable, false);
  assert.equal(res.tone, 'danger');
  assert.equal(res.badgeLabel, 'Outside 5 km');
  assert.match(res.headline, /Outside our 5 km/);
});

test('warns clearly when location looks far from Kolhapur', () => {
  const res = evaluateDeliveryEligibility({
    storeSettings: DEFAULT_STORE_SETTINGS,
    location: PUNE_FAR_AWAY,
  });
  assert.equal(res.status, 'far_from_store');
  assert.equal(res.isDeliverable, false);
  assert.equal(res.badgeLabel, 'Outside Kolhapur');
  assert.match(res.headline, /far from Kolhapur/i);
});

test('reports delivery_paused when holiday mode or delivery toggle is off', () => {
  const res = evaluateDeliveryEligibility({
    storeSettings: { ...DEFAULT_STORE_SETTINGS, holidayMode: true },
    location: NEARBY_SHIVAJI_PETH,
  });
  assert.equal(res.status, 'delivery_paused');
  assert.equal(res.isDeliverable, false);
  assert.equal(res.badgeLabel, 'Delivery paused');
});

test('recomputes distance live against updated store coordinates', () => {
  // Move shop pin right onto PUNE_FAR_AWAY so that spot becomes eligible!
  const res = evaluateDeliveryEligibility({
    storeSettings: {
      ...DEFAULT_STORE_SETTINGS,
      storeLat: PUNE_FAR_AWAY.lat,
      storeLng: PUNE_FAR_AWAY.lng,
    },
    location: { ...PUNE_FAR_AWAY, distanceKm: 250 },
  });
  assert.equal(res.status, 'eligible');
  assert.equal(res.isDeliverable, true);
  assert.equal(res.distanceKm, 0);
});

test('respects 24-hour prompt cooldown safely', () => {
  const now = 1_700_000_000_000;
  assert.equal(shouldAutoPromptLocation(null, now), true);
  assert.equal(shouldAutoPromptLocation({ reason: 'dismissed', at: now - 1000 }, now), false);
  assert.equal(
    shouldAutoPromptLocation(
      { reason: 'dismissed', at: now - LOCATION_PROMPT_COOLDOWN_MS + 1000 },
      now
    ),
    false
  );
  assert.equal(
    shouldAutoPromptLocation({ reason: 'dismissed', at: now - LOCATION_PROMPT_COOLDOWN_MS }, now),
    true
  );
  assert.equal(
    shouldAutoPromptLocation({ reason: 'denied', at: now - 60_000 }, now),
    false
  );
});
