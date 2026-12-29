import { fileURLToPath } from 'node:url';
import { expect, test } from 'bun:test';
import { config, table } from '../src/backend/config';
import { sql } from '../src/backend/db/client';
import { authorEntry } from '../src/backend/author/entry';
import { isAuthorHost } from '../src/backend/author/policy';
import { handleStartRequest, preloadStartServer } from '../src/backend/web/start';
import { integration, workspace } from './support/author';
import { pair } from './support/author-inbox';

// Flutter is optional for web developers. This explicit suite uses the current
// compiled server, a disposable database and a fresh loopback-only port.
if (process.env.UTTERLOG_FLUTTER_TEST === '1') {
  const site = new URL(config.appUrl);
  if (process.env.UTTERLOG_TRANSACTION_INTEGRATION_DB !== '1' || config.nodeEnv === 'production'
      || site.protocol !== 'http:' || site.hostname !== '127.0.0.1'
      || !['localhost','127.0.0.1','::1'].includes(config.dbHost) || !/test/i.test(config.dbName)
      || process.env.AUTHOR_REPLY_MAIL === '1') {
    throw new Error('Requires loopback test DB and APP_URL, test transactions, no mail');
  }
  integration('原生作者端与编译后的站点', () => {
    const me = workspace();
    test('临时设备兑换、图片、跨端冲突、预览发布、同号双来源评论、退出', async () => {
      const { post } = await pair(me.userId);
      const server = Bun.serve({
        port: 0, hostname: '127.0.0.1',
        fetch(req) {
          return isAuthorHost(req) ? authorEntry(req,handleStartRequest) : new Response(null,{status:404});
        },
      });
      const prior=process.env.AUTHOR_ORIGIN;
      try {
        const origin = 'http://localhost:' + server.port;
        process.env.AUTHOR_ORIGIN=origin;
        if (!await preloadStartServer()) throw new Error('Run bun run start:build first');
        // Use the temporary fixture credentials. Do not expose them
        // through arguments, environment, the app bundle or captured logs.
        const processDart=Bun.spawn({
          cmd: ['dart','--packages=.dart_tool/package_config.json','tool/check_loopback.dart'],
          cwd: fileURLToPath(new URL('../../author/',import.meta.url)),
          env: { PATH:process.env.PATH, HOME:process.env.HOME, DART_SUPPRESS_ANALYTICS:'true' },
          stdin: Buffer.from(JSON.stringify({origin,site:site.origin,commentId:post.id,...me.credentials})),
          stdout:'pipe',stderr:'pipe',signal:AbortSignal.timeout(60_000),
        });
        const [output,error,status]=await Promise.all([
          new Response(processDart.stdout).text(),new Response(processDart.stderr).text(),processDart.exited,
        ]);
        if (status !== 0) {
          const diagnostic=error.match(/^FAILED [A-Z_]+ \d+$/m)?.[0] || 'DART_ERROR';
          const trace=error.match(/check_loopback\.dart:\d+/)?.[0] || 'startup';
          throw new Error(`Dart contract check: ${diagnostic} at ${trace}`);
        }
        expect(output).toContain('ok verified');
        const rows=await sql.unsafe(`select count(*)::int as n from ${table('author_sessions')}
          where owner_id=$1 and revoked_at is null`,[me.userId]);
        // Only the two independent fixtures created by workspace() remain.
        expect(rows[0].n).toBe(2);
        const [summary]=await sql.unsafe(`select
          (select count(*) from ${table('comments')} where parent_id=$1)::int as replies,
          (select count(*) from ${table('moment_comments')} where reply_to=$1)::int as other`,[post.id]);
        expect(summary).toMatchObject({replies:1,other:0});
      } finally {
        await server.stop(true);
        if (prior===undefined) delete process.env.AUTHOR_ORIGIN;
        else process.env.AUTHOR_ORIGIN=prior;
      }
    },90_000);
  });
}
