import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STORE_COORDS,
  ROAD_DISTANCE_FACTOR,
  buildGoogleMapsDirectionsUrl,
  calculateDistanceKm,
  formatDistanceLabel,
  getAddressDistanceKm,
  getLocationSourceBadge,
  isValidLatLng,
  sanitizeAndComputeOrderAddress,
  sanitizeCoords,
} from './location';

test('validates and sanitizes GPS coordinates safely', () => {
  assert.equal(isValidLatLng(16.69449, 74.21441), true);
  assert.equal(isValidLatLng(91, 74.2), false);
  assert.equal(isValidLatLng(16.6, -181), false);
  assert.equal(isValidLatLng(NaN, 74.2), false);
  assert.equal(isValidLatLng('16.6', 74.2), false);

  assert.deepEqual(sanitizeCoords('16.69449123', '74.21441987'), {
    lat: 16.694491,
    lng: 74.21442,
  });
  assert.equal(sanitizeCoords('', ''), null);
  assert.equal(sanitizeCoords(null, 74.2), null);
});

test('calculates Haversine straight-line and 1.3x scooter road distance accurately', () => {
  // Rankala Tower to Mahalaxmi Temple (~1.4–1.6 km straight line in Kolhapur)
  const temple = { lat: 16.6949, lng: 74.2229 };
  const result = calculateDistanceKm(DEFAULT_STORE_COORDS, temple);
  assert.ok(result.straightKm > 0.7 && result.straightKm < 1.2, `Unexpected straightKm: ${result.straightKm}`);
  assert.equal(
    result.estimatedRoadKm,
    Math.round(result.straightKm * ROAD_DISTANCE_FACTOR * 100) / 100
  );

  const sameSpot = calculateDistanceKm(DEFAULT_STORE_COORDS, DEFAULT_STORE_COORDS);
  assert.equal(sameSpot.straightKm, 0);
  assert.equal(sameSpot.estimatedRoadKm, 0);
});

test('formats distances for shoppers and riders clearly', () => {
  assert.equal(formatDistanceLabel(0.453), '450 m');
  assert.equal(formatDistanceLabel(0.002), '10 m');
  assert.equal(formatDistanceLabel(1), '1.0 km');
  assert.equal(formatDistanceLabel(2.38), '2.4 km');
  assert.equal(formatDistanceLabel(null), '');
  assert.equal(formatDistanceLabel(-1), '');
});

test('builds exact Google Maps directions URL when coordinates exist and search URL otherwise', () => {
  const pinnedUrl = buildGoogleMapsDirectionsUrl(
    {
      houseFlat: 'Flat 201',
      street: '3rd Lane',
      area: 'Rajarampuri',
      city: 'Kolhapur',
      pincode: '416008',
      lat: 16.6951,
      lng: 74.2442,
    },
    DEFAULT_STORE_COORDS
  );
  assert.ok(pinnedUrl.startsWith('https://www.google.com/maps/dir/?'));
  assert.ok(pinnedUrl.includes('destination=16.6951%2C74.2442'));
  assert.ok(pinnedUrl.includes('origin=16.69449%2C74.21441'));

  const textUrl = buildGoogleMapsDirectionsUrl({
    houseFlat: '12',
    street: 'Station Road',
    area: 'Shahupuri',
    city: 'Kolhapur',
    pincode: '416001',
  });
  assert.ok(textUrl.startsWith('https://www.google.com/maps/search/?api=1&query='));
  assert.ok(textUrl.includes('Shahupuri'));
});

test('strips untrusted client distanceKm and recomputes from store settings on server', () => {
  const cleaned = sanitizeAndComputeOrderAddress(
    {
      fullName: 'Asha Patil',
      phone: '9876543210',
      houseFlat: '10',
      street: 'Main Road',
      area: 'Rajarampuri',
      city: 'Kolhapur',
      pincode: '416008',
      lat: 16.6951,
      lng: 74.2442,
      distanceKm: 0.01, // spoofed low distance
      locationSource: 'gps',
    },
    { storeLat: DEFAULT_STORE_COORDS.lat, storeLng: DEFAULT_STORE_COORDS.lng }
  );
  assert.ok(typeof cleaned.distanceKm === 'number' && cleaned.distanceKm > 3, `Expected recomputed km > 3, got ${cleaned.distanceKm}`);
  assert.equal(cleaned.locationSource, 'gps');

  const noPin = sanitizeAndComputeOrderAddress({
    fullName: 'Asha Patil',
    phone: '9876543210',
    houseFlat: '10',
    street: 'Main Road',
    area: 'Rajarampuri',
    city: 'Kolhapur',
    pincode: '416008',
    lat: 999, // invalid
    lng: 74.2,
    distanceKm: 1.5,
  });
  assert.equal(noPin.lat, undefined);
  assert.equal(noPin.lng, undefined);
  assert.equal(noPin.distanceKm, undefined);
  assert.equal(getAddressDistanceKm(noPin), null);
});

test('returns human-friendly location source badges', () => {
  assert.equal(getLocationSourceBadge('driver_verified'), 'Gate Pin Verified');
  assert.equal(getLocationSourceBadge('gps'), 'GPS Pin');
  assert.equal(getLocationSourceBadge('map_pin'), 'Map Pin');
  assert.equal(getLocationSourceBadge(undefined), 'Pin Set');
});
