import type { DeliveryAddress, DeliveryZone, LocationSource, StoreSettings } from '../types/commerce';

export interface LatLng {
  lat: number;
  lng: number;
}

/** Approximate coordinates for Rankala Tower, Shivaji Peth, Kolhapur (owner can fine-tune in Admin). */
export const DEFAULT_STORE_COORDS: LatLng = {
  lat: 16.69449,
  lng: 74.21441,
};

/** Straight-line distance multiplied by 1.3 approximates local Kolhapur scooter road distance. */
export const ROAD_DISTANCE_FACTOR = 1.3;

/** Kolhapur bounding box used to gently bias free OpenStreetMap place searches. */
const KOLHAPUR_VIEWBOX = '74.12,16.78,74.34,16.60';

const EARTH_RADIUS_KM = 6371;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const NOMINATIM_TIMEOUT_MS = 7000;

let lastNominatimCallAt = 0;
let nominatimQueue: Promise<void> = Promise.resolve();

export function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Safely validates a pair of coordinates, rejects Null Island (0, 0) from empty/null coercions,
 * and rounds valid coordinates to 6 decimals (~11 cm precision).
 */
export function sanitizeCoords(lat: unknown, lng: unknown): LatLng | null {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  if (typeof lat === 'boolean' || typeof lng === 'boolean') return null;
  const numLat = typeof lat === 'string' ? (lat.trim() !== '' ? Number(lat) : NaN) : lat;
  const numLng = typeof lng === 'string' ? (lng.trim() !== '' ? Number(lng) : NaN) : lng;
  if (typeof numLat !== 'number' || typeof numLng !== 'number') return null;
  if (!isValidLatLng(numLat, numLng)) return null;
  // Reject (0, 0) — no shop or customer delivery lives in the Gulf of Guinea,
  // and JS Number(null)/Number('') coerces blank inputs to 0.
  if (Math.abs(numLat) < 1e-6 && Math.abs(numLng) < 1e-6) return null;
  return {
    lat: Math.round(numLat * 1e6) / 1e6,
    lng: Math.round(numLng * 1e6) / 1e6,
  };
}

/** True when a dropped pin is far outside the store's local town / city area. */
export function isFarFromStore(distanceKm?: number | null, deliveryRadiusKm = 5): boolean {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm)) return false;
  const safeRadius = Math.max(1, Number(deliveryRadiusKm) || 5);
  return distanceKm > Math.max(safeRadius * 3, 20);
}

/**
 * Returns ONLY an active delivery zone that matches the given PIN code.
 * Never falls back to deliveryZones[0], preventing wrong fees or fake "Delivering to Shivaji Peth" labels.
 */
export function resolveActiveDeliveryZone(
  deliveryZones: DeliveryZone[],
  pincode?: string | null
): DeliveryZone | null {
  const cleanPin = (pincode || '').trim();
  if (!/^[1-9][0-9]{5}$/.test(cleanPin)) return null;
  return deliveryZones.find((z) => z.pincode.trim() === cleanPin && z.active) || null;
}

export function isServiceablePincode(
  deliveryZones: DeliveryZone[],
  pincode?: string | null
): boolean {
  return Boolean(resolveActiveDeliveryZone(deliveryZones, pincode));
}

export function sanitizeLocationSource(value: unknown): LocationSource | undefined {
  if (value === 'gps' || value === 'map_pin' || value === 'driver_verified') {
    return value;
  }
  return undefined;
}

