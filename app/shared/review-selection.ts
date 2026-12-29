export const maxReviewUnits = 3000;
export type TextRange = { start: number; end: number };
export type ReviewSource = TextRange & { text: string; revision: number; original: string };
export type ReviewEdit = { before: ReviewSource; after: string; inserted: TextRange; replacement: string };
export type ReviewError = 'range' | 'empty' | 'too_long' | 'split' | 'stale' | 'protected' | 'unchanged';
export type Check<T> = { ok: true; value: T } | { ok: false; reason: ReviewError };
export const fail = (reason: ReviewError): Check<never> => ({ ok: false, reason });
// Decline the operation on older clients that cannot verify the boundary.
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

// HTMLTextAreaElement counts CRLF as one code unit. Keep the original bytes in the work copy.
export function sourceOffset(raw: string, textareaOffset: number) {
  if (!raw.includes('\r\n')) return textareaOffset;
  let i = 0;
  for (let count = 0; count < textareaOffset; count++) {
    i += raw[i] === '\r' && raw[i + 1] === '\n' ? 2 : 1;
  }
  return i;
}
export function editorOffset(raw: string, offset: number) {
  return raw.slice(0, offset).replace(/\r\n/g, '\n').length;
}

export function reviewSource(text: string, revision: number, start: number, end: number): Check<ReviewSource> {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end || end > text.length) return fail('range');
  if (end - start > maxReviewUnits) return fail('too_long');
  if (!segmenter) return fail('split');
  const parts = segmenter.segment(text);
  if (parts.containing(start)?.index !== start || (end < text.length && parts.containing(end)?.index !== end)) return fail('split');
  const original = text.slice(start, end);
  if (!original.trim()) return fail('empty');
  return { ok: true, value: { text, revision, start, end, original } };
}

export function editorSelection(text: string, revision: number, start: number, end: number): Check<ReviewSource> {
  if (start === end) return text.trim() ? reviewSource(text, revision, 0, text.length) : fail('empty');
  return reviewSource(text, revision, sourceOffset(text, start), sourceOffset(text, end));
}
