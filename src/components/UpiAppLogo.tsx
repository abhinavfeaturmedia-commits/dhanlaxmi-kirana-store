import React from 'react';
import type { UpiAppId } from '../utils/upiIntent';

interface UpiAppLogoProps {
  appId: UpiAppId;
  className?: string;
}

const LOGO_ASSET_MAP: Record<UpiAppId, { src: string; imgClass: string }> = {
  gpay: { src: '/images/upi/gpay.svg', imgClass: 'w-9 h-5 object-contain' },
  phonepe: { src: '/images/upi/phonepe-icon.svg', imgClass: 'w-7 h-7 object-contain' },
  paytm: { src: '/images/upi/paytm.svg', imgClass: 'w-9 h-4 object-contain' },
  bhim: { src: '/images/upi/bhim-icon.svg', imgClass: 'w-6 h-6 object-contain' },
  any: { src: '/images/upi/upi.svg', imgClass: 'w-9 h-5 object-contain' },
};

/**
 * Renders original offline vector brand logos for Indian UPI apps inside a uniform card badge.
 */
export const UpiAppLogo: React.FC<UpiAppLogoProps> = ({ appId, className = 'w-12 h-9' }) => {
  const { src, imgClass } = LOGO_ASSET_MAP[appId] || LOGO_ASSET_MAP.any;

  return (
    <span
      aria-hidden="true"
      className={`${className} rounded-xl bg-white border border-[#E5E7EB] shadow-2xs flex items-center justify-center shrink-0 px-1.5 overflow-hidden`}
    >
      <img src={src} alt="" className={imgClass} loading="lazy" />
    </span>
  );
};