export function getStoreCoords(
  storeSettings?: Pick<StoreSettings, 'storeLat' | 'storeLng'> | null
): LatLng {
  const clean = sanitizeCoords(storeSettings?.storeLat, storeSettings?.storeLng);
  return clean || DEFAULT_STORE_COORDS;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export interface DistanceEstimate {
  straightKm: number;
  estimatedRoadKm: number;
}

/**
 * Pure-math Haversine distance between two GPS coordinates.
 * Runs instantaneously with zero network calls and ₹0 cost.
 */
export function calculateDistanceKm(from: LatLng, to: LatLng): DistanceEstimate {
  const dLat = toRadians(to.lat - from.lat);
  const dLng = toRadians(to.lng - from.lng);
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

  const straightKm = Math.round(EARTH_RADIUS_KM * c * 100) / 100;
  const estimatedRoadKm = Math.round(straightKm * ROAD_DISTANCE_FACTOR * 100) / 100;

  return { straightKm, estimatedRoadKm };
}

/** Formats a distance nicely for customers and riders, e.g. "450 m" or "2.4 km". */
export function formatDistanceLabel(km?: number | null): string {
  if (typeof km !== 'number' || !Number.isFinite(km) || km < 0) return '';
  if (km < 1) {
    const meters = Math.max(10, Math.round((km * 1000) / 10) * 10);
    return `${meters} m`;
  }
  return `${km.toFixed(1)} km`;
}

export function getAddressCoords(
  address?: Pick<DeliveryAddress, 'lat' | 'lng'> | null
): LatLng | null {
  return sanitizeCoords(address?.lat, address?.lng);
}

/** Computes a live distance from the store when coordinates are available, falling back to saved distanceKm. */
export function getAddressDistanceKm(
  address?: Pick<DeliveryAddress, 'lat' | 'lng' | 'distanceKm'> | null,
  storeSettings?: Pick<StoreSettings, 'storeLat' | 'storeLng'> | null
): number | null {
  if (!address) return null;
  const dest = sanitizeCoords(address.lat, address.lng);
  if (dest) {
    return calculateDistanceKm(getStoreCoords(storeSettings), dest).estimatedRoadKm;
  }
  if (typeof address.distanceKm === 'number' && Number.isFinite(address.distanceKm) && address.distanceKm >= 0) {
    return address.distanceKm;
  }
  return null;
}

/** Formats the address text consistently for Maps fallback links and cards. */
export function formatFullAddressText(
  address: Pick<DeliveryAddress, 'houseFlat' | 'street' | 'area' | 'city' | 'pincode' | 'landmark'>
): string {
  return [
    address.houseFlat,
    address.street,
    address.area,
    `${address.city || 'Kolhapur'}${address.pincode ? ` - ${address.pincode}` : ''}`,
    address.landmark || '',
  ]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ');
}

/**
 * Builds a 100% free Google Maps URL (no API key needed):
 * - When exact lat/lng exist, opens turn-by-turn Directions straight to the pin (from shop if provided).
 * - Otherwise falls back cleanly to Google Maps text search.
 */
export function buildGoogleMapsDirectionsUrl(
  address: Pick<DeliveryAddress, 'houseFlat' | 'street' | 'area' | 'city' | 'pincode' | 'landmark' | 'lat' | 'lng'>,
  origin?: LatLng | null
): string {
  const dest = sanitizeCoords(address.lat, address.lng);
  if (dest) {
    const params = new URLSearchParams({
      api: '1',
      destination: `${dest.lat},${dest.lng}`,
      travelmode: 'driving',
    });
    const cleanOrigin = origin ? sanitizeCoords(origin.lat, origin.lng) : null;
    if (cleanOrigin) {
      params.set('origin', `${cleanOrigin.lat},${cleanOrigin.lng}`);
    }
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    formatFullAddressText(address)
  )}`;
}

export function getLocationSourceBadge(source?: LocationSource): string {
  if (source === 'driver_verified') return 'Gate Pin Verified';
  if (source === 'gps') return 'GPS Pin';
  if (source === 'map_pin') return 'Map Pin';
  return 'Pin Set';
}

export interface ReverseGeocodeResult {
  street: string;
  area: string;
  city: string;
  pincode: string;
  displayName: string;
}

export interface LocationSearchResult {
  lat: number;
  lng: number;
  title: string;
  subtitle: string;
  displayName: string;
  address: ReverseGeocodeResult;
}

interface NominatimRawPlace {
  lat?: string | number;
  lon?: string | number;
  name?: string;
  display_name?: string;
  address?: Record<string, string | undefined>;
}

function cleanDistrictLabel(value?: string): string {
  if (!value) return '';
  return value.replace(/\s+(district|taluka|tehsil)$/i, '').trim();
}

/**
 * Normalizes an OpenStreetMap Nominatim address payload into Indian kirana fields.
 * Prefers Kolhapur Peth/suburb names and avoids taluka names like "Karvir" replacing "Kolhapur".
 */
export function parseNominatimAddress(data: NominatimRawPlace | null | undefined): ReverseGeocodeResult {
  const addr = data?.address || {};
  const streetParts = [addr.house_number, addr.road || addr.pedestrian || addr.footway]
    .map((s) => s?.trim())
    .filter(Boolean);
  const area = (
    addr.suburb ||
    addr.neighbourhood ||
    addr.quarter ||
    addr.city_district ||
    addr.residential ||
    addr.locality ||
    addr.village ||
    addr.town ||
    addr.hamlet ||
    ''
  ).trim();
  const stateDistrict = cleanDistrictLabel(addr.state_district);
  const county = cleanDistrictLabel(addr.county);
  const city = (
    addr.city ||
    addr.town ||
    stateDistrict ||
    county ||
    'Kolhapur'
  ).trim();
  const rawPin = (addr.postcode || '').replace(/\D/g, '');
  const pincode = /^[1-9][0-9]{5}$/.test(rawPin) ? rawPin : '';

  return {
    street: streetParts.join(', '),
    area,
    city,
    pincode,
    displayName: (data?.display_name || '').trim(),
  };
}

/**
 * Serializes free OpenStreetMap Nominatim calls through one shared queue so
 * concurrent drags/searches strictly respect Nominatim's 1 req/sec usage policy.
 */
async function enqueueNominatimCall<T>(
  task: (signal: AbortSignal) => Promise<T>,
  externalSignal?: AbortSignal
): Promise<T | null> {
  if (externalSignal?.aborted) return null;

  const run = async (): Promise<T | null> => {
    if (externalSignal?.aborted) return null;
    const now = Date.now();
    const waitMs = Math.max(0, NOMINATIM_MIN_INTERVAL_MS - (now - lastNominatimCallAt));
    if (waitMs > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, waitMs);
        externalSignal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      });
    }
    if (externalSignal?.aborted) return null;
    lastNominatimCallAt = Date.now();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), NOMINATIM_TIMEOUT_MS);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      return await task(controller.signal);
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  };

  const queued = nominatimQueue.then(run, run);
  nominatimQueue = queued.then(
    () => undefined,
    () => undefined
  );
  return queued;
}

/**
 * Polite free OpenStreetMap Nominatim reverse lookup:
 * - Enforces >= 1.1s serialized spacing across reverse & forward calls.
 * - Uses timeout + AbortSignal so slow networks never stall checkout.
 * - Returns null on any failure so customers can always type/keep their own address.
 */
export async function reverseGeocodeNominatim(
  lat: number,
  lng: number,
  externalSignal?: AbortSignal
): Promise<ReverseGeocodeResult | null> {
  const coords = sanitizeCoords(lat, lng);
  if (!coords) return null;

  return enqueueNominatimCall(async (signal) => {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      coords.lat
    )}&lon=${encodeURIComponent(coords.lng)}&addressdetails=1&zoom=18&accept-language=en`;
    const res = await fetch(url, {
      method: 'GET',
      signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as NominatimRawPlace;
    return parseNominatimAddress(data);
  }, externalSignal);
}

