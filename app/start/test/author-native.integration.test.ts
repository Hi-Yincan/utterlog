import { afterEach, expect, test } from 'bun:test';
import { appRequest,integration,origin,request,testDevice,unwrap,webHeaders,workspace } from './support/author';
import { callbackFor,nativeCallback,nativeClient,parseConnect,type AuthorizedCode,type NativeSession } from '../../shared/api/native';
import { authorizeApp,exchangeAppToken,login,logout,removeDevice,session } from '../src/server/author';
import { authenticateAuthor,authorized } from '../src/backend/author/sessions';
import { sql } from '../src/backend/db/client';
import { table } from '../src/backend/config';
import { sha256 } from '../src/backend/author/domain';
import { checkAuthThrottle, resetAuthThrottle } from '../src/server/auth-throttle';

const token=(body:unknown,headers:Record<string,string>={})=>exchangeAppToken(request('native/token','POST','',body,headers));
const refresh=(refresh_token:string)=>token({client_id:nativeClient,grant_type:'refresh_token',refresh_token});
const access=(raw:string)=>request('session','GET',raw);
const read=(raw:string)=>session(access(raw));

test('客户端登记固定、参数无重复、回调带回原状态和精确来源',()=>{
  const {input}=appRequest();
  const hash='#connect?'+new URLSearchParams(input);
  expect(parseConnect(hash)).toEqual(input);
  for(const other of [hash+'&state='+input.state,hash+'&next=unknown',hash.replace('S256','plain'),
    hash.replace('complete','other'),hash.replace('platform=ios','platform=web'),'#connect?'])expect(parseConnect(other)).toBeNull();
  const value={state:input.state,iss:origin,code:'uc_'+'C'.repeat(43),expiresAt:1};
  const callback=new URL(callbackFor(input,value,origin));
  expect(callback.protocol+callback.pathname).toBe(nativeCallback);
  expect(callback.searchParams.get('iss')).toBe(origin);
  expect(callback.searchParams.get('state')).toBe(input.state);
  expect(()=>callbackFor(input,{...value,state:'x'.repeat(43)},origin)).toThrow();
  expect(()=>callbackFor(input,value,'https://other.example.test')).toThrow();
  expect(()=>callbackFor({...input,redirect_uri:'https://other.example.test'} as any,value,origin)).toThrow();
});
test('为登录和交换各自限频，普通作者访问独立',()=>{
  resetAuthThrottle();
  try{
    for(const [path,count] of [['native/authorize',10],['native/token',30]] as const){
      const req=request(path,'POST','');
      for(let i=0;i<count;i++)expect(checkAuthThrottle(req,'192.0.2.55')).toBeNull();
      expect(checkAuthThrottle(req,'192.0.2.55')?.status).toBe(429);
    }
    expect(checkAuthThrottle(request('session','GET',''),'192.0.2.55')).toBeNull();
  }finally{resetAuthThrottle();}
});

