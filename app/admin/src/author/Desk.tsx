import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronRight, Feather, FileText, Plus, MessagesSquare, PanelsTopLeft, Sun, WifiOff } from 'lucide-react';
import type { DocumentKind, LibraryItem } from '../../../shared/api/author';
import { Brand, Loader, Problem, Sheet, WorkspaceContext, useOnline, useRead } from './common';
import { type Writer, dirty } from './drafts';
import { messageOf } from './client';
import { type Filter, Library, Today } from './Library';
import { refFor } from '../../../shared/comment-target';
import type { CommentTarget } from '../../../shared/api/inbox';
import { Inbox, type InboxView } from './Inbox';
import { Overview } from './Overview';
import type { LocalReply } from './replies';
import { Editor } from './Editor';
import { Site, type Theme } from './Site';
import type { Account } from './main';

const sections=[
  ['today','今天',Sun],['library','内容',BookOpen],['new','新建',Plus],['inbox','评论',MessagesSquare],['site','站点',PanelsTopLeft],
] as const;
type Section=Exclude<(typeof sections)[number][0],'new'>;

export function Desk({book,session,archive,api,replies,theme,change,logout}:Account&{
  theme:Theme;change:(theme:Theme)=>void;logout:()=>Promise<void>;
}){
  const [section,select]=useState<Section>(()=>location.hash==='#devices'?'site':'today');
  const [sheet,choose]=useState(false);
  const [filter,selectFilter]=useState<Filter>('');
  const [bucket,selectBucket]=useState<InboxView>('pending');
  const [entries,setEntries]=useState(replies);
  const update=useCallback((target:CommentTarget,value:LocalReply|null)=>setEntries(previous=>{
    const next=new Map(previous);
    if(value)next.set(refFor(target),value);
    else next.delete(refFor(target));
    return next;
  }),[]);
  const [writer,edit]=useState<Writer|null>(null);
  const [opening,wait]=useState(false);
  const [error,note]=useState('');
  const [refresh,reload]=useState(0);
  const invalidate=useCallback(()=>reload(n=>n+1),[]);
  const scroll=useRef<HTMLDivElement>(null);
  const last=useRef<HTMLElement|null>(null);
  const online=useOnline();
  const local=book.all();
  const wasOnline=useRef(online);
  useEffect(()=>{
    if(online && !wasOnline.current)invalidate();
    wasOnline.current=online;
  },[online,invalidate]);
  const read=useRead(()=>api.overview(),String(refresh),true);
  const activate=(current:Writer)=>{
    if(document.activeElement instanceof HTMLElement)last.current=document.activeElement;
    edit(current);
  };
  const create=(kind:DocumentKind)=>{
    choose(false);
    note('');
    activate(book.create(kind));
  };
  const open=async(entry:LibraryItem)=>{
    if(opening || writer)return;
    note('');
    wait(true);
    try{activate(await book.open(entry,online));}
    catch(e){note(messageOf(e));}
    finally{wait(false);}
  };
  const exit=async()=>{
    await book.close();
    edit(null);
    invalidate();
    requestAnimationFrame(()=>last.current?.focus({preventScroll:true}));
  };
  const navigate=(next:Section|'new')=>{
    if(next==='new'){choose(true);return;}
    note('');
    if(next!=='site' && location.hash==='#devices')history.replaceState(null,'',location.pathname+location.search);
    if(next===section)invalidate();
    select(next);
    if(scroll.current)scroll.current.scrollTop=0;
  };
  const go=(next:InboxView)=>{selectBucket(next);navigate('inbox');};
  const library=(next:Filter)=>{selectFilter(next);navigate('library');};
  const tasks={read,go,local:entries.size,openLocal:()=>go('local')};
  return <WorkspaceContext.Provider value={{api,session,online,archive,refresh,invalidate}}>
    <div className="desk" inert={!!writer} aria-hidden={!!writer}>
      <nav aria-label="主要功能">
        <Brand/>
        {sections.map(([id,name,Icon])=><button key={id} className={id==='new'?'new':''}
          disabled={opening} aria-current={section===id?'page':undefined} onClick={()=>navigate(id)}>
          <span><Icon strokeWidth={1.9} size={22}/></span>{name}
        </button>)}
      </nav>
      <main>
        {!online && <div className="banner"><WifiOff size={17}/>离线中，仅显示已读取的内容</div>}
        {!archive.available && <div className="banner">本机存储不可用，离开前请同步或导出。</div>}
        {error && <div className="banner"><Problem text={error}/><button onClick={()=>note('')}>关闭</button></div>}
        {opening && <div className="opening"><Loader label="正在打开稿件…"/></div>}
        <div ref={scroll} className="scroll">
          <div className="page">
            <div hidden={section!=='today'}>
              <Today local={local} open={open} create={()=>choose(true)} library={library}>
                <Overview {...tasks}/>
              </Today>
            </div>
            {section==='library' && <Library local={local} filter={filter} select={selectFilter} open={open}/>}
            {section==='inbox' && <Inbox bucket={bucket} select={selectBucket} entries={entries} update={update}/>}
            {section==='site' && <Site theme={theme} change={change} logout={logout}
              unsaved={local.filter(dirty).length} replies={entries.size}>
              <Overview {...tasks} library={library}/>
            </Site>}
          </div>
        </div>
      </main>
      {sheet && <Sheet title="新建" close={()=>choose(false)}>
        <button className="menu-row" onClick={()=>create('post')}><FileText size={22}/>文章<span className="push"/><ChevronRight size={18}/></button>
        <button className="menu-row" onClick={()=>create('moment')}><Feather size={22}/>说说<span className="push"/><ChevronRight size={18}/></button>
      </Sheet>}
    </div>
    {writer && <Editor writer={writer} key={writer.copy.id} exit={exit} fork={async()=>edit(await book.fork())}/>}
  </WorkspaceContext.Provider>;
}
