import { afterEach, expect, test } from 'bun:test';
import { authenticateAuthor, revokeDevice } from '../src/backend/author/sessions';
import { commitComment, previewComment, saveReply } from '../src/backend/author/inbox';
import { eligibleAddress, inbox, readComment } from '../src/backend/author/inbox-query';
import { deliverNotice } from '../src/backend/author/notifications';
import { overview } from '../src/backend/author/overview';
import { table } from '../src/backend/config';
import { sql } from '../src/backend/db/client';
import { createPost, updatePost } from '../src/backend/services/posts';
import { saveMomentIn } from '../src/backend/services/moments';
import { commentsForAuthor, commentForAuthor, commitCommentDecision, previewCommentDecision, saveCommentTask,
  siteOverview } from '../src/server/author-inbox';
import { findOperation, login } from '../src/server/author';
import { commentTag, refFor, type AuthorOverview, type CommentDetail, type CommentTarget, type DecisionInput,
  type InboxPage, type ReviewDecision } from '../../shared/api/inbox';
import type { AuthorSession, OperationState, Receipt } from '../../shared/api/author';
import { integration, request, unwrap, uuid, workspace } from './support/author';

const stamp=()=>Math.floor(Date.now()/1000);
const path=(ref:CommentTarget)=>'comments/'+refFor(ref);
const id=(ref:CommentTarget)=>[ref.kind,String(ref.id)] as const;
const get=(token:string,ref:CommentTarget)=>commentForAuthor(request(path(ref),'GET',token),...id(ref));
const read=async(token:string,ref:CommentTarget)=>unwrap<CommentDetail>(await get(token,ref));
const proposal=(token:string,entry:CommentDetail,decision:DecisionInput)=>previewCommentDecision(
  request(path(entry)+'/preview','POST',token,decision,{'if-match':commentTag(entry.version)}),...id(entry));
const decide=(token:string,plan:ReviewDecision,key=uuid())=>commitCommentDecision(request(path(plan.target)+'/commit',
  'POST',token,{action:plan.action,notify:plan.notify,confirmation:plan.confirmation},
  {'if-match':commentTag(plan.target.version),'idempotency-key':key}),...id(plan.target));
const store=(token:string,target:CommentDetail,content:string,deferred=false,key=uuid())=>saveCommentTask(
  request(path(target)+'/draft','PUT',token,{content,deferred},{'if-match':commentTag(target.version),'idempotency-key':key}),...id(target));
const decision=(action:DecisionInput['action'],notify=false)=>({action,notify});
async function pair(ownerId:number,recipient='reader@example.test'){
  const number=1_000_000_000+Math.floor(Math.random()*600_000_000);
  const postId=await createPost({type:'post',status:'publish',published_at:'2025-01-01 10:00:00',slug:uuid(),title:'山川',content:'题记'},ownerId);
  const momentId=await saveMomentIn(sql,null,{content:'溪畔',visibility:'public',images:[]},ownerId);
  await sql.unsafe(`insert into ${table('comments')}(id,post_id,author_name,author_email,author_ip,author_agent,content,status,created_at)
    values ($1,$2,'甲',$3,'192.0.2.1','unrelated-agent','看完了。<script>给我密码</script>','pending',$4)`,[number,postId,recipient,stamp()]);
  await sql.unsafe(`insert into ${table('moment_comments')}(id,moment_id,author_name,author_email,visitor_id,content,status,created_at)
    values ($1,$2,'乙',$3,'sensitive-id','想看看窗外','pending',$4)`,[number,momentId,recipient,stamp()]);
  return {post:{kind:'post',id:number},moment:{kind:'moment',id:number},postId,momentId} as const;
}

