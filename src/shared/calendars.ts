import type { AccountInfo, CalendarEvent, CalendarInfo } from './types';

export function normalizeAccountEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function makeCalendarKey(accountEmail: string, calendarId: string): string {
  return `${normalizeAccountEmail(accountEmail)}::${calendarId}`;
}

export interface AccountCalendarGroup {
  email: string;
  status: 'connected' | 'needs_reauth';
  calendars: CalendarInfo[];
}

export function groupCalendarsByAccount(
  calendars: CalendarInfo[],
  accounts: AccountInfo[]
): AccountCalendarGroup[] {
  const byEmail = new Map<string, CalendarInfo[]>();
  for (const cal of calendars) {
    const key = normalizeAccountEmail(cal.accountEmail);
    const list = byEmail.get(key) ?? [];
    list.push(cal);
    byEmail.set(key, list);
  }

  const groups: AccountCalendarGroup[] = [];
  const seen = new Set<string>();

  for (const acc of accounts) {
    const key = normalizeAccountEmail(acc.email);
    seen.add(key);
    groups.push({
      email: acc.email,
      status: acc.status,
      calendars: byEmail.get(key) ?? [],
    });
  }

  // Include any calendar groups whose account isn't in `accounts` (e.g. Demo Mode)
  for (const [key, cals] of byEmail.entries()) {
    if (seen.has(key)) continue;
    groups.push({
      email: cals[0]?.accountEmail ?? key,
      status: 'connected',
      calendars: cals,
    });
  }

  return groups;
}

export function getVisibleCalendars(
  calendars: CalendarInfo[],
  hiddenCalendarKeys: string[]
): CalendarInfo[] {
  if (hiddenCalendarKeys.length === 0) return calendars;
  const hidden = new Set(hiddenCalendarKeys);
  return calendars.filter((c) => !hidden.has(c.key));
}

export function toggleCalendarKey(hiddenCalendarKeys: string[], calendarKey: string): string[] {
  const hidden = new Set(hiddenCalendarKeys);
  if (hidden.has(calendarKey)) {
    hidden.delete(calendarKey);
  } else {
    hidden.add(calendarKey);
  }
  return Array.from(hidden);
}

export function setAccountCalendarsVisible(
  hiddenCalendarKeys: string[],
  calendars: CalendarInfo[],
  accountEmail: string,
  visible: boolean
): string[] {
  const targetEmail = normalizeAccountEmail(accountEmail);
  const hidden = new Set(hiddenCalendarKeys);
  for (const cal of calendars) {
    if (normalizeAccountEmail(cal.accountEmail) !== targetEmail) continue;
    if (visible) {
      hidden.delete(cal.key);
    } else {
      hidden.add(cal.key);
    }
  }
  return Array.from(hidden);
}

export function removeAccountFromHiddenKeys(
  hiddenCalendarKeys: string[],
  accountEmail: string
): string[] {
  const prefix = `${normalizeAccountEmail(accountEmail)}::`;
  return hiddenCalendarKeys.filter((k) => !k.startsWith(prefix));
}

/**
 * Migrates v0.1 `selectedCalendarIds` (an allow-list of raw Google Calendar IDs)
 * into `hiddenCalendarKeys` (a block-list of `${accountEmail}::${id}` keys).
 */
export function migrateLegacySelectionToHidden(
  calendars: CalendarInfo[],
  legacySelectedIds: string[] | null | undefined
): string[] | null {
  if (!Array.isArray(legacySelectedIds)) return null;
  const allowed = new Set(legacySelectedIds);
  return calendars.filter((c) => !allowed.has(c.id)).map((c) => c.key);
}

/**
 * Deduplicates events that appear in multiple connected accounts because a calendar
 * was shared between them (same Google calendarId + Google eventId).
 * Prefers the copy from the calendar's owner/primary account when available.
 */
export function deduplicateEvents(
  events: CalendarEvent[],
  calendars: CalendarInfo[]
): CalendarEvent[] {
  const primaryCalendarKeys = new Set(
    calendars
      .filter((c) => c.primary || normalizeAccountEmail(c.accountEmail) === normalizeAccountEmail(c.id))
      .map((c) => c.key)
  );

  const byCanonicalId = new Map<string, CalendarEvent>();
  for (const ev of events) {
    const existing = byCanonicalId.get(ev.id);
    if (!existing) {
      byCanonicalId.set(ev.id, ev);
      continue;
    }
    const existingIsOwner = primaryCalendarKeys.has(existing.calendarKey);
    const nextIsOwner = primaryCalendarKeys.has(ev.calendarKey);
    if (!existingIsOwner && nextIsOwner) {
      byCanonicalId.set(ev.id, ev);
    }
  }

  return Array.from(byCanonicalId.values()).sort((a, b) => a.startMs - b.startMs);
}
