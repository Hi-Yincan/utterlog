import { Check, ChevronRight, Clock3, Mail, MessagesSquare, NotebookPen } from 'lucide-react';
import type { AuthorOverview, CommentBucket } from '../../../shared/api/inbox';
import { Heading, Loader, Problem, timeAgo, useRead, useWorkspace } from './common';
import type { Filter } from './Library';

type Actions={
  go:(bucket:CommentBucket)=>void;
  openLocal:()=>void;
  local:number;
};
type View=Actions & {
  read:ReturnType<typeof useRead<AuthorOverview>>;
  library?:(filter:Filter)=>void;
};
function Tasks({go,local,openLocal,report}:{report:AuthorOverview}&Actions){
  const {pending,deferred,replies,notifications}=report;
  return <div className="tasks">
    <button className="menu-row" onClick={()=>go('pending')}>
      {pending?<MessagesSquare size={19}/>:<Check size={19}/>}
      {pending?'待审评论':'评论已全部处理'}<span className="push"/>
      {pending>0 && <strong>{pending}</strong>}<ChevronRight size={17}/>
    </button>
    {!!deferred && <button className="menu-row" onClick={()=>go('deferred')}><Clock3 size={19}/>
      其中已搁置<span className="push"/><strong>{deferred}</strong><ChevronRight size={17}/>
    </button>}
    {!!replies && <button className="menu-row" onClick={()=>go('draft')}><NotebookPen size={19}/>
      回复草稿<span className="push"/><strong>{replies}</strong><ChevronRight size={17}/>
    </button>}
    {!!local && <button className="menu-row" onClick={openLocal}><NotebookPen size={19}/>
      本机待核对<span className="push"/><strong>{local}</strong><ChevronRight size={17}/>
    </button>}
    {!!notifications && <button className="menu-row" onClick={()=>go('notifications')}><Mail size={19}/>
      通知进度<span className="push"/><strong>{notifications}</strong><ChevronRight size={17}/>
    </button>}
  </div>;
}
const entries=[['post','文章','posts'],['moment','说说','moments'],['draft','草稿','drafts']] as const;
const short=new Intl.NumberFormat('zh-CN',{notation:'compact',maximumFractionDigits:1});
function capacity(bytes:number){
  return bytes===0?'0':bytes<1048576?Math.ceil(bytes/1024)+' KiB':(bytes/1048576).toLocaleString('zh-CN',{maximumFractionDigits:1})+' MiB';
}
function Activity({report,library}:{report:AuthorOverview;library:NonNullable<View['library']>}){
  const {days,zone}=report;
  const recorded=days.filter(d=>d.visits!==null);
  const max=Math.max(1,...days.map(d=>d.visits||0));
  const total=days.reduce((sum,d)=>sum+(d.visits??0),0);
  return <>
    <div className="activity-head">
      <strong>{recorded.length===7?total.toLocaleString('zh-CN')+' 次':'数据不足'}</strong>
      <small>最近 7 个完整日 · {zone}</small>
    </div>
    <ol className="week" aria-label="过去七个完整日的浏览量">
      {days.map(({date,visits})=>{
        const height=visits===null || visits===0 ? 0 : Math.max(3,visits/max*68);
        return <li key={date} aria-label={date+(visits===null?' 记录不完整':' 浏览 '+visits+' 次')}>
          <span>{visits===null?'—':short.format(visits)}</span>
          <svg aria-hidden viewBox="0 0 32 72" preserveAspectRatio="none">
            {visits===null?<path d="M6 70H26" stroke="currentColor" strokeDasharray="3 3" strokeWidth="2"/>:
              <rect x="5" y={70-height} width="22" height={height||2} rx="2" fill="currentColor"/>}
          </svg>
          <time dateTime={date}>{date.slice(5).replace('-','/')}</time>
        </li>;
      })}
    </ol>
    {recorded.length<7 && <p className="help">横线代表记录不完整，不计为零次浏览。</p>}
    <details className="numbers">
      <summary>每日明细</summary>
      <dl>{days.map(({date,visits})=><div key={date}><dt>{date}</dt>
        <dd>{visits===null?'记录不完整':visits.toLocaleString('zh-CN')+' 次'}</dd></div>)}</dl>
    </details>
    <Heading title="站点内容"/>
    <div className="quantities">{entries.map(([filter,title,key])=><button key={key} onClick={()=>library(filter)}>
      <strong>{report[key].toLocaleString('zh-CN')}</strong><span>{title}<ChevronRight size={15}/></span>
    </button>)}</div>
    <p className="help">工作区图片已用 {capacity(report.mediaBytes)}，上限 {capacity(report.mediaLimit)}。移除引用会保留原图。</p>
  </>;
}
export function Overview({read,library,...tasks}:View){
  const {online}=useWorkspace();
  const {data,loading,error,reload}=read;
  return <>
    <Heading title={library?'浏览趋势':'评论'}>{library?
      <button className="plain" onClick={reload} disabled={!online || loading}>更新统计</button>:
      <button className="plain" onClick={()=>tasks.go('pending')}>查看评论<ChevronRight size={16}/></button>}
    </Heading>
    {loading && !data && online && <Loader/>}
    {online && error && <Problem text={error} retry={reload}/>}
    {!online && !data && <p className="help">联网后读取站点信息</p>}
    {data && <>
      {(library || !online || !!error) && <p className="help">上次同步于 {timeAgo(data.asOf,true)}</p>}
      {library && <><Activity report={data} library={library}/><Heading title="评论与待办"/></>}
      <Tasks {...tasks} report={data}/>
    </>}
  </>;
}
