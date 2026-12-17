export interface CalendarDateParts {
  year: number;
  month: number; // 0-indexed (0 = Jan, 11 = Dec)
  day: number; // 1-31
}

export interface CalendarCell {
  iso: string;
  year: number;
  month: number;
  day: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const MONTH_SHORT_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export const WEEKDAY_SHORT_NAMES = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'] as const;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayIso(now: Date = new Date()): string {
  return formatIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

export function parseIsoDate(value: string | undefined | null): CalendarDateParts | null {
  if (!value) return null;
  const trimmed = value.trim().slice(0, 10);
  const match = ISO_DATE_RE.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);

  if (month < 0 || month > 11 || day < 1 || day > 31) return null;

  // Validate calendar existence (e.g., reject Feb 30)
  const check = new Date(year, month, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month ||
    check.getDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

export function formatDisplayDate(iso: string | undefined | null): string {
  const parts = parseIsoDate(iso);
  if (!parts) return '';
  const dayStr = String(parts.day).padStart(2, '0');
  return `${dayStr} ${MONTH_SHORT_NAMES[parts.month]} ${parts.year}`;
}

export function clampMonthYear(year: number, month: number): { year: number; month: number } {
  const totalMonths = year * 12 + month;
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = ((totalMonths % 12) + 12) % 12;
  return { year: nextYear, month: nextMonth };
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

export function getCalendarGrid(
  year: number,
  month: number,
  todayIso: string = getTodayIso()
): CalendarCell[] {
  const firstDayOfWeek = new Date(year, month, 1).getDay(); // 0 = Sunday
  const daysInMonth = getDaysInMonth(year, month);
  const prev = clampMonthYear(year, month - 1);
  const daysInPrevMonth = getDaysInMonth(prev.year, prev.month);
  const next = clampMonthYear(year, month + 1);

  const cells: CalendarCell[] = [];

  // Leading days from previous month
  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    const day = daysInPrevMonth - i;
    const iso = formatIsoDate(prev.year, prev.month, day);
    cells.push({
      iso,
      year: prev.year,
      month: prev.month,
      day,
      inCurrentMonth: false,
      isToday: iso === todayIso,
    });
  }

  // Current month days
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = formatIsoDate(year, month, day);
    cells.push({
      iso,
      year,
      month,
      day,
      inCurrentMonth: true,
      isToday: iso === todayIso,
    });
  }

  // Trailing days from next month to fill 42 cells (6 rows x 7 cols)
  const remaining = 42 - cells.length;
  for (let day = 1; day <= remaining; day++) {
    const iso = formatIsoDate(next.year, next.month, day);
    cells.push({
      iso,
      year: next.year,
      month: next.month,
      day,
      inCurrentMonth: false,
      isToday: iso === todayIso,
    });
  }

  return cells;
}

export function isDateDisabled(iso: string, minDate?: string, maxDate?: string): boolean {
  if (minDate && parseIsoDate(minDate) && iso < minDate.slice(0, 10)) {
    return true;
  }
  if (maxDate && parseIsoDate(maxDate) && iso > maxDate.slice(0, 10)) {
    return true;
  }
  return false;
}

export function formatTimeDisplay(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return hhmm || '';
  const hour24 = Number(match[1]);
  const minute = Number(match[2]);
  if (hour24 < 0 || hour24 > 23 || minute < 0 || minute > 59) return hhmm;
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
}

export function generateTimeSlots(stepMinutes = 30): Array<{ value: string; label: string }> {
  const slots: Array<{ value: string; label: string }> = [];
  for (let mins = 0; mins < 24 * 60; mins += stepMinutes) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    const value = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    slots.push({ value, label: formatTimeDisplay(value) });
  }
  return slots;
}

export const SAME_DAY_MIN_LEAD_HOURS = 3;
export const SAME_DAY_MIN_LEAD_MINS = SAME_DAY_MIN_LEAD_HOURS * 60;
export const MAX_SCHEDULE_DAYS = 7;

