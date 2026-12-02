export interface TimezoneOption {
  iana: string;
  label: string;
}

export const COMMON_TIMEZONES: TimezoneOption[] = [
  { iana: 'America/New_York', label: 'Eastern (New York)' },
  { iana: 'America/Chicago', label: 'Central (Chicago)' },
  { iana: 'America/Denver', label: 'Mountain (Denver)' },
  { iana: 'America/Los_Angeles', label: 'Pacific (Los Angeles)' },
  { iana: 'America/Anchorage', label: 'Alaska (Anchorage)' },
  { iana: 'Pacific/Honolulu', label: 'Hawaii (Honolulu)' },
  { iana: 'Europe/London', label: 'UK (London)' },
  { iana: 'Europe/Berlin', label: 'Central Europe (Berlin)' },
  { iana: 'Europe/Paris', label: 'Central Europe (Paris)' },
  { iana: 'Asia/Jerusalem', label: 'Israel (Jerusalem)' },
  { iana: 'Asia/Dubai', label: 'Gulf (Dubai)' },
  { iana: 'Asia/Kolkata', label: 'India (Kolkata)' },
  { iana: 'Asia/Singapore', label: 'Singapore' },
  { iana: 'Asia/Tokyo', label: 'Japan (Tokyo)' },
  { iana: 'Australia/Sydney', label: 'Australia (Sydney)' },
  { iana: 'UTC', label: 'UTC' },
];

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
  } catch {
    return 'America/New_York';
  }
}

export function getDefaultSecondaryTimezone(primaryTz: string): string | null {
  if (primaryTz === 'America/New_York' || primaryTz === 'America/Toronto') {
    return 'America/Los_Angeles';
  }
  if (primaryTz === 'America/Los_Angeles' || primaryTz === 'America/Vancouver') {
    return 'America/New_York';
  }
  return null;
}

export function getTimezoneOptions(extraTz?: string | null): TimezoneOption[] {
  const list = [...COMMON_TIMEZONES];
  const local = getLocalTimezone();
  for (const tz of [local, extraTz]) {
    if (tz && !list.some((opt) => opt.iana === tz)) {
      list.unshift({ iana: tz, label: tz.replace(/_/g, ' ') });
    }
  }
  return list;
}

const NA_GENERIC_TZ: Record<string, string> = {
  EST: 'ET',
  EDT: 'ET',
  CST: 'CT',
  CDT: 'CT',
  MST: 'MT',
  MDT: 'MT',
  PST: 'PT',
  PDT: 'PT',
  AKST: 'AKT',
  AKDT: 'AKT',
};

function toDisplayTzAbbrev(rawShort: string, timeZone: string): string {
  if (
    timeZone.startsWith('America/') ||
    timeZone.startsWith('US/') ||
    timeZone.startsWith('Canada/')
  ) {
    return NA_GENERIC_TZ[rawShort] ?? rawShort;
  }
  return rawShort;
}

export function formatTimezoneAbbrev(ms: number, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'short',
    }).formatToParts(new Date(ms));
    const raw = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    return toDisplayTzAbbrev(raw, timeZone);
  } catch {
    return '';
  }
}

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  weekdayShort: string; // Mon, Tue, ...
  monthShort: string; // Jan, Feb, ...
  tzAbbrev: string; // ET, PT, CT, MT, GMT, ...
  dateKey: string; // YYYY-MM-DD in this timezone
}

export function getZonedParts(ms: number, timeZone: string): ZonedParts {
  const d = new Date(ms);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
    timeZoneName: 'short',
  });

  const parts = fmt.formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? '';

  const year = Number(get('year'));
  const month = Number(get('month'));
  const day = Number(get('day'));
  let hour = Number(get('hour'));
  if (hour === 24) hour = 0;
  const minute = Number(get('minute'));
  const weekdayShort = get('weekday');
  const tzAbbrev = toDisplayTzAbbrev(get('timeZoneName'), timeZone);

  const monthShort = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
  }).format(d);

  const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    weekdayShort,
    monthShort,
    tzAbbrev,
    dateKey,
  };
}
