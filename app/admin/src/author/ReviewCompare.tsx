import type { ReviewProposal } from '../../../shared/api/author';
import type { ReviewFragment } from '../../../shared/review-selection';

type Props = {
  proposal: ReviewProposal;
  fragments: ReviewFragment[] | null;
  selected: number[] | null;
  disabled: boolean;
  toggle: (index: number) => void;
};

// Preserve the underlying text for copying. The marks use the exact offsets in
// the proposal, so identical words elsewhere in the selection stay untouched.
export function ReviewCompare({ proposal, fragments, selected, disabled, toggle }: Props) {
  const { original, replacement, changes } = proposal;
  return (
    <div className="review-diff">
      <span>原文</span>
      <pre>
        {fragments?.map((part, i) =>
          part.original === part.replacement ? part.original : <del key={i}>{part.original}</del>,
        ) ?? original}
      </pre>
      {selected && (
        <fieldset className="review-changes" disabled={disabled}>
          <legend>勾选要带回的改动，其余保留原文</legend>
          {changes?.map(({ start, end, replacement, reason }, i) => (
            <label key={start}>
              <input type="checkbox" checked={selected.includes(i)} onChange={() => toggle(i)} />
              <span>
                <small>
                  第 {i + 1} 处 · {reason}
                </small>
                <del>{original.slice(start, end)}</del> 改为 <ins>{replacement}</ins>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <span>{selected ? '按当前选择预览' : '建议'}</span>
      <pre>
        {fragments?.map((part, i) =>
          part.original === part.replacement ? part.replacement : <ins key={i}>{part.replacement}</ins>,
        ) ?? replacement}
      </pre>
      {!selected && (
        <p>
          {proposal.reason}。{!proposal.applicable && '选段包含格式或受保护内容，仅支持复制。'}
        </p>
      )}
      {proposal.truncated && <p>本轮只列出前 24 处改动，后面的文字保持原样。</p>}
    </div>
  );
}
