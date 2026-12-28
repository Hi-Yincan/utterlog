import type { Success } from './envelope';

export interface Account {
  id: number;
  username: string;
  email: string;
  nickname: string;
  avatar: string;
  bio: string;
  url: string;
  role: string;
  totp_enabled: boolean;
  utterlog_id: string;
  utterlog_avatar: string;
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at: number;
  token_type: 'Bearer';
}

type Session = Tokens & { user: Account };
type Login = Session | { require_2fa: true; temp_token: string };
type Challenge = { session_id: string; publicKey: Record<string, unknown> };

interface AccountTransport {
  get<T>(path: string): Promise<Success<T>>;
  post<T>(path: string, body?: unknown, options?: { headers: Record<string, string> }): Promise<Success<T>>;
}

/** The clients implement transport and local state. Auth wire names and payloads live here. */
export function createAccountApi(api: AccountTransport) {
  return {
    login: (email: string, password: string) => api.post<Login>('/auth/login', { email, password }),
    // The store clears local state immediately. Capture the token before any async interceptor runs.
    logout: (accessToken?: string | null) =>
      api.post<null>('/auth/logout', {}, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      }),
    me: () => api.get<Account>('/auth/me'),
    validate2FA: (tempToken: string, code: string) =>
      api.post<Session>('/auth/totp/validate', { temp_token: tempToken, code }),
    totpSetup: () => api.post<{ secret: string; uri: string; qr_code: string }>('/auth/totp/setup'),
    totpVerify: (code: string) =>
      api.post<{ enabled: true; backup_codes: string[] }>('/auth/totp/verify', { code }),
    totpDisable: (password: string, code: string) =>
      api.post<{ enabled: false }>('/auth/totp/disable', { password, code }),
    passkeyRegisterBegin: () => api.post<Challenge>('/auth/passkey/register/begin'),
    passkeyRegisterFinish: (data: unknown, sessionId: string) =>
      api.post<{ ok: true }>('/auth/passkey/register/finish', data, { headers: { 'X-WebAuthn-Session': sessionId } }),
    passkeyLoginBegin: () => api.post<Challenge>('/auth/passkey/login/begin'),
    passkeyLoginFinish: (data: unknown, sessionId: string) =>
      api.post<Session>('/auth/passkey/login/finish', data, { headers: { 'X-WebAuthn-Session': sessionId } }),
    passkeyAvailable: () => api.get<{ available: boolean; registered: number }>('/auth/passkey/available'),
    forgotPassword: (email: string) => api.post<{ sent: true }>('/auth/forgot-password', { email }),
    resetPassword: (token: string, newPassword: string) =>
      api.post<null>('/auth/reset-password', { token, new_password: newPassword }),
  };
}

/** Requests that establish or revoke a session must handle their own 401 responses. */
export function isSessionAction(path: string) {
  return /^\/auth\/(?:login|logout|refresh|totp\/validate|passkey\/[^?]+|forgot-password|reset-password)(?:[/?]|$)/i.test(path);
}

interface TokenStore {
  refreshToken: string | null;
  setTokens(accessToken: string, refreshToken: string): void;
}

/** Coalesce concurrent refreshes per session. Never revive a logged-out or replaced session. */
export function createTokenRefresh(
  state: () => TokenStore,
  exchange: (refreshToken: string) => Promise<Pick<Tokens, 'access_token' | 'refresh_token'>>,
) {
  let flight: { token: string; promise: Promise<string> } | undefined;
  return async function refresh() {
    const token = state().refreshToken;
    if (!token) throw new Error('No refresh token');
    if (flight?.token === token) return flight.promise;
    const promise = exchange(token).then(pair => {
      if (!pair?.access_token || !pair.refresh_token) throw new Error('Invalid token response');
      const current = state();
      if (current.refreshToken !== token) throw new Error('Session has changed');
      current.setTokens(pair.access_token, pair.refresh_token);
      return pair.access_token;
    }).finally(() => {
      if (flight?.promise === promise) flight = undefined;
    });
    flight = { token, promise };
    return promise;
  };
}
