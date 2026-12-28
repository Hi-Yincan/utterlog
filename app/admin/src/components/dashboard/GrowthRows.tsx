import type { ArticleGrowth, GrowthRow } from '../../../../shared/api/growth';

export type GrowthProps = { report: ArticleGrowth; selected: number | null; choose: (id:number) => void };
const number = (x: number | null) => x === null ? '—' : x.toLocaleString('zh-CN');
function signed(x: number | null) { return x && x > 0 ? '+' + number(x) : number(x); }
export function rate(row: GrowthRow) {
  if (row.state === 'new') return '新增';
  if (row.state === 'empty') return '无基数';
  if (row.state === 'insufficient' || row.percent === null) return '数据不足';
  const percent = row.percent.toLocaleString('zh-CN',{maximumFractionDigits:1});
  return (row.percent > 0 ? '+' : '') + percent + '%';
}
function SelectPost({row,props}:{row:GrowthRow;props:GrowthProps}) {
  return <button type="button" className="min-h-11 max-w-full text-left font-medium break-words text-foreground underline-offset-4 hover:underline aria-pressed:underline"
    aria-pressed={row.id === props.selected} onClick={()=>props.choose(row.id)}>{row.title || '无标题文章'}</button>;
}
export function GrowthTable(props: GrowthProps) {
  return <div className="max-h-96 overflow-auto" role="region" aria-label="文章浏览量对照表" tabIndex={0}>
    <table className="w-full text-right text-xs tabular-nums">
      <caption className="sr-only">两个完整期间的文章浏览量，按{props.report.incomplete?'文章编号':props.report.query.sort==='rate'?'增长率':'净增'}排列</caption>
      <thead className="sticky top-0 bg-muted text-muted-foreground">
        <tr>{['文章','前期','本期','净增','增长率'].map((s,i)=><th scope="col" key={s}
          className={'px-2 py-2 font-medium whitespace-nowrap ' + (i===0?'text-left':'')}>{s}</th>)}</tr>
      </thead>
      <tbody>{props.report.rows.map(row=><tr className="border-b border-border last:border-0 aria-selected:bg-muted/70" aria-selected={row.id===props.selected} key={row.id}>
        <th className="min-w-36 px-2 text-left" scope="row"><SelectPost row={row} props={props}/></th>
        <td className="px-2">{number(row.previous)}</td><td className="px-2">{number(row.current)}</td>
        <td className="px-2 font-medium">{signed(row.delta)}</td><td className="px-2 whitespace-nowrap">{rate(row)}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function GrowthRank(props: GrowthProps) {
  const byRate = props.report.query.sort === 'rate';
  const metric = (r:GrowthRow)=>byRate?r.percent:r.delta;
  const high = Math.max(1,...props.report.rows.map(r=>metric(r) ?? 0));
  return <ol className="m-0 max-h-96 list-none overflow-y-auto p-0 tabular-nums" aria-label="文章浏览量比较">
    {props.report.rows.map((r,i)=>{
      const value=metric(r);
      const ranked = value !== null && value > 0;
      return <li key={r.id} className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-border py-2 text-xs last:border-0">
        <span className="text-muted-foreground">{ranked ? String(i+1).padStart(2,'0') : '—'}</span>
        <div><SelectPost row={r} props={props}/>
          <p className="text-muted-foreground">前期 {number(r.previous)} · 本期 {number(r.current)}</p>
        </div>
        <div className="text-right"><strong className="font-semibold">{byRate?rate(r):signed(r.delta)}</strong>
          <p className="text-muted-foreground">{byRate?'净增 '+signed(r.delta):rate(r)}</p></div>
        <div className="col-span-2 col-start-2 mt-2 h-1 bg-muted" aria-hidden>
          {ranked && <div className="h-1 bg-primary/75" style={{width:Math.max(0,value/high*100)+'%'}}/>}
        </div>
      </li>;
    })}
  </ol>;
}
