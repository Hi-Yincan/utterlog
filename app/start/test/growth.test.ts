import { expect, test } from 'bun:test';
import { difference, growthQuery } from '../../shared/api/growth';
import { growthPeriods } from '../src/backend/analytics/growth';

for (const [previous,current,state,delta,percent] of [
  [null,null,'insufficient',null,null],[null,20,'insufficient',null,null],[4,null,'insufficient',null,null],
  [0,0,'empty',0,null],[0,20,'new',20,null],[1,0,'comparable',-1,-100],
  [10,10,'comparable',0,0],[10,15,'comparable',5,50],[400,350,'comparable',-50,-12.5],
  [1,100,'comparable',99,9900],[16,18,'comparable',2,12.5],
  [4,3,'comparable',-1,-25],[1_000_000,5_000_000,'comparable',4_000_000,400],
] as const) test(`浏览量从 ${previous} 到 ${current}`, () => {
  expect(difference(previous,current)).toEqual({state,delta,percent});
});
for (const [today,days,start,middle,end] of [
  ['2024-03-01',7,'2024-02-16','2024-02-23','2024-02-29'],
  ['2026-01-01',30,'2025-11-02','2025-12-02','2025-12-31'],
  ['2026-12-28',30,'2026-10-29','2026-11-28','2026-12-27'],
  ['2026-03-09',7,'2026-02-23','2026-03-02','2026-03-08'],
  ['2026-11-02',7,'2026-10-19','2026-10-26','2026-11-01'],
] as const) test(`排除当天 ${today}，按站点日历比较两个 ${days} 日`, () => {
  const range=growthPeriods(today,days);
  expect([range.previous.start,range.current.start,range.current.end]).toEqual([start,middle,end]);
});
for (const value of [{days:'0'},{days:'31'},{sort:'random'},{segment:'source'},{metric:'unique_visitors'},{sql:'select'},{url:'https://example.test'}]) {
  test('不支持的统计条件 '+JSON.stringify(value),()=>expect(growthQuery.safeParse(value).success).toBeFalse());
}
