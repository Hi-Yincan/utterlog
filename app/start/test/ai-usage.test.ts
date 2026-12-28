import { expect, test } from 'bun:test';
import { publicUsage, usageSummary } from '../src/backend/ai/usage';

test('token 兼容两类计量并且不会记录嵌套内容、凭据或响应体', () => {
  const fields = usageSummary({ api_key: 'secret', name: 'real name', id: 3, slug: 'sk-any', model: 'https://example.test' },
    'format', 'success', { usage: { input_tokens: 100, output_tokens: 15, total_tokens: -1, debug: 'secret' } });
  expect(fields).toEqual({ provider: 'provider-3', model: '', action: 'format', prompt: 100, completion: 15, total: 115,
    message: 'ok', status: 'success', metadata: {} });
  expect(usageSummary(null, 'format', 'error', { usage: { prompt_tokens: '2', completion_tokens: '3' } }).total).toBe(5);
});
test('旧日志读取时也丢弃任意文本，受限审核结果仍可复查', () => {
  const privateText = 'private text';
  const row = publicUsage({
    action: 'comment-audit-decision', status: 'success', message: privateText, other: privateText,
    metadata: { comment_id: 1, passed: false, reason: privateText, final_status: privateText, confidence: 0.95 },
  });
  expect(row.metadata).toEqual({ comment_id: 1, passed: false, confidence: 0.95 });
  expect(JSON.stringify(row)).not.toContain(privateText);
});
