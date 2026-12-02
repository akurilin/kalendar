import { makeCalendarKey } from './calendars';
import type { CalendarEvent, CalendarInfo } from './types';
import { makeLocalTimestamp, type WeekDayColumn } from './week';

const DEMO_WORK_ACCOUNT = 'casey@work.demo';
const DEMO_PERSONAL_ACCOUNT = 'casey@personal.demo';

export const DEMO_CALENDARS: CalendarInfo[] = [
  {
    id: 'demo-work',
    key: makeCalendarKey(DEMO_WORK_ACCOUNT, 'demo-work'),
    accountEmail: DEMO_WORK_ACCOUNT,
    summary: 'Work (Primary)',
    backgroundColor: '#3b82f6',
    foregroundColor: '#ffffff',
    primary: true,
  },
  {
    id: 'demo-team',
    key: makeCalendarKey(DEMO_WORK_ACCOUNT, 'demo-team'),
    accountEmail: DEMO_WORK_ACCOUNT,
    summary: 'Team & Eng',
    backgroundColor: '#f59e0b',
    foregroundColor: '#ffffff',
    primary: false,
  },
  {
    id: 'demo-personal',
    key: makeCalendarKey(DEMO_PERSONAL_ACCOUNT, 'demo-personal'),
    accountEmail: DEMO_PERSONAL_ACCOUNT,
    summary: 'Personal',
    backgroundColor: '#a855f7',
    foregroundColor: '#ffffff',
    primary: true,
  },
];

interface TemplateEvent {
  dayIdx: number;
  startH: number;
  startM: number;
  endH: number;
  endM: number;
  summary: string;
  calIdx: number;
}

const TEMPLATE_EVENTS: TemplateEvent[] = [
  { dayIdx: 0, startH: 9, startM: 30, endH: 10, endM: 15, summary: 'Weekly Standup', calIdx: 1 },
  { dayIdx: 0, startH: 11, startM: 30, endH: 12, endM: 30, summary: 'Product Review', calIdx: 0 },
  { dayIdx: 0, startH: 14, startM: 0, endH: 15, endM: 0, summary: 'Deep Work: Architecture', calIdx: 0 },
  { dayIdx: 1, startH: 9, startM: 0, endH: 10, endM: 0, summary: 'Design Critique', calIdx: 0 },
  { dayIdx: 1, startH: 12, startM: 30, endH: 13, endM: 30, summary: 'Lunch w/ Sam', calIdx: 2 },
  { dayIdx: 1, startH: 15, startM: 0, endH: 16, endM: 0, summary: '1:1 Engineering Sync', calIdx: 1 },
  { dayIdx: 2, startH: 10, startM: 0, endH: 10, endM: 30, summary: 'Sprint Check-in', calIdx: 1 },
  { dayIdx: 2, startH: 13, startM: 0, endH: 14, endM: 30, summary: 'Customer Discovery Calls', calIdx: 0 },
  { dayIdx: 2, startH: 17, startM: 0, endH: 18, endM: 0, summary: 'Gym / Run', calIdx: 2 },
  { dayIdx: 3, startH: 9, startM: 30, endH: 11, endM: 0, summary: 'Quarterly Planning', calIdx: 0 },
  { dayIdx: 3, startH: 14, startM: 0, endH: 14, endM: 45, summary: 'Vendor Demo', calIdx: 0 },
  { dayIdx: 4, startH: 10, startM: 0, endH: 11, endM: 0, summary: 'All-Hands', calIdx: 1 },
  { dayIdx: 4, startH: 13, startM: 30, endH: 14, endM: 30, summary: 'Dentist', calIdx: 2 },
];

export function buildDemoEvents(columns: WeekDayColumn[]): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (let i = 0; i < TEMPLATE_EVENTS.length; i++) {
    const t = TEMPLATE_EVENTS[i];
    const col = columns[t.dayIdx];
    if (!col) continue;
    const cal = DEMO_CALENDARS[t.calIdx];
    events.push({
      id: `demo-ev-${col.dateKey}-${i}`,
      calendarId: cal.id,
      calendarKey: cal.key,
      accountEmail: cal.accountEmail,
      calendarName: cal.summary,
      summary: t.summary,
      startMs: makeLocalTimestamp(col.dayStartMs, t.startH, t.startM),
      endMs: makeLocalTimestamp(col.dayStartMs, t.endH, t.endM),
      allDay: false,
      color: cal.backgroundColor,
    });
  }
  return events;
}
