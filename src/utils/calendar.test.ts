import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampMonthYear,
  extractDeliverySlotNote,
  formatDeliverySlotSummary,
  formatDisplayDate,
  formatIsoDate,
  formatTimeDisplay,
  generateDeliverySchedulePlan,
  generateTimeSlots,
  getCalendarGrid,
  isDateDisabled,
  parseIsoDate,
  stripDeliverySlotTag,
} from './calendar';

test('parseIsoDate and formatIsoDate handle valid and invalid ISO dates', () => {
  assert.deepEqual(parseIsoDate('2026-12-06'), { year: 2026, month: 11, day: 6 });
  assert.deepEqual(parseIsoDate('2027-06-30T23:59:59.000Z'), { year: 2027, month: 5, day: 30 });
  assert.equal(parseIsoDate('2026-02-30'), null);
  assert.equal(parseIsoDate('not-a-date'), null);
  assert.equal(formatIsoDate(2026, 0, 5), '2026-01-05');
  assert.equal(formatDisplayDate('2026-12-06'), '06 Dec 2026');
});

test('clampMonthYear rolls cleanly across year boundaries', () => {
  assert.deepEqual(clampMonthYear(2026, -1), { year: 2025, month: 11 });
  assert.deepEqual(clampMonthYear(2026, 12), { year: 2027, month: 0 });
  assert.deepEqual(clampMonthYear(2026, 5), { year: 2026, month: 5 });
});

test('getCalendarGrid produces 42 cells with accurate leap year handling', () => {
  const febLeap = getCalendarGrid(2024, 1, '2024-02-29');
  assert.equal(febLeap.length, 42);
  const leapDays = febLeap.filter((c) => c.inCurrentMonth);
  assert.equal(leapDays.length, 29);
  assert.equal(leapDays[28].iso, '2024-02-29');
  assert.equal(leapDays[28].isToday, true);

  const febNonLeap = getCalendarGrid(2026, 1, '2026-02-15');
  assert.equal(febNonLeap.filter((c) => c.inCurrentMonth).length, 28);

  // Dec 2026 starts on Tuesday (weekday index 2 -> 2 leading days from Nov)
  const dec2026 = getCalendarGrid(2026, 11, '2026-12-06');
  assert.equal(dec2026[0].iso, '2026-11-29');
  assert.equal(dec2026[0].inCurrentMonth, false);
  assert.equal(dec2026[2].iso, '2026-12-01');
  assert.equal(dec2026[2].inCurrentMonth, true);
});

test('isDateDisabled respects minDate and maxDate boundaries', () => {
  assert.equal(isDateDisabled('2026-12-01', '2026-12-02', '2026-12-10'), true);
  assert.equal(isDateDisabled('2026-12-02', '2026-12-02', '2026-12-10'), false);
  assert.equal(isDateDisabled('2026-12-10', '2026-12-02', '2026-12-10'), false);
  assert.equal(isDateDisabled('2026-12-11', '2026-12-02', '2026-12-10'), true);
});

test('formatTimeDisplay and generateTimeSlots format 12h store hours accurately', () => {
  assert.equal(formatTimeDisplay('00:00'), '12:00 AM');
  assert.equal(formatTimeDisplay('07:00'), '7:00 AM');
  assert.equal(formatTimeDisplay('12:30'), '12:30 PM');
  assert.equal(formatTimeDisplay('22:00'), '10:00 PM');
  const slots = generateTimeSlots(30);
  assert.equal(slots.length, 48);
  assert.equal(slots[14].value, '07:00');
  assert.equal(slots[14].label, '7:00 AM');
});

test('generateDeliverySchedulePlan enforces 3-hour advance notice and 7-day booking window', () => {
  const morningPlan = generateDeliverySchedulePlan({
    now: new Date('2026-12-10T06:00:00+05:30'),
    openTime: '06:30',
    closeTime: '22:30',
  });
  assert.equal(morningPlan.days.length, 7);
  assert.equal(morningPlan.days[0].iso, '2026-12-10');
  assert.equal(morningPlan.days[0].shortLabel, 'Today');
  assert.equal(morningPlan.days[6].iso, '2026-12-16');
  assert.equal(morningPlan.sameDayAvailable, true);
  // 06:00 + 3h = 09:00 -> 07:00-09:00 excluded today, 09:00-11:00 is earliest
  assert.equal(morningPlan.earliestSameDaySlot?.id, '09:00-11:00');
  assert.equal(morningPlan.days[1].slots[0].id, '07:00-09:00');

  // 11:30 AM + 3h = 14:30 -> 13:00-15:00 excluded, first slot is 15:00-17:00
  const middayPlan = generateDeliverySchedulePlan({
    now: new Date('2026-12-10T11:30:00+05:30'),
    openTime: '06:30',
    closeTime: '22:30',
  });
  assert.equal(middayPlan.sameDayAvailable, true);
  assert.equal(middayPlan.earliestSameDaySlot?.id, '15:00-17:00');

  // Late evening 19:30 + 3h = 22:30 -> no Today slots left, defaults cleanly to Tomorrow morning
  const latePlan = generateDeliverySchedulePlan({
    now: new Date('2026-12-10T19:30:00+05:30'),
    openTime: '06:30',
    closeTime: '22:30',
  });
  assert.equal(latePlan.sameDayAvailable, false);
  assert.equal(latePlan.earliestSameDaySlot, null);
  assert.equal(latePlan.days[0].slots.length, 0);
  assert.equal(latePlan.defaultDayIso, '2026-12-11');
  assert.equal(latePlan.defaultSlotId, '07:00-09:00');

  // Store opening/closing bounds clip morning and night windows cleanly
  const restrictedHoursPlan = generateDeliverySchedulePlan({
    now: new Date('2026-12-10T08:00:00+05:30'),
    openTime: '09:00',
    closeTime: '19:00',
  });
  assert.equal(restrictedHoursPlan.days[1].slots[0].id, '09:00-11:00');
  assert.equal(
    restrictedHoursPlan.days[1].slots[restrictedHoursPlan.days[1].slots.length - 1].id,
    '17:00-19:00'
  );
});

test('formats, extracts, and strips delivery slot tags cleanly', () => {
  const plan = generateDeliverySchedulePlan({
    now: new Date('2026-12-10T10:00:00+05:30'),
    openTime: '06:30',
    closeTime: '22:30',
  });
  const summary = formatDeliverySlotSummary(plan.days[0], plan.earliestSameDaySlot!);
  assert.match(summary, /^Today, 1:00 PM/);
  assert.match(summary, /Same-Day 3h\+/);

  const combined = `[Delivery Slot: ${summary}] · Leave at guard / gate · Ring bell once`;
  const parsed = extractDeliverySlotNote(combined);
  assert.ok(parsed);
  assert.equal(parsed?.label, summary);
  assert.equal(parsed?.isSameDay, true);
  assert.equal(stripDeliverySlotTag(combined), 'Leave at guard / gate · Ring bell once');

  const legacy = extractDeliverySlotNote('[Scheduled: Tomorrow, 7:00 AM – 9:00 AM]');
  assert.deepEqual(legacy, { label: 'Tomorrow, 7:00 AM – 9:00 AM', isSameDay: false });
});
