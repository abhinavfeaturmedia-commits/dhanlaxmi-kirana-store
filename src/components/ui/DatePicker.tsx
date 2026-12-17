import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  clampMonthYear,
  formatDisplayDate,
  getCalendarGrid,
  getTodayIso,
  isDateDisabled,
  MONTH_NAMES,
  MONTH_SHORT_NAMES,
  parseIsoDate,
  WEEKDAY_SHORT_NAMES,
} from '../../utils/calendar';

interface DatePickerProps {
  id?: string;
  value: string; // YYYY-MM-DD (or ISO timestamp prefix)
  onChange: (isoDate: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  minDate?: string;
  maxDate?: string;
  surface?: 'subtle' | 'white';
  size?: 'sm' | 'md';
  className?: string;
  align?: 'left' | 'right';
}

interface CalendarCoords {
  top: number;
  left: number;
  openUpward: boolean;
}

export const DatePicker: React.FC<DatePickerProps> = ({
  id,
  value,
  onChange,
  ariaLabel = 'Pick date',
  placeholder = 'Select date',
  minDate,
  maxDate,
  surface = 'subtle',
  size = 'md',
  className = '',
  align = 'left',
}) => {
  const todayIso = useMemo(() => getTodayIso(), []);
  const normalizedValue = useMemo(() => {
    const parsed = parseIsoDate(value);
    return parsed ? value.trim().slice(0, 10) : '';
  }, [value]);

  const initialParts = parseIsoDate(normalizedValue) || parseIsoDate(todayIso) || {
    year: 2026,
    month: 11,
    day: 6,
  };

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(initialParts.year);
  const [viewMonth, setViewMonth] = useState(initialParts.month);
  const [pickerMode, setPickerMode] = useState<'days' | 'months'>('days');
  const [coords, setCoords] = useState<CalendarCoords | null>(null);

  const dialogId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const cells = useMemo(
    () => getCalendarGrid(viewYear, viewMonth, todayIso),
    [viewYear, viewMonth, todayIso]
  );

  const computePosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const panelWidth = 304;
    const panelHeight = 354;
    const margin = 12;
    const gap = 8;

    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUpward = spaceBelow < panelHeight && spaceAbove > spaceBelow;

    let left = align === 'right' ? rect.right - panelWidth : rect.left;
    if (left + panelWidth > window.innerWidth - margin) {
      left = window.innerWidth - margin - panelWidth;
    }
    if (left < margin) left = margin;

    const top = openUpward ? rect.top - gap : rect.bottom + gap;
    setCoords({ top, left, openUpward });
  };

  useLayoutEffect(() => {
    if (!open) return;
    const parts = parseIsoDate(normalizedValue) || parseIsoDate(todayIso);
    if (parts) {
      setViewYear(parts.year);
      setViewMonth(parts.month);
    }
    setPickerMode('days');
    computePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) {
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

    const handleViewportChange = () => computePosition();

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
  }, [open]);

  const shiftMonth = (delta: number) => {
    const next = clampMonthYear(viewYear, viewMonth + delta);
    setViewYear(next.year);
    setViewMonth(next.month);
  };

