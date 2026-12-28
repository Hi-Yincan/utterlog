import { createMiddleware, getRouterInstance } from '@tanstack/react-start';
import type { AnyRouter } from '@tanstack/react-router';
import { apiMethodError } from './api-method';

// Route middleware runs inside Start's router context. Global request middleware
// runs earlier and cannot use the route match for this request.
export const apiMethods = createMiddleware().server(async ({ next, request, pathname, context }) => {
  if (!pathname.startsWith('/api/')) return next();
  const router: AnyRouter = await getRouterInstance();
  const [, params, route] = router.getMatchedRoutes(router.latestLocation.pathname);
  const handlers = params['**'] === undefined ? route?.options.server?.handlers : undefined;
  // All current handlers are plain method maps. Defer handler factories to Start.
  if (typeof handlers === 'function') return next();
  return apiMethodError(request.method, handlers, context.requestId) ?? next();
});
