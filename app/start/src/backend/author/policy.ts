import { config } from '../config';
import { isWrite, missing, reject } from './domain';

function origin(value: string) {
  try {
    const url = new URL(value);
    const loopback = config.nodeEnv !== 'production' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url;
  } catch { return null; }
}

export function authorSettings() {
  const site = origin(config.appUrl);
  const device = origin(process.env.AUTHOR_ORIGIN || '');
  // Cookies are host-scoped, even across ports. Never share a hostname with blog or admin code.
  const isolated = site && device && site.hostname !== device.hostname ? device : null;
  return {
    site, device: isolated, enabled: !!site && process.env.AUTHOR_WORKSPACE === '1',
    review: process.env.AUTHOR_REVIEW === '1',
    native: !!isolated && process.env.AUTHOR_NATIVE === '1',
  };
}
export const requestHost = (request: Request) => (request.headers.get('host') || new URL(request.url).host).toLowerCase();
export const isAuthorHost = (request: Request) => requestHost(request) === authorSettings().device?.host;
export const isAuthorPath = (path: string) => path === '/api/v1/author' || path.startsWith('/api/v1/author/');
export function denied(): never { return reject(403, 'FORBIDDEN', '此操作需要作者授权'); }
export function expired(): never { return reject(401, 'SESSION_EXPIRED', '登录已失效，请重新登录'); }

export type Access = { site: string; channel: 'web' | 'native' | 'admin'; secure: boolean };
export function access(request: Request): Access {
  const { site, device, enabled, native } = authorSettings();
  if (!site || !enabled) missing();
  const host = requestHost(request);
  const supplied = request.headers.get('origin');
  const context = request.headers.get('sec-fetch-site');
  const client = request.headers.get('x-utterlog-client');
  if (device && host === device.host) {
    if (client === 'native') {
      if (!native) missing();
      if (supplied !== null || context !== null || request.headers.has('cookie')) denied();
      return { site: site.origin, channel: 'native', secure: true };
    }
    if (client !== 'web' || request.headers.has('authorization') || (context && context !== 'same-origin')) denied();
    if ((isWrite(request.method) || supplied !== null) && supplied !== device.origin) denied();
    return { site: site.origin, channel: 'web', secure: device.protocol === 'https:' };
  }
  if (host !== site.host || client !== 'admin') missing();
  if ((supplied && supplied !== site.origin) || (context && context !== 'same-origin')) denied();
  return { site: site.origin, channel: 'admin', secure: true };
}
