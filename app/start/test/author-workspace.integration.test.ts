import { expect, test } from 'bun:test';
import { generateTotpCode } from '../src/backend/services/auth-security';
import { appRequest, doc, get, integration, openSource, origin, put, request, save, unwrap, uuid, webHeaders, workspace } from './support/author';
import { authorizeApp, findOperation, library, listDevices, login, logout, removeDevice, saveDocument, session } from '../src/server/author';
import { createPost, deletePost, updatePost } from '../src/backend/services/posts';
import { authenticateAuthor, authorized } from '../src/backend/author/sessions';
import { commitOnce } from '../src/backend/author/operations';
import { table } from '../src/backend/config';
import { sql } from '../src/backend/db/client';
import type { AuthorSession, Device, LibraryPage, OperationState, Receipt } from '../../shared/api/author';

integration('作者工作副本与设备', () => {
  const me = workspace();
  test('双端同时首建，同请求只生效一次，同键不同提交拒绝', async () => {
    const key = uuid(), id = uuid();
    const result = await Promise.all([me.a, me.b].map(token => put(token, id, '*', save('只在草稿'), key)));
    expect(result.map(r => r.status)).toEqual([200,200]);
    expect(result.filter(r => r.headers.get('idempotency-replayed') === 'true')).toHaveLength(1);
    expect(await unwrap<Receipt>(result[0])).toEqual(await unwrap<Receipt>(result[1]));
    expect((await put(me.a, id, '*', save('不同'), key)).status).toBe(409);
    expect((await put(me.b, id, '*', save('不同'))).status).toBe(412);
    const found = await unwrap<OperationState>(await findOperation(request('operations/' + key, 'GET', me.a), key));
    expect(found).toMatchObject({ state: 'committed', receipt: { documentId: id, revision: 1 } });
    expect(JSON.stringify(found)).not.toContain('只在草稿');
    expect(await unwrap(await findOperation(request('operations/' + uuid(), 'GET', me.a), uuid()))).toEqual({ state: 'unknown' });
    expect((await get(me.b, id)).headers.get('etag')).toBe(`"${id}.r1"`);
  });
  test('双端抢写，只有一个新版本。库内可以按正文查找，不包含完整稿', async () => {
    const id = uuid();
    expect((await put(me.a, id, '*', save('初稿'))).ok).toBeTrue();
    const result = await Promise.all([me.a,me.b].map((token,i) => put(token,id,1,save('独有搜索词' + i + '文'.repeat(300)))));
    expect(result.map(r => r.status).sort()).toEqual([200,412]);
    expect((await doc(me.a,id)).revision).toBe(2);
    const list = await unwrap<LibraryPage>(await library(request('documents?status=draft&search=独有搜索词', 'GET', me.b)));
    expect(list.items.map(item => item.documentId)).toEqual([id]);
    expect(list.items[0].excerpt.length).toBe(120);
    expect(JSON.stringify(list)).not.toContain('content');
  });
  test('仅本人，严格类型、条件头和写入动作', async () => {
    const id = uuid();
    expect((await put(me.a, id, '*', { ...save('试'), status: 'publish' })).status).toBe(400);
    expect((await saveDocument(request('documents/' + id,'PUT',me.a,save('试')),id)).status).toBe(428);
    expect((await saveDocument(request('documents/' + id,'PUT',me.a,save('试'), { 'if-match': '*', 'idempotency-key': uuid() }),id)).status).toBe(412);
    expect((await get(me.a, uuid())).status).toBe(404);
    expect((await get('', id)).status).toBe(401);
    expect((await session(request('session','GET', me.b, undefined, { origin }))).status).toBe(403);
    expect((await session(request('session','GET', me.b, undefined, { 'x-utterlog-client': 'web' }))).status).toBe(403);
  });
  test('浏览器会话与原生令牌隔离，跨站请求和无 CSRF 写入拒绝', async () => {
    const web = { origin, 'x-utterlog-client': 'web' };
    const cred = { ...me.credentials, platform: 'web' };
    const failed = await login(request('session','POST','',cred,{ ...web, origin:'https://other.example.test' }));
    expect(failed.status).toBe(403);
    const response = await login(request('session','POST','',cred,web));
    const info = await unwrap<AuthorSession>(response);
    expect(info).not.toHaveProperty('token');
    expect(info.csrf).toBeTruthy();
    const setCookie = response.headers.get('set-cookie')!;
    expect(setCookie).toContain('__Host-utterlog-author=');
    for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) expect(setCookie).toContain(attr);
    const cookie = setCookie.split(';')[0];
    expect((await session(request('session','GET','',undefined,{ ...web, cookie,'x-utterlog-csrf':info.csrf! }))).status).toBe(200);
    expect((await session(request('session','GET','',undefined,{ ...web, cookie,'x-utterlog-csrf':'previous-account' }))).status).toBe(401);
    expect((await logout(request('session','DELETE','',undefined,{ ...web, cookie }))).status).toBe(403);
    expect((await logout(request('session','DELETE','',undefined,{ ...web, cookie,'x-utterlog-csrf':info.csrf! }))).status).toBe(200);
    expect((await session(request('session','GET','',undefined,{ ...web, cookie }))).status).toBe(401);
    expect((await session(request('session','GET',me.a))).ok).toBeTrue();
  });
  test('旧后台负号草稿转正，副本保持原 ID，冲突后明确重载。同秒变化也被识别', async () => {
    const post = await createPost({ title:'旧文',content:'原文',slug:uuid(),status:'draft',type:'post' },me.userId);
    expect(post).toBeLessThan(0);
    const id = await openSource(me.a,'post',post);
    expect(await openSource(me.b,'post',post)).toBe(id);
    const published = await updatePost(post,{ content:'电脑发布', status:'publish' });
    expect(published).toBeGreaterThan(0);
    const current = await doc(me.b,id);
    expect(current).toMatchObject({ conflict:true, source:{ id:published,status:'published',draft:{content:'电脑发布'} } });
    expect((await put(me.a,id,1,save('手机修改'))).status).toBe(412);
    expect((await put(me.b,id,1,{ edit:'reload',baseline:current.source!.version })).status).toBe(200);
    expect((await doc(me.a,id)).conflict).toBeFalse();
    await sql.unsafe(`update ${table('posts')} set content='不动时间戳' where id=$1`, [published]);
    expect((await put(me.a,id,2,save('不能覆盖'))).status).toBe(412);
    await deletePost(published);
    expect((await doc(me.b,id)).source?.status).toBe('removed');
    expect((await put(me.a,id,2,save('不能复活'))).status).toBe(412);
  });
  test('私密、密码、定时内容保留原状，不从受限端开放', async () => {
    for (const setting of [{password:'test-only'}, {status:'private'}, {published_at:'2099-12-01T11:00:00'}]) {
      const id = await createPost({ title:'特殊稿', content:'不应返回', slug:uuid(), status:'publish', ...setting },me.userId);
      expect((await put(me.a,uuid(),'*',{ edit:'open',kind:'post',sourceId:id })).status).toBe(409);
    }
  });
  test('中断回滚正文与回执', async () => {
    const actor = await authenticateAuthor(request('session','GET',me.b));
    const key = uuid();
    await expect(commitOnce(actor,key,{},async tx=>{
      await tx.unsafe(`update ${table('users')} set nickname='不提交' where id=$1`, [me.userId]);
      throw new Error('rollback');
    })).rejects.toThrow('rollback');
    expect((await unwrap<AuthorSession>(await session(request('session','GET',me.a)))).name).not.toBe('不提交');
    expect(await unwrap(await findOperation(request('operations/' + key,'GET',me.a),key))).toEqual({state:'unknown'});
  });
  test('桌面新建、保存为草稿与发布均绑定同一篇。过期的桌面提交整体回滚', async () => {
    const documentId = uuid();
    expect((await put(me.a,documentId,'*',save('电脑已核对的副本'))).ok).toBeTrue();
    const work_copy = {documentId,revision:1};
    const draftId = await createPost({title:'桌面新稿',slug:uuid(),content:'保存草稿',status:'draft',work_copy},me.userId);
    const current = await doc(me.b,documentId);
    expect(current).toMatchObject({ revision:2,changed:false,conflict:false,source:{id:draftId,status:'draft'} });
    expect((await put(me.b,documentId,2,save('手机更新'))).ok).toBeTrue();
    await expect(updatePost(draftId,{status:'publish',work_copy:{documentId,revision:2}},me.userId))
      .rejects.toMatchObject({status:412});
    const after = await doc(me.a,documentId);
    expect(after.draft.content).toBe('手机更新');
    expect(after.source?.status).toBe('draft');
    const publishedId = await updatePost(draftId,{content:'核对后发布',status:'publish',work_copy:{documentId,revision:3}},me.userId);
    expect(await doc(me.a,documentId)).toMatchObject({
      revision:4,changed:false,conflict:false,source:{id:publishedId,status:'published'},draft:{content:'核对后发布'},
    });
    await expect(createPost({title:'重复提交',slug:uuid(),content:'重复',status:'draft',work_copy},me.userId))
      .rejects.toMatchObject({status:412});
  });
  test('逐台撤销，先前读取的身份不能再提交，其他设备保持在线', async () => {
    const list = await unwrap<Device[]>(await listDevices(request('devices','GET',me.a)));
    expect(list.find(item=>item.current)?.id).toBe(me.idA);
    expect(list.some(item=>item.id===me.idB)).toBeTrue();
    const actor = await authenticateAuthor(request('session','GET',me.b));
    const revoke = (password: string) => removeDevice(request('devices/'+me.idB+'/revoke','POST',me.a,{ password,label:'二号' }),me.idB);
    expect((await revoke('wrong')).status).toBe(401);
    expect((await revoke(me.credentials.password)).ok).toBeTrue();
    expect((await get(me.b,uuid())).status).toBe(401);
    expect((await put(me.b,uuid(),'*',save('撤销'))).status).toBe(401);
    await expect(authorized(actor, async () => true)).rejects.toThrow('失效');
    expect((await session(request('session','GET',me.a))).ok).toBeTrue();
    await sql.unsafe(`update ${table('users')} set token_version=1 where id=$1`,[me.userId]);
    expect((await session(request('session','GET',me.a))).status).toBe(401);
  });
});

