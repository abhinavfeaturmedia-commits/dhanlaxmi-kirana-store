/**
 * Web Crypto helpers compatible with both Cloudflare Workers (workerd) and Node.js 22+.
 * Uses crypto.subtle + crypto.getRandomValues so no Node-specific crypto APIs are required.
 */

const textEncoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function randomSixDigitCode(): string {
  // Rejection sampling avoids modulo bias across [100000, 999999]
  const buf = new Uint32Array(1);
  const range = 900_000;
  const maxValid = Math.floor(0xffffffff / range) * range;
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < maxValid) {
      return String(100_000 + (buf[0] % range));
    }
  }
}

export function randomIntRange(minInclusive: number, maxExclusive: number): number {
  const span = maxExclusive - minInclusive;
  if (span <= 0) return minInclusive;
  const buf = new Uint32Array(1);
  const maxValid = Math.floor(0xffffffff / span) * span;
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < maxValid) {
      return minInclusive + (buf[0] % span);
    }
  }
}

export function makeServerId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomHex(3)}`;
}

export async function computeHmacHex(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

export async function safeTimingEqual(a: string, b: string): Promise<boolean> {
  // Hash both inputs to fixed 32-byte digests first to avoid length-timing leaks
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', textEncoder.encode(a)),
    crypto.subtle.digest('SHA-256', textEncoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: BufferSource, b: BufferSource) => boolean;
  };
  if (typeof subtle.timingSafeEqual === 'function') {
    return subtle.timingSafeEqual(bytesA, bytesB) && a.length === b.length;
  }
  let diff = a.length ^ b.length;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export async function signSessionToken(
  payload: Record<string, unknown>,
  secret: string
): Promise<string> {
  const body = bytesToBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const sig = await computeHmacHex(body, secret);
  return `${body}.${sig}`;
}

export async function verifySessionToken<T extends { exp?: number }>(
  token: string | null | undefined,
  secret: string
): Promise<T | null> {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = await computeHmacHex(body, secret);
  if (!(await safeTimingEqual(sig, expected))) return null;
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(body));
    const parsed = JSON.parse(json) as T;
    if (typeof parsed.exp === 'number' && parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookieValue(cookieHeader: string | undefined | null, name: string): string | null {
  if (!cookieHeader) return null;
  const chunks = cookieHeader.split(';');
  for (const chunk of chunks) {
    const idx = chunk.indexOf('=');
    if (idx === -1) continue;
    const key = chunk.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(chunk.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function encodeBasicAuth(username: string, password: string): string {
  const raw = `${username}:${password}`;
  const bytes = textEncoder.encode(raw);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return `Basic ${btoa(bin)}`;
}
