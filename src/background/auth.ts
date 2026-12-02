import { normalizeAccountEmail } from '../shared/calendars';
import { ACCOUNTS_STORAGE_KEY, CLIENT_ID_STORAGE_KEY } from '../shared/storage';
import type { AccountInfo, AddAccountResult, AuthState } from '../shared/types';
import { fetchPrimaryCalendarEmail } from './calendarApi';

const LEGACY_TOKEN_KEY = 'kalendar_oauth_token';
const LEGACY_LOGIN_HINT_KEY = 'kalendar_oauth_login_hint';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

interface StoredToken {
  accessToken: string;
  expiresAt: number; // epoch ms
}

export interface StoredAccount {
  email: string;
  accessToken: string;
  expiresAt: number;
  addedAt: number;
  needsReauth?: boolean;
}

export class AccountAuthRequiredError extends Error {
  code = 'AUTH_REQUIRED' as const;
  email: string;

  constructor(email: string) {
    super(`Please reconnect ${email} to continue syncing its calendars.`);
    this.email = email;
  }
}

// Serialize chrome.identity.launchWebAuthFlow calls so concurrent silent refreshes
// across multiple accounts never collide inside Chromium's identity API.
let authFlowQueue: Promise<unknown> = Promise.resolve();

function enqueueAuthFlow<T>(fn: () => Promise<T>): Promise<T> {
  const next = authFlowQueue.then(fn, fn);
  authFlowQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function getClientId(): Promise<string> {
  const res = await chrome.storage.local.get(CLIENT_ID_STORAGE_KEY);
  return typeof res[CLIENT_ID_STORAGE_KEY] === 'string'
    ? res[CLIENT_ID_STORAGE_KEY].trim()
    : '';
}

export async function setClientId(clientId: string): Promise<boolean> {
  const trimmed = clientId.trim();
  const prev = await getClientId();
  await chrome.storage.local.set({ [CLIENT_ID_STORAGE_KEY]: trimmed });
  const changed = trimmed !== prev;
  if (changed) {
    await chrome.storage.local.remove([
      ACCOUNTS_STORAGE_KEY,
      LEGACY_TOKEN_KEY,
      LEGACY_LOGIN_HINT_KEY,
    ]);
  }
  return changed;
}

async function saveStoredAccounts(accounts: StoredAccount[]): Promise<void> {
  await chrome.storage.local.set({ [ACCOUNTS_STORAGE_KEY]: accounts });
}

async function migrateLegacyAccountIfNeeded(): Promise<StoredAccount[]> {
  const res = await chrome.storage.local.get([
    ACCOUNTS_STORAGE_KEY,
    LEGACY_TOKEN_KEY,
    LEGACY_LOGIN_HINT_KEY,
  ]);

  if (Array.isArray(res[ACCOUNTS_STORAGE_KEY])) {
    return (res[ACCOUNTS_STORAGE_KEY] as StoredAccount[]).filter(
      (a) => a && typeof a.email === 'string' && a.email.trim().length > 0
    );
  }

  const legacyTok = res[LEGACY_TOKEN_KEY] as StoredToken | undefined;
  const legacyHint =
    typeof res[LEGACY_LOGIN_HINT_KEY] === 'string' ? res[LEGACY_LOGIN_HINT_KEY].trim() : '';

  if (!legacyTok?.accessToken && !legacyHint) {
    return [];
  }

  let email = legacyHint ? normalizeAccountEmail(legacyHint) : '';
  if (!email && legacyTok?.accessToken && legacyTok.expiresAt > Date.now() + 30_000) {
    try {
      email = await fetchPrimaryCalendarEmail(legacyTok.accessToken);
    } catch {
      // ignore if token already invalid
    }
  }

  if (!email) {
    await chrome.storage.local.remove([LEGACY_TOKEN_KEY, LEGACY_LOGIN_HINT_KEY]);
    return [];
  }

  const migrated: StoredAccount[] = [
    {
      email,
      accessToken: legacyTok?.accessToken ?? '',
      expiresAt: typeof legacyTok?.expiresAt === 'number' ? legacyTok.expiresAt : 0,
      addedAt: Date.now(),
      needsReauth: false,
    },
  ];
  await saveStoredAccounts(migrated);
  await chrome.storage.local.remove([LEGACY_TOKEN_KEY, LEGACY_LOGIN_HINT_KEY]);
  return migrated;
}

export async function getStoredAccounts(): Promise<StoredAccount[]> {
  return migrateLegacyAccountIfNeeded();
}

export function getRedirectUri(): string {
  return chrome.identity.getRedirectURL();
}

function toAccountInfo(account: StoredAccount): AccountInfo {
  return {
    email: account.email,
    status: account.needsReauth ? 'needs_reauth' : 'connected',
    addedAt: account.addedAt,
  };
}

export async function getAuthState(): Promise<AuthState> {
  const [clientId, storedAccounts] = await Promise.all([getClientId(), getStoredAccounts()]);
  const accounts = storedAccounts.map(toAccountInfo);
  const isAuthenticated = accounts.some((a) => a.status === 'connected');
  return {
    hasClientId: Boolean(clientId),
    isAuthenticated,
    accounts,
    clientId,
    redirectUri: getRedirectUri(),
    extensionId: chrome.runtime.id,
  };
}

function buildAuthUrl(
  clientId: string,
  prompt: 'none' | 'select_account',
  loginHint?: string
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri(),
    response_type: 'token',
    scope: CALENDAR_SCOPE,
    include_granted_scopes: 'true',
    prompt,
  });
  if (loginHint && loginHint.trim()) {
    params.set('login_hint', normalizeAccountEmail(loginHint));
  }
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