integration('作者登录资格', () => {
  const me = workspace();
  test('网页、设备授权与撤销都检查两步验证。收回管理权限后已有会话和新登录都不可用', async () => {
    const secret = 'JBSWY3DPEHPK3PXP'; // Synthetic fixture shared with auth-security.test.ts.
    await sql.unsafe(`update ${table('users')} set totp_enabled=true, totp_secret=$2 where id=$1`, [me.userId, secret]);
    const web = (code?: string) => login(request('session', 'POST', '', {
      ...me.credentials, platform: 'web', code,
    }, webHeaders));
    const native = (code?: string) => authorizeApp(request('native/authorize', 'POST', '', {
      ...me.credentials, request: appRequest().input, code,
    }, webHeaders));
    const revoke = (code?: string) => removeDevice(request('devices/' + me.idB + '/revoke', 'POST', me.a,
      { password: me.credentials.password, label: '二号', code }), me.idB);
    for (const action of [web, native, revoke]) {
      const missing = await action();
      expect(missing.status).toBe(401);
      expect(missing.headers.has('set-cookie')).toBeFalse();
      expect(await missing.json()).toMatchObject({ error: { code: 'TOTP_REQUIRED' } });
    }
    expect((await session(request('session', 'GET', me.b))).status).toBe(200);
    const valid = await web(generateTotpCode(secret));
    expect(valid.status).toBe(200);
    const cookie = valid.headers.get('set-cookie')!.split(';')[0];
    expect((await native(generateTotpCode(secret))).status).toBe(200);
    expect((await revoke(generateTotpCode(secret))).status).toBe(200);
    expect((await session(request('session', 'GET', me.b))).status).toBe(401);
    await sql.unsafe(`update ${table('users')} set role='user' where id=$1`, [me.userId]);
    expect((await session(request('session', 'GET', '', undefined, { ...webHeaders, cookie }))).status).toBe(401);
    expect((await session(request('session', 'GET', me.a))).status).toBe(401);
    expect((await web(generateTotpCode(secret))).status).toBe(403);
    expect((await native(generateTotpCode(secret))).status).toBe(403);
  });
});
