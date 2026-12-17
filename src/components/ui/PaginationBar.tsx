import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PaginationBarProps {
  page: number;
  totalPages: number;
  totalItems: number;
  itemLabel?: string;
  onPageChange: (nextPage: number) => void;
  disabled?: boolean;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  page,
  totalPages,
  totalItems,
  itemLabel = 'items',
  onPageChange,
  disabled = false,
}) => {
  if (totalItems === 0 && totalPages <= 1) return null;

  return (
    <nav
      aria-label={`${itemLabel} pagination`}
      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-neutral-200/80 bg-neutral-50/70 text-xs"
    >
      <p className="text-neutral-600 font-medium tabular-nums">
        Page <strong className="text-neutral-950">{page}</strong> of{' '}
        <strong className="text-neutral-950">{Math.max(1, totalPages)}</strong> &middot;{' '}
        <span className="text-neutral-500">
          {totalItems} total {itemLabel}
        </span>
      </p>

      {totalPages > 1 && (
        <div className="inline-flex items-center gap-1.5">
          <button
            type="button"
            disabled={disabled || page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
            aria-label={`Previous ${itemLabel} page`}
            className="apple-btn inline-flex items-center gap-1 rounded-full bg-white border border-neutral-200/90 px-3 py-1.5 font-semibold text-neutral-800 hover:bg-neutral-100 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer min-h-[34px]"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Prev</span>
          </button>
          <button
            type="button"
            disabled={disabled || page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            aria-label={`Next ${itemLabel} page`}
            className="apple-btn inline-flex items-center gap-1 rounded-full bg-white border border-neutral-200/90 px-3 py-1.5 font-semibold text-neutral-800 hover:bg-neutral-100 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer min-h-[34px]"
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </nav>
  );
};
