export interface WeekDayColumn {
  /** Local midnight start of day (ms) */
  dayStartMs: number;
  /** Local midnight of next day (ms) */
  dayEndMs: number;
  weekdayShort: string;
  dayNumber: number;
  monthShort: string;
  isToday: boolean;
  dateKey: string;
}

/**
 * Returns local midnight on Monday of the week containing `referenceDate`.
 */
export function getMondayStart(referenceDate: Date = new Date()): Date {
  const d = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const day = d.getDay(); // 0 = Sun, 1 = Mon, ...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

/**
 * Defaults to next Monday (the most common scheduling horizon, as recommended).
 */
export function getNextWeekMonday(referenceDate: Date = new Date()): Date {
  const monday = getMondayStart(referenceDate);
  monday.setDate(monday.getDate() + 7);
  return monday;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function buildWeekColumns(monday: Date, count: 5 | 7): WeekDayColumn[] {
  const now = new Date();
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const cols: WeekDayColumn[] = [];
  for (let i = 0; i < count; i++) {
    const start = addDays(monday, i);
    const end = addDays(monday, i + 1);
    const dateKey = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    cols.push({
      dayStartMs: start.getTime(),
      dayEndMs: end.getTime(),
      weekdayShort: start.toLocaleDateString('en-US', { weekday: 'short' }),
      dayNumber: start.getDate(),
      monthShort: start.toLocaleDateString('en-US', { month: 'short' }),
      isToday: dateKey === todayKey,
      dateKey,
    });
  }
  return cols;
}

export function formatWeekRangeLabel(cols: WeekDayColumn[]): string {
  if (cols.length === 0) return '';
  const first = new Date(cols[0].dayStartMs);
  const last = new Date(cols[cols.length - 1].dayStartMs);
  const sameMonth = first.getMonth() === last.getMonth();
  const sameYear = first.getFullYear() === last.getFullYear();

  const fMonth = first.toLocaleDateString('en-US', { month: 'short' });
  const lMonth = last.toLocaleDateString('en-US', { month: 'short' });

  if (sameMonth) {
    return `${fMonth} ${first.getDate()}–${last.getDate()}, ${last.getFullYear()}`;
  }
  if (sameYear) {
    return `${fMonth} ${first.getDate()} – ${lMonth} ${last.getDate()}, ${last.getFullYear()}`;
  }
  return `${fMonth} ${first.getDate()}, ${first.getFullYear()} – ${lMonth} ${last.getDate()}, ${last.getFullYear()}`;
}

/**
 * Returns local timestamp for a specific hour + minute on a given day column.
 * Safe across DST transitions because it constructs via local Date(y, m, d, h, min).
 */
export function makeLocalTimestamp(dayStartMs: number, hour: number, minute: number): number {
  const base = new Date(dayStartMs);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0).getTime();
}

/**
 * Returns minutes since local midnight for `ms` relative to `dayStartMs`.
 */
export function minutesFromDayStart(ms: number, dayStartMs: number): number {
  const d = new Date(ms);
  const base = new Date(dayStartMs);
  if (
    d.getFullYear() === base.getFullYear() &&
    d.getMonth() === base.getMonth() &&
    d.getDate() === base.getDate()
  ) {
    return d.getHours() * 60 + d.getMinutes();
  }
  return Math.round((ms - dayStartMs) / 60000);
}

/**
 * Computes the snapped [startMin, endMin] range while click-dragging vertically on a day column.
 * Supports dragging both downward and upward from the initial anchor cell.
 */
export function computeDraggedMinuteRange(params: {
  anchorStartMin: number;
  pointerRawMin: number;
  snapStep: number;
  minMinute: number;
  maxMinute: number;
}): { startMin: number; endMin: number } {
  const { anchorStartMin, pointerRawMin, snapStep, minMinute, maxMinute } = params;
  const clampedPointer = Math.max(minMinute, Math.min(maxMinute, pointerRawMin));

  if (clampedPointer >= anchorStartMin) {
    const snappedEnd = Math.ceil(clampedPointer / snapStep) * snapStep;
    const endMin = Math.min(maxMinute, Math.max(anchorStartMin + snapStep, snappedEnd));
    return { startMin: anchorStartMin, endMin };
  }

  const snappedStart = Math.floor(clampedPointer / snapStep) * snapStep;
  const startMin = Math.max(minMinute, snappedStart);
  const endMin = Math.min(maxMinute, anchorStartMin + snapStep);
  return { startMin, endMin };
}
