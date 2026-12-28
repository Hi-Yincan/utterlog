import { z } from 'zod';

export const growthQuery = z.strictObject({
  days: z.enum(['7','30']).default('30'), sort: z.enum(['gain','rate']).default('gain'),
  segment: z.enum(['all','blogs']).default('all'),
});
export type GrowthQuery = z.infer<typeof growthQuery>;
const day = z.iso.date();
export const interval = z.strictObject({ start: day, end: day, covered: z.int().nonnegative() });
const count = z.int().nonnegative();
export const growthRow = z.strictObject({
  id: z.int().positive(), title: z.string(), previous: count.nullable(), current: count.nullable(),
  delta: z.int().nullable(), percent: z.number().nullable(),
  state: z.enum(['comparable','new','empty','insufficient']),
});
export const articleGrowth = z.strictObject({
  dataRef: z.uuidv4(), version: z.literal(1), metric: z.literal('views'),
  zone: z.string(), previous: interval, current: interval, query: growthQuery,
  capturedAt: count, lastEventAt: count.nullable(), expiresAt: count, openUI: z.boolean(),
  incomplete: z.boolean(), reason: z.enum(['missing_coverage','no_article_attribution']).nullable(),
  more: z.boolean(), rows: z.array(growthRow).max(50),
});
export type ArticleGrowth = z.infer<typeof articleGrowth>;
export type GrowthRow = z.infer<typeof growthRow>;
export function difference(previous: number | null, current: number | null): Pick<GrowthRow,'state'|'delta'|'percent'> {
  if (previous === null || current === null) return { state:'insufficient',delta:null,percent:null };
  const delta = current-previous;
  return { state:previous === 0 ? current > 0 ? 'new' : 'empty' : 'comparable', delta,
    percent: previous === 0 ? null : delta / previous * 100 };
}
