import { describe, expect, test } from 'bun:test';
import { AuthorFailure, newKey, type AuthorClient } from '../../admin/src/author/client';
import { replyKey, ReplyPad, type LocalReply } from '../../admin/src/author/replies';
import { memoryArchive } from '../../admin/src/author/vault';
import type { OperationState, Receipt } from '../../shared/api/author';
import { decisionLabel, type CommentDetail } from '../../shared/api/inbox';

const item:CommentDetail={
  kind:'post',id:71,sourceId:32,title:'长路',url:'https://site.test/32',name:'匿名访客',content:'未公开的留言',
  excerpt:'未公开',createdAt:42,status:'pending',deferred:false,hasDraft:false,private:false,notice:null,
  draft:'',version:'a'.repeat(64),answered:false,mayReply:true,mayNotify:true,delivery:null,
};
function setup(){
  let server=item;
  let count=0;
  const archive=memoryArchive();
  archive.available=true;
  const api:Pick<AuthorClient,'comment'|'saveReply'|'previewComment'|'decide'|'receipt'>={
    comment:async()=>server,
    saveReply:async (target,{content,deferred},key)=>{
      if(target.version!==server.version)throw new AuthorFailure(412,'VERSION_CHANGED','有新版');
      server={...server,version:newKey(),draft:content,hasDraft:!!content,deferred};
      return {operationKey:key,action:'draftReply',kind:item.kind,commentId:item.id,version:server.version};
    },
    previewComment:async (target,data)=>({target,...data,site:'https://site.test',confirmation:newKey(),expiresAt:1200}),
    decide:async (target,{action},key)=>{
      count++;
      return {operationKey:key,kind:target.kind,commentId:target.id,
        action:action==='reply' || action==='notify'?action:'moderate',state:'approved'};
    },
    receipt:async()=>({state:'unknown'}),
  };
  const stored=()=>archive.read<LocalReply>(replyKey(item));
  const open=(entry:CommentDetail=server,local?:LocalReply)=>new ReplyPad(api,archive,entry,local,()=>{});
  return {api,archive,stored,open,model:open(),sends:()=>count,server:()=>server};
}

describe('手机端回复草稿与核对',()=>{
  test('同编号的两种回复可独立恢复。存储不带原文或确认令牌',async()=>{
    const {open,archive,model,stored}=setup();
    const second=open({...item,kind:'moment'});
    await model.edit('文章草稿');
    await second.edit('说说草稿');
    expect(await archive.list('reply/')).toHaveLength(2);
    expect(JSON.stringify(await stored())).not.toContain('留言');
    expect(open(item,(await stored())!).text).toBe('文章草稿');
    expect(()=>open(second.item,{...item,text:'不能串联'})).toThrow();
    await model.save(true);
    expect(await stored()).toBeNull();
    expect((await archive.list<LocalReply>('reply/'))[0]?.text).toBe('说说草稿');
    expect(model.item).toMatchObject({draft:'文章草稿',deferred:true,status:'pending'});
    await model.save(false);
    expect(model.item.deferred).toBeFalse();
  });
  test('预览先同步草稿，取消只撤下确认。重复确认只有一次请求',async()=>{
    const {model,sends,server}=setup();
    expect(decisionLabel('reply','pending')).toBe('通过并回复');
    expect(decisionLabel('reply','approved')).toBe('发送回复');
    await model.edit('确认前请保留🌙');
    await model.preview('reply',true);
    expect(model.review?.notify).toBeTrue();
    expect(model.review?.target.draft).toBe(model.text);
    model.cancel();
    expect(server().status).toBe('pending');
    expect(server().draft).toBe('确认前请保留🌙');
    expect(sends()).toBe(0);
    await expect(model.confirm()).rejects.toThrow();
    await model.preview('reply');
    const result=await Promise.allSettled([model.confirm(),model.confirm()]);
    expect(result.map(r=>r.status).sort()).toEqual(['fulfilled','rejected']);
    expect(sends()).toBe(1);
  });
  test('提交后断网，重开页面只查回执，确认密钥不落盘',async()=>{
    const {model,api,open,stored,sends}=setup();
    let state:OperationState={state:'unknown'};
    const send=api.decide;
    api.decide=async(...args)=>{
      const receipt=await send(...args);
      state={state:'committed',receipt};
      throw new Error('timeout');
    };
    await model.edit('回复正文');
    await model.preview('reply');
    const code=model.review!.confirmation;
    await expect(model.confirm()).rejects.toThrow('结果待核实');
    expect(sends()).toBe(1);
    const local=(await stored())!;
    expect(JSON.stringify(local)).not.toContain(code);
    expect(local.waiting?.action).toBe('reply');
    const again=open(undefined,local);
    await expect(again.check(1)).rejects.toThrow('结果待核实');
    await expect(again.preview('reply')).rejects.toThrow();
    await expect(again.confirm()).rejects.toThrow();
    api.receipt=async()=>state;
    await again.check();
    expect(again.receipt?.action).toBe('reply');
    expect(await stored()).toBeNull();
    expect(sends()).toBe(1);
  });
  test('返回另一条评论的回执不能清除本次待核对。过期后重读，仍需明确预览',async()=>{
    const {api,model,stored}=setup();
    const send=api.decide;
    api.decide=async(...args)=>({...await send(...args),kind:'moment'});
    await model.preview('approve');
    await expect(model.confirm()).rejects.toThrow();
    expect(await stored()).not.toBeNull();
    await model.check(1200*1000+1);
    expect(model.waiting).toBeUndefined();
    await expect(model.confirm()).rejects.toThrow();
    expect(model.receipt).toBeNull();
  });
  test('远端草稿改变须核对，读者评论已回复时不能套用本机版本',async()=>{
    const {model,open,stored}=setup();
    await model.edit('手机修改');
    const remote={...item,draft:'电脑修改',version:newKey()};
    const work=open(remote,(await stored())!);
    expect(work.changed).toBeTrue();
    await expect(work.save()).rejects.toThrow();
    await expect(work.preview('approve')).rejects.toThrow();
    await work.reconcile('local');
    expect(work.dirty).toBeTrue();
    expect(work.text).toBe('手机修改');
    const closed=open({...remote,version:newKey(),answered:true,mayReply:false},(await stored())!);
    await expect(closed.reconcile('local')).rejects.toThrow();
    await closed.reconcile('server');
    expect(closed.text).toBe('电脑修改');
    expect(await stored()).toBeNull();
  });
  test('慢网中修改回复，较早的暂存不能清除新输入，也不会预览旧文本',async()=>{
    const {model,api,stored}=setup();
    const gate=Promise.withResolvers<Receipt>();
    api.saveReply=()=>gate.promise;
    await model.edit('早');
    const request=model.preview('reply');
    await model.edit('晚');
    gate.resolve({operationKey:newKey(),action:'draftReply',kind:item.kind,commentId:item.id,version:newKey()});
    await expect(request).rejects.toThrow();
    expect(model.review).toBeNull();
    expect(model.item.draft).toBe('早');
    expect((await stored())?.text).toBe('晚');
  });
  test('本机拒绝写入时不能留下未经跟踪的操作',async()=>{
    const {model,archive,sends}=setup();
    await model.preview('trash');
    archive.write=async()=>{throw new Error('storage');};
    await expect(model.confirm()).rejects.toThrow('本机副本写入失败');
    expect(sends()).toBe(0);
  });
});
