import { describe, expect, it } from 'vitest';
import {
  deduplicateEvents,
  getVisibleCalendars,
  groupCalendarsByAccount,
  makeCalendarKey,
  migrateLegacySelectionToHidden,
  removeAccountFromHiddenKeys,
  setAccountCalendarsVisible,
  toggleCalendarKey,
} from './calendars';
import type { AccountInfo, CalendarEvent, CalendarInfo } from './types';

const WORK_EMAIL = 'casey@work.example';
const PERSONAL_EMAIL = 'casey@personal.example';

const CALS: CalendarInfo[] = [
  {
    id: WORK_EMAIL,
    key: makeCalendarKey(WORK_EMAIL, WORK_EMAIL),
    accountEmail: WORK_EMAIL,
    summary: 'Work',
    backgroundColor: '#3b82f6',
    foregroundColor: '#ffffff',
    primary: true,
  },
  {
    id: 'team@group.calendar.google.com',
    key: makeCalendarKey(WORK_EMAIL, 'team@group.calendar.google.com'),
    accountEmail: WORK_EMAIL,
    summary: 'Team',
    backgroundColor: '#f59e0b',
    foregroundColor: '#ffffff',
    primary: false,
  },
  {
    id: PERSONAL_EMAIL,
    key: makeCalendarKey(PERSONAL_EMAIL, PERSONAL_EMAIL),
    accountEmail: PERSONAL_EMAIL,
    summary: 'Personal',
    backgroundColor: '#a855f7',
    foregroundColor: '#ffffff',
    primary: true,
  },
  {
    id: WORK_EMAIL,
    key: makeCalendarKey(PERSONAL_EMAIL, WORK_EMAIL),
    accountEmail: PERSONAL_EMAIL,
    summary: 'Work (Shared)',
    backgroundColor: '#10b981',
    foregroundColor: '#ffffff',
    primary: false,
  },
];

describe('multi-account calendar helpers', () => {
  it('groups calendars by account and preserves accounts with needs_reauth', () => {
    const accounts: AccountInfo[] = [
      { email: WORK_EMAIL, status: 'connected', addedAt: 1 },
      { email: 'expired@company.com', status: 'needs_reauth', addedAt: 2 },
      { email: PERSONAL_EMAIL, status: 'connected', addedAt: 3 },
    ];

    const groups = groupCalendarsByAccount(CALS, accounts);
    expect(groups.map((g) => g.email)).toEqual([
      WORK_EMAIL,
      'expired@company.com',
      PERSONAL_EMAIL,
    ]);
    expect(groups[0].calendars).toHaveLength(2);
    expect(groups[1].calendars).toHaveLength(0);
    expect(groups[1].status).toBe('needs_reauth');
    expect(groups[2].calendars).toHaveLength(2);
  });

  it('toggles individual calendars without affecting newly added accounts', () => {
    const workTeamKey = CALS[1].key;
    const hidden = toggleCalendarKey([], workTeamKey);
    expect(getVisibleCalendars(CALS, hidden).map((c) => c.key)).toEqual([
      CALS[0].key,
      CALS[2].key,
      CALS[3].key,
    ]);

    // Toggling the same key again re-enables it
    const restored = toggleCalendarKey(hidden, workTeamKey);
    expect(getVisibleCalendars(CALS, restored)).toHaveLength(4);
  });

  it('toggles all calendars for a single account on and off', () => {
    const hiddenAfterOff = setAccountCalendarsVisible([], CALS, WORK_EMAIL, false);
    expect(getVisibleCalendars(CALS, hiddenAfterOff).map((c) => c.accountEmail)).toEqual([
      PERSONAL_EMAIL,
      PERSONAL_EMAIL,
    ]);

    const hiddenAfterOn = setAccountCalendarsVisible(hiddenAfterOff, CALS, WORK_EMAIL, true);
    expect(getVisibleCalendars(CALS, hiddenAfterOn)).toHaveLength(4);
  });

  it('cleans up hidden keys when removing an account', () => {
    const hidden = [CALS[0].key, CALS[1].key, CALS[2].key];
    expect(removeAccountFromHiddenKeys(hidden, WORK_EMAIL)).toEqual([CALS[2].key]);
  });

  it('migrates legacy v0.1 selectedCalendarIds allow-list to hiddenCalendarKeys', () => {
    const singleAccountCals = CALS.filter((c) => c.accountEmail === WORK_EMAIL);
    expect(migrateLegacySelectionToHidden(singleAccountCals, null)).toBeNull();
    expect(migrateLegacySelectionToHidden(singleAccountCals, [WORK_EMAIL])).toEqual([
      CALS[1].key,
    ]);
  });

  it('deduplicates shared calendar events across accounts, preferring the owner account', () => {
    const sharedCopy: CalendarEvent = {
      id: `${WORK_EMAIL}::ev-123`,
      calendarId: WORK_EMAIL,
      calendarKey: CALS[3].key, // shared copy inside personal account
      accountEmail: PERSONAL_EMAIL,
      calendarName: 'Work (Shared)',
      summary: 'Design Review',
      startMs: 1000,
      endMs: 2000,
      allDay: false,
      color: '#10b981',
    };
    const ownerCopy: CalendarEvent = {
      id: `${WORK_EMAIL}::ev-123`,
      calendarId: WORK_EMAIL,
      calendarKey: CALS[0].key, // primary copy inside work account
      accountEmail: WORK_EMAIL,
      calendarName: 'Work',
      summary: 'Design Review',
      startMs: 1000,
      endMs: 2000,
      allDay: false,
      color: '#3b82f6',
    };
    const personalEvent: CalendarEvent = {
      id: `${PERSONAL_EMAIL}::ev-999`,
      calendarId: PERSONAL_EMAIL,
      calendarKey: CALS[2].key,
      accountEmail: PERSONAL_EMAIL,
      calendarName: 'Personal',
      summary: 'Dentist',
      startMs: 500,
      endMs: 900,
      allDay: false,
      color: '#a855f7',
    };

    const deduped = deduplicateEvents([sharedCopy, ownerCopy, personalEvent], CALS);
    expect(deduped).toHaveLength(2);
    expect(deduped[0].summary).toBe('Dentist');
    expect(deduped[1].accountEmail).toBe(WORK_EMAIL);
    expect(deduped[1].color).toBe('#3b82f6');
  });
});
