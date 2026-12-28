import { describe, expect, test } from 'bun:test';
import { createAccountApi, createTokenRefresh, isSessionAction } from '../../shared/api/account-client';

describe('shared account client', () => {
  test('logout, two-factor sign-in and passkey completion carry the intended credentials', async () => {
    const requests: unknown[] = [];
    const client = createAccountApi({
      async get(): Promise<never> { throw new Error('unexpected GET'); },
      async post<T>(path: string, body: unknown, config: unknown) {
        requests.push([path, body, config]);
        return { success: true as const, data: null as T, meta: { request_id: '', timestamp: '' } };
      },
    });
    await client.logout('captured');
    await client.validate2FA('challenge', '000000');
    await client.passkeyLoginFinish({ id: 'key' }, 'session');
    expect(requests).toEqual([
      ['/auth/logout', {}, { headers: { Authorization: 'Bearer captured' } }],
      ['/auth/totp/validate', { temp_token: 'challenge', code: '000000' }, undefined],
      ['/auth/passkey/login/finish', { id: 'key' }, { headers: { 'X-WebAuthn-Session': 'session' } }],
    ]);
  });

  test('only protected resource requests may try a refresh on 401', () => {
    for (const path of ['login', 'logout', 'refresh', 'totp/validate', 'passkey/login/finish', 'reset-password']) {
      expect(isSessionAction('/auth/' + path)).toBe(true);
    }
    expect(isSessionAction('/auth/me')).toBe(false);
    expect(isSessionAction('/posts')).toBe(false);
  });

  test('concurrent 401s share one exchange and persist tokens only once', async () => {
    let exchanges = 0;
    const saved: string[] = [];
    const refresh = createTokenRefresh(
      () => ({ refreshToken: 'old', setTokens: (a, b) => saved.push(a, b) }),
      async () => { exchanges++; return { access_token: 'fresh', refresh_token: 'next' }; },
    );
    expect(await Promise.all([refresh(), refresh(), refresh()])).toEqual(['fresh', 'fresh', 'fresh']);
    expect(exchanges).toBe(1);
    expect(saved).toEqual(['fresh', 'next']);
  });

  test('a new login or a logout wins against an in-flight refresh, including a failed refresh', async () => {
    let token: string | null = 'first';
    const saved: string[] = [];
    const refresh = createTokenRefresh(
      () => ({ refreshToken: token, setTokens: a => saved.push(a) }),
      async key => ({ access_token: key + '-renewed', refresh_token: key }),
    );
    const previous = refresh();
    token = 'second';
    const current = refresh();
    await expect(previous).rejects.toThrow('Session has changed');
    expect(await current).toBe('second-renewed');
    const pending = refresh();
    token = null;
    await expect(pending).rejects.toThrow('Session has changed');
    await expect(refresh()).rejects.toThrow('No refresh token');
    expect(saved).toEqual(['second-renewed']);
  });
});
