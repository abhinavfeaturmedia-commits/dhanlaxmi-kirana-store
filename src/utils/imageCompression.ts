/**
 * Client-side image compression before uploading product, category, or banner photos
 * to Cloudflare R2 so a 4 MB phone camera photo becomes a crisp <= 120 KB WebP file.
 */

export interface CompressedImageResult {
  blob: Blob;
  contentType: string;
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
}

export function calculateContainedDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension = 1000
): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0 || maxDimension <= 0) {
    return { width: Math.max(1, Math.round(srcWidth || 1)), height: Math.max(1, Math.round(srcHeight || 1)) };
  }
  const largest = Math.max(srcWidth, srcHeight);
  if (largest <= maxDimension) {
    return { width: Math.round(srcWidth), height: Math.round(srcHeight) };
  }
  const scale = maxDimension / largest;
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality);
  });
}

async function decodeImageSource(
  file: Blob
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      width: bitmap.width,
      height: bitmap.height,
      draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
      cleanup: () => bitmap.close(),
    };
  }

  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Could not decode selected image file.'));
    img.src = objectUrl;
  });
  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

export async function compressImageToWebp(
  file: Blob,
  options: { maxDimension?: number; targetMaxBytes?: number } = {}
): Promise<CompressedImageResult> {
  const maxDimension = options.maxDimension ?? 1000;
  const targetMaxBytes = options.targetMaxBytes ?? 140 * 1024;
  const decoded = await decodeImageSource(file);

  try {
    const { width, height } = calculateContainedDimensions(
      decoded.width,
      decoded.height,
      maxDimension
    );
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas 2D context is unavailable.');
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    decoded.draw(ctx, width, height);

    const qualities = [0.85, 0.76, 0.68, 0.58];
    let bestBlob: Blob | null = null;
    for (const mime of ['image/webp', 'image/jpeg']) {
      for (const q of qualities) {
        const candidate = await canvasToBlob(canvas, mime, q);
        if (!candidate || candidate.type !== mime) continue;
        bestBlob = candidate;
        if (candidate.size <= targetMaxBytes) {
          return {
            blob: candidate,
            contentType: candidate.type,
            width,
            height,
            originalBytes: file.size,
            compressedBytes: candidate.size,
          };
        }
      }
      if (bestBlob) break;
    }

    if (!bestBlob) {
      throw new Error('Could not encode compressed image.');
    }

    return {
      blob: bestBlob,
      contentType: bestBlob.type || 'image/webp',
      width,
      height,
      originalBytes: file.size,
      compressedBytes: bestBlob.size,
    };
  } finally {
    decoded.cleanup();
  }
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
