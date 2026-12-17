export type UpiAppId = 'gpay' | 'phonepe' | 'paytm' | 'bhim' | 'any';

export interface UpiAppOption {
  id: UpiAppId;
  name: string;
  shortLabel: string;
  tagline: string;
  accentBg: string;
  accentText: string;
  schemePrefix: string;
}

export const UPI_APP_OPTIONS: UpiAppOption[] = [
  {
    id: 'gpay',
    name: 'Google Pay',
    shortLabel: 'GPay',
    tagline: 'Direct app redirect',
    accentBg: 'bg-blue-50',
    accentText: 'text-blue-700',
    schemePrefix: 'tez://upi/pay',
  },
  {
    id: 'phonepe',
    name: 'PhonePe',
    shortLabel: 'Pe',
    tagline: 'Instant UPI intent',
    accentBg: 'bg-purple-50',
    accentText: 'text-purple-700',
    schemePrefix: 'phonepe://pay',
  },
  {
    id: 'paytm',
    name: 'Paytm',
    shortLabel: 'Paytm',
    tagline: 'Paytm UPI app',
    accentBg: 'bg-sky-50',
    accentText: 'text-sky-700',
    schemePrefix: 'paytmmp://pay',
  },
  {
    id: 'bhim',
    name: 'BHIM UPI',
    shortLabel: 'BHIM',
    tagline: 'NPCI BHIM app',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-700',
    schemePrefix: 'bhim://upi/pay',
  },
  {
    id: 'any',
    name: 'Any UPI App',
    shortLabel: 'UPI',
    tagline: 'Open default app',
    accentBg: 'bg-[#F0F9F1]',
    accentText: 'text-[#0C831F]',
    schemePrefix: 'upi://pay',
  },
];

const ALLOWED_UPI_PREFIXES = [
  'upi://pay?',
  'tez://upi/pay?',
  'phonepe://pay?',
  'paytmmp://pay?',
  'bhim://upi/pay?',
];

export interface UpiIntentParams {
  appId: UpiAppId;
  upiId: string;
  payeeName: string;
  amount: number;
  transactionRef: string;
  note?: string;
}

export function buildUpiAppIntentUrl(params: UpiIntentParams): string {
  const safeUpiId = params.upiId.trim();
  const safePayeeName = params.payeeName.trim().slice(0, 60) || 'Dhanlaxmi Kirana Store';
  const safeAmount = Number.isFinite(params.amount) && params.amount > 0 ? params.amount : 0;
  const safeRef = params.transactionRef.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 35) || 'ORDER';
  const safeNote = (params.note || `Order ${safeRef}`).trim().slice(0, 80);

  if (!safeUpiId || safeAmount <= 0) {
    return '';
  }

  const appOption = UPI_APP_OPTIONS.find((opt) => opt.id === params.appId) || UPI_APP_OPTIONS[4];
  const qs = new URLSearchParams({
    pa: safeUpiId,
    pn: safePayeeName,
    am: safeAmount.toFixed(2),
    cu: 'INR',
    tr: safeRef,
    tn: safeNote,
  });

  const url = `${appOption.schemePrefix}?${qs.toString()}`;
  return isSafeUpiDeepLink(url) ? url : '';
}

export function isSafeUpiDeepLink(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (/[\r\n]/.test(trimmed)) return false;
  return ALLOWED_UPI_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

export function validateUpiUtr(utr: string): boolean {
  const cleaned = utr.trim();
  return /^[0-9]{12}$/.test(cleaned);
}

export function isLikelyMobileDevice(userAgent?: string): boolean {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent
        : '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

export interface PendingUpiRedirectState {
  gatewayOrderId: string;
  orderNumber: string;
  amountInr: number;
  appId: UpiAppId;
  appName: string;
  launchedAt: number;
  idempotencyKey: string;
}

const PENDING_UPI_STORAGE_KEY = 'dhanlaxmi_kirana_pending_upi_redirect_v1';
const LEGACY_PENDING_UPI_STORAGE_KEY = 'taazamart_pending_upi_redirect_v1';
const PENDING_UPI_TTL_MS = 15 * 60 * 1000;

export function savePendingUpiSession(state: PendingUpiRedirectState): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(PENDING_UPI_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private mode errors
  }
}

export function readPendingUpiSession(nowMs: number = Date.now()): PendingUpiRedirectState | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw =
      sessionStorage.getItem(PENDING_UPI_STORAGE_KEY) ??
      sessionStorage.getItem(LEGACY_PENDING_UPI_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingUpiRedirectState>;
    if (
      !parsed ||
      typeof parsed.gatewayOrderId !== 'string' ||
      typeof parsed.amountInr !== 'number' ||
      typeof parsed.launchedAt !== 'number'
    ) {
      return null;
    }
    if (nowMs - parsed.launchedAt > PENDING_UPI_TTL_MS) {
      sessionStorage.removeItem(PENDING_UPI_STORAGE_KEY);
      sessionStorage.removeItem(LEGACY_PENDING_UPI_STORAGE_KEY);
      return null;
    }
    return parsed as PendingUpiRedirectState;
  } catch {
    return null;
  }
}

export function clearPendingUpiSession(): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.removeItem(PENDING_UPI_STORAGE_KEY);
    sessionStorage.removeItem(LEGACY_PENDING_UPI_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export interface RazorpaySuccessResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: 'INR';
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    contact?: string;
    vpa?: string;
  };
  method?: {
    upi?: boolean;
    card?: boolean;
    netbanking?: boolean;
    wallet?: boolean;
  };
  config?: {
    display?: {
      blocks?: Record<string, unknown>;
      sequence?: string[];
      preferences?: { show_default_blocks?: boolean };
    };
  };
  theme?: { color?: string };
  handler: (response: RazorpaySuccessResponse) => void;
  modal?: {
    ondismiss?: () => void;
  };
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, cb: (payload: { error?: { description?: string } }) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayInstance;
  }
}

let razorpayScriptPromise: Promise<boolean> | null = null;

export function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  if (razorpayScriptPromise) return razorpayScriptPromise;

  razorpayScriptPromise = new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });

  return razorpayScriptPromise;
}
