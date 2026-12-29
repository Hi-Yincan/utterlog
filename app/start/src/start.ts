import { createMiddleware, createStart } from '@tanstack/react-start';
import { config } from '@backend/config';
import { dbReady } from '@backend/db/client';
import { optionValue } from '@backend/db/options';
import { installRedirect } from '@backend/http/install-redirect';
import { requestIp } from '@backend/request-ip';
import { brandingAssetResponse } from './server/branding-assets';
import { isPublicCacheablePage, isVisitorPersonalizedPage } from './server/cache-policy';
import { isAuthorPath } from '@backend/author/policy';
import { checkAuthThrottle } from './server/auth-throttle';
import { authorId } from '../../shared/api/author';
import { imageTypes, maxImageBytes } from '../../shared/api/pictures';

export type StartRequestContext = {
  requestId: string;
  clientIp: string;
};

declare module '@tanstack/react-router' {
  interface Register {
    server: {
      requestContext: StartRequestContext;
    };
  }
}

const allowedHeaders = 'Content-Type, Authorization, X-WebAuthn-Session, X-Utterlog-Passport';
const allowedMethods = 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD';

function errorResponse(requestId: string = crypto.randomUUID()) {
  return Response.json({
    success: false,
    error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' },
    meta: { request_id: requestId, timestamp: new Date().toISOString() },
  }, { status: 500 });
}

function allowedOrigin(origin: string | null) {
  if (!origin) return '';
  if (config.corsOrigin === '*') return '*';
  const configured = config.corsOrigin.split(',').map((value) => value.trim()).filter(Boolean);
  let appOrigin = '';
  try {
    appOrigin = new URL(config.appUrl).origin;
  } catch {
    // Invalid production configuration is rejected during server startup.
  }
  const allowed = configured.length > 0 ? configured : [appOrigin].filter(Boolean);
  return allowed.includes(origin) ? origin : '';
}

const cors = createMiddleware().server(async ({ next, request }) => {
  if (isAuthorPath(new URL(request.url).pathname)) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 403 });
    return next();
  }
  const origin = allowedOrigin(request.headers.get('origin'));
  if (request.method.toUpperCase() === 'OPTIONS') {
    const headers = new Headers({
      'access-control-allow-methods': allowedMethods,
      'access-control-allow-headers': allowedHeaders,
      'access-control-max-age': '600',
    });
    if (origin) {
      headers.set('access-control-allow-origin', origin);
      headers.set('access-control-allow-credentials', 'true');
      headers.set('vary', 'Origin');
    }
    return new Response(null, { status: 204, headers });
  }

  const result = await next();
  const headers = new Headers(result.response.headers);
  if (origin) {
    headers.set('access-control-allow-origin', origin);
    headers.set('access-control-allow-credentials', 'true');
    headers.append('vary', 'Origin');
  }
  return new Response(result.response.body, {
    status: result.response.status,
    statusText: result.response.statusText,
    headers,
  });
});

const authorMediaPrefix = '/api/v1/author/media/';
const bodyLimit = createMiddleware().server(async ({ next, request, pathname }) => {
  const method = request.method.toUpperCase();
  const contentLength = Number(request.headers.get('content-length'));
  if (!['POST', 'PUT', 'PATCH'].includes(method) || contentLength <= 2 * 1024 * 1024) return next();

  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  // 普通表单沿用各上传处理器的限制。作者相册传原始图片，鉴权后还会逐块计数。
  if (type === 'multipart/form-data' && !isAuthorPath(pathname)) return next();
  const photo = method === 'PUT' && pathname.startsWith(authorMediaPrefix)
    && imageTypes.some(allowed => allowed === type)
    && authorId.safeParse(pathname.slice(authorMediaPrefix.length)).success;
  if (!photo || contentLength > maxImageBytes) {
    return Response.json({
      success: false,
      error: { code: 'PAYLOAD_TOO_LARGE', message: '请求体过大' },
    }, { status: 413 });
  }
  return next();
});