/**
 * Parses a Nominatim forward search response array into clean selectable map places.
 */
export function parseNominatimSearchResults(items: unknown): LocationSearchResult[] {
  if (!Array.isArray(items)) return [];
  const results: LocationSearchResult[] = [];
  for (const raw of items) {
    const item = raw as NominatimRawPlace;
    const coords = sanitizeCoords(item?.lat, item?.lon);
    if (!coords) continue;
    const address = parseNominatimAddress(item);
    const displayParts = (address.displayName || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const title = (item.name?.trim() || address.area || address.street || displayParts[0] || address.city).trim();
    const subtitleParts = [
      address.area && address.area !== title ? address.area : '',
      address.city && address.city !== title ? address.city : '',
      address.pincode,
    ].filter(Boolean);
    const subtitle =
      subtitleParts.length > 0
        ? subtitleParts.join(', ')
        : displayParts.slice(1, 4).join(', ');
    results.push({
      lat: coords.lat,
      lng: coords.lng,
      title,
      subtitle,
      displayName: address.displayName || title,
      address,
    });
  }
  return results;
}

/**
 * Free OpenStreetMap Nominatim forward search biased around Kolhapur, Maharashtra.
 * Designed to run on explicit submit (Enter or Search button) — never per keystroke.
 */
export async function searchLocationsNominatim(
  query: string,
  externalSignal?: AbortSignal
): Promise<LocationSearchResult[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];
  // Append "Kolhapur" context for short local searches unless user already typed a city/state or PIN
  const hasCityOrPin = /kolhapur|maharashtra|\b[1-9][0-9]{5}\b/i.test(clean);
  const searchQuery = hasCityOrPin ? clean : `${clean}, Kolhapur`;

  const result = await enqueueNominatimCall(async (signal) => {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
      searchQuery
    )}&countrycodes=in&addressdetails=1&limit=5&viewbox=${KOLHAPUR_VIEWBOX}&bounded=0&accept-language=en`;
    const res = await fetch(url, {
      method: 'GET',
      signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return parseNominatimSearchResults(data);
  }, externalSignal);

  return result || [];
}

/**
 * Strips untrusted client distanceKm and sanitizes lat/lng/locationSource before DB persistence.
 * Recomputes authoritative distanceKm from storeSettings on the server.
 */
export function sanitizeAndComputeOrderAddress(
  address: DeliveryAddress,
  storeSettings?: Pick<StoreSettings, 'storeLat' | 'storeLng'> | null
): DeliveryAddress {
  const coords = sanitizeCoords(address.lat, address.lng);
  if (!coords) {
    const { lat: _lat, lng: _lng, distanceKm: _dist, locationSource: _src, ...rest } = address;
    void _lat;
    void _lng;
    void _dist;
    void _src;
    return rest;
  }
  const distanceKm = calculateDistanceKm(getStoreCoords(storeSettings), coords).estimatedRoadKm;
  return {
    ...address,
    lat: coords.lat,
    lng: coords.lng,
    distanceKm,
    locationSource: sanitizeLocationSource(address.locationSource) || 'map_pin',
  };
}
