import { useCallback, useRef, useState } from 'react';
import { editorOffset, undoReview, type ReviewEdit, type TextRange } from '../../../../shared/review';

// Synchronous compare-and-set also protects a result that arrives in the same tick as an edit.
export function useReviewText() {
  const area = useRef<HTMLTextAreaElement>(null);
  const live = useRef({ text: '', revision: 0 });
  const [state, setState] = useState(live.current);
  const [last, setLast] = useState<ReviewEdit | null>(null);
  const setContent = useCallback((text: string) => {
    const next = { text, revision: live.current.revision + 1 };
    live.current = next;
    setState(next);
    setLast(null);
  }, []);
  const restore = useCallback((text: string, range: TextRange) => {
    const scroll = area.current?.scrollTop;
    const version = live.current.revision;
    requestAnimationFrame(() => {
      const field = area.current;
      if (!field || live.current.revision !== version || field.value !== text.replace(/\r\n?/g, '\n')) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(editorOffset(text, range.start), editorOffset(text, range.end));
      if (scroll !== undefined) field.scrollTop = scroll;
    });
  }, []);
  function accept(edit: ReviewEdit) {
    if (live.current.revision !== edit.before.revision || live.current.text !== edit.before.text) return false;
    setContent(edit.after);
    setLast(edit);
    restore(edit.after, edit.inserted);
    return true;
  }
  function undo() {
    if (!last) return;
    const before = undoReview(live.current.text, live.current.revision, last);
    if (!before.ok) return;
    setContent(before.value);
    restore(before.value, last.before);
  }
  return { area, content: state.text, revision: state.revision, setContent, accept, canUndo: !!last, undo };
}
export type ReviewText = ReturnType<typeof useReviewText>;
