import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, RotateCw } from 'lucide-react';
import type { ArticleGrowth, GrowthQuery } from '../../../../shared/api/growth';
import type { Success } from '../../../../shared/api/envelope';
import { GrowthTable } from './GrowthRows';
import api from '@/lib/api';

const OpenGrowth = lazy(()=>import('./ReadOnlyGrowth'));
class Guard extends Component<{children:ReactNode;fallback:ReactNode},{failed:boolean}> {
  override state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  override render(){return this.state.failed ? this.props.fallback : this.props.children;}
}
function time(ts:number,zone:string) {
  return new Date(ts*1000).toLocaleString('zh-CN',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
}
const control = 'min-h-11 border border-border px-3 text-xs hover:bg-muted aria-pressed:bg-foreground aria-pressed:text-background';
export default function GrowthPanel() {
  const [expanded,expand]=useState(false);
  const [query,update]=useState<GrowthQuery>({days:'30',sort:'gain',segment:'all'});
  const [report,setReport]=useState<ArticleGrowth | null>(null);
  const [counter,refresh]=useState(0);
  const [failed,fail]=useState(false);
  const [expired,expire]=useState(false);
  const [selected,choose]=useState<number|null>(null);
  const [dynamic,rank]=useState(false);
  useEffect(()=>{
    if (!expanded) return;
    const ctrl=new AbortController();
    setReport(null);
    fail(false);
    expire(false);
    api.get<unknown,Success<ArticleGrowth>>('/analytics/growth',{params:query,signal:ctrl.signal}).then(result=>{
      if (!ctrl.signal.aborted) setReport(result.data);
    }).catch(()=>{ if (!ctrl.signal.aborted) fail(true); });
    return ()=>ctrl.abort();
  },[query,counter,expanded]);
  useEffect(()=>{
    if (!report) return;
    const timer = setTimeout(()=>expire(true),Math.max(0,report.expiresAt*1000-Date.now()));
    return ()=>clearTimeout(timer);
  },[report]);
  const props = report ? {report,selected,choose:(id:number)=>choose(id===selected?null:id)} : null;
  const row = report?.rows.find(r=>r.id===selected);
  const table = props && <GrowthTable {...props}/>;
  const ButtonIcon = expanded ? ChevronUp : ChevronDown;
  return <section className="mb-5 min-w-0 border border-border bg-card">
    <button type="button" aria-expanded={expanded} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-3 text-left" onClick={()=>expand(!expanded)}>
      <span className="text-sm font-semibold">文章阅读变化</span>
      <span className="flex items-center gap-2 text-xs text-muted-foreground">对比两个完整期间<ButtonIcon size={16}/></span>
    </button>
    {expanded && <div className="border-t border-border p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="每期天数">{(['7','30'] as const).map(days=>
          <button type="button" className={control} key={days} aria-pressed={query.days===days} onClick={()=>update({...query,days})}>{days} 天</button>)}</div>
        <div role="group" aria-label="比较方式">{(['gain','rate'] as const).map(sort=>
          <button type="button" className={control} key={sort} aria-pressed={query.sort===sort} onClick={()=>update({...query,sort})}>{sort==='gain'?'净增':'增长率'}</button>)}</div>
        <button type="button" className={control} aria-pressed={query.segment==='blogs'}
          onClick={()=>update({...query,segment:query.segment==='blogs'?'all':'blogs'})}>只看独立博客</button>
        <button type="button" className={control+' ml-auto'} aria-label="刷新文章对比" onClick={()=>refresh(n=>n+1)}><RotateCw size={15}/></button>
      </div>
      {failed ? <p role="alert">暂时无法读取文章统计，请刷新重试。</p> : !report ? <p role="status">正在汇总…</p> :
       expired ? <p role="status">结果已过期。请刷新文章对比。</p> :
       <>
        <div className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-xs leading-5 text-muted-foreground">
          <span>前期 {report.previous.start} 至 {report.previous.end} · 已覆盖 {report.previous.covered}/{query.days} 天</span>
          <span>本期 {report.current.start} 至 {report.current.end} · 已覆盖 {report.current.covered}/{query.days} 天</span>
        </div>
        {report.reason==='no_article_attribution' ? <p className="mb-3 text-sm" role="status">
          暂无文章级来源归因与独立博客分类，无法计算。下方来源图展示全站访问，时间范围随页面顶部筛选。
        </p> : <>
          {report.incomplete && <p className="mb-3 text-xs leading-5" role="status">
            数据不足。采集覆盖不完整的期间不补零、不排名。下表按文章编号排列。
          </p>}
          {report.openUI && !report.incomplete && report.rows.length>0 &&
            <div role="group" aria-label="展示方式" className="mb-2">
              <button type="button" className={control} aria-pressed={!dynamic} onClick={()=>rank(false)}>对照表</button>
              <button type="button" className={control} aria-pressed={dynamic} onClick={()=>rank(true)}>变化排行</button>
            </div>}
          {!report.rows.length ? <p className="py-4 text-sm">期间内没有可比较的文章。</p> :
            props && dynamic && report.openUI && !report.incomplete ?
              <Guard key={report.dataRef} fallback={table}>
                <Suspense fallback={table}><OpenGrowth {...props} selection={{dataRef:report.dataRef,view:'rank'}}/></Suspense>
              </Guard> : table}
          {row && <p role="status" className="mt-3 text-xs">已选择《{row.title}》</p>}
          {report.more && <p className="mt-2 text-xs text-muted-foreground">当前展示前 50 篇。</p>}
        </>}
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          {report.zone} · 只统计完整自然日内的文章浏览次数。覆盖度按站内采集服务的分钟记录计算。<br/>
          {report.lastEventAt ? '最近一次记录 '+time(report.lastEventAt,report.zone)+' · ' : ''}汇总于 {time(report.capturedAt,report.zone)}
        </p>
       </>}
    </div>}
  </section>;
}
