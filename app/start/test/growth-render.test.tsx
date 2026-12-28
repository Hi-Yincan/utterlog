import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { randomUUID } from 'node:crypto';
import { GrowthTable, GrowthRank, type GrowthProps } from '../../admin/src/components/dashboard/GrowthRows';
import ReadOnlyGrowth, { program } from '../../admin/src/components/dashboard/ReadOnlyGrowth';
import { difference } from '../../shared/api/growth';

const dataRef=randomUUID();
const now=Math.floor(Date.now()/1000);
const props:GrowthProps={
  selected:1, choose:()=>{throw Error('unexpected action');},
  report:{
    dataRef, version:1, metric:'views', query:{days:'7',sort:'rate',segment:'all'},zone:'Asia/Shanghai',
    previous:{start:'2024-02-22',end:'2024-02-28',covered:7},
    current:{start:'2024-02-29',end:'2024-03-06',covered:7},
    capturedAt:now, lastEventAt:now-90, expiresAt:now+300,openUI:true, incomplete:false, reason:null,more:false,
    rows:[
      {id:1,title:'<a href="javascript:evil()">A</a>',previous:10,current:24,...difference(10,24)},
      {id:2,title:'乙',previous:0,current:12,...difference(0,12)},
    ],
  },
};

test('OpenUI 仅接收当前内存结果和展示方式，拒绝代码、查询、动作、外链和数字',()=>{
  expect(program({dataRef,view:'rank'},dataRef)).toBe(`root = GrowthReport("${dataRef}", "rank")`);
  for (const selection of [
    {dataRef:randomUUID(),view:'rank'}, {dataRef,view:'iframe'}, {dataRef,view:'rank',count:123},
    {dataRef,view:'rank',url:'https://example.net/'}, {dataRef,view:'table',actions:[]},
    {dataRef,view:'rank")\na = mutation("bad'}, {dataRef,view:'table',query:'sql'}, 'root = Custom()',
  ]) expect(program(selection,dataRef)).toBeNull();
});

test('文字数据由 React 转义，视图共享比较口径、顺序和选中项',()=>{
  const table = renderToStaticMarkup(<GrowthTable {...props}/>);
  const rank = renderToStaticMarkup(<GrowthRank {...props}/>);
  for (const html of [table,rank]) {
    for (const label of ['24','+14','+140%','新增','aria-pressed="true"','&lt;a']) expect(html).toContain(label);
    expect(html).not.toContain('<a ');
    expect(html.indexOf('&lt;a')).toBeLessThan(html.indexOf('乙'));
  }
  const fallback=renderToStaticMarkup(<ReadOnlyGrowth {...props} selection={{dataRef,view:'custom'}}/>);
  expect(fallback).toEqual(table);
  const stale=renderToStaticMarkup(<ReadOnlyGrowth {...props} report={{...props.report,expiresAt:now-1}} selection={{dataRef,view:'rank'}}/>);
  expect(stale).not.toContain('140%');
  expect(stale).toContain('刷新');
});
