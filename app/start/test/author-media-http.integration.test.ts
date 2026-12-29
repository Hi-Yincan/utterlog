import { expect, test } from 'bun:test';
import sharp from 'sharp';
import { maxImageBytes } from '../../shared/api/pictures';
import { authorEntry } from '../src/backend/author/entry';
import { handleStartRequest, preloadStartServer } from '../src/backend/web/start';
import { integration, origin, uuid, workspace } from './support/author';

integration('作者图片经过编译后的 HTTP 中间件', () => {
  const me = workspace();
  test('手机相册按单图上限上传，普通文稿与非图片请求仍使用原限制', async () => {
    if (!await preloadStartServer()) throw new Error('Run bun run start:build before this test');
    const web = { origin, 'x-utterlog-client': 'web', 'sec-fetch-site': 'same-origin' };
    const login = await authorEntry(new Request(origin + '/api/v1/author/session', {
      method: 'POST', headers: { ...web, 'content-type': 'application/json' },
      body: JSON.stringify({ ...me.credentials, platform: 'web' }),
    }), handleStartRequest);
    expect(login.status).toBe(200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const session = { ...web, cookie, 'x-utterlog-csrf': (await login.json()).data.csrf as string };
    const native = { 'x-utterlog-client': 'native', authorization: 'Bearer ' + me.a };
    const send = (path: string, type: string, bytes: Uint8Array<ArrayBuffer>, auth: Record<string, string> = session) => {
      const headers = {
        'content-length': String(bytes.byteLength), 'content-type': type, ...auth,
      };
      const request = new Request(origin + '/api/v1/author/' + path, { method: 'PUT', headers, body: bytes });
      return authorEntry(request, handleStartRequest);
    };
    const id = uuid();
    const photo = 'media/' + id;
    // Uncompressed PNG data produces a valid photo larger than 2 MiB without a large fixture.
    const bytes = new Uint8Array(await sharp({
      create: { width: 1024, height: 800, channels: 3, background: '#284753' },
    }).png({ compressionLevel: 0 }).toBuffer());
    expect(bytes.byteLength).toBeGreaterThan(2 * 1024 * 1024);
    const uploaded = await send(photo, 'image/png', bytes);
    expect(uploaded.status).toBe(200);
    expect(await uploaded.json()).toMatchObject({ success: true, data: { id, width: 1024, height: 800 } });
    expect((await send(photo, 'image/png', bytes, native)).status).toBe(200);
    expect((await send(photo, 'image/png', bytes, web)).status).toBe(401);
    expect((await send(photo, 'image/png', bytes, { ...web, cookie })).status).toBe(403);
    expect((await send(photo, 'image/png', bytes, { ...session, origin: 'https://other.example.test' })).status).toBe(403);
    expect((await send(photo, 'image/png', new Uint8Array(maxImageBytes + 1))).status).toBe(413);
    expect((await send(photo, 'application/json', bytes)).status).toBe(413);
    expect((await send('documents/' + uuid(), 'image/png', bytes)).status).toBe(413);
  }, 20_000);
});
