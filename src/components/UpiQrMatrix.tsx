import React, { useMemo } from 'react';
import QRCode from 'qrcode';
import { isSafeQrImageSrc } from '../utils/qrDownload';

interface UpiQrMatrixProps {
  value: string;
  size?: number;
  qrImageUrl?: string;
  payeeName?: string;
  forceDynamicQr?: boolean;
  svgRef?: React.RefObject<SVGSVGElement | null>;
}

/**
 * Generates a real, scannable ISO/IEC 18004 QR code SVG matrix for exact-amount UPI URIs
 * (used for Delivery Driver COD QR collection and dynamic UPI checkouts), or displays the
 * store's uploaded QR image when forceDynamicQr is false.
 */
export const UpiQrMatrix: React.FC<UpiQrMatrixProps> = ({
  value,
  size = 168,
  qrImageUrl,
  payeeName,
  forceDynamicQr = false,
  svgRef,
}) => {
  const qrData = useMemo(() => {
    const payload = value.trim() || 'upi://pay';
    try {
      const generated = QRCode.create(payload, { errorCorrectionLevel: 'M' });
      return {
        gridSize: generated.modules.size,
        data: generated.modules.data,
      };
    } catch {
      const fallback = QRCode.create('upi://pay', { errorCorrectionLevel: 'L' });
      return {
        gridSize: fallback.modules.size,
        data: fallback.modules.data,
      };
    }
  }, [value]);

  if (!forceDynamicQr && isSafeQrImageSrc(qrImageUrl)) {
    const widthClass = size <= 125 ? 'w-32' : size <= 160 ? 'w-44' : 'w-52';

    return (
      <div
        className={`${widthClass} shrink-0 rounded-2xl overflow-hidden bg-white p-1.5 border border-neutral-200 shadow-xs`}
      >
        <img
          src={qrImageUrl}
          alt={payeeName ? `UPI Payment QR Code for ${payeeName}` : 'Store UPI Payment QR Code'}
          className="w-full h-auto block object-contain rounded-xl"
          loading="eager"
        />
      </div>
    );
  }

  const quietModules = 2;
  const totalUnits = qrData.gridSize + quietModules * 2;
  const rects: Array<{ x: number; y: number }> = [];

  for (let r = 0; r < qrData.gridSize; r++) {
    for (let c = 0; c < qrData.gridSize; c++) {
      if (qrData.data[r * qrData.gridSize + c]) {
        rects.push({ x: c + quietModules, y: r + quietModules });
      }
    }
  }

  return (
    <svg
      ref={svgRef}
      width={size}
      height={size}
      viewBox={`0 0 ${totalUnits} ${totalUnits}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={payeeName ? `Scannable UPI QR Code for ${payeeName}` : 'Scannable UPI Payment QR Code'}
      className="rounded-2xl bg-white p-1.5 border border-neutral-200 shadow-xs shrink-0"
    >
      <rect x={0} y={0} width={totalUnits} height={totalUnits} fill="#ffffff" />
      {rects.map(({ x, y }) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0f172a" />
      ))}
    </svg>
  );
};
