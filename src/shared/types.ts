export interface AccountInfo {
  email: string;
  status: 'connected' | 'needs_reauth';
  addedAt: number;
}

export interface CalendarInfo {
  id: string;
  key: string; // `${accountEmail}::${id}`
  accountEmail: string;
  summary: string;
  backgroundColor: string;
  foregroundColor: string;
  primary: boolean;
  accessRole?: string;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  calendarKey: string;
  accountEmail: string;
  calendarName: string;
  summary: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  color: string;
  status?: string;
}

export interface SelectedSlot {
  startMs: number;
  endMs: number;
}

export type DurationMinutes = 15 | 30 | 45 | 60;
export type FormatStyle = 'bullets' | 'grouped';

export interface UserPreferences {
  durationMinutes: DurationMinutes;
  primaryTz: string;
  secondaryTz: string | null;
  formatStyle: FormatStyle;
  weekDays: 5 | 7;
  workStartHour: number;
  workEndHour: number;
  panelWidthPx: number;
  /** Calendar keys (`${accountEmail}::${id}`) toggled OFF by the user. */
  hiddenCalendarKeys: string[];
  /** Legacy allow-list from single-account v0.1; migrated on load if present. */
  selectedCalendarIds?: string[] | null;
  demoMode: boolean;
}

export interface AuthState {
  hasClientId: boolean;
  isAuthenticated: boolean;
  accounts: AccountInfo[];
  clientId: string;
  redirectUri: string;
  extensionId: string;
}

export interface AddAccountResult {
  auth: AuthState;
  addedEmail: string;
}

export interface FetchCalendarsResult {
  calendars: CalendarInfo[];
  accounts: AccountInfo[];
  accountErrors: Record<string, string>;
}

export interface FetchEventsResult {
  events: CalendarEvent[];
  accounts: AccountInfo[];
  accountErrors: Record<string, string>;
}

export type BackgroundRequest =
  | { type: 'GET_AUTH_STATE' }
  | { type: 'SET_CLIENT_ID'; clientId: string }
  | { type: 'ADD_ACCOUNT'; loginHint?: string }
  | { type: 'REMOVE_ACCOUNT'; email: string }
  | { type: 'SIGN_OUT' }
  | { type: 'FETCH_CALENDARS' }
  | {
      type: 'FETCH_EVENTS';
      timeMinIso: string;
      timeMaxIso: string;
      calendarKeys?: string[];
    }
  | { type: 'OPEN_OPTIONS' };

export type BackgroundResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: 'NO_CLIENT_ID' | 'AUTH_REQUIRED' | 'API_ERROR' };

export interface ContentMessage {
  type: 'TOGGLE_PANEL' | 'OPEN_PANEL';
}
