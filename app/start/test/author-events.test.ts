import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { eventResponse, failure, wireEvent } from '../src/backend/author/events';

const start = () => wireEvent({
  type: 'RUN_STARTED', protocolVersion: '1.0', runId: randomUUID(), threadId: randomUUID(),
});

test('首条任务进度必须在工作结束前到达回环 HTTP 客户端', async () => {
  const ready = start();
  const gate = Promise.withResolvers<void>();
  const server = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    fetch: () => eventResponse([ready], 0, async () => {
      await gate.promise;
      return [ready, failure('interrupted')];
    }),
  });
  try {
    const response = await fetch(server.url, { signal: AbortSignal.timeout(5000) });
    expect(response.headers.get('content-type')).toStartWith('text/event-stream');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-accel-buffering')).toBe('no');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    // TCP chunk boundaries need not coincide with the end of an SSE frame.
    async function frame() {
      while (!buffer.includes('\n\n')) {
        const next = await reader.read();
        if (next.done) throw new Error('Incomplete event frame');
        buffer += next.value;
      }
      const end = buffer.indexOf('\n\n') + 2;
      const data = buffer.slice(0, end);
      buffer = buffer.slice(end);
      return data;
    }
    const first = await frame();
    expect(first).toStartWith('id: 1\n');
    expect(first).toContain('"RUN_STARTED"');
    gate.resolve();
    const last = await frame();
    expect(last).toStartWith('id: 2\n');
    expect(last).toContain('"RUN_ERROR"');
    expect((await reader.read()).done).toBeTrue();
  } finally {
    gate.resolve();
    await server.stop(true);
  }
}, 10_000);

test('客户端断连只移除订阅，后台可保存结果供下一次按游标读取', async () => {
  const first = start();
  const work = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<void>();
  const history = [first];
  const stream = eventResponse(history.slice(), 0, async () => {
    await work.promise;
    history.push(failure('stopped'));
    saved.resolve();
    return history;
  });
  const reader = stream.body!.getReader();
  expect((await reader.read()).done).toBeFalse();
  await reader.cancel();
  work.resolve();
  await saved.promise;
  const rest = await eventResponse(history, 1).text();
  expect(rest).not.toContain('RUN_STARTED');
  expect(rest).toStartWith('id: 2\n');
  expect(rest).toContain('"STOPPED"');
  expect(await eventResponse(history, 2).text()).toBe('');
});
