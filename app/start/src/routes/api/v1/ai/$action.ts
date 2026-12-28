import { createFileRoute } from '@tanstack/react-router';
import {
  aiGetActionPayload,
  aiPostActionPayload,
  type AiActionResult,
  AiServiceError,
} from '@backend/routes/ai';
import { aiReadActions, aiWriteActions } from '@backend/ai/actions';
import { apiFail, apiOk, apiPaginated, withAdmin } from '../../../../server/http';

// Historically these two unimplemented selectors still pass through withAdmin before returning 404.
const getActions = new Set<string>([...aiReadActions, 'conversations']);
const postActions = new Set<string>([...aiWriteActions, 'chat']);

function actionResponse(result: AiActionResult) {
  if (result.response) return result.response;
  if (result.pagination) return apiPaginated(result.data, result.pagination);
  return apiOk(result.data);
}

function serviceError(error: unknown) {
  if (error instanceof AiServiceError) return apiFail(error.status, error.code, error.message);
  throw error;
}

export const Route = createFileRoute('/api/v1/ai/$action')({ server: { handlers: {
  GET: ({ request, params }) => {
    if (!getActions.has(params.action)) return apiFail(404, 'NOT_FOUND', 'AI 接口不存在');
    return withAdmin(request, async ({ userId }) => {
      try {
        return actionResponse(await aiGetActionPayload(params.action, userId, new URL(request.url).searchParams));
      } catch (error) {
        return serviceError(error);
      }
    });
  },
  POST: async ({ request, params }) => {
    if (!postActions.has(params.action)) return apiFail(404, 'NOT_FOUND', 'AI 接口不存在');
    return withAdmin(request, async ({ userId }) => {
      try {
        const body = await request.json().catch(() => ({}));
        return actionResponse(await aiPostActionPayload(params.action, body, userId, new URL(request.url).searchParams));
      } catch (error) {
        return serviceError(error);
      }
    });
  },
} } });
