import { test, expect } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReviewProposal } from '../../shared/api/author';
import { reviewFragments } from '../../shared/review-selection';
import { ReviewCompare } from '../../admin/src/author/ReviewCompare';

const original = '句子。。另一个句子。。';
const changes = [
  { start: 2, end: 4, replacement: '。', reason: '重复句号' },
  { start: 9, end: 11, replacement: '。', reason: '重复句号' },
];
const proposal: ReviewProposal = {
  id: crypto.randomUUID(),
  original,
  replacement: '句子。另一个句子。',
  changes,
  reason: '重复句号',
  applicable: true,
};
function render(selected: number[]) {
  const parts = reviewFragments(
    original,
    selected.map(i => changes[i]!),
  );
  return renderToStaticMarkup(
    <ReviewCompare proposal={proposal} selected={selected} fragments={parts} disabled={false} toggle={() => {}} />,
  );
}

test('原句和建议使用同一组位置，只标出第二个重复句号', () => {
  expect(render([])).toContain('<pre>' + original + '</pre>');
  const result = render([1]);
  expect(result).toContain('<pre>句子。。另一个句子<del>。。</del></pre>');
  expect(result).toContain('<pre>句子。。另一个句子<ins>。</ins></pre>');
  expect(result.match(/checked=""/g)).toHaveLength(1);
  expect(render([0, 1])).toContain('<pre>句子<ins>。</ins>另一个句子<ins>。</ins></pre>');
});

test('旧建议保留文本和可复制标记，不解释其中的标签', () => {
  const legacy = {
    id: proposal.id,
    original: '<code>例子</code>',
    replacement: '<i>改写</i>',
    reason: '校稿',
    applicable: false,
  };
  const result = renderToStaticMarkup(
    <ReviewCompare proposal={legacy} fragments={null} selected={null} disabled={true} toggle={() => {}} />,
  );
  expect(result).toContain('<pre>&lt;code&gt;例子&lt;/code&gt;</pre>');
  expect(result).toContain('<pre>&lt;i&gt;改写&lt;/i&gt;</pre>');
  expect(result).toContain('仅支持复制');
  expect(result).not.toContain('<input');
});
