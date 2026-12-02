import type { FormatStyle, SelectedSlot } from './types';
import { getZonedParts } from './timezones';

export interface FormatOptions {
  primaryTz: string;
  secondaryTz?: string | null;
  style?: FormatStyle;
}

/**
 * Sorts slots chronologically and merges overlapping or directly adjacent slots.
 */
export function mergeContiguousSlots(slots: SelectedSlot[]): SelectedSlot[] {
  if (slots.length === 0) return [];
  const sorted = [...slots]
    .filter((s) => s.endMs > s.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  if (sorted.length === 0) return [];

  const merged: SelectedSlot[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, curr.endMs);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function formatClock(hour24: number, minute: number, includePeriod: boolean): string {
  const period = hour24 >= 12 ? 'pm' : 'am';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const minStr = minute === 0 ? '' : `:${String(minute).padStart(2, '0')}`;
  return `${hour12}${minStr}${includePeriod ? period : ''}`;
}

export function formatShortTimeRange(startMs: number, endMs: number, timeZone: string): string {
  const s = getZonedParts(startMs, timeZone);
  const e = getZonedParts(endMs, timeZone);
  const samePeriod = (s.hour >= 12) === (e.hour >= 12);
  const startText = formatClock(s.hour, s.minute, !samePeriod);
  const endText = formatClock(e.hour, e.minute, true);
  return `${startText}–${endText}`;
}

export function formatTimeRange(startMs: number, endMs: number, timeZone: string): string {
  const s = getZonedParts(startMs, timeZone);
  return `${formatShortTimeRange(startMs, endMs, timeZone)} ${s.tzAbbrev}`;
}

export function formatDurationLabel(durationMinutes: number): string {
  const hours = Math.floor(durationMinutes / 60);
  const mins = durationMinutes % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

function formatDualTimeRange(
  startMs: number,
  endMs: number,
  primaryTz: string,
  secondaryTz?: string | null
): string {
  const primaryText = formatTimeRange(startMs, endMs, primaryTz);
  if (!secondaryTz || secondaryTz === primaryTz) {
    return primaryText;
  }

  const pStart = getZonedParts(startMs, primaryTz);
  const sStart = getZonedParts(startMs, secondaryTz);
  const secondaryText = formatTimeRange(startMs, endMs, secondaryTz);

  if (sStart.dateKey !== pStart.dateKey) {
    return `${primaryText} (${secondaryText} ${sStart.weekdayShort})`;
  }
  return `${primaryText} (${secondaryText})`;
}

interface DayBucket {
  dateKey: string;
  weekdayShort: string;
  monthShort: string;
  day: number;
  slots: SelectedSlot[];
  formattedRanges: string;
}

export function formatSlots(slots: SelectedSlot[], options: FormatOptions): string {
  const merged = mergeContiguousSlots(slots);
  if (merged.length === 0) return '';

  const { primaryTz, secondaryTz = null, style = 'bullets' } = options;

  // Group slots by calendar day in the primary timezone
  const dayMap = new Map<string, DayBucket>();
  for (const slot of merged) {
    const p = getZonedParts(slot.startMs, primaryTz);
    let bucket = dayMap.get(p.dateKey);
    if (!bucket) {
      bucket = {
        dateKey: p.dateKey,
        weekdayShort: p.weekdayShort,
        monthShort: p.monthShort,
        day: p.day,
        slots: [],
        formattedRanges: '',
      };
      dayMap.set(p.dateKey, bucket);
    }
    bucket.slots.push(slot);
  }

  const buckets = Array.from(dayMap.values());
  for (const bucket of buckets) {
    bucket.formattedRanges = bucket.slots
      .map((s) => formatDualTimeRange(s.startMs, s.endMs, primaryTz, secondaryTz))
      .join(', ');
  }

  if (style === 'grouped') {
    // Merge consecutive or same-week days that share the exact same formattedRanges string
    const lines: string[] = [];
    const consumed = new Set<number>();

    for (let i = 0; i < buckets.length; i++) {
      if (consumed.has(i)) continue;
      const group: DayBucket[] = [buckets[i]];
      consumed.add(i);

      for (let j = i + 1; j < buckets.length; j++) {
        if (!consumed.has(j) && buckets[j].formattedRanges === buckets[i].formattedRanges) {
          group.push(buckets[j]);
          consumed.add(j);
        }
      }

      if (group.length === 1) {
        const b = group[0];
        lines.push(`- ${b.weekdayShort}, ${b.monthShort} ${b.day}: ${b.formattedRanges}`);
      } else {
        const daysLabel = group.map((g) => g.weekdayShort).join('/');
        const sameMonth = group.every((g) => g.monthShort === group[0].monthShort);
        const datesLabel = sameMonth
          ? `${group[0].monthShort} ${group.map((g) => g.day).join(', ')}`
          : group.map((g) => `${g.monthShort} ${g.day}`).join(', ');
        lines.push(`- ${daysLabel} (${datesLabel}): ${group[0].formattedRanges}`);
      }
    }

    return lines.join('\n');
  }

  return buckets
    .map((b) => `- ${b.weekdayShort}, ${b.monthShort} ${b.day}: ${b.formattedRanges}`)
    .join('\n');
}