function parseTokenFromRedirect(redirectUrl: string): StoredToken {
  const url = new URL(redirectUrl);
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
  const accessToken = hashParams.get('access_token');
  const expiresIn = Number(hashParams.get('expires_in') ?? '3600');
  const error = hashParams.get('error');

  if (error) {
    throw new Error(`Google OAuth error: ${error}`);
  }
  if (!accessToken) {
    throw new Error('No access_token returned from Google OAuth');
  }

  return {
    accessToken,
    expiresAt: Date.now() + Math.max(60, expiresIn) * 1000,
  };
}

async function runWebAuthFlow(url: string, interactive: boolean): Promise<StoredToken> {
  return enqueueAuthFlow(async () => {
    const redirectUrl = await chrome.identity.launchWebAuthFlow({ url, interactive });
    if (!redirectUrl) {
      throw new Error('OAuth flow was cancelled.');
    }
    return parseTokenFromRedirect(redirectUrl);
  });
}

async function upsertStoredAccount(
  email: string,
  patch: Partial<Omit<StoredAccount, 'email'>> & Pick<StoredAccount, 'accessToken' | 'expiresAt'>
): Promise<void> {
  const normalized = normalizeAccountEmail(email);
  const accounts = await getStoredAccounts();
  const idx = accounts.findIndex((a) => normalizeAccountEmail(a.email) === normalized);
  if (idx === -1) {
    accounts.push({
      email: normalized,
      accessToken: patch.accessToken,
      expiresAt: patch.expiresAt,
      addedAt: patch.addedAt ?? Date.now(),
      needsReauth: patch.needsReauth ?? false,
    });
  } else {
    accounts[idx] = {
      ...accounts[idx],
      ...patch,
      email: normalized,
    };
  }
  await saveStoredAccounts(accounts);
}

/**
 * Opens Google's account picker to add a new Google account (or reconnect an existing one).
 * Existing connected accounts are preserved.
 */
export async function addAccountInteractive(loginHint?: string): Promise<AddAccountResult> {
  const clientId = await getClientId();
  if (!clientId) {
    const err = new Error('Google OAuth Client ID is not configured yet.');
    (err as Error & { code?: string }).code = 'NO_CLIENT_ID';
    throw err;
  }

  const token = await runWebAuthFlow(
    buildAuthUrl(clientId, 'select_account', loginHint),
    true
  );
  const email = await fetchPrimaryCalendarEmail(token.accessToken);
  await upsertStoredAccount(email, {
    accessToken: token.accessToken,
    expiresAt: token.expiresAt,
    needsReauth: false,
  });

  return {
    auth: await getAuthState(),
    addedEmail: email,
  };
}

export async function invalidateAccountToken(email: string): Promise<void> {
  const normalized = normalizeAccountEmail(email);
  const accounts = await getStoredAccounts();
  const idx = accounts.findIndex((a) => normalizeAccountEmail(a.email) === normalized);
  if (idx === -1) return;
  accounts[idx] = {
    ...accounts[idx],
    accessToken: '',
    expiresAt: 0,
  };
  await saveStoredAccounts(accounts);
}

/**
 * Returns a valid OAuth access token for a specific connected account:
 * 1. Uses cached token if still valid (>2 min remaining).
 * 2. Attempts silent re-auth with prompt=none + login_hint=email.
 * 3. Marks account as needsReauth and throws AccountAuthRequiredError if interactive login is needed.
 */
export async function getAccessTokenForAccount(email: string): Promise<string> {
  const clientId = await getClientId();
  if (!clientId) {
    const err = new Error('Google OAuth Client ID is not configured yet.');
    (err as Error & { code?: string }).code = 'NO_CLIENT_ID';
    throw err;
  }

  const normalized = normalizeAccountEmail(email);
  const accounts = await getStoredAccounts();
  const account = accounts.find((a) => normalizeAccountEmail(a.email) === normalized);
  if (!account) {
    throw new AccountAuthRequiredError(normalized);
  }

  if (account.accessToken && !account.needsReauth && account.expiresAt > Date.now() + 120_000) {
    return account.accessToken;
  }

  try {
    const silent = await runWebAuthFlow(buildAuthUrl(clientId, 'none', account.email), false);
    await upsertStoredAccount(account.email, {
      accessToken: silent.accessToken,
      expiresAt: silent.expiresAt,
      needsReauth: false,
    });
    return silent.accessToken;
  } catch {
    await upsertStoredAccount(account.email, {
      accessToken: '',
      expiresAt: 0,
      needsReauth: true,
    });
    throw new AccountAuthRequiredError(account.email);
  }
}

async function revokeTokenBestEffort(accessToken: string): Promise<void> {
  if (!accessToken) return;
  try {
    await fetch(
      `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(accessToken)}`,
      { method: 'POST' }
    );
  } catch {
    // ignore network error on revoke
  }
}

export async function removeAccount(email: string): Promise<void> {
  const normalized = normalizeAccountEmail(email);
  const accounts = await getStoredAccounts();
  const target = accounts.find((a) => normalizeAccountEmail(a.email) === normalized);
  const remaining = accounts.filter((a) => normalizeAccountEmail(a.email) !== normalized);
  await saveStoredAccounts(remaining);
  if (target?.accessToken) {
    await revokeTokenBestEffort(target.accessToken);
  }
}

export async function signOutAll(): Promise<void> {
  const accounts = await getStoredAccounts();
  await chrome.storage.local.remove([
    ACCOUNTS_STORAGE_KEY,
    LEGACY_TOKEN_KEY,
    LEGACY_LOGIN_HINT_KEY,
  ]);
  await Promise.all(accounts.map((a) => revokeTokenBestEffort(a.accessToken)));
}
