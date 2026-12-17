import React from 'react';

type StoreLogoSize = 'xs' | 'sm' | 'md' | 'lg';

interface StoreLogoProps {
  size?: StoreLogoSize;
  alt?: string;
  decorative?: boolean;
  priority?: 'high' | 'low' | 'auto';
  lazy?: boolean;
  className?: string;
}

const SIZE_MAP: Record<StoreLogoSize, { px: number; classes: string }> = {
  xs: { px: 28, classes: 'w-7 h-7 rounded-lg' },
  sm: { px: 34, classes: 'w-[34px] h-[34px] rounded-xl' },
  md: { px: 40, classes: 'w-10 h-10 rounded-xl' },
  lg: { px: 56, classes: 'w-14 h-14 rounded-2xl' },
};

/**
 * Reusable store emblem rendered with AVIF/WebP format negotiation,
 * explicit intrinsic dimensions to prevent layout shift (CLS), and
 * accessible text control for standalone vs. label-paired placements.
 */
export const StoreLogo: React.FC<StoreLogoProps> = ({
  size = 'md',
  alt = 'Dhanlaxmi Kirana Store',
  decorative = false,
  priority = 'auto',
  lazy = false,
  className = '',
}) => {
  const { px, classes } = SIZE_MAP[size];

  return (
    <picture
      className={`inline-block shrink-0 overflow-hidden bg-[#FBF2E9] ring-1 ring-black/[0.08] shadow-2xs ${classes} ${className}`}
    >
      <source type="image/avif" srcSet="/logo-128.avif 1x, /logo-256.avif 2x" />
      <source type="image/webp" srcSet="/logo-128.webp 1x, /logo-256.webp 2x" />
      <img
        src="/logo-256.png"
        alt={decorative ? '' : alt}
        aria-hidden={decorative || undefined}
        width={px}
        height={px}
        loading={lazy ? 'lazy' : 'eager'}
        decoding="async"
        fetchPriority={priority === 'auto' ? undefined : priority}
        className="w-full h-full object-cover block"
      />
    </picture>
  );
};
