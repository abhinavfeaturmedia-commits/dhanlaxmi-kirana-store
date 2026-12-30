import type { StoreSettings } from '../types/commerce';
import { formatDistanceLabel, getAddressDistanceKm, isFarFromStore } from './location';
import { formatINR } from './pricing';

export const LOCATION_PROMPT_STORAGE_KEY = 'dhanlaxmi_kirana_location_prompt_v1';
export const LOCATION_PROMPT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export type LocationPromptDismissReason = 'dismissed' | 'denied';

export interface LocationPromptRecord {
  reason: LocationPromptDismissReason;
  at: number;
}

export type DeliveryEligibilityStatus =
  | 'delivery_paused'
  | 'no_location'
  | 'eligible_free_unlocked'
  | 'eligible'
  | 'outside_radius'
  | 'far_from_store';

export interface DeliveryEligibilityInput {
  storeSettings: Pick<
    StoreSettings,
    | 'deliveryEnabled'
    | 'holidayMode'
    | 'openTime'
    | 'closeTime'
    | 'deliveryRadiusKm'
    | 'defaultDeliveryFee'
    | 'freeDeliveryThreshold'
    | 'minOrderValue'
    | 'estimatedDeliveryMins'
    | 'storeLat'
    | 'storeLng'
  >;
  location: { lat: number; lng: number; distanceKm?: number } | null;
  cartItemCount?: number;
  cartDeliveryFee?: number;
  freeDeliveryRemaining?: number;
}

export interface DeliveryEligibilityResult {
  status: DeliveryEligibilityStatus;
  isDeliverable: boolean;
  isFreeDeliveryUnlocked: boolean;
  distanceKm: number | null;
  distanceLabel: string;
  deliveryRadiusKm: number;
  freeDeliveryThreshold: number;
  defaultDeliveryFee: number;
  freeDeliveryRemaining: number;
  freeDeliveryProgress: number;
  badgeLabel: string;
  headline: string;
  detail: string;
  tone: 'success' | 'info' | 'warning' | 'danger' | 'neutral';
}

