import { table } from '../config';
import { exec, nowUnix } from '../db/helpers';

type Details = {
  usage?: unknown;
  status?: number;
  code?: 'not_configured' | 'unavailable' | 'provider_error' | 'empty_response' | 'blocked_endpoint' | 'reviewed';
  comment_id?: number;
  passed?: boolean | null;
  confidence?: number | null;
  final_status?: string;
};
const count = (raw: unknown) => {
  const value = typeof raw === 'number' || typeof raw === 'string' ? Number(raw) : 0;
  return Number.isSafeInteger(value) && value > 0 && value < 2_147_483_648 ? value : 0;
};
const metricName = (s: unknown) => typeof s === 'string' && /^[\p{L}0-9_.:/-]{1,96}$/u.test(s) &&
  !s.includes('://') && !/^(?:sk-|bearer)/i.test(s) ? s : '';

// Model outputs and remote error objects can contain the entire input. Never pass them to storage.
export function usageSummary(provider: Record<string, unknown> | null, action: string, status: 'success' | 'error', details: Details) {
  const usage = (details.usage && typeof details.usage === 'object' ? details.usage : {}) as Record<string, unknown>;
  const prompt = count(usage.prompt_tokens ?? usage.input_tokens);
  const completion = count(usage.completion_tokens ?? usage.output_tokens);
  const total = count(usage.total_tokens) || count(prompt + completion);
  const metadata: Record<string, string | number | boolean | null> = {};
  if (details.status && Number.isInteger(details.status) && details.status >= 100 && details.status <= 599) metadata.status = details.status;
  if (action === 'comment-audit-decision') {
    metadata.comment_id = count(details.comment_id);
    metadata.passed = typeof details.passed === 'boolean' ? details.passed : null;
    metadata.confidence = typeof details.confidence === 'number' && details.confidence >= 0 && details.confidence <= 1 ? details.confidence : null;
    if (details.final_status && ['pending', 'approved', 'spam', 'trash'].includes(details.final_status)) metadata.final_status = details.final_status;
  }
  const code = ['not_configured','unavailable','provider_error','empty_response','blocked_endpoint','reviewed'].includes(details.code ?? '')
    ? details.code : undefined;
  return { provider: metricName(provider?.slug) || (provider?.id ? 'provider-' + count(provider.id) : ''),
    model: metricName(provider?.model), action: metricName(action), prompt, completion, total,
    status, message: code || (status === 'success' ? 'ok' : 'provider_error'), metadata };
}

export async function logAi(userId: number, provider: Record<string, unknown> | null, action: string, status: 'success' | 'error', details: Details = {}) {
  const fields = usageSummary(provider, action, status, details);
  await exec(
    `insert into ${table('ai_logs')} (user_id, provider, model, action, prompt_tokens, completion_tokens, total_tokens, status, message, metadata, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
    [userId || null, fields.provider, fields.model, fields.action, fields.prompt, fields.completion, fields.total, fields.status,
      fields.message, JSON.stringify(fields.metadata), nowUnix()],
  ).catch(() => {});
}

// Project legacy rows through the same whitelist. Historical logs are left untouched in storage.
export function publicUsage(row: Record<string, unknown>) {
  const fields = usageSummary({ slug: row.provider, model: row.model }, String(row.action ?? ''),
    row.status === 'success' ? 'success' : 'error', {
      ...(row.metadata && typeof row.metadata === 'object' ? row.metadata : {}),
      usage: row, code: row.message as Details['code'] ?? 'provider_error',
    });
  return {
    id: row.id, user_id: row.user_id, created_at: row.created_at, provider: fields.provider,
    model: fields.model, action: fields.action, status: fields.status,
    prompt_tokens: fields.prompt, completion_tokens: fields.completion, total_tokens: fields.total,
    message: fields.message, metadata: fields.metadata,
  };
}
