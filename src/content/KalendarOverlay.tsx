import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AddAccountResult,
  AuthState,
  BackgroundRequest,
  BackgroundResponse,
  CalendarEvent,
  CalendarInfo,
  DurationMinutes,
  FetchCalendarsResult,
  FetchEventsResult,
  FormatStyle,
  SelectedSlot,
  UserPreferences,
} from '../shared/types';
import {
  ACCOUNTS_STORAGE_KEY,
  CLIENT_ID_STORAGE_KEY,
  getDefaultPreferences,
  loadPreferences,
  PREFS_KEY,
  writePreferences,
} from '../shared/storage';
import {
  getVisibleCalendars,
  groupCalendarsByAccount,
  migrateLegacySelectionToHidden,
  setAccountCalendarsVisible,
  toggleCalendarKey,
} from '../shared/calendars';
import {
  addDays,
  buildWeekColumns,
  formatWeekRangeLabel,
  getMondayStart,
  getNextWeekMonday,
} from '../shared/week';
import { formatSlots, mergeContiguousSlots } from '../shared/formatter';
import { getTimezoneOptions } from '../shared/timezones';
import { buildDemoEvents, DEMO_CALENDARS } from '../shared/demoData';
import { copyToClipboard, insertTextIntoGmail, isGmailPage } from './gmailBridge';
import { WeekGrid } from './WeekGrid';

async function sendBg<T>(req: BackgroundRequest): Promise<BackgroundResponse<T>> {
  return (await chrome.runtime.sendMessage(req)) as BackgroundResponse<T>;
}

function clampPanelWidth(width: number): number {
  const maxWidth = Math.max(560, Math.round(window.innerWidth * 0.84));
  return Math.max(480, Math.min(maxWidth, Math.round(width)));
}

const DURATIONS: DurationMinutes[] = [15, 30, 45, 60];

interface KalendarOverlayProps {
  onRegisterExternalControls: (controls: { toggle: () => void; open: () => void }) => void;
}