export function evaluateDeliveryEligibility(
  input: DeliveryEligibilityInput
): DeliveryEligibilityResult {
  const { storeSettings, location } = input;
  const radiusKm = Math.max(0, Number(storeSettings.deliveryRadiusKm) || 0);
  const freeThreshold = Math.max(0, Number(storeSettings.freeDeliveryThreshold) || 0);
  const deliveryFee = Math.max(0, Number(storeSettings.defaultDeliveryFee) || 0);
  const cartItemCount = Math.max(0, Number(input.cartItemCount) || 0);
  const isAlwaysFree = freeThreshold === 0 || deliveryFee === 0;

  const remainingRaw =
    input.freeDeliveryRemaining !== undefined
      ? Math.max(0, Number(input.freeDeliveryRemaining) || 0)
      : isAlwaysFree
        ? 0
        : freeThreshold;
  const freeDeliveryRemaining = isAlwaysFree ? 0 : remainingRaw;
  const freeDeliveryProgress = isAlwaysFree
    ? 100
    : Math.max(
        0,
        Math.min(100, Math.round(((freeThreshold - freeDeliveryRemaining) / Math.max(1, freeThreshold)) * 100))
      );

  const distanceKm = location ? getAddressDistanceKm(location, storeSettings) : null;
  const distanceLabel = distanceKm !== null ? formatDistanceLabel(distanceKm) : '';

  if (!storeSettings.deliveryEnabled || storeSettings.holidayMode) {
    return {
      status: 'delivery_paused',
      isDeliverable: false,
      isFreeDeliveryUnlocked: false,
      distanceKm,
      distanceLabel,
      deliveryRadiusKm: radiusKm,
      freeDeliveryThreshold: freeThreshold,
      defaultDeliveryFee: deliveryFee,
      freeDeliveryRemaining,
      freeDeliveryProgress,
      badgeLabel: 'Delivery paused',
      headline: 'Delivery is paused right now',
      detail: `Store timings: ${storeSettings.openTime} – ${storeSettings.closeTime}. You can still browse and save items.`,
      tone: 'warning',
    };
  }

  if (!location || distanceKm === null) {
    return {
      status: 'no_location',
      isDeliverable: false,
      isFreeDeliveryUnlocked: false,
      distanceKm: null,
      distanceLabel: '',
      deliveryRadiusKm: radiusKm,
      freeDeliveryThreshold: freeThreshold,
      defaultDeliveryFee: deliveryFee,
      freeDeliveryRemaining,
      freeDeliveryProgress,
      badgeLabel: isAlwaysFree ? 'Check delivery' : 'Check free delivery',
      headline: isAlwaysFree ? 'Check delivery near you' : 'Check free delivery near you',
      detail: isAlwaysFree
        ? `Free delivery on all orders within ${radiusKm} km of our shop.`
        : `Free delivery on orders of ${formatINR(freeThreshold)}+ within ${radiusKm} km of our shop.`,
      tone: 'neutral',
    };
  }

  const farAway = radiusKm > 0 && isFarFromStore(distanceKm, radiusKm);
  if (farAway) {
    return {
      status: 'far_from_store',
      isDeliverable: false,
      isFreeDeliveryUnlocked: false,
      distanceKm,
      distanceLabel,
      deliveryRadiusKm: radiusKm,
      freeDeliveryThreshold: freeThreshold,
      defaultDeliveryFee: deliveryFee,
      freeDeliveryRemaining,
      freeDeliveryProgress,
      badgeLabel: 'Outside Kolhapur',
      headline: 'This spot looks far from Kolhapur',
      detail: `About ${distanceLabel} from our shop. Search your Kolhapur area or slide the pin inside the green circle.`,
      tone: 'danger',
    };
  }

  const outsideRadius = radiusKm > 0 && distanceKm > radiusKm;
  if (outsideRadius) {
    return {
      status: 'outside_radius',
      isDeliverable: false,
      isFreeDeliveryUnlocked: false,
      distanceKm,
      distanceLabel,
      deliveryRadiusKm: radiusKm,
      freeDeliveryThreshold: freeThreshold,
      defaultDeliveryFee: deliveryFee,
      freeDeliveryRemaining,
      freeDeliveryProgress,
      badgeLabel: `Outside ${radiusKm} km`,
      headline: `Outside our ${radiusKm} km delivery zone`,
      detail: `You are about ${distanceLabel} from our shop. We deliver within ${radiusKm} km — move your pin closer or ask us on WhatsApp.`,
      tone: 'danger',
    };
  }

  const cartUnlockedFree =
    isAlwaysFree ||
    (cartItemCount > 0 &&
      (input.cartDeliveryFee === 0 || freeDeliveryRemaining === 0));

  if (cartUnlockedFree) {
    return {
      status: 'eligible_free_unlocked',
      isDeliverable: true,
      isFreeDeliveryUnlocked: true,
      distanceKm,
      distanceLabel,
      deliveryRadiusKm: radiusKm,
      freeDeliveryThreshold: freeThreshold,
      defaultDeliveryFee: deliveryFee,
      freeDeliveryRemaining: 0,
      freeDeliveryProgress: 100,
      badgeLabel: isAlwaysFree ? 'FREE delivery' : 'FREE delivery unlocked',
      headline: isAlwaysFree
        ? 'Great news! FREE delivery is available'
        : 'Yay! You unlocked FREE delivery!',
      detail: `About ${distanceLabel} from our shop (inside our ${radiusKm} km zone).`,
      tone: 'info',
    };
  }

  const detail =
    cartItemCount > 0 && freeDeliveryRemaining > 0
      ? `About ${distanceLabel} from our shop. Add ${formatINR(freeDeliveryRemaining)} more for FREE delivery (or pay ${formatINR(deliveryFee)} delivery).`
      : `About ${distanceLabel} from our shop. Free delivery on orders of ${formatINR(freeThreshold)}+ (${formatINR(deliveryFee)} below that).`;

  return {
    status: 'eligible',
    isDeliverable: true,
    isFreeDeliveryUnlocked: false,
    distanceKm,
    distanceLabel,
    deliveryRadiusKm: radiusKm,
    freeDeliveryThreshold: freeThreshold,
    defaultDeliveryFee: deliveryFee,
    freeDeliveryRemaining,
    freeDeliveryProgress,
    badgeLabel: `Free delivery ${formatINR(freeThreshold)}+`,
    headline: 'Yes! Free delivery is available here',
    detail,
    tone: 'success',
  };
}

/**
 * Decides whether we should politely show the location prompt to a visitor
 * who does not have a saved delivery location yet.
 */
export function shouldAutoPromptLocation(
  record: LocationPromptRecord | null | undefined,
  now: number = Date.now(),
  cooldownMs: number = LOCATION_PROMPT_COOLDOWN_MS
): boolean {
  if (!record || typeof record.at !== 'number' || !Number.isFinite(record.at)) {
    return true;
  }
  const elapsed = now - record.at;
  if (elapsed < 0) return true;
  return elapsed >= cooldownMs;
}

export function readLocationPromptState(): LocationPromptRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCATION_PROMPT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocationPromptRecord>;
    if (
      (parsed.reason === 'dismissed' || parsed.reason === 'denied') &&
      typeof parsed.at === 'number' &&
      Number.isFinite(parsed.at)
    ) {
      return { reason: parsed.reason, at: parsed.at };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeLocationPromptState(reason: LocationPromptDismissReason): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: LocationPromptRecord = { reason, at: Date.now() };
    window.localStorage.setItem(LOCATION_PROMPT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function clearLocationPromptState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LOCATION_PROMPT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
