/** Start falls back to rendering a document for unmatched verbs. API requests
 * must never silently succeed with a blog page. Use the router's own match,
 * including its static-path precedence, without duplicating a list of URLs.
 */
export function apiMethodError(method: string, handlers: object | undefined, requestId: string) {
  const allowed = new Set(Object.keys(handlers ?? {}));
  const missing = !allowed.size;
  if (!missing) {
    if (allowed.has('GET')) allowed.add('HEAD');
    allowed.add('OPTIONS');
    if (allowed.has('ANY') || allowed.has(method)) return null;
  }
  return Response.json({
    success: false,
    error: missing
      ? { code: 'NOT_FOUND', message: '接口不存在' }
      : { code: 'METHOD_NOT_ALLOWED', message: '接口不支持此请求方法' },
    meta: { request_id: requestId, timestamp: new Date().toISOString() },
  }, {
    status: missing ? 404 : 405,
    headers: missing ? undefined : { Allow: [...allowed].join(', ') },
  });
}
