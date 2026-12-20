import type { DeliveryAddress, LocationSource, StoreSettings } from '../types/commerce';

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

const EARTH_RADIUS_KM = 6371;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const NOMINATIM_TIMEOUT_MS = 7000;

let lastNominatimCallAt = 0;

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

/** Safely validates a pair of coordinates and rounds them to 6 decimals (~11 cm precision). */
export function sanitizeCoords(lat: unknown, lng: unknown): LatLng | null {
  const numLat = typeof lat === 'string' && lat.trim() !== '' ? Number(lat) : lat;
  const numLng = typeof lng === 'string' && lng.trim() !== '' ? Number(lng) : lng;
  if (typeof numLat !== 'number' || typeof numLng !== 'number') return null;
  if (!isValidLatLng(numLat, numLng)) return null;
  return {
    lat: Math.round(numLat * 1e6) / 1e6,
    lng: Math.round(numLng * 1e6) / 1e6,
  };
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

/**
 * Polite free OpenStreetMap Nominatim reverse lookup:
 * - Enforces >= 1.1s spacing between calls to respect Nominatim's 1 req/sec usage policy.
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

  const now = Date.now();
  const waitMs = Math.max(0, NOMINATIM_MIN_INTERVAL_MS - (now - lastNominatimCallAt));
  if (waitMs > 0) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, waitMs);
      if (externalSignal) {
        externalSignal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
      }
    });
  }
  if (externalSignal?.aborted) return null;
  lastNominatimCallAt = Date.now();

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NOMINATIM_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      coords.lat
    )}&lon=${encodeURIComponent(coords.lng)}&addressdetails=1&zoom=18&accept-language=en`;
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string | undefined>;
    };
    const addr = data?.address || {};
    const streetParts = [addr.house_number, addr.road || addr.pedestrian || addr.footway]
      .map((s) => s?.trim())
      .filter(Boolean);
    const area = (
      addr.suburb ||
      addr.neighbourhood ||
      addr.quarter ||
      addr.residential ||
      addr.village ||
      addr.town ||
      ''
    ).trim();
    const city = (addr.city || addr.town || addr.county || addr.state_district || 'Kolhapur').trim();
    const rawPin = (addr.postcode || '').replace(/\D/g, '');
    const pincode = /^[1-9][0-9]{5}$/.test(rawPin) ? rawPin : '';

    return {
      street: streetParts.join(', '),
      area,
      city,
      pincode,
      displayName: (data?.display_name || '').trim(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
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
