import {
  deduplicateEvents,
  normalizeAccountEmail,
  removeAccountFromHiddenKeys,
} from '../shared/calendars';
import { loadPreferences, savePreferences } from '../shared/storage';
import type {
  BackgroundRequest,
  BackgroundResponse,
  CalendarEvent,
  CalendarInfo,
  FetchCalendarsResult,
  FetchEventsResult,
} from '../shared/types';
import {
  addAccountInteractive,
  getAccessTokenForAccount,
  getAuthState,
  getStoredAccounts,
  invalidateAccountToken,
  removeAccount,
  setClientId,
  signOutAll,
} from './auth';
import {
  fetchCalendarList,
  fetchEventsAcrossCalendars,
  UnauthorizedError,
} from './calendarApi';

const calendarCacheByAccount = new Map<string, CalendarInfo[]>();

async function toggleOnTab(tabId?: number): Promise<void> {
  let targetTabId = tabId;
  if (typeof targetTabId !== 'number') {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = active?.id;
  }
  if (typeof targetTabId !== 'number') return;

  try {
    await chrome.tabs.sendMessage(targetTabId, { type: 'TOGGLE_PANEL' });
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: targetTabId },
        files: ['content.js'],
      });
      await chrome.tabs.sendMessage(targetTabId, { type: 'OPEN_PANEL' });
    } catch (err) {
      console.warn('Kalendar could not attach to this tab:', err);
    }
  }
}

chrome.action.onClicked.addListener((tab) => {
  void toggleOnTab(tab.id);
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-kalendar') {
    void toggleOnTab();
  }
});

async function withAccountAutoRefresh<T>(
  email: string,
  fn: (token: string) => Promise<T>
): Promise<T> {
  const token = await getAccessTokenForAccount(email);
  try {
    return await fn(token);
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      await invalidateAccountToken(email);
      const freshToken = await getAccessTokenForAccount(email);
      return await fn(freshToken);
    }
    throw err;
  }
}

async function handleFetchCalendars(): Promise<FetchCalendarsResult> {
  const storedAccounts = await getStoredAccounts();
  const calendars: CalendarInfo[] = [];
  const accountErrors: Record<string, string> = {};

  const perAccountResults = await Promise.all(
    storedAccounts.map(async (acc) => {
      try {
        const list = await withAccountAutoRefresh(acc.email, (token) =>
          fetchCalendarList(token, acc.email)
        );
        calendarCacheByAccount.set(normalizeAccountEmail(acc.email), list);
        return { email: acc.email, list, error: null as string | null };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { email: acc.email, list: [] as CalendarInfo[], error: message };
      }
    })
  );

  for (const res of perAccountResults) {
    calendars.push(...res.list);
    if (res.error) {
      accountErrors[res.email] = res.error;
    }
  }

  const auth = await getAuthState();
  return {
    calendars,
    accounts: auth.accounts,
    accountErrors,
  };
}

async function handleFetchEvents(
  timeMinIso: string,
  timeMaxIso: string,
  calendarKeys?: string[]
): Promise<FetchEventsResult> {
  if (calendarKeys && calendarKeys.length === 0) {
    const auth = await getAuthState();
    return { events: [], accounts: auth.accounts, accountErrors: {} };
  }

  const storedAccounts = await getStoredAccounts();
  const keySet = calendarKeys ? new Set(calendarKeys) : null;
  const accountErrors: Record<string, string> = {};
  const allEvents: CalendarEvent[] = [];
  const allCalendarsUsed: CalendarInfo[] = [];

  const targetAccounts = keySet
    ? storedAccounts.filter((acc) => {
        const prefix = `${normalizeAccountEmail(acc.email)}::`;
        for (const key of keySet) {
          if (key.startsWith(prefix)) return true;
        }
        return false;
      })
    : storedAccounts;

  const perAccountResults = await Promise.all(
    targetAccounts.map(async (acc) => {
      const normEmail = normalizeAccountEmail(acc.email);
      try {
        const result = await withAccountAutoRefresh(acc.email, async (token) => {
          let cals = calendarCacheByAccount.get(normEmail);
          if (!cals) {
            cals = await fetchCalendarList(token, acc.email);
            calendarCacheByAccount.set(normEmail, cals);
          }
          const targetCals = keySet ? cals.filter((c) => keySet.has(c.key)) : cals;
          if (targetCals.length === 0) {
            return { events: [] as CalendarEvent[], cals: targetCals };
          }
          const events = await fetchEventsAcrossCalendars(
            token,
            targetCals,
            timeMinIso,
            timeMaxIso
          );
          return { events, cals: targetCals };
        });
        return { email: acc.email, ...result, error: null as string | null };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          email: acc.email,
          events: [] as CalendarEvent[],
          cals: [] as CalendarInfo[],
          error: message,
        };
      }
    })
  );

  for (const res of perAccountResults) {
    allEvents.push(...res.events);
    allCalendarsUsed.push(...res.cals);
    if (res.error) {
      accountErrors[res.email] = res.error;
    }
  }

  const deduped = deduplicateEvents(allEvents, allCalendarsUsed);
  const auth = await getAuthState();
  return {
    events: deduped,
    accounts: auth.accounts,
    accountErrors,
  };
}

async function handleRequest(msg: BackgroundRequest): Promise<BackgroundResponse> {
  try {
    switch (msg.type) {
      case 'GET_AUTH_STATE':
        return { ok: true, data: await getAuthState() };

      case 'SET_CLIENT_ID': {
        const changed = await setClientId(msg.clientId);
        if (changed) {
          calendarCacheByAccount.clear();
        }
        return { ok: true, data: await getAuthState() };
      }

      case 'ADD_ACCOUNT': {
        const result = await addAccountInteractive(msg.loginHint);
        calendarCacheByAccount.delete(normalizeAccountEmail(result.addedEmail));
        return { ok: true, data: result };
      }

      case 'REMOVE_ACCOUNT': {
        const normEmail = normalizeAccountEmail(msg.email);
        await removeAccount(normEmail);
        calendarCacheByAccount.delete(normEmail);
        const prefs = await loadPreferences();
        const cleanedHidden = removeAccountFromHiddenKeys(prefs.hiddenCalendarKeys, normEmail);
        if (cleanedHidden.length !== prefs.hiddenCalendarKeys.length) {
          await savePreferences({ hiddenCalendarKeys: cleanedHidden });
        }
        return { ok: true, data: await getAuthState() };
      }

      case 'SIGN_OUT':
        await signOutAll();
        calendarCacheByAccount.clear();
        return { ok: true, data: await getAuthState() };

      case 'FETCH_CALENDARS':
        return { ok: true, data: await handleFetchCalendars() };

      case 'FETCH_EVENTS':
        return {
          ok: true,
          data: await handleFetchEvents(msg.timeMinIso, msg.timeMaxIso, msg.calendarKeys),
        };

      case 'OPEN_OPTIONS':
        await chrome.runtime.openOptionsPage();
        return { ok: true, data: true };

      default:
        return { ok: false, error: 'Unknown request type' };
    }
  } catch (err) {
    const errorObj = err as Error & { code?: 'NO_CLIENT_ID' | 'AUTH_REQUIRED' | 'API_ERROR' };
    return {
      ok: false,
      error: errorObj?.message || String(err),
      code: errorObj?.code ?? 'API_ERROR',
    };
  }
}

chrome.runtime.onMessage.addListener((message: BackgroundRequest, _sender, sendResponse) => {
  void handleRequest(message).then(sendResponse);
  return true;
});
