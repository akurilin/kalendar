import { getDefaultSecondaryTimezone, getLocalTimezone } from './timezones';
import type { UserPreferences } from './types';

export const PREFS_KEY = 'kalendar_prefs_v1';
export const CLIENT_ID_STORAGE_KEY = 'kalendar_oauth_client_id';
export const ACCOUNTS_STORAGE_KEY = 'kalendar_oauth_accounts_v1';

export function getDefaultPreferences(): UserPreferences {
  const primaryTz = getLocalTimezone();
  return {
    durationMinutes: 30,
    primaryTz,
    secondaryTz: getDefaultSecondaryTimezone(primaryTz),
    formatStyle: 'grouped',
    weekDays: 5,
    workStartHour: 9,
    workEndHour: 18,
    panelWidthPx: 720,
    hiddenCalendarKeys: [],
    selectedCalendarIds: null,
    demoMode: false,
  };
}

export async function loadPreferences(): Promise<UserPreferences> {
  const defaults = getDefaultPreferences();
  try {
    const res = await chrome.storage.local.get(PREFS_KEY);
    const saved = res[PREFS_KEY] as Partial<UserPreferences> | undefined;
    if (!saved) return defaults;
    return {
      ...defaults,
      ...saved,
      hiddenCalendarKeys: Array.isArray(saved.hiddenCalendarKeys) ? saved.hiddenCalendarKeys : [],
    };
  } catch {
    return defaults;
  }
}

export async function writePreferences(next: UserPreferences): Promise<void> {
  try {
    await chrome.storage.local.set({ [PREFS_KEY]: next });
  } catch {
    // ignore storage quota errors
  }
}

export async function savePreferences(partial: Partial<UserPreferences>): Promise<UserPreferences> {
  const current = await loadPreferences();
  const next = { ...current, ...partial };
  await writePreferences(next);
  return next;
}