integration('原生设备的系统浏览器授权',()=>{
  const me=workspace();
  const approve=(input:unknown,headers:Record<string,string>=webHeaders,password=me.credentials.password)=>
    authorizeApp(request('native/authorize','POST','',{...me.credentials,password,request:input},headers));
  const grant=async()=>{
    const {input,verifier,exchange}=appRequest('macos');
    const response=await approve(input);
    expect(response.headers.has('set-cookie')).toBeFalse();
    expect(response.headers.get('cache-control')).toContain('no-store');
    const data=await unwrap<AuthorizedCode>(response);
    expect(data).toMatchObject({state:input.state,iss:origin});
    expect(data).not.toHaveProperty('access_token');
    return {input,verifier,code:data.code,body:exchange(data.code)};
  };
  afterEach(()=>{process.env.AUTHOR_ORIGIN=origin;process.env.AUTHOR_NATIVE='1';});
  test('只允许作者页面直接验密。禁止原生密码登录、模糊回调和来源混用',async()=>{
    const {input}=appRequest('android');
    expect((await login(request('session','POST','',{...me.credentials,platform:'android'}))).status).toBe(400);
    expect((await login(request('session','POST','',{...me.credentials,platform:'web'}))).status).toBe(403);
    expect((await approve(input,{})).status).toBe(403);
    expect((await approve(input,{...webHeaders,origin:'https://wrong.test'})).status).toBe(403);
    expect((await approve(input,{...webHeaders,cookie:'ambient=1'})).status).toBe(403);
    expect((await approve(input,webHeaders,'wrong')).status).toBe(401);
    for(const field of [{code_challenge_method:'plain'},{redirect_uri:nativeCallback+'/'},{client_id:'other'},
      {code_challenge:'short'},{state:'short'},{platform:'web'}]){
      expect((await approve({...input,...field})).status).toBe(400);
    }
    const {body}=await grant();
    for(const extra of [webHeaders,{cookie:'x=y'},{origin},{authorization:'Bearer other'},{'sec-fetch-site':'same-origin'}]){
      expect((await token(body,extra)).status).toBe(403);
    }
    const prior=await authenticateAuthor(access(me.a));
    process.env.AUTHOR_NATIVE='0';
    await expect(authorized(prior,async()=>true)).rejects.toThrow();
    expect((await approve(input)).status).toBe(404);
    expect((await token(body)).status).toBe(404);
    expect((await read(me.a)).status).toBe(404);
    const web=await login(request('session','POST','',{...me.credentials,platform:'web'},webHeaders));
    expect(web.status).toBe(200);
  });
  test('授权码只在匹配的校验串下兑换一次。凭据与校验串都不以明文入库',async()=>{
    const {code,verifier,body}=await grant();
    const [stored]=await sql.unsafe(`select * from ${table('author_native_grants')} where code_hash=$1`,[sha256(code)]);
    expect(stored).toBeDefined();
    for(const text of [code,verifier,me.credentials.password])expect(JSON.stringify(stored)).not.toContain(text);
    expect((await token({...body,code_verifier:appRequest().verifier})).status).toBe(401);
    expect((await token({...body,redirect_uri:nativeCallback+'?wrong=1'})).status).toBe(400);
    const calls=await Promise.all([token(body),token(body)]);
    expect(calls.map(r=>r.status).sort()).toEqual([200,401]);
    const data=await unwrap<NativeSession>(calls.find(r=>r.ok)!);
    expect(data.expires_in).toBe(900);
    expect(data.session.ownerId).toBe(me.userId);
    expect(data.session).not.toHaveProperty('csrf');
    const [sessionRow]=await sql.unsafe(`select s.secret_hash,f.token_hash from ${table('author_sessions')} s
      join ${table('author_refresh_tokens')} f on s.id=f.device_id where s.id=$1`,[data.session.deviceId]);
    expect(sessionRow).toEqual({secret_hash:sha256(data.access_token),token_hash:sha256(data.refresh_token)});
    expect((await read(data.access_token)).status).toBe(200);
    expect((await read(data.refresh_token)).status).toBe(401);
    expect(await sql.unsafe(`select * from ${table('author_native_grants')} where code_hash=$1`,[sha256(code)])).toHaveLength(0);
  });
  test('授权码过期、改站、账号停用和账号版本变化均阻断兑换',async()=>{
    const {code,body}=await grant();
    await sql.unsafe(`update ${table('author_native_grants')} set expires_at=1 where code_hash=$1`,[sha256(code)]);
    expect((await token(body)).status).toBe(401);
    const current=await grant();
    const before=await testDevice(me.credentials);
    try{
      const elsewhere='https://new-author.example.test';
      process.env.AUTHOR_ORIGIN=elsewhere;
      const req=request('native/token','POST','',current.body);
      expect((await exchangeAppToken(new Request(elsewhere+'/api/v1/author/native/token',req))).status).toBe(401);
      expect((await session(new Request(elsewhere+'/api/v1/author/session',access(before.access_token)))).status).toBe(401);
      process.env.AUTHOR_ORIGIN=origin;
      await sql.unsafe(`update ${table('users')} set status='disabled' where id=$1`,[me.userId]);
      expect((await token(current.body)).status).toBe(401);
      expect((await refresh(before.refresh_token)).status).toBe(401);
      await sql.unsafe(`update ${table('users')} set status='active',token_version=1 where id=$1`,[me.userId]);
      expect((await token(current.body)).status).toBe(401);
      expect((await refresh(before.refresh_token)).status).toBe(401);
    }finally{
      await sql.unsafe(`update ${table('users')} set status='active',token_version=0 where id=$1`,[me.userId]);
    }
  });
  test('刷新替换访问凭据。旧刷新凭据重放撤销整台设备，其他设备不受影响',async()=>{
    const first=await testDevice(me.credentials);
    const actor=await authenticateAuthor(access(first.access_token));
    const next=await unwrap<NativeSession>(await refresh(first.refresh_token));
    expect(next.session.deviceId).toBe(first.session.deviceId);
    expect(next.refresh_expires_at).toBe(first.refresh_expires_at);
    expect(next.access_token).not.toBe(first.access_token);
    expect(next.refresh_token).not.toBe(first.refresh_token);
    expect((await read(first.access_token)).status).toBe(401);
    await expect(authorized(actor,async()=>true)).rejects.toThrow('失效');
    expect((await read(next.access_token)).status).toBe(200);
    expect((await refresh(first.refresh_token)).status).toBe(401);
    expect((await read(next.access_token)).status).toBe(401);
    expect((await refresh(next.refresh_token)).status).toBe(401);
    expect((await read(me.a)).status).toBe(200);
  });
  test('刷新并发只成功一次并阻断暴露的家族，客户端必须合并并发刷新',async()=>{
    const first=await testDevice(me.credentials);
    const results=await Promise.all([refresh(first.refresh_token),refresh(first.refresh_token)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,401]);
    const issued=await unwrap<NativeSession>(results.find(r=>r.ok)!);
    expect((await read(issued.access_token)).status).toBe(401);
    expect((await refresh(issued.refresh_token)).status).toBe(401);
    expect((await read(me.b)).status).toBe(200);
  });
  test('访问到期允许轮换。注销、远程撤销和设备期限阻止轮换',async()=>{
    for(const mode of ['logout','revoke','expires']){
      const info=await testDevice(me.credentials);
      const id=info.session.deviceId;
      await sql.unsafe(`update ${table('author_refresh_tokens')} set access_until=1 where device_id=$1`,[id]);
      expect((await read(info.access_token)).status).toBe(401);
      const next=await unwrap<NativeSession>(await refresh(info.refresh_token));
      if(mode==='logout')expect((await logout(request('session','DELETE',next.access_token))).status).toBe(200);
      if(mode==='revoke')expect((await removeDevice(request('devices/'+id+'/revoke','POST',me.b,{
        password:me.credentials.password,label:me.credentials.label,
      }),id)).status).toBe(200);
      if(mode==='expires')await sql.unsafe(`update ${table('author_sessions')} set expires_at=1 where id=$1`,[id]);
      expect((await read(next.access_token)).status).toBe(401);
      expect((await refresh(next.refresh_token)).status).toBe(401);
    }
  });
});
