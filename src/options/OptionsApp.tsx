import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AddAccountResult,
  AuthState,
  BackgroundRequest,
  BackgroundResponse,
  CalendarInfo,
  FetchCalendarsResult,
  UserPreferences,
} from '../shared/types';
import {
  ACCOUNTS_STORAGE_KEY,
  getDefaultPreferences,
  loadPreferences,
  PREFS_KEY,
  savePreferences,
} from '../shared/storage';
import {
  getVisibleCalendars,
  groupCalendarsByAccount,
  migrateLegacySelectionToHidden,
  setAccountCalendarsVisible,
  toggleCalendarKey,
} from '../shared/calendars';

async function sendBg<T>(req: BackgroundRequest): Promise<BackgroundResponse<T>> {
  return (await chrome.runtime.sendMessage(req)) as BackgroundResponse<T>;
}

const HOURS = Array.from({ length: 17 }, (_, i) => i + 6); // 6am .. 10pm

function formatHour(h: number): string {
  if (h === 12) return '12:00 PM';
  if (h < 12) return `${h}:00 AM`;
  return `${h - 12}:00 PM`;
}

export const OptionsApp: React.FC = () => {
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [clientIdInput, setClientIdInput] = useState('');
  const [prefs, setPrefs] = useState<UserPreferences>(getDefaultPreferences);
  const [calendars, setCalendars] = useState<CalendarInfo[]>([]);
  const [accountErrors, setAccountErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const loadAll = useCallback(async () => {
    const [st, loadedPrefs] = await Promise.all([
      sendBg<AuthState>({ type: 'GET_AUTH_STATE' }),
      loadPreferences(),
    ]);
    let activePrefs = loadedPrefs;
    if (st.ok) {
      setAuth(st.data);
      setClientIdInput((prev) => prev || st.data.clientId);
      if (st.data.accounts.length > 0) {
        const calResp = await sendBg<FetchCalendarsResult>({ type: 'FETCH_CALENDARS' });
        if (calResp.ok) {
          setCalendars(calResp.data.calendars);
          setAccountErrors(calResp.data.accountErrors);
          setAuth((prev) =>
            prev
              ? {
                  ...prev,
                  accounts: calResp.data.accounts,
                  isAuthenticated: calResp.data.accounts.some((a) => a.status === 'connected'),
                }
              : prev
          );
          if (Array.isArray(loadedPrefs.selectedCalendarIds) && calResp.data.calendars.length > 0) {
            const migratedHidden = migrateLegacySelectionToHidden(
              calResp.data.calendars,
              loadedPrefs.selectedCalendarIds
            );
            if (migratedHidden !== null) {
              activePrefs = await savePreferences({
                hiddenCalendarKeys: migratedHidden,
                selectedCalendarIds: null,
              });
            }
          }
        }
      } else {
        setCalendars([]);
        setAccountErrors({});
      }
    }
    setPrefs(activePrefs);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Keep Options in sync if user toggles calendars or adds an account from the Gmail overlay
  useEffect(() => {
    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[PREFS_KEY]?.newValue) {
        const raw = changes[PREFS_KEY].newValue as Partial<UserPreferences>;
        setPrefs((prev) => ({
          ...prev,
          ...raw,
          hiddenCalendarKeys: Array.isArray(raw.hiddenCalendarKeys)
            ? raw.hiddenCalendarKeys
            : prev.hiddenCalendarKeys,
        }));
      }
      if (changes[ACCOUNTS_STORAGE_KEY]) {
        void loadAll();
      }
    };
    chrome.storage.onChanged.addListener(onStorageChange);
    return () => chrome.storage.onChanged.removeListener(onStorageChange);
  }, [loadAll]);

  const handleSaveClientId = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await sendBg<AuthState>({ type: 'SET_CLIENT_ID', clientId: clientIdInput });
      if (!resp.ok) {
        setStatusMsg({ kind: 'err', text: resp.error });
        return;
      }
      setAuth(resp.data);
      setClientIdInput(resp.data.clientId);
      if (resp.data.accounts.length === 0) {
        setCalendars([]);
        setAccountErrors({});
      }
      setStatusMsg({
        kind: 'ok',
        text: 'Client ID saved. Click "+ Add Google Account" below to connect your calendars.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddAccount = async (loginHint?: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      if (clientIdInput.trim() && clientIdInput.trim() !== auth?.clientId) {
        await sendBg({ type: 'SET_CLIENT_ID', clientId: clientIdInput });
      }
      const resp = await sendBg<AddAccountResult>({ type: 'ADD_ACCOUNT', loginHint });
      if (!resp.ok) {
        setStatusMsg({ kind: 'err', text: resp.error });
        return;
      }
      setAuth(resp.data.auth);
      await savePreferences({ demoMode: false });

      const calResp = await sendBg<FetchCalendarsResult>({ type: 'FETCH_CALENDARS' });
      if (calResp.ok) {
        setCalendars(calResp.data.calendars);
        setAccountErrors(calResp.data.accountErrors);
        setAuth((prev) =>
          prev
            ? {
                ...prev,
                accounts: calResp.data.accounts,
                isAuthenticated: calResp.data.accounts.some((a) => a.status === 'connected'),
              }
            : prev
        );
        const accCalCount = calResp.data.calendars.filter(
          (c) => c.accountEmail === resp.data.addedEmail
        ).length;
        setStatusMsg({
          kind: 'ok',
          text: `Connected ${resp.data.addedEmail} (${accCalCount} calendar${accCalCount === 1 ? '' : 's'}). Open Gmail and press Cmd+Shift+K.`,
        });
      } else {
        setStatusMsg({ kind: 'err', text: calResp.error });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAccount = async (email: string) => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const resp = await sendBg<AuthState>({ type: 'REMOVE_ACCOUNT', email });
      if (!resp.ok) {
        setStatusMsg({ kind: 'err', text: resp.error });
        return;
      }
      setAuth(resp.data);
      setCalendars((prev) => prev.filter((c) => c.accountEmail !== email));
      setAccountErrors((prev) => {
        const next = { ...prev };
        delete next[email];
        return next;
      });
      setStatusMsg({ kind: 'ok', text: `Removed ${email}.` });
    } finally {
      setBusy(false);
    }
  };

  const handleSignOutAll = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      await sendBg({ type: 'SIGN_OUT' });
      setCalendars([]);
      setAccountErrors({});
      const st = await sendBg<AuthState>({ type: 'GET_AUTH_STATE' });
      if (st.ok) setAuth(st.data);
      setStatusMsg({ kind: 'ok', text: 'Signed out of all accounts.' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCalendar = async (calKey: string) => {
    const nextHidden = toggleCalendarKey(prefs.hiddenCalendarKeys, calKey);
    const nextPrefs = await savePreferences({ hiddenCalendarKeys: nextHidden });
    setPrefs(nextPrefs);
  };

  const handleToggleAccountCalendars = async (accountEmail: string, visible: boolean) => {
    const nextHidden = setAccountCalendarsVisible(
      prefs.hiddenCalendarKeys,
      calendars,
      accountEmail,
      visible
    );
    const nextPrefs = await savePreferences({ hiddenCalendarKeys: nextHidden });
    setPrefs(nextPrefs);
  };

  const copyRedirectUri = async () => {
    if (!auth?.redirectUri) return;
    await navigator.clipboard.writeText(auth.redirectUri);
    setCopiedUri(true);
    window.setTimeout(() => setCopiedUri(false), 1800);
  };

  const updateWorkHours = async (start: number, end: number) => {
    const safeEnd = Math.max(start + 1, end);
    const next = await savePreferences({ workStartHour: start, workEndHour: safeEnd });
    setPrefs(next);
  };

  const accountGroups = useMemo(
    () => groupCalendarsByAccount(calendars, auth?.accounts ?? []),
    [calendars, auth?.accounts]
  );

  const visibleCalendars = useMemo(
    () => getVisibleCalendars(calendars, prefs.hiddenCalendarKeys),
    [calendars, prefs.hiddenCalendarKeys]
  );

  const visibleKeySet = useMemo(
    () => new Set(visibleCalendars.map((c) => c.key)),
    [visibleCalendars]
  );

  const accountCount = auth?.accounts.length ?? 0;

  return (
    <div className="opt-wrap">
      <div className="opt-header">
        <div className="opt-title-row">
          <div className="opt-logo">K</div>
          <div>
            <h1 className="opt-title">Kalendar Setup</h1>
            <p className="opt-subtitle">
              Side-by-side week calendar overlay for Gmail · Read-only Google Calendar access
            </p>
          </div>
        </div>

        <span
          className={`opt-status-pill ${auth?.isAuthenticated ? 'connected' : 'disconnected'}`}
        >
          {auth?.isAuthenticated
            ? `● ${accountCount} account${accountCount === 1 ? '' : 's'} · ${visibleCalendars.length}/${calendars.length} cal${calendars.length === 1 ? '' : 's'}`
            : '○ Not connected'}
        </span>
      </div>

      {/* Connected Accounts & Calendars Card */}
      <div className="opt-card">
        <div className="opt-card-header-row">
          <div>
            <h2>1. Connected Google Accounts &amp; Calendars</h2>
            <p style={{ marginBottom: 0 }}>
              Connect as many Google accounts as you like (work, personal, etc.) and toggle
              individual calendars on or off.
            </p>
          </div>
          <div className="opt-row" style={{ flexShrink: 0 }}>
            <button
              className="opt-btn opt-btn-primary"
              disabled={busy || !clientIdInput.trim()}
              onClick={() => void handleAddAccount()}
            >
              + Add Google Account
            </button>
            {accountCount > 0 && (
              <button className="opt-btn" disabled={busy} onClick={() => void handleSignOutAll()}>
                Sign out all
              </button>
            )}
          </div>
        </div>

        {statusMsg && <div className={`opt-msg ${statusMsg.kind}`}>{statusMsg.text}</div>}

        {accountGroups.length === 0 ? (
          <div className="opt-empty-accounts">
            {clientIdInput.trim()
              ? 'No Google accounts connected yet. Click "+ Add Google Account" above to connect your first account.'
              : 'Enter your Google OAuth Client ID in section 2 below first, then add your Google account(s).'}
          </div>
        ) : (
          <div className="opt-account-list">
            {accountGroups.map((group) => {
              const groupVisCount = group.calendars.filter((c) => visibleKeySet.has(c.key)).length;
              const allOn =
                group.calendars.length > 0 && groupVisCount === group.calendars.length;
              const accErr = accountErrors[group.email];

              return (
                <div key={group.email} className="opt-account-card">
                  <div className="opt-account-header">
                    <div className="opt-account-identity">
                      <span
                        className={`opt-account-dot ${group.status === 'connected' ? 'ok' : 'warn'}`}
                      />
                      <span className="opt-account-email">{group.email}</span>
                      <span className="opt-account-meta">
                        {group.status === 'needs_reauth'
                          ? 'Needs reconnect'
                          : `${groupVisCount}/${group.calendars.length} visible`}
                      </span>
                    </div>

                    <div className="opt-account-actions">
                      {group.calendars.length > 0 && (
                        <button
                          className="opt-btn opt-btn-sm"
                          disabled={busy}
                          onClick={() => void handleToggleAccountCalendars(group.email, !allOn)}
                        >
                          {allOn ? 'Hide all' : 'Show all'}
                        </button>
                      )}
                      <button
                        className={`opt-btn opt-btn-sm ${group.status === 'needs_reauth' ? 'opt-btn-warn' : ''}`}
                        disabled={busy}
                        onClick={() => void handleAddAccount(group.email)}
                      >
                        Reconnect
                      </button>
                      <button
                        className="opt-btn opt-btn-sm opt-btn-danger"
                        disabled={busy}
                        onClick={() => void handleRemoveAccount(group.email)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  {group.status === 'needs_reauth' && (
                    <div className="opt-account-warn">
                      Session expired for this account. Click <strong>Reconnect</strong> to resume
                      loading its calendars.
                    </div>
                  )}

                  {accErr && group.status !== 'needs_reauth' && (
                    <div className="opt-account-warn">{accErr}</div>
                  )}

                  {group.calendars.length > 0 && (
                    <div className="opt-cal-grid">
                      {group.calendars.map((cal) => {
                        const checked = visibleKeySet.has(cal.key);
                        return (
                          <label
                            key={cal.key}
                            className={`opt-cal-toggle ${checked ? 'checked' : ''}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => void handleToggleCalendar(cal.key)}
                            />
                            <span
                              className="opt-cal-swatch"
                              style={{ backgroundColor: cal.backgroundColor }}
                            />
                            <span className="opt-cal-label" title={cal.summary}>
                              {cal.summary}
                              {cal.primary && <span className="opt-cal-primary">Primary</span>}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="opt-tip" style={{ marginTop: 14 }}>
          <strong>Adding multiple accounts?</strong> While your Google Cloud OAuth app is in{' '}
          <em>Testing</em> mode, make sure every Google email you want to connect is listed under{' '}
          <strong>Google Auth Platform → Audience → Test users</strong>.
        </div>
      </div>

      {/* OAuth Client ID Card */}
      <div className="opt-card">
        <h2>2. Google OAuth Client ID (One-Time Setup)</h2>
        <p>
          Kalendar talks directly from your browser to the Google Calendar API (
          <code>calendar.readonly</code>) with no third-party server. Create a personal OAuth Web
          Client ID in Google Cloud Console using the pinned Redirect URI below:
        </p>

        <div className="opt-field">
          <label className="opt-label">Authorized Redirect URI (pinned — will not change)</label>
          <div className="opt-row">
            <input
              className="opt-input mono"
              readOnly
              value={auth?.redirectUri ?? 'Loading…'}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button className="opt-btn" onClick={() => void copyRedirectUri()}>
              {copiedUri ? 'Copied ✓' : 'Copy URI'}
            </button>
          </div>
        </div>

        <div className="opt-field" style={{ marginBottom: 0 }}>
          <label className="opt-label" htmlFor="client-id">
            Google OAuth 2.0 Client ID (Web application)
          </label>
          <div className="opt-row">
            <input
              id="client-id"
              className="opt-input"
              placeholder="1234567890-abcdefg.apps.googleusercontent.com"
              value={clientIdInput}
              onChange={(e) => setClientIdInput(e.target.value)}
            />
            <button
              className="opt-btn"
              disabled={busy || !clientIdInput.trim()}
              onClick={() => void handleSaveClientId()}
            >
              Save
            </button>
          </div>
        </div>
      </div>

      {/* Quick Google Cloud Console guide */}
      <div className="opt-card">
        <h2>3. Google Cloud Console Steps (~2 minutes)</h2>
        <ol className="opt-steps">
          <li>
            Open <strong>console.cloud.google.com</strong> and create (or select) a personal
            project.
          </li>
          <li>
            Go to <strong>APIs &amp; Services → Library</strong> and enable{' '}
            <strong>Google Calendar API</strong>.
          </li>
          <li>
            Go to <strong>Google Auth Platform → Audience</strong> (OAuth consent screen), choose{' '}
            <strong>External</strong> (or Internal if Workspace-only), and add each Google email you
            want to connect under <strong>Test users</strong>.
          </li>
          <li>
            Go to <strong>Clients → Create client</strong> → choose{' '}
            <strong>Web application</strong>.
          </li>
          <li>
            Under <strong>Authorized redirect URIs</strong>, paste the URI shown above and click{' '}
            <strong>Create</strong>.
          </li>
          <li>
            Copy the generated <strong>Client ID</strong> into section 2 above, save it, and click{' '}
            <strong>+ Add Google Account</strong>.
          </li>
        </ol>
      </div>

      {/* Working Hours & Shortcuts */}
      <div className="opt-card">
        <h2>4. Working Hours &amp; Shortcuts</h2>
        <p>Hours outside your working window are subtly shaded on the week grid.</p>

        <div className="opt-row" style={{ maxWidth: 420, marginBottom: 14 }}>
          <select
            className="opt-select"
            value={prefs.workStartHour}
            onChange={(e) => void updateWorkHours(Number(e.target.value), prefs.workEndHour)}
          >
            {HOURS.slice(0, -1).map((h) => (
              <option key={h} value={h}>
                Start: {formatHour(h)}
              </option>
            ))}
          </select>
          <span style={{ color: '#64748b' }}>to</span>
          <select
            className="opt-select"
            value={prefs.workEndHour}
            onChange={(e) => void updateWorkHours(prefs.workStartHour, Number(e.target.value))}
          >
            {HOURS.slice(1).map((h) => (
              <option key={h} value={h}>
                End: {formatHour(h)}
              </option>
            ))}
          </select>
        </div>

        <div className="opt-tip">
          <strong>Toggle shortcut:</strong> Press <code>Cmd+Shift+K</code> (macOS) or{' '}
          <code>Ctrl+Shift+K</code> (Windows/Linux) on Gmail, click the subtle{' '}
          <strong>Kalendar</strong> edge tab on Gmail, or click the extension toolbar icon on any
          tab. You can customize the shortcut at <code>chrome://extensions/shortcuts</code>.
        </div>
      </div>
    </div>
  );
};
