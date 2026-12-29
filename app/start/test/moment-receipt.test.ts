import { describe, expect, test } from 'bun:test';
import {
  initialFeed, momentIdFromHash, momentFeed, visibleMoments,
  type Feed, type MomentItem,
} from '../src/web/components/pages/moments/receipt';

const item = (id: number, content = '旧列表', visibility = 'public'): MomentItem =>
  ({ id, content, visibility, created_at: id });
const newer = Array.from({ length: 50 }, (_, index) => item(index + 2));
const focused = (id: number, page: MomentItem[] = []) =>
  momentFeed(initialFeed(page), { type: 'locate', id });
const read = (state: Feed, entry: MomentItem | null) =>
  momentFeed(state, { type: 'resolve', id: 1, item: entry });
const list = (state: Feed, page = newer) => momentFeed(state, { type: 'list', page });

describe('从发布回执打开说说', () => {
  test('只识别有效的原文定位，不拦截页面其他链接', () => {
    expect(momentIdFromHash('#moment-34')).toBe(34);
    for (const hash of ['', '#moment-0', '#moment-3a', '#moment-001', '#main-content', '#moment-99999999999']) {
      expect(momentIdFromHash(hash)).toBeNull();
    }
  });
  test('目标在最近五十条之外，列表先到或后到都保留原文。离开原文链接时只展示实际列表', () => {
    const target = item(1, '核实后的正文');
    for (const state of [list(read(focused(1), target)), read(list(focused(1)), target)]) {
      expect(visibleMoments(state)).toEqual([target, ...newer]);
      expect(visibleMoments(momentFeed(state, { type: 'locate', id: null }))).toEqual(newer);
    }
  });
  test('匿名核对期间隐藏旧内容。核对失败后，慢列表及切换到另一个目标均不能使其重现', () => {
    const stale = [item(1), item(2)];
    const pending = focused(1, stale);
    expect(visibleMoments(pending)).toEqual([item(2)]);
    for (const state of [list(read(pending, null), stale), read(list(pending, stale), null)]) {
      expect(visibleMoments(state)).toEqual([item(2)]);
      expect(state.target?.status).toBe('unavailable');
      const next = momentFeed(state, { type: 'locate', id: 2 });
      expect(visibleMoments(list(next, stale))).toEqual([]);
      expect(read(next, item(1))).toBe(next);
    }
  });
  test('详情还没回来就切换链接，待核实的旧条目不应从缓存里重新出现', () => {
    const page = [item(1), item(2)];
    const second = momentFeed(focused(1, page), { type: 'locate', id: 2 });
    expect(visibleMoments(second)).toEqual([]);
    const ready = momentFeed(second, { type: 'resolve', id: 2, item: item(2, '已打开') });
    expect(visibleMoments(list(read(ready, item(1)), page))).toEqual([item(2, '已打开')]);
    const again = momentFeed(ready, { type: 'locate', id: 1 });
    expect(visibleMoments(read(again, item(1, '重新核实')))).toEqual([item(1, '重新核实'), item(2, '已打开')]);
  });
  test('私密、编号不一致和缺少公开依据的详情不能取代匿名原文。下次重新核对通过才可显示', () => {
    for (const invalid of [item(1, '旧文', 'private'), item(2), item(1, '旧文', '')]) {
      const state = read(focused(1, [item(1)]), invalid);
      expect(visibleMoments(state)).toEqual([]);
      const retry = momentFeed(state, { type: 'locate', id: 1 });
      expect(visibleMoments(read(retry, item(1, '修订')))).toEqual([item(1, '修订')]);
    }
    expect(visibleMoments(list(initialFeed([]), [item(4, '仅本人', 'private')]))).toEqual([]);
  });
  test('新版详情带有准确计数，晚到的旧列表只能补当前读者的点赞状态', () => {
    const target = { ...item(1, '新正文'), like_count: 4, comment_count: 2 };
    const page = [{ ...item(1), like_count: 2, comment_count: 1, liked: true }];
    expect(visibleMoments(list(read(focused(1), target), page))).toEqual([{ ...target, liked: true }]);
  });
  test('同号旧列表只补互动数，不能覆盖公开正文、重复插入或丢掉后续点赞', () => {
    const old = { ...item(1), liked: true, like_count: 7, comment_count: 3 };
    const rows = [item(2), old, item(3)];
    const reply = item(1, '新正文');
    for (const state of [list(read(focused(1), reply), rows), read(list(focused(1), rows), reply)]) {
      expect(visibleMoments(state)).toEqual([item(2), { ...old, content: '新正文' }, item(3)]);
      const updated = momentFeed(state, { type: 'update', id: 1, change: m => ({ ...m, liked: false, like_count: 6 }) });
      expect(visibleMoments(updated)[1]).toMatchObject({ liked: false, like_count: 6, content: '新正文' });
      const replied = momentFeed(updated, { type: 'update', id: 1,
        change: m => ({ ...m, comment_count: (m.comment_count || 0) + 1 }) });
      expect(visibleMoments(replied)[1].comment_count).toBe(4);
      const unlinked = momentFeed(replied, { type: 'locate', id: null });
      expect(visibleMoments(unlinked)[1]).toMatchObject({ content: '新正文', like_count: 6, comment_count: 4 });
    }
  });
});
