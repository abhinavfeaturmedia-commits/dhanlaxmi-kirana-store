/**
 * Safe API HTTP & JSON parsing utilities so empty or non-JSON responses
 * (for example, stale dev servers, interrupted mobile networks, or proxy 502s)
 * surface clear actionable errors instead of raw `Unexpected end of JSON input`.
 */

export type JsonPayload = Record<string, unknown>;

export function createTimeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

export function isAbortOrTimeoutError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'TimeoutError' || err.name === 'AbortError')
  );
}

/**
 * Reads a Fetch `Response` body as text first and safely parses JSON, throwing an
 * explicit error with HTTP status and restart guidance when empty or non-JSON.
 */
export async function parseApiJsonResponse<T extends JsonPayload = JsonPayload>(
  res: Response,
  fallbackError: string
): Promise<T & { error?: string }> {
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (!trimmed) {
    throw new Error(
      `${fallbackError} Server returned an empty response (HTTP ${res.status}). If you recently updated the app, restart 'npm run dev' and reload the page.`
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(
      `${fallbackError} Server returned an unexpected response (HTTP ${res.status}).`,
      { cause: err }
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(
      `${fallbackError} Server returned malformed response data (HTTP ${res.status}).`
    );
  }

  return parsed as T & { error?: string };
}

/**
 * Best-effort JSON reader for background polls / non-critical sync where an empty
 * or non-JSON response should safely return `null` instead of throwing.
 */
export async function tryReadOptionalJson<T = JsonPayload>(res: Response): Promise<T | null> {
  if (!res.ok) return null;
  try {
    const rawText = await res.text();
    const trimmed = rawText.trim();
    if (!trimmed) return null;
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}
