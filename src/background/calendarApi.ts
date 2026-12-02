import { makeCalendarKey, normalizeAccountEmail } from '../shared/calendars';
import type { CalendarEvent, CalendarInfo } from '../shared/types';

const BASE_URL = 'https://www.googleapis.com/calendar/v3';

const EVENT_COLORS: Record<string, string> = {
  '1': '#7986cb',
  '2': '#33b679',
  '3': '#8e24aa',
  '4': '#e67c73',
  '5': '#f6bf26',
  '6': '#f4511e',
  '7': '#039be5',
  '8': '#616161',
  '9': '#3f51b5',
  '10': '#0b8043',
  '11': '#d50000',
};

interface GoogleCalendarListItem {
  id: string;
  summary?: string;
  summaryOverride?: string;
  backgroundColor?: string;
  foregroundColor?: string;
  primary?: boolean;
  accessRole?: string;
  hidden?: boolean;
}

interface GoogleEventItem {
  id: string;
  summary?: string;
  status?: string;
  colorId?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
}

export class UnauthorizedError extends Error {
  constructor() {
    super('Google Calendar token expired or unauthorized.');
  }
}

async function apiGet<T>(path: string, token: string): Promise<T> {
  const resp = await fetch(`${BASE_URL}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (resp.status === 401) {
    throw new UnauthorizedError();
  }
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`Calendar API error (${resp.status}): ${body.slice(0, 200)}`);
  }
  return (await resp.json()) as T;
}

export async function fetchPrimaryCalendarEmail(token: string): Promise<string> {
  const primary = await apiGet<{ id?: string }>('/calendars/primary', token);
  if (primary.id && primary.id.trim()) {
    return normalizeAccountEmail(primary.id);
  }
  const list = await apiGet<{ items?: GoogleCalendarListItem[] }>(
    '/users/me/calendarList?minAccessRole=freeBusyReader&showHidden=false',
    token
  );
  const found = (list.items ?? []).find((item) => item.primary && item.id);
  if (found?.id) {
    return normalizeAccountEmail(found.id);
  }
  throw new Error('Could not determine Google account email from Google Calendar.');
}

export async function fetchCalendarList(
  token: string,
  accountEmail: string
): Promise<CalendarInfo[]> {
  const normalizedEmail = normalizeAccountEmail(accountEmail);
  const data = await apiGet<{ items?: GoogleCalendarListItem[] }>(
    '/users/me/calendarList?minAccessRole=freeBusyReader&showHidden=false',
    token
  );

  return (data.items ?? [])
    .filter((item) => !item.hidden)
    .map((item) => ({
      id: item.id,
      key: makeCalendarKey(normalizedEmail, item.id),
      accountEmail: normalizedEmail,
      summary: item.summaryOverride || item.summary || item.id,
      backgroundColor: item.backgroundColor || '#3b82f6',
      foregroundColor: item.foregroundColor || '#ffffff',
      primary: Boolean(item.primary),
      accessRole: item.accessRole,
    }))
    .sort((a, b) => {
      if (a.primary !== b.primary) return a.primary ? -1 : 1;
      return a.summary.localeCompare(b.summary);
    });
}

function parseAllDayDateLocal(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime();
}

async function fetchSingleCalendarEvents(
  token: string,
  cal: CalendarInfo,
  timeMinIso: string,
  timeMaxIso: string
): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [];
  let pageToken: string | undefined;

  do {
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin: timeMinIso,
      timeMax: timeMaxIso,
      maxResults: '250',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const data = await apiGet<{ items?: GoogleEventItem[]; nextPageToken?: string }>(
      `/calendars/${encodeURIComponent(cal.id)}/events?${params.toString()}`,
      token
    );

    for (const item of data.items ?? []) {
      if (item.status === 'cancelled') continue;
      if (item.attendees?.find((a) => a.self)?.responseStatus === 'declined') continue;

      const isAllDay = Boolean(item.start?.date && !item.start?.dateTime);
      let startMs = 0;
      let endMs = 0;

      if (isAllDay && item.start?.date && item.end?.date) {
        startMs = parseAllDayDateLocal(item.start.date);
        endMs = parseAllDayDateLocal(item.end.date);
      } else if (item.start?.dateTime && item.end?.dateTime) {
        startMs = Date.parse(item.start.dateTime);
        endMs = Date.parse(item.end.dateTime);
      } else {
        continue;
      }

      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        continue;
      }

      events.push({
        id: `${cal.id}::${item.id}`,
        calendarId: cal.id,
        calendarKey: cal.key,
        accountEmail: cal.accountEmail,
        calendarName: cal.summary,
        summary: item.summary?.trim() || '(Busy)',
        startMs,
        endMs,
        allDay: isAllDay,
        color: (item.colorId && EVENT_COLORS[item.colorId]) || cal.backgroundColor,
        status: item.status,
      });
    }

    pageToken = data.nextPageToken;
  } while (pageToken);

  return events;
}

export async function fetchEventsAcrossCalendars(
  token: string,
  calendars: CalendarInfo[],
  timeMinIso: string,
  timeMaxIso: string
): Promise<CalendarEvent[]> {
  const perCalendar = await Promise.all(
    calendars.map((cal) => fetchSingleCalendarEvents(token, cal, timeMinIso, timeMaxIso))
  );
  return perCalendar.flat().sort((a, b) => a.startMs - b.startMs);
}
