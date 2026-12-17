import React, { useEffect, useState } from 'react';
import {
  Baby,
  Coffee,
  Cookie,
  Droplets,
  Flame,
  Home,
  Leaf,
  Milk,
  Package,
  Snowflake,
  Sparkles,
  Wheat,
} from 'lucide-react';

interface ProductVisualProps {
  src?: string;
  alt: string;
  categoryId?: string;
  className?: string;
  compact?: boolean;
  eager?: boolean;
  fetchPriority?: 'high' | 'low' | 'auto';
}

function getCategoryVisualMeta(categoryId?: string) {
  switch (categoryId) {
    case 'cat-fruits-veg':
      return { bg: 'bg-emerald-50', fg: 'text-emerald-700', Icon: Leaf };
    case 'cat-dairy-bakery':
      return { bg: 'bg-sky-50', fg: 'text-sky-700', Icon: Milk };
    case 'cat-staples':
      return { bg: 'bg-amber-50', fg: 'text-amber-700', Icon: Wheat };
    case 'cat-snacks':
    case 'cat-biscuits':
      return { bg: 'bg-orange-50', fg: 'text-orange-700', Icon: Cookie };
    case 'cat-beverages':
      return { bg: 'bg-teal-50', fg: 'text-teal-700', Icon: Coffee };
    case 'cat-spices':
      return { bg: 'bg-rose-50', fg: 'text-rose-700', Icon: Flame };
    case 'cat-personal-care':
      return { bg: 'bg-violet-50', fg: 'text-violet-700', Icon: Sparkles };
    case 'cat-household':
      return { bg: 'bg-slate-100', fg: 'text-slate-700', Icon: Home };
    case 'cat-frozen':
      return { bg: 'bg-cyan-50', fg: 'text-cyan-700', Icon: Snowflake };
    case 'cat-cleaning':
      return { bg: 'bg-blue-50', fg: 'text-blue-700', Icon: Droplets };
    case 'cat-baby-care':
      return { bg: 'bg-yellow-50', fg: 'text-yellow-700', Icon: Baby };
    default:
      return { bg: 'bg-neutral-100', fg: 'text-neutral-600', Icon: Package };
  }
}

export const ProductVisual: React.FC<ProductVisualProps> = ({
  src,
  alt,
  categoryId,
  className = '',
  compact = false,
  eager = false,
  fetchPriority,
}) => {
  const [failed, setFailed] = useState(false);
  const { bg, fg, Icon } = getCategoryVisualMeta(categoryId);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    const resolvedLoading = eager || fetchPriority === 'high' ? 'eager' : 'lazy';
    const resolvedPriority =
      eager || fetchPriority === 'high'
        ? 'high'
        : fetchPriority === 'low' && resolvedLoading === 'eager'
          ? 'low'
          : undefined;
    const intrinsicSize = compact ? 96 : 320;
    return (
      <div className={`relative overflow-hidden bg-neutral-100/80 ${className}`}>
        <img
          src={src}
          alt={alt}
          width={intrinsicSize}
          height={intrinsicSize}
          loading={resolvedLoading}
          decoding={resolvedLoading === 'eager' ? 'sync' : 'async'}
          {...(resolvedPriority ? { fetchPriority: resolvedPriority } : {})}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden flex flex-col items-center justify-center p-3 text-center ${bg} ${className}`}
      role="img"
      aria-label={alt}
    >
      <div className={`rounded-2xl bg-white/85 p-3 shadow-xs backdrop-blur-xs transition-transform duration-200 group-hover:scale-105 ${fg}`}>
        <Icon className={compact ? 'w-5 h-5' : 'w-8 h-8'} strokeWidth={1.75} />
      </div>
      {!compact && (
        <span className="mt-2 text-[11px] font-medium text-neutral-600 line-clamp-1 max-w-[90%]">
          {alt}
        </span>
      )}
    </div>
  );
};