  const handleSelectDay = (iso: string) => {
    if (isDateDisabled(iso, minDate, maxDate)) return;
    onChange(iso);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleSelectToday = () => {
    if (isDateDisabled(todayIso, minDate, maxDate)) return;
    const parts = parseIsoDate(todayIso);
    if (parts) {
      setViewYear(parts.year);
      setViewMonth(parts.month);
    }
    onChange(todayIso);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const displayLabel = formatDisplayDate(normalizedValue);
  const sizeClasses =
    size === 'sm' ? 'px-3 py-1.5 text-xs min-h-[36px]' : 'px-3.5 py-2 text-xs min-h-[40px]';
  const surfaceClasses =
    surface === 'white'
      ? 'bg-white border-black/[0.09] hover:border-black/[0.16] hover:bg-neutral-50/70'
      : 'bg-[#F8FAFC] border-[#DCE1EA] hover:bg-white hover:border-black/[0.2]';

  const canSelectToday = !isDateDisabled(todayIso, minDate, maxDate);

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        onClick={() => setOpen((v) => !v)}
        className={`apple-select-trigger inline-flex items-center justify-between gap-2.5 rounded-xl border text-left font-semibold transition-all duration-150 cursor-pointer ${sizeClasses} ${surfaceClasses} ${
          open ? 'bg-white border-[#0C831F] ring-4 ring-[#0C831F]/[0.14]' : ''
        } ${className}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <CalendarIcon
            className={`w-3.5 h-3.5 shrink-0 transition-colors ${
              open ? 'text-[#0C831F]' : 'text-neutral-400'
            }`}
          />
          <span className={`tabular-nums truncate ${displayLabel ? 'text-neutral-900' : 'text-neutral-400 font-normal'}`}>
            {displayLabel || placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180 text-[#0C831F]' : 'text-neutral-400'
          }`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={panelRef}
            id={dialogId}
            role="dialog"
            aria-label={ariaLabel}
            style={{
              position: 'fixed',
              top: coords.openUpward ? undefined : coords.top,
              bottom: coords.openUpward ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: 304,
              zIndex: 120,
            }}
            className="apple-popover-panel rounded-2xl p-3.5 animate-popover-in select-none"
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 mb-3">
              <button
                type="button"
                onClick={() => setPickerMode((m) => (m === 'days' ? 'months' : 'days'))}
                className="apple-btn inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-bold text-neutral-950 hover:bg-neutral-100/90 cursor-pointer"
              >
                <span>
                  {MONTH_NAMES[viewMonth]} {viewYear}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#0C831F] transition-transform duration-200 ${
                    pickerMode === 'months' ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={pickerMode === 'months' ? 'Previous year' : 'Previous month'}
                  onClick={() =>
                    pickerMode === 'months' ? setViewYear((y) => y - 1) : shiftMonth(-1)
                  }
                  className="apple-btn w-8 h-8 rounded-full flex items-center justify-center text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label={pickerMode === 'months' ? 'Next year' : 'Next month'}
                  onClick={() =>
                    pickerMode === 'months' ? setViewYear((y) => y + 1) : shiftMonth(1)
                  }
                  className="apple-btn w-8 h-8 rounded-full flex items-center justify-center text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {pickerMode === 'months' ? (
              <div className="space-y-3 py-1">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold text-neutral-500">Jump to Month</span>
                  <span className="text-xs font-mono-num font-bold text-[#0C831F]">{viewYear}</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {MONTH_SHORT_NAMES.map((name, idx) => {
                    const isCurrent = idx === viewMonth;
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => {
                          setViewMonth(idx);
                          setPickerMode('days');
                        }}
                        className={`apple-btn rounded-xl py-2.5 text-xs font-semibold cursor-pointer ${
                            isCurrent
                              ? 'bg-[#0C831F] text-white shadow-sm shadow-[#0C831F]/25'
                              : 'bg-[#F8FAFC] text-neutral-700 hover:bg-[#F0F9F1] hover:text-[#0C831F]'
                        }`}
                      >
                        {name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
                {/* Weekday Header */}
                <div className="grid grid-cols-7 gap-1 mb-1">
                  {WEEKDAY_SHORT_NAMES.map((dayName) => (
                    <div
                      key={dayName}
                      className="h-7 flex items-center justify-center text-[11px] font-semibold text-neutral-400"
                    >
                      {dayName}
                    </div>
                  ))}
                </div>

                {/* Day Grid */}
                <div className="grid grid-cols-7 gap-1">
                  {cells.map((cell) => {
                    const isSelected = cell.iso === normalizedValue;
                    const disabled = isDateDisabled(cell.iso, minDate, maxDate);
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        disabled={disabled}
                        aria-label={formatDisplayDate(cell.iso)}
                        aria-pressed={isSelected}
                        onClick={() => handleSelectDay(cell.iso)}
                        className={`relative h-9 w-full rounded-xl text-xs tabular-nums flex items-center justify-center transition-all duration-150 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                          isSelected
                            ? 'bg-[#0C831F] text-white font-bold shadow-[0_4px_12px_-2px_rgba(12,131,31,0.38)]'
                            : cell.inCurrentMonth
                              ? 'text-neutral-900 font-semibold hover:bg-[#F0F9F1] hover:text-[#0A6B19]'
                              : 'text-neutral-300 font-medium hover:bg-neutral-100/80 hover:text-neutral-600'
                        } ${
                          cell.isToday && !isSelected
                            ? 'ring-1 ring-inset ring-[#0C831F]/50 text-[#0C831F] font-bold'
                            : ''
                        }`}
                      >
                        <span>{cell.day}</span>
                        {cell.isToday && !isSelected && (
                          <span
                            aria-hidden="true"
                            className="w-1 h-1 rounded-full bg-[#0C831F] absolute bottom-1"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {/* Footer */}
            <div className="mt-3 pt-2.5 border-t border-black/[0.06] flex items-center justify-between gap-2 text-xs">
              <button
                type="button"
                disabled={!canSelectToday}
                onClick={handleSelectToday}
                className="apple-btn rounded-full px-3 py-1 font-bold text-[#0C831F] hover:bg-[#F0F9F1] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="apple-btn rounded-full px-3 py-1 font-semibold text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