export const KalendarOverlay: React.FC<KalendarOverlayProps> = ({
  onRegisterExternalControls,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [prefs, setPrefs] = useState<UserPreferences>(getDefaultPreferences);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // Default to Next Week
  const [weekMonday, setWeekMonday] = useState<Date>(() => getNextWeekMonday());
  const [selectedSlots, setSelectedSlots] = useState<SelectedSlot[]>([]);
  const [customDraft, setCustomDraft] = useState<string | null>(null);

  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [calendars, setCalendars] = useState<CalendarInfo[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loadingCalendars, setLoadingCalendars] = useState(false);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [calMenuOpen, setCalMenuOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const calReqIdRef = useRef(0);
  const evReqIdRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const popoverWrapRef = useRef<HTMLDivElement | null>(null);
  const gmail = isGmailPage();

  const loading = loadingCalendars || loadingEvents;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    onRegisterExternalControls({
      toggle: () => setIsOpen((v) => !v),
      open: () => setIsOpen(true),
    });
  }, [onRegisterExternalControls]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (calMenuOpen) {
          setCalMenuOpen(false);
        } else {
          setIsOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, calMenuOpen]);

  // Close calendar popover on click outside (Shadow DOM safe via composedPath)
  useEffect(() => {
    if (!calMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const wrap = popoverWrapRef.current;
      if (!wrap) return;
      const path = e.composedPath();
      if (!path.includes(wrap)) {
        setCalMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown, true);
    return () => window.removeEventListener('mousedown', onMouseDown, true);
  }, [calMenuOpen]);

  useEffect(() => {
    void loadPreferences().then((loaded) => {
      prefsRef.current = loaded;
      setPrefs(loaded);
    });
  }, []);

  const updatePrefs = useCallback((partial: Partial<UserPreferences>) => {
    const next = { ...prefsRef.current, ...partial };
    prefsRef.current = next;
    setPrefs(next);
    void writePreferences(next);
  }, []);

  const columns = useMemo(
    () => buildWeekColumns(weekMonday, prefs.weekDays),
    [weekMonday, prefs.weekDays]
  );

  const weekLabel = useMemo(() => formatWeekRangeLabel(columns), [columns]);

  const activeCalendarsList = prefs.demoMode ? DEMO_CALENDARS : calendars;

  const visibleCalendars = useMemo(
    () => getVisibleCalendars(activeCalendarsList, prefs.hiddenCalendarKeys),
    [activeCalendarsList, prefs.hiddenCalendarKeys]
  );

  const visibleCalendarKeySet = useMemo(
    () => new Set(visibleCalendars.map((c) => c.key)),
    [visibleCalendars]
  );

  const visibleKeysSig = useMemo(
    () => visibleCalendars.map((c) => c.key).join('\n'),
    [visibleCalendars]
  );

  const accountGroups = useMemo(
    () =>
      groupCalendarsByAccount(
        activeCalendarsList,
        prefs.demoMode ? [] : (authState?.accounts ?? [])
      ),
    [activeCalendarsList, prefs.demoMode, authState?.accounts]
  );

  // Effect 1: Load auth state + calendar list for all connected accounts
  useEffect(() => {
    if (!isOpen) return;
    const reqId = ++calReqIdRef.current;

    const loadAuthAndCalendars = async () => {
      setErrorMsg(null);
      const authResp = await sendBg<AuthState>({ type: 'GET_AUTH_STATE' });
      if (reqId !== calReqIdRef.current) return;
      if (authResp.ok) {
        setAuthState(authResp.data);
      }

      if (prefs.demoMode) {
        setLoadingCalendars(false);
        return;
      }

      if (!authResp.ok || !authResp.data.hasClientId || authResp.data.accounts.length === 0) {
        setCalendars([]);
        setEvents([]);
        setLoadingCalendars(false);
        return;
      }

      setLoadingCalendars(true);
      try {
        const calResp = await sendBg<FetchCalendarsResult>({ type: 'FETCH_CALENDARS' });
        if (reqId !== calReqIdRef.current) return;
        if (!calResp.ok) {
          setCalendars([]);
          setEvents([]);
          setErrorMsg(calResp.error);
          return;
        }

        const { calendars: cals, accounts, accountErrors } = calResp.data;
        setCalendars(cals);
        setAuthState((prev) =>
          prev
            ? {
                ...prev,
                accounts,
                isAuthenticated: accounts.some((a) => a.status === 'connected'),
              }
            : prev
        );

        // One-time migration from v0.1 selectedCalendarIds allow-list
        if (Array.isArray(prefsRef.current.selectedCalendarIds) && cals.length > 0) {
          const migratedHidden = migrateLegacySelectionToHidden(
            cals,
            prefsRef.current.selectedCalendarIds
          );
          if (migratedHidden !== null) {
            updatePrefs({ hiddenCalendarKeys: migratedHidden, selectedCalendarIds: null });
          }
        }

        // Surface non-reauth API errors (reauth accounts get dedicated Reconnect UI)
        const reauthEmails = new Set(
          accounts.filter((a) => a.status === 'needs_reauth').map((a) => a.email)
        );
        const otherErrors = Object.entries(accountErrors)
          .filter(([email]) => !reauthEmails.has(email))
          .map(([email, msg]) => `${email}: ${msg}`);
        if (otherErrors.length > 0) {
          setErrorMsg(otherErrors.join(' · '));
        }
      } finally {
        if (reqId === calReqIdRef.current) setLoadingCalendars(false);
      }
    };

    void loadAuthAndCalendars();
  }, [isOpen, prefs.demoMode, refreshTick, updatePrefs]);

  // Effect 2: Load events for currently visible calendars in the displayed week
  useEffect(() => {
    if (!isOpen) return;
    const reqId = ++evReqIdRef.current;
    const keysToFetch = visibleKeysSig ? visibleKeysSig.split('\n') : [];

    if (prefs.demoMode) {
      const allDemo = buildDemoEvents(columns);
      const allowed = new Set(keysToFetch);
      setEvents(allDemo.filter((e) => allowed.has(e.calendarKey)));
      setLoadingEvents(false);
      return;
    }

    if (keysToFetch.length === 0) {
      setEvents([]);
      setLoadingEvents(false);
      return;
    }

    const loadEvents = async () => {
      setLoadingEvents(true);
      try {
        const evResp = await sendBg<FetchEventsResult>({
          type: 'FETCH_EVENTS',
          timeMinIso: new Date(columns[0].dayStartMs).toISOString(),
          timeMaxIso: new Date(columns[columns.length - 1].dayEndMs).toISOString(),
          calendarKeys: keysToFetch,
        });
        if (reqId !== evReqIdRef.current) return;

        if (!evResp.ok) {
          setEvents([]);
          setErrorMsg(evResp.error);
          return;
        }

        setEvents(evResp.data.events);
        setAuthState((prev) =>
          prev
            ? {
                ...prev,
                accounts: evResp.data.accounts,
                isAuthenticated: evResp.data.accounts.some((a) => a.status === 'connected'),
              }
            : prev
        );

        const reauthEmails = new Set(
          evResp.data.accounts.filter((a) => a.status === 'needs_reauth').map((a) => a.email)
        );
        const otherErrors = Object.entries(evResp.data.accountErrors)
          .filter(([email]) => !reauthEmails.has(email))
          .map(([email, msg]) => `${email}: ${msg}`);
        if (otherErrors.length > 0) {
          setErrorMsg(otherErrors.join(' · '));
        }
      } finally {
        if (reqId === evReqIdRef.current) setLoadingEvents(false);
      }
    };

    void loadEvents();
  }, [isOpen, columns, prefs.demoMode, visibleKeysSig, refreshTick]);

  // Sync changes made in the Options tab (Client ID, Accounts, Calendar Toggles, Working Hours)
  useEffect(() => {
    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[PREFS_KEY]?.newValue) {
        const raw = changes[PREFS_KEY].newValue as Partial<UserPreferences>;
        const next: UserPreferences = {
          ...prefsRef.current,
          ...raw,
          hiddenCalendarKeys: Array.isArray(raw.hiddenCalendarKeys)
            ? raw.hiddenCalendarKeys
            : prefsRef.current.hiddenCalendarKeys,
        };
        prefsRef.current = next;
        setPrefs(next);
      }
      if (changes[CLIENT_ID_STORAGE_KEY] || changes[ACCOUNTS_STORAGE_KEY]) {
        setRefreshTick((t) => t + 1);
      }
    };
    chrome.storage.onChanged.addListener(onStorageChange);
    return () => chrome.storage.onChanged.removeListener(onStorageChange);
  }, []);

  const handleAddAccount = async (loginHint?: string) => {
    setErrorMsg(null);
    setLoadingCalendars(true);
    try {
      const resp = await sendBg<AddAccountResult>({ type: 'ADD_ACCOUNT', loginHint });
      if (!resp.ok) {
        setErrorMsg(resp.error);
        return;
      }
      setAuthState(resp.data.auth);
      if (prefsRef.current.demoMode) {
        updatePrefs({ demoMode: false });
      }
      setRefreshTick((t) => t + 1);
      showToast(`Connected ${resp.data.addedEmail}`);
    } finally {
      setLoadingCalendars(false);
    }
  };

  const handleAddSlot = useCallback((slot: SelectedSlot) => {
    setCustomDraft(null);
    setSelectedSlots((prev) => mergeContiguousSlots([...prev, slot]));
  }, []);

  const handleRemoveSlot = useCallback((slot: SelectedSlot) => {
    setCustomDraft(null);
    setSelectedSlots((prev) =>
      prev.filter((s) => !(s.startMs === slot.startMs && s.endMs === slot.endMs))
    );
  }, []);

  const formattedOutput = useMemo(
    () =>
      formatSlots(selectedSlots, {
        primaryTz: prefs.primaryTz,
        secondaryTz: prefs.secondaryTz,
        style: prefs.formatStyle,
      }),
    [selectedSlots, prefs.primaryTz, prefs.secondaryTz, prefs.formatStyle]
  );

  const outputText = customDraft !== null ? customDraft : formattedOutput;

  const handleInsertOrCopy = async () => {
    if (!outputText.trim()) return;
    if (gmail) {
      const ok = insertTextIntoGmail(outputText);
      if (ok) {
        showToast('Inserted into Gmail ✓');
        return;
      }
    }
    const copied = await copyToClipboard(outputText);
    if (copied) {
      showToast(gmail ? 'Copied (open a draft to insert directly)' : 'Copied to clipboard ✓');
    } else {
      showToast('Copy failed');
    }
  };

  const handleCopyOnly = async () => {
    if (!outputText.trim()) return;
    const copied = await copyToClipboard(outputText);
    showToast(copied ? 'Copied to clipboard ✓' : 'Copy failed');
  };

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
    const startX = e.clientX;
    const startWidth = prefsRef.current.panelWidthPx;

    const onMove = (moveEvent: MouseEvent) => {
      const clamped = clampPanelWidth(startWidth + (startX - moveEvent.clientX));
      setPrefs((p) => ({ ...p, panelWidthPx: clamped }));
    };

    const onUp = (upEvent: MouseEvent) => {
      setIsResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      const clamped = clampPanelWidth(startWidth + (startX - upEvent.clientX));
      updatePrefs({ panelWidthPx: clamped });
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const tzOptions = useMemo(() => getTimezoneOptions(prefs.primaryTz), [prefs.primaryTz]);

  const handleToggleCalendar = (calKey: string) => {
    updatePrefs({
      hiddenCalendarKeys: toggleCalendarKey(prefsRef.current.hiddenCalendarKeys, calKey),
    });
  };

  const handleToggleAccount = (accountEmail: string, makeVisible: boolean) => {
    updatePrefs({
      hiddenCalendarKeys: setAccountCalendarsVisible(
        prefsRef.current.hiddenCalendarKeys,
        activeCalendarsList,
        accountEmail,
        makeVisible
      ),
    });
  };

  if (!isOpen) {
    if (!gmail) return null;
    return (
      <button
        className="kal-launcher"
        onClick={() => setIsOpen(true)}
        title="Open Kalendar week picker (Cmd+Shift+K)"
      >
        <span className="kal-launcher-dot" />
        <span className="kal-launcher-label">Kalendar</span>
      </button>
    );
  }

  const needsSetup = !prefs.demoMode && authState && !authState.hasClientId;
  const needsFirstSignIn =
    !prefs.demoMode && authState && authState.hasClientId && authState.accounts.length === 0;
  const reauthAccounts =
    !prefs.demoMode && authState
      ? authState.accounts.filter((a) => a.status === 'needs_reauth')
      : [];

  const totalCalCount = activeCalendarsList.length;
  const visibleCalCount = visibleCalendars.length;
  const calButtonLabel =
    totalCalCount > 0 && visibleCalCount !== totalCalCount
      ? `Calendars (${visibleCalCount}/${totalCalCount}) ▾`
      : `Calendars (${visibleCalCount}) ▾`;

  return (
    <div
      className="kal-panel"
      style={{ width: Math.min(prefs.panelWidthPx, window.innerWidth - 24) }}
    >
      <div
        className={`kal-resize-handle ${isResizing ? 'dragging' : ''}`}
        onMouseDown={handleResizeStart}
        title="Drag to resize panel"
      />

      {/* Top Header */}
      <div className="kal-header">
        <div className="kal-header-left">
          <div className="kal-brand">
            <span className="kal-brand-badge">K</span>
            <span>Kalendar</span>
          </div>
          <button
            className="kal-btn kal-btn-icon"
            onClick={() => setWeekMonday((m) => addDays(m, -7))}
            title="Previous week"
          >
            ‹
          </button>
          <span className="kal-week-label">{weekLabel}</span>
          <button
            className="kal-btn kal-btn-icon"
            onClick={() => setWeekMonday((m) => addDays(m, 7))}
            title="Next week"
          >
            ›
          </button>
          <button
            className="kal-btn"
            onClick={() => setWeekMonday(getMondayStart())}
            title="Jump to this week"
          >
            This wk
          </button>
          <button
            className="kal-btn"
            onClick={() => setWeekMonday(getNextWeekMonday())}
            title="Jump to next week"
          >
            Next wk
          </button>
        </div>

        <div className="kal-header-right">
          <div className="kal-segmented" title="Week columns">
            <button
              className={`kal-seg-btn ${prefs.weekDays === 5 ? 'active' : ''}`}
              onClick={() => updatePrefs({ weekDays: 5 })}
            >
              5d
            </button>
            <button
              className={`kal-seg-btn ${prefs.weekDays === 7 ? 'active' : ''}`}
              onClick={() => updatePrefs({ weekDays: 7 })}
            >
              7d
            </button>
          </div>
          <button
            className="kal-btn kal-btn-icon kal-btn-subtle"
            onClick={() => setIsOpen(false)}
            title="Close (Esc or Cmd+Shift+K)"
          >
            ✕
          </button>
        </div>
      </div>

      {/* Sub-bar */}
      <div className="kal-subbar">
        <div className="kal-subbar-group">
          <span className="kal-meta-label">Slot</span>
          <div className="kal-segmented">
            {DURATIONS.map((d) => (
              <button
                key={d}
                className={`kal-seg-btn ${prefs.durationMinutes === d ? 'active' : ''}`}
                onClick={() => updatePrefs({ durationMinutes: d })}
              >
                {d}m
              </button>
            ))}
          </div>
          {prefs.demoMode && <span className="kal-badge-demo">Demo Calendar</span>}
        </div>

        <div className="kal-subbar-group">
          <button
            className="kal-btn kal-btn-icon"
            onClick={() => setRefreshTick((t) => t + 1)}
            title="Refresh events"
          >
            ↻
          </button>

          <div className="kal-popover-wrap" ref={popoverWrapRef}>
            <button
              className="kal-btn"
              onClick={() => setCalMenuOpen((o) => !o)}
              title="Toggle calendars & manage Google accounts"
            >
              {calButtonLabel}
            </button>

            {calMenuOpen && (
              <div className="kal-popover">
                <div className="kal-popover-header">
                  <span className="kal-popover-title">Accounts &amp; Calendars</span>
                  {totalCalCount > 0 && (
                    <span className="kal-hint">
                      {visibleCalCount}/{totalCalCount} on
                    </span>
                  )}
                </div>

                <div className="kal-popover-scroll">
                  {accountGroups.length === 0 ? (
                    <div className="kal-hint" style={{ padding: '4px 6px' }}>
                      Connect a Google account or enable Demo Mode to see calendars.
                    </div>
                  ) : (
                    accountGroups.map((group) => {
                      const groupVisCount = group.calendars.filter((c) =>
                        visibleCalendarKeySet.has(c.key)
                      ).length;
                      const allOn =
                        group.calendars.length > 0 && groupVisCount === group.calendars.length;

                      return (
                        <div key={group.email} className="kal-acc-group">
                          <div className="kal-acc-header">
                            <span className="kal-acc-email" title={group.email}>
                              {group.email}
                            </span>
                            {group.status === 'needs_reauth' ? (
                              <button
                                className="kal-link-btn warn"
                                onClick={() => void handleAddAccount(group.email)}
                              >
                                Reconnect
                              </button>
                            ) : (
                              group.calendars.length > 0 && (
                                <button
                                  className="kal-link-btn"
                                  onClick={() => handleToggleAccount(group.email, !allOn)}
                                >
                                  {allOn ? 'Hide all' : 'Show all'}
                                </button>
                              )
                            )}
                          </div>

                          {group.status === 'needs_reauth' && group.calendars.length === 0 ? (
                            <div className="kal-acc-empty">
                              Session expired. Click Reconnect to restore calendars.
                            </div>
                          ) : (
                            group.calendars.map((cal) => {
                              const checked = visibleCalendarKeySet.has(cal.key);
                              return (
                                <label key={cal.key} className="kal-cal-item">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => handleToggleCalendar(cal.key)}
                                  />
                                  <span
                                    className="kal-cal-dot"
                                    style={{ backgroundColor: cal.backgroundColor }}
                                  />
                                  <span className="kal-cal-name" title={cal.summary}>
                                    {cal.summary}
                                  </span>
                                </label>
                              );
                            })
                          )}
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="kal-popover-divider" />
                <label className="kal-cal-item">
                  <input
                    type="checkbox"
                    checked={prefs.demoMode}
                    onChange={(e) => updatePrefs({ demoMode: e.target.checked })}
                  />
                  <span className="kal-cal-name">Preview with Demo Calendar</span>
                </label>

                <div className="kal-popover-divider" />
                <div className="kal-popover-footer">
                  {authState?.hasClientId ? (
                    <button
                      className="kal-btn kal-btn-accent"
                      onClick={() => void handleAddAccount()}
                    >
                      + Add account
                    </button>
                  ) : (
                    <button
                      className="kal-btn"
                      onClick={() => {
                        setCalMenuOpen(false);
                        void sendBg({ type: 'OPEN_OPTIONS' });
                      }}
                    >
                      OAuth Setup
                    </button>
                  )}
                  <button
                    className="kal-btn"
                    onClick={() => {
                      setCalMenuOpen(false);
                      void sendBg({ type: 'OPEN_OPTIONS' });
                    }}
                  >
                    Manage
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            className="kal-btn kal-btn-icon"
            onClick={() => void sendBg({ type: 'OPEN_OPTIONS' })}
            title="Accounts, calendars & extension settings"
          >
            ⚙
          </button>
        </div>
      </div>

      {loading && <div className="kal-loading-bar" />}

      {errorMsg && (
        <div className="kal-banner error">
          <span>{errorMsg}</span>
          <div className="kal-banner-actions">
            <button className="kal-btn" onClick={() => setErrorMsg(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {needsSetup && (
        <div className="kal-banner">
          <span>
            <strong>Connect Google Calendar</strong> (one-time OAuth Client ID setup) or try Demo
            Mode right now.
          </span>
          <div className="kal-banner-actions">
            <button className="kal-btn" onClick={() => updatePrefs({ demoMode: true })}>
              Try Demo
            </button>
            <button
              className="kal-btn kal-btn-primary"
              onClick={() => void sendBg({ type: 'OPEN_OPTIONS' })}
            >
              Open Setup
            </button>
          </div>
        </div>
      )}

      {needsFirstSignIn && (
        <div className="kal-banner">
          <span>Sign in to view your real Google Calendars (read-only).</span>
          <div className="kal-banner-actions">
            <button className="kal-btn" onClick={() => updatePrefs({ demoMode: true })}>
              Demo
            </button>
            <button className="kal-btn kal-btn-primary" onClick={() => void handleAddAccount()}>
              Sign in with Google
            </button>
          </div>
        </div>
      )}

      {reauthAccounts.length > 0 && (
        <div className="kal-banner warn">
          <span>
            Session expired for{' '}
            <strong>{reauthAccounts.map((a) => a.email).join(', ')}</strong>.
          </span>
          <div className="kal-banner-actions">
            {reauthAccounts.map((acc) => (
              <button
                key={acc.email}
                className="kal-btn kal-btn-primary"
                onClick={() => void handleAddAccount(acc.email)}
              >
                Reconnect{reauthAccounts.length > 1 ? ` ${acc.email.split('@')[0]}` : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      <WeekGrid
        columns={columns}
        events={events}
        selectedSlots={selectedSlots}
        durationMinutes={prefs.durationMinutes}
        workStartHour={prefs.workStartHour}
        workEndHour={prefs.workEndHour}
        onAddSlot={handleAddSlot}
        onRemoveSlot={handleRemoveSlot}
      />

      <div className="kal-footer">
        <div className="kal-tz-row">
          <div className="kal-tz-selectors">
            <span className="kal-meta-label">Output TZ</span>
            <select
              className="kal-select"
              value={prefs.primaryTz}
              onChange={(e) => {
                setCustomDraft(null);
                updatePrefs({ primaryTz: e.target.value });
              }}
              title="Primary output timezone"
            >
              {tzOptions.map((tz) => (
                <option key={tz.iana} value={tz.iana}>
                  {tz.label}
                </option>
              ))}
            </select>
            <span className="kal-hint">+</span>
            <select
              className="kal-select"
              value={prefs.secondaryTz ?? ''}
              onChange={(e) => {
                setCustomDraft(null);
                updatePrefs({ secondaryTz: e.target.value || null });
              }}
              title="Optional second output timezone"
            >
              <option value="">No 2nd timezone</option>
              {tzOptions.map((tz) => (
                <option key={tz.iana} value={tz.iana}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>

          <div className="kal-segmented" title="Formatting style">
            {(['grouped', 'bullets'] as FormatStyle[]).map((style) => (
              <button
                key={style}
                className={`kal-seg-btn ${prefs.formatStyle === style ? 'active' : ''}`}
                onClick={() => {
                  setCustomDraft(null);
                  updatePrefs({ formatStyle: style });
                }}
              >
                {style === 'grouped' ? 'Grouped' : 'By day'}
              </button>
            ))}
          </div>
        </div>

        <textarea
          className="kal-preview"
          value={outputText}
          onChange={(e) => setCustomDraft(e.target.value)}
          placeholder="Click any time slots on the calendar above to build your availability list…"
        />

        <div className="kal-actions-row">
          <div className="kal-actions-left">
            {toast ? (
              <span className="kal-toast">{toast}</span>
            ) : (
              <span className="kal-hint">
                {selectedSlots.length === 0
                  ? 'Click or drag on grid to pick ranges · adjacent slots auto-merge'
                  : `${selectedSlots.length} range${selectedSlots.length === 1 ? '' : 's'} selected`}
              </span>
            )}
          </div>

          <div className="kal-actions-right">
            <button
              className="kal-btn"
              disabled={selectedSlots.length === 0 && !customDraft}
              onClick={() => {
                setSelectedSlots([]);
                setCustomDraft(null);
              }}
            >
              Clear
            </button>
            {gmail && (
              <button
                className="kal-btn"
                disabled={!outputText.trim()}
                onClick={() => void handleCopyOnly()}
              >
                Copy
              </button>
            )}
            <button
              className="kal-btn kal-btn-primary"
              disabled={!outputText.trim()}
              onClick={() => void handleInsertOrCopy()}
            >
              {gmail ? 'Insert into Gmail' : 'Copy Slots'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
