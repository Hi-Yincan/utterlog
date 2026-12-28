import { describe, expect, test } from 'bun:test';
import { apiMethodError } from '../src/server/api-method';

describe('API route method handling', () => {
  test('a registered verb passes without touching its handler or representation', () => {
    const handlers = { GET() { throw new Error('handler should not run'); }, POST() {} };
    for (const method of ['GET', 'POST', 'HEAD', 'OPTIONS']) {
      expect(apiMethodError(method, handlers, 'req')).toBeNull();
    }
    expect(apiMethodError('PATCH', { ANY() {} }, 'req')).toBeNull();
  });

  test('wrong verb has an Allow header including implicit HEAD only for GET routes', async () => {
    const response = apiMethodError('PUT', { GET() {}, POST() {} }, 'req')!;
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, POST, HEAD, OPTIONS');
    expect(await response.json()).toMatchObject({
      success: false, error: { code: 'METHOD_NOT_ALLOWED' }, meta: { request_id: 'req' },
    });
    expect(apiMethodError('HEAD', { POST() {} }, 'req')?.headers.get('allow')).toBe('POST, OPTIONS');
  });

  test('an unmatched API path never reports a successful document or a set of methods', async () => {
    const response = apiMethodError('GET', undefined, 'req')!;
    expect(response.status).toBe(404);
    expect(response.headers.get('allow')).toBeNull();
    expect(await response.json()).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });
});
