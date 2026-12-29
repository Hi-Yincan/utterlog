import { describe, expect, test } from 'bun:test';
import { suggestions } from '../src/backend/author/review';
import { composeReview } from '../../shared/review-selection';
import { applyReview, editorOffset, editorSelection, reviewSource, undoReview } from '../../shared/review';

const original = '在经过反复尝试之后';
const revised = '反复尝试后';
function range(text: string, token = original) {
  const start = text.lastIndexOf(token);
  const source = reviewSource(text, 7, start, start + token.length);
  if (!source.ok) throw new Error(source.reason);
  return source.value;
}
describe('文章编辑的选段校稿', () => {
  for (const [kind, tail] of [
    ['代码', '```ts\nconsole.log("不可改")\n```'],
    ['图片', '![窗](./photo.webp)'], ['链接', '[资料](/notes)'], ['引文', '> 你好'],
    ['GFM 表格', '|版本|价格|\n|---|---|\n|1.0|10|'], ['脚注', '原注[^1]\n\n[^1]: 继续保留'],
    ['行内代码', '`bun test`'], ['原始 HTML', '<aside>测试</aside>'], ['短代码', '[video id="7"]'],
    ['数字', '发表于 2026-12-28'], ['空白', '\n\n　\t'], ['组合字符', '𠮷与 e\u0301'],
  ] as const) test('长文保留' + kind + '、同文与尾部', () => {
    const text = original + '前文。'.repeat(1700) + original + '，完成了。\n\n' + tail + '\n\nEND';
    const src = range(text);
    expect(src.start).toBeGreaterThan(3000);
    const edit = applyReview(text, 7, src, revised);
    if (!edit.ok) throw new Error(edit.reason);
    expect(edit.value.after).toBe(text.slice(0, src.start) + revised + text.slice(src.end));
    expect(undoReview(edit.value.after, 8, edit.value)).toEqual({ ok: true, value: text });
    expect(undoReview(edit.value.after, 9, edit.value).ok).toBeFalse();
    expect(editorSelection(text, 7, 0, 0)).toMatchObject({ ok: false, reason: 'too_long' });
  });
  test('拒绝旧响应和原文不一致，支持混合换行', () => {
    const text = '上文\r\n\r\n' + original + '\n末尾';
    const b = editorOffset(text, text.indexOf(original));
    const src = editorSelection(text, 7, b, b + original.length);
    if (!src.ok) throw new Error(src.reason);
    expect(src.value.original).toBe(original);
    expect(applyReview(text, 8, src.value, revised).ok).toBeFalse();
    expect(applyReview('新' + text, 7, src.value, revised).ok).toBeFalse();
    expect(applyReview(text, 7, src.value, revised)).toMatchObject({ value: { after: '上文\r\n\r\n反复尝试后\n末尾' } });
  });
  test('跨段与跨 Markdown 节点只提供复制', () => {
    for (const source of ['今天\n\n明天', '今天 **明天**', '明天 [日期](url)']) {
      expect(applyReview(source, 7, range(source, source), source.replace('明天','昨天'))).toEqual({ ok: false, reason: 'protected' });
    }
  });
  test('拒绝边界、数字与结构被破坏的建议', () => {
    for (const text of ['[链接](/a)','`const x=1`','> 确认','![图](p.png)','## 标题','[^1]: 注释','[music id=1]','第 10 版']) {
      expect(applyReview(text, 7, range(text, text), '简略文字').ok).toBeFalse();
    }
    for (const into of ['',' ','```js','<i>新</i>', '包含[链接](/else)','新增3次','\ud800']) {
      expect(applyReview(original, 7, range(original), into).ok).toBeFalse();
    }
    expect(reviewSource('𠮷野', 1, 1, 3).ok).toBeFalse();
    expect(reviewSource('e\u0301', 1, 0, 1).ok).toBeFalse();
    expect(reviewSource(original, 1, -1, 4).ok).toBeFalse();
  });
});

describe('逐处校稿', () => {
  test('相邻改动能分别保留，重叠的中英文空格合并，保留其他原始字符', () => {
    const text = '𠮷与API中文的的，，保留\r\n拼合 e\u0301。';
    const { changes } = suggestions(text);
    expect(changes.map(({ start, end }) => text.slice(start, end))).toEqual(['与API中', '的的', '，，']);
    expect(composeReview(text, changes)).toBe('𠮷与 API 中文的，保留\r\n拼合 e\u0301。');
    expect(composeReview(text, [changes[2]!])).toBe('𠮷与API中文的的，保留\r\n拼合 e\u0301。');
    expect(composeReview(text, [])).toBe(text);
    expect(composeReview(text, changes.slice().reverse())).toBeNull();
    expect(composeReview(text, [changes[0]!, changes[0]!])).toBeNull();
    expect(composeReview(text, [{ ...changes[0]!, start: 1 }])).toBeNull();
    expect(composeReview(text, [{ ...changes[0]!, end: text.length + 1 }])).toBeNull();
  });
  test('多处同文只改所选位置。超出建议数时保留余下内容', () => {
    const text = '在经过排查之后。'.repeat(30);
    const { changes, truncated } = suggestions(text);
    expect(truncated).toBeTrue();
    expect(changes).toHaveLength(24);
    expect(composeReview(text, [changes[23]!])).toBe(
      '在经过排查之后。'.repeat(23) + '经过排查后。' + '在经过排查之后。'.repeat(6),
    );
    expect(composeReview(text, changes)).toBe('经过排查后。'.repeat(24) + '在经过排查之后。'.repeat(6));
    expect(suggestions('在经过排查之后。'.repeat(24)).truncated).toBeFalse();
  });
});