const apiNoCache = createMiddleware().server(async ({ next, pathname }) => {
  const result = await next();
  if (!pathname.startsWith('/api/')) return result;
  const headers = new Headers(result.response.headers);
  if (!headers.has('cache-control')) {
    headers.set('cache-control', 'private, no-store, no-cache, must-revalidate');
    headers.set('pragma', 'no-cache');
    headers.set('expires', '0');
  }
  return new Response(result.response.body, {
    status: result.response.status,
    statusText: result.response.statusText,
    headers,
  });
});

const personalizedPageNoCache = createMiddleware().server(async ({ next, pathname }) => {
  const result = await next();
  if (!isVisitorPersonalizedPage(pathname)) return result;
  const headers = new Headers(result.response.headers);
  headers.set('cache-control', 'private, no-store, no-cache, must-revalidate');
  headers.set('pragma', 'no-cache');
  headers.set('expires', '0');
  return new Response(result.response.body, {
    status: result.response.status,
    statusText: result.response.statusText,
    headers,
  });
});

// 固定链接结构决定哪些路径是文章详情页，而文章详情页不能进共享缓存。
// 每个请求都查一次 options 太贵，缓存 30 秒即可 —— 改固定链接是低频操作。
let permalinkCache: { value: string; expiresAt: number } | null = null;

async function permalinkStructure() {
  const now = Date.now();
  if (permalinkCache && permalinkCache.expiresAt > now) return permalinkCache.value;
  const value = await optionValue('permalink_structure', '/posts/%postname%').catch(() => '/posts/%postname%');
  permalinkCache = { value, expiresAt: now + 30_000 };
  return value;
}

// 只缓存匿名网页。带凭据时直接绕过共享缓存，不为判断缓存资格再查用户表。
// API 路由自行鉴权，保留各自对匿名、无效令牌和角色的处理。
const publicPageCache = createMiddleware().server(async ({ next, request, pathname }) => {
  if (pathname.startsWith('/api/') || request.headers.has('authorization')) return next();
  const result = await next();
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return result;
  if (result.response.status !== 200) return result;
  if (!isPublicCacheablePage(pathname, await permalinkStructure())) return result;
  const headers = new Headers(result.response.headers);
  if (headers.has('cache-control')) return result;
  if (headers.has('set-cookie')) return result;
  headers.set('cache-control', 'public, max-age=300, stale-while-revalidate=300');
  headers.set('x-utterlog-cache', 'public');
  return new Response(result.response.body, {
    status: result.response.status,
    statusText: result.response.statusText,
    headers,
  });
});

const installGuard = createMiddleware().server(async ({ next, request }) => {
  const redirect = await installRedirect(request, await dbReady());
  return redirect || next();
});

const brandingAssets = createMiddleware().server(async ({ next, request }) => {
  return await brandingAssetResponse(request) || next();
});

// 只挡认证接口的爆破。安全中心整体下线时把全站限流一并删了，但登录接口
// 不能裸奔；反向代理那层做不了（FrankenPHP 是 APT 包版，没编译 Caddy 的
// rate_limit 插件），所以留在应用层。
const authThrottle = createMiddleware().server(async ({ next, request, context }) => {
  return checkAuthThrottle(request, context.clientIp) || next();
});

const errorBoundary = createMiddleware().server(async ({ next, context }) => {
  try {
    return await next();
  } catch (error) {
    console.error('TanStack Start request error:', error);
    return errorResponse(context.requestId);
  }
});

// Keep baseline response hardening inside Start so direct Start requests do
// not depend on an external gateway for security headers.
const securityHeaders = createMiddleware().server(async ({ next }) => {
  const result = await next();
  const headers = new Headers(result.response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('x-frame-options', 'SAMEORIGIN');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(self)');
  return new Response(result.response.body, {
    status: result.response.status,
    statusText: result.response.statusText,
    headers,
  });
});

const requestContext = createMiddleware().server(async ({ next, request }) =>
  next({ context: { clientIp: requestIp(request) } }));

export const startInstance = createStart(() => ({
  requestMiddleware: [
    errorBoundary, installGuard, brandingAssets, requestContext, authThrottle, cors, bodyLimit,
    apiNoCache, publicPageCache, personalizedPageNoCache, securityHeaders,
  ],
}));
