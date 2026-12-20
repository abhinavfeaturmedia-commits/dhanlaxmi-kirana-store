import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  secondary?: string;
  description?: string;
  disabled?: boolean;
}

interface SelectDropdownProps<T extends string = string> {
  id?: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<SelectOption<T>>;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  size?: 'sm' | 'md';
  rounded?: 'xl' | 'full';
  surface?: 'subtle' | 'white';
  className?: string;
  menuMinWidth?: number;
  align?: 'left' | 'right';
}

interface PopoverCoords {
  top: number;
  left: number;
  width: number;
  openUpward: boolean;
  maxHeight: number;
}

export function SelectDropdown<T extends string = string>({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  ariaLabel,
  disabled = false,
  searchable = false,
  searchPlaceholder = 'Search options...',
  size = 'md',
  rounded = 'xl',
  surface = 'subtle',
  className = '',
  menuMinWidth,
  align = 'left',
}: SelectDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.secondary && opt.secondary.toLowerCase().includes(q)) ||
        (opt.description && opt.description.toLowerCase().includes(q))
    );
  }, [options, query]);

  const computePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const gap = 6;
    const margin = 12;

    const estimatedItemH = 38;
    const searchH = searchable ? 48 : 0;
    const desiredH = Math.min(280, filteredOptions.length * estimatedItemH + searchH + 14);
    const spaceBelow = viewportH - rect.bottom - margin;
    const spaceAbove = rect.top - margin;

    const openUpward = spaceBelow < Math.min(desiredH, 210) && spaceAbove > spaceBelow;
    const availableH = openUpward ? spaceAbove - gap : spaceBelow - gap;
    const maxHeight = Math.max(140, Math.min(288, availableH));

    const width = Math.min(
      viewportW - margin * 2,
      Math.max(rect.width, menuMinWidth ?? 180)
    );
    let left = align === 'right' ? rect.right - width : rect.left;
    if (left + width > viewportW - margin) left = viewportW - margin - width;
    if (left < margin) left = margin;

    const top = openUpward ? rect.top - gap : rect.bottom + gap;
    setCoords({ top, left, width, openUpward, maxHeight });
  };

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
    const selectedIdx = filteredOptions.findIndex((o) => o.value === value);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
  }, [open, filteredOptions.length]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }

    if (searchable) {
      const t = window.setTimeout(() => searchInputRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
  }, [open, searchable]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const handleViewportChange = (e: Event) => {
      if (e.type === 'scroll' && menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      computePosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open, filteredOptions.length]);

  const handleSelect = (opt: SelectOption<T>) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      setActiveIndex((prev) => {
        if (filteredOptions.length === 0) return 0;
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        return (prev + delta + filteredOptions.length) % filteredOptions.length;
      });
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (open && filteredOptions[activeIndex]) {
        e.preventDefault();
        handleSelect(filteredOptions[activeIndex]);
      } else if (e.key === ' ') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    } else if (e.key === 'Home' && open) {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End' && open) {
      e.preventDefault();
      setActiveIndex(Math.max(0, filteredOptions.length - 1));
    }
  };

  const sizeClasses =
    size === 'sm'
      ? 'px-3 py-1.5 text-xs min-h-[34px]'
      : 'px-3.5 py-2 text-xs sm:text-sm min-h-[40px]';

  const radiusClasses = rounded === 'full' ? 'rounded-full' : 'rounded-xl';
  const surfaceClasses =
    surface === 'white'
      ? 'bg-white border-black/[0.09] hover:border-black/[0.16] hover:bg-neutral-50/70'
      : 'bg-[#F8FAFC] border-[#DCE1EA] hover:bg-white hover:border-black/[0.2]';

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={handleTriggerKeyDown}
        className={`apple-select-trigger inline-flex items-center justify-between gap-2 border text-left font-semibold text-neutral-800 transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClasses} ${radiusClasses} ${surfaceClasses} ${
          open ? 'bg-white border-[#0C831F] ring-4 ring-[#0C831F]/[0.14]' : ''
        } ${className}`}
      >
        <span className="flex items-center justify-between gap-2 min-w-0 flex-1">
          <span className={`truncate ${selectedOption ? 'text-neutral-900' : 'text-neutral-400 font-normal'}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
          {selectedOption?.secondary && (
            <span className="text-[11px] font-bold text-neutral-500 tabular-nums shrink-0">
              {selectedOption.secondary}
            </span>
          )}
        </span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180 text-[#0C831F]' : 'text-neutral-500'
          }`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: 'fixed',
              top: coords.openUpward ? undefined : coords.top,
              bottom: coords.openUpward ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: coords.width,
              zIndex: 120,
            }}
            className="apple-popover-panel rounded-2xl p-1.5 animate-popover-in"
          >
            {searchable && (
              <div className="px-1 pt-0.5 pb-1.5 mb-1 border-b border-black/[0.06]">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setActiveIndex(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setActiveIndex((prev) =>
                          filteredOptions.length ? (prev + 1) % filteredOptions.length : 0
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setActiveIndex((prev) =>
                          filteredOptions.length
                            ? (prev - 1 + filteredOptions.length) % filteredOptions.length
                            : 0
                        );
                      } else if (e.key === 'Enter' && filteredOptions[activeIndex]) {
                        e.preventDefault();
                        handleSelect(filteredOptions[activeIndex]);
                      }
                    }}
                    placeholder={searchPlaceholder}
                    aria-label={searchPlaceholder}
                    className="w-full rounded-xl bg-neutral-100/80 pl-8 pr-3 py-1.5 text-xs text-neutral-900 placeholder:text-neutral-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0C831F]/30"
                  />
                </div>
              </div>
            )}

            <div
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel || placeholder}
              style={{ maxHeight: coords.maxHeight - (searchable ? 46 : 0) }}
              className="overflow-y-auto space-y-0.5 pr-0.5"
            >
              {filteredOptions.length === 0 ? (
                <p className="px-3 py-4 text-center text-xs text-neutral-400">No matching options</p>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(opt)}
                      className={`w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition-colors duration-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                        isSelected
                          ? 'bg-[#F0F9F1] text-[#0A6B19] font-bold'
                          : isActive
                            ? 'bg-neutral-100/90 text-neutral-950 font-medium'
                            : 'text-neutral-700 font-medium hover:bg-neutral-100/80 hover:text-neutral-950'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{opt.label}</span>
                        {opt.description && (
                          <span className="block truncate text-[11px] font-normal text-neutral-400 mt-0.5">
                            {opt.description}
                          </span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-2 shrink-0">
                        {opt.secondary && (
                          <span
                            className={`text-[11px] tabular-nums ${
                              isSelected ? 'text-[#0A6B19] font-bold' : 'text-neutral-500 font-semibold'
                            }`}
                          >
                            {opt.secondary}
                          </span>
                        )}
                        <span className="w-4 h-4 flex items-center justify-center">
                          {isSelected && <Check className="w-3.5 h-3.5 text-[#0C831F] stroke-[2.75]" />}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          triggerRef.current?.closest('dialog') || document.body
        )}
    </>
  );
}