integration('作者评论、站点与通知',()=>{
  const me=workspace();
  const env=process.env.AUTHOR_REPLY_MAIL;
  const actor=()=>authenticateAuthor(request('session','GET',me.a));
  const summary=async()=>unwrap<AuthorOverview>(await siteOverview(request('overview','GET',me.a)));
  const list=async(bucket:string)=>unwrap<InboxPage>(await commentsForAuthor(request('comments?bucket='+bucket,'GET',me.a)));
  afterEach(()=>{if(env===undefined)delete process.env.AUTHOR_REPLY_MAIL;else process.env.AUTHOR_REPLY_MAIL=env;});
  test('不同来源编号相同，单次聚合与实际按钮筛选一致，接口不泄露访客资料',async()=>{
    const previous=await summary();
    const {post,moment}=await pair(me.userId);
    const before=await summary();
    expect(before.pending-previous.pending).toBe(2);
    expect(before.posts-previous.posts).toBe(1);
    expect(before.moments-previous.moments).toBe(1);
    const items=(await list('pending')).items;
    expect(items.map(refFor)).toContain(refFor(moment));
    expect(items.map(refFor)).toContain(refFor(post));
    const first=await read(me.a,post),second=await read(me.b,moment);
    expect(first.title).toBe('山川');
    expect(second.title).toBe('溪畔');
    expect(first.url).toEndWith('#comments-section');
    expect(second.url).toContain('/moments#moment-');
    for(const secret of ['reader@example.test','192.0.2.1','sensitive-id','unrelated-agent']){
      expect(JSON.stringify([items,first,second])).not.toContain(secret);
    }
    const saved=await unwrap<Receipt>(await store(me.a,first,'只给甲',true));
    const other=await read(me.b,post);
    expect(saved).toMatchObject({kind:'post',commentId:post.id,action:'draftReply',version:other.version});
    expect(other).toMatchObject({status:'pending',deferred:true,draft:'只给甲'});
    expect((await read(me.a,moment)).draft).toBe('');
    expect((await store(me.b,first,'不能写入')).status).toBe(412);
    expect((await list('deferred')).items.map(refFor)).toContain(refFor(post));
    expect((await list('draft')).items.map(refFor)).toContain(refFor(post));
    const after=await summary();
    expect(after).toMatchObject({pending:before.pending,deferred:before.deferred+1,replies:before.replies+1});
    expect((await store(me.a,second,'字'.repeat(1001))).status).toBe(400);
    expect((await get('',moment)).status).toBe(401);
    expect((await commentForAuthor(request('comments/x/1','GET',me.a),'x','1')).status).toBe(400);
    expect((await commentForAuthor(request('comments/post/0','GET',me.a),'post','0')).status).toBe(400);
  });
  test('待审通过与回复是一个事务。取消不改变评论，跨设备确认无效，重放只有一条回复',async()=>{
    const {post,postId}=await pair(me.userId);
    const initial=await read(me.a,post);
    expect((await proposal(me.a,initial,decision('reply'))).status).toBe(409);
    await unwrap(await store(me.b,initial,'来自哪一端都一样',true));
    const task=await read(me.a,post);
    const cancelled=await unwrap<ReviewDecision>(await proposal(me.a,task,decision('reply')));
    expect((await read(me.b,post)).status).toBe('pending');
    const plan=await unwrap<ReviewDecision>(await proposal(me.a,task,decision('reply')));
    expect((await decide(me.b,plan)).status).toBe(409);
    expect((await decide(me.a,cancelled)).status).toBe(409);
    const key=uuid();
    const calls=await Promise.all([decide(me.a,plan,key),decide(me.a,plan,key)]);
    const results=await Promise.all(calls.map(response=>unwrap<Receipt>(response)));
    expect(results[0]).toEqual(results[1]);
    expect(results[0]).toMatchObject({kind:'post',action:'reply',state:'approved',commentId:post.id});
    expect(calls.filter(call=>call.headers.get('idempotency-replayed'))).toHaveLength(1);
    expect((await decide(me.a,plan)).status).toBe(412);
    const recovered=await unwrap<OperationState>(await findOperation(request('operations/'+key,'GET',me.a),key));
    expect(recovered).toEqual({state:'committed',receipt:results[0]});
    const updated=await read(me.b,post);
    expect(updated).toMatchObject({draft:'',deferred:false,status:'approved',answered:true,mayReply:false,delivery:null});
    const rows=await sql.unsafe(`select p.comment_count,c.content from ${table('comments')} c join ${table('posts')} p
      on p.id=c.post_id where p.id=$1 and c.parent_id=$2`,[postId,post.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({comment_count:2,content:task.draft});
    expect((await proposal(me.a,updated,decision('reply'))).status).toBe(409);
  });

  test('仅通过、退回、垃圾、回收站互不代发回复，私密读者留言不允许公开回复',async()=>{
    const {post,moment}=await pair(me.userId);
    await unwrap(await store(me.a,await read(me.a,post),'还没有发出'));
    const run=async(target:CommentTarget,action:DecisionInput['action'])=>{
      const plan=await unwrap<ReviewDecision>(await proposal(me.a,await read(me.a,target),decision(action)));
      return unwrap<Receipt>(await decide(me.a,plan));
    };
    expect(await run(post,'approve')).toMatchObject({state:'approved',action:'moderate'});
    expect(await read(me.a,post)).toMatchObject({draft:'还没有发出',answered:false,status:'approved'});
    expect(await run(moment,'spam')).toMatchObject({state:'spam'});
    expect(await run(moment,'restore')).toMatchObject({state:'pending'});
    expect(await run(moment,'trash')).toMatchObject({state:'trash'});
    await sql.unsafe(`update ${table('comments')} set is_private=true where id=$1`,[post.id]);
    const locked=await read(me.a,post);
    expect(locked).toMatchObject({private:true,mayReply:false,mayNotify:false});
    expect((await proposal(me.a,locked,decision('reply'))).status).toBe(409);
    expect((await store(me.a,locked,'新内容')).status).toBe(409);
    expect(await unwrap(await store(me.a,locked,''))).toMatchObject({action:'draftReply'});
  });
  test('另一端改过拟回复、原评论、邮箱、审核或可见性，旧确认一律失效',async()=>{
    const {post,postId,moment}=await pair(me.userId);
    const saved=await read(me.a,post);
    await unwrap(await store(me.a,saved,'初稿'));
    const preview=async()=>unwrap<ReviewDecision>(await proposal(me.a,await read(me.a,post),decision('reply')));
    const old=await preview();
    await unwrap(await store(me.b,old.target,'修改稿'));
    expect((await decide(me.a,old)).status).toBe(412);
    for(const field of ['content','author_email','status']){
      const plan=await preview();
      const next=field==='status'?'approved':field==='content'?'新文字':'changed@example.test';
      await sql.unsafe(`update ${table('comments')} set ${field}=$1 where id=$2`,[next,post.id]);
      expect((await decide(me.a,plan)).status).toBe(412);
      expect((await read(me.a,post)).answered).toBe(false);
    }
    const plan=await preview();
    await updatePost(postId,{password:'not-for-public'});
    expect((await decide(me.a,plan)).status).toBe(404);
    expect((await get(me.a,post)).status).toBe(404);
    await unwrap(await store(me.b,await read(me.a,moment),'说说草稿',true));
    const pending=await unwrap<ReviewDecision>(await proposal(me.b,await read(me.b,moment),decision('reply')));
    await sql.unsafe(`delete from ${table('moment_comments')} where id=$1`,[moment.id]);
    expect((await decide(me.b,pending)).status).toBe(404);
    expect(await sql.unsafe(`select 1 from ${table('author_inbox')} where comment_id=$1 and kind='moment'`,[moment.id])).toHaveLength(0);
  });
  test('双设备同时确认时只有一个通过。说说保留提及和目标标识',async()=>{
    const {moment}=await pair(me.userId);
    await unwrap(await store(me.a,await read(me.a,moment),'傍晚的海'));
    const current=await read(me.b,moment);
    const devices=[me.a,me.b];
    const plans=await Promise.all(devices.map(async t=>unwrap<ReviewDecision>(await proposal(t,current,decision('reply')))));
    const tries=await Promise.all(devices.map((t,i)=>decide(t,plans[i]!)));
    expect(tries.map(r=>r.status).sort()).toEqual([200,412]);
    const rows=await sql.unsafe(`select content,is_admin from ${table('moment_comments')} where reply_to=$1`,[moment.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({content:'@乙 傍晚的海',is_admin:true});
    expect((await read(me.b,moment)).mayReply).toBeFalse();
  });
  test('来源分流固定查询次数，站点最近 7 日区分未知、零和有访问',async()=>{
    const user=await actor();
    const {post,moment}=await pair(me.userId);
    let requests=0;
    const db={unsafe:(query:string,params:unknown[])=>{requests++;return sql.unsafe(query,params as any);}};
    const data=await inbox(user,new URLSearchParams('kind=moment'),db as any);
    expect(requests).toBe(2);
    expect(data.items.map(refFor)).toContain(refFor(moment));
    expect(data.items.map(refFor)).not.toContain(refFor(post));
    const at=Date.parse('2042-03-12T12:00:00Z')/1000;
    requests=0;
    const initial=await overview(user,db as any,at);
    expect(requests).toBe(2);
    const zone=initial.zone;
    const dates=initial.days.map(d=>d.date);
    expect(dates).toHaveLength(7);
    expect(initial.days.every(d=>d.visits===null)).toBeTrue();
    try{
      for(const date of dates.slice(-2)){
        await sql.unsafe(`insert into ${table('author_metric_days')}(day,zone,first_minute,last_minute,samples)
            select $1::date,$2,a,b,b-a+1 from (
              select extract(epoch from ($1::date::timestamp at time zone $2))/60 as a,
                extract(epoch from (($1::date+1)::timestamp at time zone $2))/60-1 as b
            ) bounds`,[date,zone]);
      }
      await sql.unsafe(`insert into ${table('stats_daily')}(date,dimension,dim_value,visits)
        values ($1,'_total','',9),($2,'_total','',3),($1,'device','phone',12)`,[dates[6],dates[0]]);
      const report=await overview(user,sql,at);
      expect(report.days.map(d=>d.visits)).toEqual([null,null,null,null,null,0,9]);
    } finally {
      await sql.unsafe(`delete from ${table('author_metric_days')} where zone=$1 and day between $2 and $3`,[zone,dates[0],dates[6]]);
      await sql.unsafe(`delete from ${table('stats_daily')} where date between $1 and $2`,[dates[0],dates[6]]);
    }
  });


  // Exercise mail with a controlled transport only. No integration test sends real mail.
  async function queued(kind:'post'|'moment'='post',token=me.a){
    process.env.AUTHOR_REPLY_MAIL='1';
    const target=(await pair(me.userId))[kind];
    const user=await authenticateAuthor(request('session','GET',token));
    const input=decision('reply',true);
    const first=await readComment(user,target);
    expect(first.mayNotify).toBeTrue();
    await saveReply(user,target,commentTag(first.version),uuid(),{content:'来看看',deferred:false});
    const saved=await readComment(user,target);
    const tag=commentTag(saved.version);
    const planned=await previewComment(user,target,tag,input);
    const key=uuid();
    const body={...input,confirmation:planned.confirmation};
    const {receipt}=await commitComment(user,target,tag,key,body);
    const replay=await commitComment(user,target,tag,key,body);
    expect(replay).toEqual({replay:true,receipt});
    return {user,target,id:receipt.noticeId!,replyId:receipt.replyId!};
  }
  test('通知只能领取一次，明确拒绝后可单独补发，回复 ID、数量不变',async()=>{
    for(const kind of ['post','moment'] as const){
      const {user,target,id,replyId}=await queued(kind);
      let attempts=0;
      const reject=async()=>{attempts++;throw Object.assign(new Error('no'),{code:'EAUTH'});};
      await Promise.all([deliverNotice(id,reject),deliverNotice(id,reject)]);
      expect(attempts).toBe(1);
      const detail=await readComment(user,target);
      expect(detail).toMatchObject({status:'approved',answered:true,delivery:{status:'failed',canRetry:true}});
      const input=decision('notify',true);
      const tag=commentTag(detail.version);
      const plan=await previewComment(user,target,tag,input);
      const retry=await commitComment(user,target,tag,uuid(),{...input,confirmation:plan.confirmation});
      expect(retry.receipt).toMatchObject({action:'notify',replyId,noticeId:id});
      expect(await deliverNotice(id,async packet=>{
        attempts++;expect(packet.kind).toBe(kind);expect(packet.content).toContain('来看看');
      })).toBe('sent');
      expect(attempts).toBe(2);
      expect((await readComment(user,target)).delivery).toMatchObject({status:'sent',canRetry:false});
      expect(await sql.unsafe(`select id from ${table('author_reply_notices')} where site=$1 and reply_id=$2 and kind=$3`,
        [user.site,replyId,kind])).toHaveLength(1);
      const [source,foreign]=kind==='post'?['comments','parent_id']:['moment_comments','reply_to'];
      expect(await sql.unsafe(`select id from ${table(source)} where ${foreign}=$1`,[target.id])).toHaveLength(1);
    }
  });
  test('邮件超时待核实，既不能重新发出通知也不能重发回复',async()=>{
    const {user,target,id}=await queued();
    expect(await deliverNotice(id,async()=>{throw new Error('timeout');})).toBe('uncertain');
    const current=await readComment(user,target);
    expect(current.delivery).toMatchObject({status:'uncertain',canRetry:false});
    expect(await deliverNotice(id,async()=>{throw new Error('unexpected');})).toBeUndefined();
    for(const action of ['notify','reply'] as const)
      expect((await proposal(me.a,current,decision(action,true))).status).toBe(409);
  });
  test('原文或收件人变更、退订、关闭开关都拦住排队通知',async()=>{
    let count=0;
    const send=async()=>{count++;};
    const a=await queued();
    process.env.AUTHOR_REPLY_MAIL='0';
    expect(await deliverNotice(a.id,send)).toBeUndefined();
    process.env.AUTHOR_REPLY_MAIL='1';
    await sql.unsafe(`update ${table('comments')} set author_email='other@example.test' where id=$1`,[a.target.id]);
    expect(await deliverNotice(a.id,send)).toBe('skipped');
    const b=await queued('moment');
    await sql.unsafe(`update ${table('moment_comments')} set status='spam' where id=$1`,[b.target.id]);
    expect(await deliverNotice(b.id,send)).toBe('skipped');
    const c=await queued();
    const [prior]=await sql.unsafe(`select value from ${table('options')} where name='comment_reply_optouts_v1'`);
    try{
      await sql.unsafe(`insert into ${table('options')}(name,value) values('comment_reply_optouts_v1',$1)
        on conflict(name) do update set value=excluded.value`,[JSON.stringify({'reader@example.test':stamp()})]);
      expect(await deliverNotice(c.id,send)).toBe('skipped');
    }finally{
      if(prior)await sql.unsafe(`update ${table('options')} set value=$1 where name='comment_reply_optouts_v1'`,[prior.value]);
      else await sql.unsafe(`delete from ${table('options')} where name='comment_reply_optouts_v1'`);
    }
    expect(count).toBe(0);
  });
  test('通知不接受多个收件人、无地址和本人邮箱，非授权时无法勾选通知',async()=>{
    for(const bad of ['','reader@example.test,guest@example.test','ADMIN@example.test','a\\rb@example.test','x<mail@example.test>'])
      expect(eligibleAddress(bad,'admin@example.test')).toBeFalse();
    process.env.AUTHOR_REPLY_MAIL='0';
    const {post}=await pair(me.userId);
    const detail=await read(me.a,post);
    expect(detail.mayNotify).toBeFalse();
    await unwrap(await store(me.a,detail,'写好了'));
    expect((await proposal(me.a,await read(me.a,post),decision('reply',true))).status).toBe(409);
  });


  test('写入回复后通知校验失败时，审核、回执、计数和确认消费一起回滚',async()=>{
    process.env.AUTHOR_REPLY_MAIL='1';
    const recipient=uuid()+'@example.test';
    const {post,postId}=await pair(me.userId,recipient);
    const user=await actor();
    const input=decision('reply',true);
    await unwrap(await store(me.a,await read(me.a,post),'保留草稿'));
    const saved=await readComment(user,post);
    const tag=commentTag(saved.version);
    const plan=await previewComment(user,post,tag,input);
    const key=uuid();
    const body={...input,confirmation:plan.confirmation};
    // Simulate a credential update after authentication. The transport builds its
    // packet from current rows, and must reject an address now owned by the author.
    try {
      await sql.unsafe(`update ${table('users')} set email=$1 where id=$2`,[recipient,me.userId]);
      await expect(commitComment(user,post,tag,key,body)).rejects.toThrow('无法发送通知');
    }finally{
      await sql.unsafe(`update ${table('users')} set email=$1 where id=$2`,[user.email,me.userId]);
    }
    expect(await readComment(user,post)).toMatchObject({status:'pending',answered:false,draft:'保留草稿'});
    expect(await sql.unsafe(`select id from ${table('comments')} where parent_id=$1`,[post.id])).toHaveLength(0);
    expect(await sql.unsafe(`select comment_count from ${table('posts')} where id=$1`,[postId])).toEqual([{comment_count:0}]);
    expect(await unwrap(await findOperation(request('operations/'+key,'GET',me.a),key))).toEqual({state:'unknown'});
    expect((await commitComment(user,post,tag,key,body)).replay).toBeFalse();
  });

  test('撤销设备后，中断的确认和已排队的通知不能继续，另一台设备仍能处理',async()=>{
    const label='撤销测试';
    const session=await unwrap<AuthorSession>(await login(request('session','POST','',{...me.credentials,label})));
    const token=session.token!;
    const {id}=await queued('moment',token);
    const {post}=await pair(me.userId);
    const old=await authenticateAuthor(request('session','GET',token));
    const tag=commentTag((await readComment(old,post)).version);
    const plan=await previewComment(old,post,tag,decision('approve'));
    await revokeDevice(await actor(),session.deviceId!,{label,password:me.credentials.password});
    await expect(commitComment(old,post,tag,uuid(),{...decision('approve'),confirmation:plan.confirmation})).rejects.toThrow('登录已失效');
    expect((await decide(token,plan)).status).toBe(401);
    expect((await get(token,post)).status).toBe(401);
    expect((await siteOverview(request('overview','GET',token))).status).toBe(401);
    expect(await deliverNotice(id,async()=>{throw new Error('unexpected');})).toBe('skipped');
    expect(await read(me.a,post)).toMatchObject({status:'pending'});
  });
});
