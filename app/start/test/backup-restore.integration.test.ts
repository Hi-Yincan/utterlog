import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractBackupZip, readBackupZipEntries } from '../src/backend/backup/zip-safety';
import { config } from '../src/backend/config';
import { initDb, sql } from '../src/backend/db/client';

const integration = process.env.UTTERLOG_RESTORE_INTEGRATION_DB === '1' ? describe : describe.skip;

integration('database bootstrap and backup restore', () => {
  let safeDatabase = false;
  let root: string;
  let uploads: string;
  let content: string;
  let backups: string;
  let upload: string;
  let extraUpload: string;
  let contentFile: string;
  let untouched: string;
  let archive: File;
  let backup: typeof import('../src/backend/routes/backup');

  async function archiveState(title: string) {
    await sql`update public.ul_posts set title = ${title}`;
    await writeFile(upload, title);
    await writeFile(contentFile, title);
  }

  async function expectOriginalSite() {
    expect(await sql`select title from public.ul_posts`).toEqual([{ title: 'live post' }]);
    expect(await sql`select last_value::text as value, is_called from public.ul_posts_id_seq`).toEqual([{ value: '220', is_called: true }]);
    expect(await sql`select name from public.migrations`).toEqual([{ name: 'outside Utterlog' }]);
    expect(await readFile(upload, 'utf8')).toBe('live post');
    expect(await readFile(contentFile, 'utf8')).toBe('live post');
    expect(await readFile(untouched, 'utf8')).toBe('untouched');
    // readdir 返回顺序取决于文件系统的目录项顺序，CI runner 上不保证稳定；
    // 只断言恢复后的文件集合，不依赖它们的排列顺序。
    expect((await readdir(uploads)).sort()).toEqual(['image.txt', 'untouched.txt']);
    expect((await readdir(content)).sort()).toEqual(['theme.txt']);
    expect((await readdir(backups)).every((name) => name.endsWith('.zip'))).toBe(true);
  }

  beforeAll(async () => {
    const [connection] = await sql`select current_database() as database, rolsuper, rolcreatedb from pg_roles where rolname = current_user`;
    if (connection.database !== 'utterlog_restore_test' || config.dbPrefix !== 'ul_') {
      throw new Error('Restore integration tests require a disposable utterlog_restore_test database with DB_PREFIX=ul_');
    }
    safeDatabase = true;
    expect(connection).toMatchObject({ rolsuper: false, rolcreatedb: false });
    const [vector] = await sql`select oid::text, pg_get_userbyid(extowner) as owner from pg_extension where extname = 'vector'`;
    expect(vector?.owner).toBeDefined();
    expect(vector.owner).not.toBe(config.dbUser);
    await sql`create table public.migrations (name text not null)`;
    await sql`insert into public.migrations values ('outside Utterlog')`;
    await sql`create index idx_media_sync_provenance on public.migrations (name)`;

    // A name conflict partway through bootstrap must leave both the conflicting
    // table and the schema exactly as they were before the attempt.
    await sql`create table public.ul_media (marker text not null)`;
    await sql`insert into public.ul_media values ('existing media')`;
    await expect(initDb()).rejects.toThrow('schema bootstrap failed');
    expect(await sql`select marker from public.ul_media`).toEqual([{ marker: 'existing media' }]);
    expect(await sql`select to_regclass('public.ul_access_logs') as relation`).toEqual([{ relation: null }]);
    await sql`drop table public.ul_media`;

    expect(await initDb()).toBe(true);
    expect(await sql`select oid::text, pg_get_userbyid(extowner) as owner from pg_extension where extname = 'vector'`).toEqual([vector]);
    expect(await sql`select name from public.migrations`).toEqual([{ name: 'outside Utterlog' }]);
    expect(await sql`select to_regclass('public.idx_media_sync_provenance')::text as name`).toEqual([{ name: 'idx_media_sync_provenance' }]);

    root = await mkdtemp(join(tmpdir(), 'utterlog-restore-test-'));
    uploads = config.uploadDir = join(root, 'uploads');
    content = config.contentDir = join(root, 'content');
    backups = process.env.BACKUP_DIR = join(root, 'backups');
    upload = join(uploads, 'image.txt');
    extraUpload = join(uploads, 'nested', '新文件.txt');
    contentFile = join(content, 'theme.txt');
    untouched = join(uploads, 'untouched.txt');
    await mkdir(join(uploads, 'nested'), { recursive: true });
    await mkdir(content);
    await writeFile(extraUpload, 'from backup');
    backup = await import('../src/backend/routes/backup');

    const [user] = await sql`insert into public.ul_users (username, email, password)
      values ('test', 'test@example.test', 'test') returning id`;
    await sql`insert into public.ul_posts (title, slug, author_id, content)
      values ('draft', 'test', ${user.id}, ${'a line\nwith a tab\tand 中文'})`;
    await sql`select setval('public.ul_posts_id_seq', 101)`;
    await sql`insert into public.ul_author_sessions (id,site,owner_id,secret_hash,token_version,platform,label,issued_at,last_seen,expires_at)
      values (gen_random_uuid(),'https://example.test',${user.id},'not-a-token',0,'ios','test',1,1,2000000000)`;
    await sql`insert into public.ul_author_refresh_tokens (token_hash,device_id,issuer,access_until)
      select 'test-refresh',id,'https://device.example.test',2000000000 from public.ul_author_sessions`;
    await sql`insert into public.ul_author_native_grants
      (code_hash,site,issuer,owner_id,token_version,platform,label,challenge,expires_at)
      select 'test-grant',site,'https://device.example.test',owner_id,token_version,'ios',label,'fixture',2000000000
      from public.ul_author_sessions`;
    await sql`insert into public.ul_author_documents (document_id,site,owner_id,kind,draft,updated_at)
      values (gen_random_uuid(),'https://example.test',${user.id},'post','{"content":"backup-draft"}'::jsonb,1)`;
    await sql`insert into public.ul_author_pictures
      (id,owner_id,site,source_hash,created_at,width,height,size,data)
      values (gen_random_uuid(),${user.id},'https://example.test','test-image',1,1,1,4,decode('00ff120a','hex'))`;
    await sql`insert into public.ul_author_picture_refs (picture_id,document_id)
      select p.id,d.document_id from public.ul_author_pictures p cross join public.ul_author_documents d`;
    for(const [i,mode] of ['queued','sending','failed','sent','skipped'].entries()) {
      const [parent]=await sql`insert into public.ul_comments (post_id,author_name,content)
        select id,'访客',${mode} from public.ul_posts returning id`;
      const [reply]=await sql`insert into public.ul_comments (post_id,parent_id,user_id,author_name,content)
        select id,${parent.id},${user.id},'本人','已回复' from public.ul_posts returning id`;
      await sql`insert into public.ul_author_inbox (site,owner_id,kind,comment_id,revision,reply_id,updated_at)
        values ('https://example.test',${user.id},'post',${parent.id},1,${reply.id},1)`;
      await sql`insert into public.ul_author_reply_notices
        (id,site,owner_id,kind,comment_id,reply_id,device_id,fingerprint,status,attempts,updated_at)
        select gen_random_uuid(),site,owner_id,'post',${parent.id},${reply.id},id,'test',${mode},1,${i} from public.ul_author_sessions`;
    }
    await archiveState('backed-up post');
    const created = await backup.createBackupPayload();
    archive = new File([await readFile(created.path)], created.filename);

    await archiveState('live post');
    await sql`select setval('public.ul_posts_id_seq', 220)`;
    await rm(join(uploads, 'nested'), { recursive: true });
    await writeFile(untouched, 'untouched');
  }, 15_000);

  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    if (safeDatabase) await sql.end({ timeout: 2 });
  });

  test('a concurrent backup task prevents a second export or restore', async () => {
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('utterlog:backup'))`;
      await expect(backup.createBackupPayload()).rejects.toMatchObject({ status: 409, code: 'BACKUP_BUSY' });
      await expect(backup.importBackupFile(archive)).rejects.toMatchObject({ status: 409, code: 'BACKUP_BUSY' });
    });
    await expectOriginalSite();
  });

  test('a malformed database row leaves the original data and files intact', async () => {
    const corrupt = join(root, 'corrupt');
    await extractBackupZip(readBackupZipEntries(await archive.bytes()), corrupt);
    const sqlPath = join(corrupt, 'database.sql');
    const dump = await readFile(sqlPath, 'utf8');
    const brokenDump = dump.replace(/(^COPY public\.ul_posts .*\n)\d+\t/m, '$1invalid-id\t');
    expect(brokenDump).not.toBe(dump);
    await writeFile(sqlPath, brokenDump);
    const invalid = join(root, 'invalid.zip');
    expect(Bun.spawnSync(['zip', '-qD', invalid, 'database.sql', 'uploads/image.txt', 'uploads/nested/新文件.txt', 'content/theme.txt'], { cwd: corrupt }).exitCode).toBe(0);

    await expect(backup.importBackupFile(new File([await readFile(invalid)], 'invalid.zip'))).rejects.toMatchObject({ code: 'RESTORE_ERROR' });
    await expectOriginalSite();
  });

  test('a failure at commit restores files already switched and rolls back database and sequences', async () => {
    await sql`create function public.reject_restore() returns trigger language plpgsql as $$
      begin
        if new.title = 'backed-up post' then raise exception 'test failure at commit'; end if;
        return new;
      end
    $$`;
    await sql`create constraint trigger reject_restore after insert on public.ul_posts
      deferrable initially deferred for each row execute function public.reject_restore()`;
    try {
      await expect(backup.importBackupFile(archive)).rejects.toMatchObject({ code: 'RESTORE_ERROR' });
      await expectOriginalSite();
    } finally {
      await sql`drop trigger reject_restore on public.ul_posts`;
      await sql`drop function public.reject_restore()`;
    }
  });

  test('a backup from the normal export flow restores into an initialized site', async () => {
    expect(await backup.importBackupFile(archive)).toMatchObject({ restored: true, db_restored: true, files: 4 });
    expect(await sql`select id from public.ul_author_sessions`).toHaveLength(0);
    expect(await sql`select device_id from public.ul_author_refresh_tokens`).toHaveLength(0);
    expect(await sql`select code_hash from public.ul_author_native_grants`).toHaveLength(0);
    const restored=await sql`select n.device_id,n.status from public.ul_author_reply_notices n
      join public.ul_author_inbox i on i.post_target=n.comment_id and i.kind=n.kind and i.reply_id=n.reply_id
      order by n.updated_at`;
    expect(restored.map(row=>row.device_id)).toEqual([null,null,null,null,null]);
    expect(restored.map(row=>row.status)).toEqual(['skipped','uncertain','uncertain','sent','skipped']);
    expect(await sql`select encode(p.data,'hex') as data from public.ul_author_pictures p
      join public.ul_author_picture_refs r on r.picture_id=p.id`).toEqual([{data:'00ff120a'}]);
    expect(await sql`select draft->>'content' as content from public.ul_author_documents`).toEqual([{ content: 'backup-draft' }]);
    expect(await sql`select title, content from public.ul_posts`).toEqual([{ title: 'backed-up post', content: 'a line\nwith a tab\tand 中文' }]);
    expect(await sql`select nextval('public.ul_posts_id_seq')::text as id`).toEqual([{ id: '102' }]);
    expect(await sql`select name from public.migrations`).toEqual([{ name: 'outside Utterlog' }]);
    expect(await readFile(upload, 'utf8')).toBe('backed-up post');
    expect(await readFile(contentFile, 'utf8')).toBe('backed-up post');
    expect(await readFile(extraUpload, 'utf8')).toBe('from backup');
    expect(await readFile(untouched, 'utf8')).toBe('untouched');
  });
});