export interface DeliveryTimeSlot {
  id: string;
  startHhmm: string;
  endHhmm: string;
  startMins: number;
  endMins: number;
  label: string;
  fullLabel: string;
}

export interface DeliveryScheduleDay {
  iso: string;
  dayOffset: number;
  shortLabel: string;
  dateCaption: string;
  fullLabel: string;
  isToday: boolean;
  slots: DeliveryTimeSlot[];
}

export interface DeliverySchedulePlan {
  days: DeliveryScheduleDay[];
  sameDayAvailable: boolean;
  earliestSameDaySlot: DeliveryTimeSlot | null;
  defaultDayIso: string;
  defaultSlotId: string;
}

const WEEKDAY_3_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function parseTimeToMins(hhmm: string | undefined, fallbackMins: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!match) return fallbackMins;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return fallbackMins;
  return h * 60 + m;
}

function minsToHhmm(totalMins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addDaysToIso(iso: string, offsetDays: number): string {
  const parts = parseIsoDate(iso);
  if (!parts) return iso;
  const utc = new Date(Date.UTC(parts.year, parts.month, parts.day + offsetDays));
  return formatIsoDate(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
}

/**
 * Resolves the wall-clock calendar date and minutes-since-midnight in Kolhapur (Asia/Kolkata),
 * avoiding browser-local UTC drift regardless of where tests or clients run.
 */
export function getKolhapurNow(now: Date = new Date()): { dateIso: string; currentMins: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);

    const lookup = new Map(parts.map((p) => [p.type, p.value]));
    const year = Number(lookup.get('year'));
    const month = Number(lookup.get('month')) - 1;
    const day = Number(lookup.get('day'));
    const hourRaw = Number(lookup.get('hour'));
    const hour = hourRaw === 24 ? 0 : hourRaw;
    const minute = Number(lookup.get('minute'));

    if (
      Number.isFinite(year) &&
      Number.isFinite(month) &&
      Number.isFinite(day) &&
      Number.isFinite(hour) &&
      Number.isFinite(minute)
    ) {
      return {
        dateIso: formatIsoDate(year, month, day),
        currentMins: hour * 60 + minute,
      };
    }
  } catch {
    // Fallback to local clock math on environments lacking Asia/Kolkata tz data
  }
  return {
    dateIso: formatIsoDate(now.getFullYear(), now.getMonth(), now.getDate()),
    currentMins: now.getHours() * 60 + now.getMinutes(),
  };
}

function buildStoreWindowSlots(openTime?: string, closeTime?: string): DeliveryTimeSlot[] {
  const openMins = parseTimeToMins(openTime, 6 * 60 + 30); // Default 06:30
  const closeMins = Math.max(openMins + 120, parseTimeToMins(closeTime, 22 * 60 + 30)); // Default 22:30

  const baseWindows: Array<[number, number]> = [
    [7 * 60, 9 * 60],
    [9 * 60, 11 * 60],
    [11 * 60, 13 * 60],
    [13 * 60, 15 * 60],
    [15 * 60, 17 * 60],
    [17 * 60, 19 * 60],
    [19 * 60, 21 * 60],
    [21 * 60, 22 * 60 + 30],
  ];

  const slots: DeliveryTimeSlot[] = [];
  for (const [rawStart, rawEnd] of baseWindows) {
    const startMins = Math.max(rawStart, openMins);
    const endMins = Math.min(rawEnd, closeMins);
    if (endMins - startMins < 60) continue;

    const startHhmm = minsToHhmm(startMins);
    const endHhmm = minsToHhmm(endMins);
    const label = `${formatTimeDisplay(startHhmm)} – ${formatTimeDisplay(endHhmm)}`;
    slots.push({
      id: `${startHhmm}-${endHhmm}`,
      startHhmm,
      endHhmm,
      startMins,
      endMins,
      label,
      fullLabel: label,
    });
  }

  return slots;
}

