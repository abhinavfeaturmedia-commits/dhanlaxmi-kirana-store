export type QrImageExtension = 'jpg' | 'png' | 'webp';

export type QrSaveStrategy = 'native-share' | 'blob-download' | 'new-tab' | 'unavailable';

export interface QrSaveResult {
  status: 'downloaded' | 'shared' | 'opened-tab' | 'cancelled' | 'failed';
  filename?: string;
  message?: string;
}

/**
 * Allows only same-origin root-relative paths (e.g. "/assets/...") or HTTPS URLs.
 * Rejects protocol-relative ("//evil.com"), "http://", "javascript:", and control characters.
 */
export function isSafeQrImageSrc(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return false;
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  return trimmed.startsWith('https://');
}

export function inferImageExtensionFromMime(
  mimeType?: string | null,
  fallbackUrl?: string | null
): QrImageExtension {
  const normalizedMime = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (normalizedMime === 'image/png') return 'png';
  if (normalizedMime === 'image/webp') return 'webp';
  if (normalizedMime === 'image/jpeg' || normalizedMime === 'image/jpg') return 'jpg';

  const cleanUrl = (fallbackUrl || '').toLowerCase().split('?')[0].split('#')[0];
  if (cleanUrl.endsWith('.png')) return 'png';
  if (cleanUrl.endsWith('.webp')) return 'webp';
  return 'jpg';
}

export function buildQrDownloadFilename(
  storeName: string,
  amountInr: number,
  ext: QrImageExtension = 'jpg'
): string {
  const slug =
    storeName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'store';
  const roundedAmount = Number.isFinite(amountInr) && amountInr > 0 ? Math.round(amountInr) : 0;
  const amountPart = roundedAmount > 0 ? `-rs${roundedAmount}` : '';
  return `${slug}-upi-qr${amountPart}.${ext}`;
}

export function isAppleMobileDevice(userAgent?: string, maxTouchPoints?: number): boolean {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent
        : '';
  const touchPoints =
    typeof maxTouchPoints === 'number'
      ? maxTouchPoints
      : typeof navigator !== 'undefined' && typeof navigator.maxTouchPoints === 'number'
        ? navigator.maxTouchPoints
        : 0;
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // Modern iPadOS reports Macintosh userAgent with multi-touch support
  return /Macintosh/i.test(ua) && touchPoints > 1;
}

export function determineQrSaveStrategy(params: {
  hasBlob: boolean;
  hasSafeImageUrl: boolean;
  canNativeShareFiles: boolean;
  isAppleMobile: boolean;
  preferShare?: boolean;
}): QrSaveStrategy {
  if (!params.hasBlob) {
    return params.hasSafeImageUrl ? 'new-tab' : 'unavailable';
  }
  if ((params.preferShare || params.isAppleMobile) && params.canNativeShareFiles) {
    return 'native-share';
  }
  return 'blob-download';
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Delay revocation slightly so mobile download managers finish reading the blob
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 15_000);
}

export async function serializeSvgElementToPngBlob(
  svgElement: SVGSVGElement,
  outputSizePx = 640
): Promise<Blob | null> {
  if (typeof XMLSerializer === 'undefined' || typeof document === 'undefined') return null;
  const serialized = new XMLSerializer().serializeToString(svgElement);
  const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to decode SVG QR'));
      image.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outputSizePx;
    canvas.height = outputSizePx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Quiet white border improves first-try gallery QR detection across UPI apps
    const quietPad = Math.round(outputSizePx * 0.08);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outputSizePx, outputSizePx);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      img,
      quietPad,
      quietPad,
      outputSizePx - quietPad * 2,
      outputSizePx - quietPad * 2
    );

    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((pngBlob) => resolve(pngBlob), 'image/png');
    });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

export async function fetchQrImageBlob(qrImageUrl?: string | null): Promise<Blob | null> {
  if (!isSafeQrImageSrc(qrImageUrl)) return null;
  const trimmed = qrImageUrl!.trim();
  const isExternal = trimmed.startsWith('https://');
  try {
    const res = await fetch(trimmed, {
      mode: isExternal ? 'cors' : 'same-origin',
      credentials: 'omit',
      cache: 'force-cache',
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    if (blob.type && !blob.type.toLowerCase().startsWith('image/')) return null;
    return blob;
  } catch {
    return null;
  }
}

export function canShareQrFilesOnDevice(): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof File === 'undefined') return false;
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
      return false;
    }
    const probe = new File([new Uint8Array([1])], 'qr.png', { type: 'image/png' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/**
 * Saves or shares the store's UPI QR code so customers can pay on the exact same phone
 * via GPay / PhonePe / Paytm "Scan from Gallery".
 */
export async function saveStoreQrToDevice(params: {
  qrImageUrl?: string | null;
  svgElement?: SVGSVGElement | null;
  storeName: string;
  upiId: string;
  amountInr: number;
  preferShare?: boolean;
}): Promise<QrSaveResult> {
  const hasSafeUrl = isSafeQrImageSrc(params.qrImageUrl);

  let blob = await fetchQrImageBlob(params.qrImageUrl);
  if (!blob && params.svgElement) {
    blob = await serializeSvgElementToPngBlob(params.svgElement);
  }

  const ext = inferImageExtensionFromMime(blob?.type, hasSafeUrl ? params.qrImageUrl : undefined);
  const filename = buildQrDownloadFilename(params.storeName, params.amountInr, ext);
  const canShare = canShareQrFilesOnDevice();
  const appleMobile = isAppleMobileDevice();

  const strategy = determineQrSaveStrategy({
    hasBlob: Boolean(blob),
    hasSafeImageUrl: hasSafeUrl,
    canNativeShareFiles: canShare,
    isAppleMobile: appleMobile,
    preferShare: params.preferShare,
  });

  if (strategy === 'native-share' && blob) {
    try {
      const mimeType = blob.type || (ext === 'png' ? 'image/png' : 'image/jpeg');
      const qrFile = new File([blob], filename, { type: mimeType });
      await navigator.share({
        files: [qrFile],
        title: `${params.storeName} UPI QR`,
        text: `Pay ₹${params.amountInr.toFixed(2)} to ${params.storeName} (${params.upiId})`,
      });
      return { status: 'shared', filename };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { status: 'cancelled' };
      }
      // Fall back to direct blob download if native file share fails unexpectedly
      triggerBlobDownload(blob, filename);
      return { status: 'downloaded', filename };
    }
  }

  if (strategy === 'blob-download' && blob) {
    triggerBlobDownload(blob, filename);
    return { status: 'downloaded', filename };
  }

  if (strategy === 'new-tab' && hasSafeUrl && params.qrImageUrl) {
    window.open(params.qrImageUrl.trim(), '_blank', 'noopener,noreferrer');
    return { status: 'opened-tab' };
  }

  return {
    status: 'failed',
    message: 'Could not prepare Store QR image. Please copy the UPI ID above to pay.',
  };
}