/**
 * Generates up to 7 delivery days (Today + next 6 days), strictly requiring
 * >= 3 hours advance lead notice for any Today delivery slot.
 */
export function generateDeliverySchedulePlan(params?: {
  now?: Date;
  openTime?: string;
  closeTime?: string;
  minLeadHours?: number;
  maxDays?: number;
}): DeliverySchedulePlan {
  const minLeadHours = params?.minLeadHours ?? SAME_DAY_MIN_LEAD_HOURS;
  const maxDays = Math.max(1, params?.maxDays ?? MAX_SCHEDULE_DAYS);
  const { dateIso: todayIso, currentMins } = getKolhapurNow(params?.now);
  const earliestAllowedTodayMins = currentMins + minLeadHours * 60;
  const storeWindows = buildStoreWindowSlots(params?.openTime, params?.closeTime);

  const days: DeliveryScheduleDay[] = [];
  for (let offset = 0; offset < maxDays; offset++) {
    const iso = addDaysToIso(todayIso, offset);
    const parts = parseIsoDate(iso)!;
    const weekdayIdx = new Date(Date.UTC(parts.year, parts.month, parts.day)).getUTCDay();
    const weekdayName = WEEKDAY_3_NAMES[weekdayIdx];
    const dateCaption = `${parts.day} ${MONTH_SHORT_NAMES[parts.month]}`;

    const shortLabel =
      offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : `${weekdayName}, ${dateCaption}`;
    const fullLabel =
      offset === 0
        ? `Today (${dateCaption})`
        : offset === 1
        ? `Tomorrow (${dateCaption})`
        : `${weekdayName}, ${dateCaption}`;

    const slots =
      offset === 0
        ? storeWindows.filter((slot) => slot.startMins >= earliestAllowedTodayMins)
        : storeWindows;

    days.push({
      iso,
      dayOffset: offset,
      shortLabel,
      dateCaption,
      fullLabel,
      isToday: offset === 0,
      slots,
    });
  }

  const today = days[0];
  const sameDayAvailable = (today?.slots.length ?? 0) > 0;
  const earliestSameDaySlot = today?.slots[0] ?? null;
  const firstAvailableDay = days.find((d) => d.slots.length > 0) ?? days[1] ?? days[0];

  return {
    days,
    sameDayAvailable,
    earliestSameDaySlot,
    defaultDayIso: firstAvailableDay?.iso || todayIso,
    defaultSlotId: firstAvailableDay?.slots[0]?.id || '',
  };
}

export function formatDeliverySlotSummary(day: DeliveryScheduleDay, slot: DeliveryTimeSlot): string {
  if (day.isToday) {
    return `Today, ${slot.label} (Same-Day 3h+)`;
  }
  return `${day.shortLabel}, ${slot.label}`;
}

export function extractDeliverySlotNote(
  instructions?: string | null
): { label: string; isSameDay: boolean } | null {
  if (!instructions) return null;
  const modernMatch = /\[Delivery Slot:\s*([^\]]+)\]/i.exec(instructions);
  if (modernMatch?.[1]) {
    const label = modernMatch[1].trim();
    return {
      label,
      isSameDay: /today|same-day/i.test(label),
    };
  }
  const legacyMatch = /\[Scheduled:\s*([^\]]+)\]/i.exec(instructions);
  if (legacyMatch?.[1]) {
    const label = legacyMatch[1].trim();
    return {
      label,
      isSameDay: /today|same-day/i.test(label),
    };
  }
  return null;
}

export function stripDeliverySlotTag(instructions?: string | null): string {
  if (!instructions) return '';
  return instructions
    .replace(/\[(Delivery Slot|Scheduled):\s*[^\]]+\]/gi, '')
    .replace(/\s*[·|]\s*$/g, '')
    .replace(/^\s*[·|]\s*/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
