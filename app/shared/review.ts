import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

export const maxReviewUnits = 3000;
export type TextRange = { start: number; end: number };
export type ReviewSource = TextRange & { text: string; revision: number; original: string };
export type ReviewEdit = { before: ReviewSource; after: string; inserted: TextRange; replacement: string };
export type ReviewError = 'range' | 'empty' | 'too_long' | 'split' | 'stale' | 'protected' | 'unchanged';
export type Check<T> = { ok: true; value: T } | { ok: false; reason: ReviewError };
const fail = (reason: ReviewError): Check<never> => ({ ok: false, reason });
// Decline the operation on older clients that cannot verify the boundary.
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const syntax = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };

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

type Ast = { type: string; position?: { start: { offset?: number | undefined }; end: { offset?: number | undefined } } | undefined; children?: Ast[] | undefined };
const frozen = new Set(['code', 'inlineCode', 'link', 'linkReference', 'image', 'imageReference', 'html',
  'footnoteDefinition', 'footnoteReference', 'definition', 'blockquote', 'table', 'thematicBreak', 'break']);

// Preserve the structure on both sides of the range. A replacement can turn unrelated lines
// into a code block, link, list, front matter or a theme shortcode even with an exact splice.
function structure(raw: string, range: TextRange) {
  let path: string | null = null;
  const guard: unknown[] = [
    raw.match(/^(?:---|\+\+\+)\r?\n[\s\S]*?\r?\n(?:---|\+\+\+)(?=\r?\n|$)/)?.[0],
    raw.match(/\[[^\]\r\n]*\]|\{\{[\s\S]*?\}\}|\$\$[\s\S]*?\$\$|https?:\/\/[^\s<>]+|[\p{N}]+(?:[.,:/-][\p{N}]+)*%?/gu),
  ];
  function visit(node: Ast, index: string) {
    const { type, position, children } = node;
    if (frozen.has(type)) {
      guard.push([type, raw.slice(position?.start.offset, position?.end.offset)]);
    } else if (type === 'text') {
      if ((position?.start.offset ?? Infinity) <= range.start && (position?.end.offset ?? -1) >= range.end) path = index;
    } else {
      const { position: _pos, children: _children, ...attributes } = node;
      guard.push(attributes);
      children?.forEach((child, i) => visit(child, index + '/' + i));
      guard.push('/');
    }
  }
  visit(fromMarkdown(raw, syntax), '');
  return { path, signature: JSON.stringify(guard) };
}

export function reviewTextNode(text: string, range: TextRange) {
  try { return structure(text, range).path; } catch { return null; }
}

export function applyReview(current: string, revision: number, source: ReviewSource, replacement: string): Check<ReviewEdit> {
  if (revision !== source.revision || current !== source.text || current.slice(source.start, source.end) !== source.original) return fail('stale');
  const valid = reviewSource(current, revision, source.start, source.end);
  if (!valid.ok) return valid;
  if (!replacement.trim()) return fail('empty');
  if (replacement.length > maxReviewUnits * 2) return fail('too_long');
  if (source.original === replacement) return fail('unchanged');
  if (/[\uD800-\uDFFF]|\u0000/u.test(replacement)) return fail('split');
  const after = current.slice(0, source.start) + replacement + current.slice(source.end);
  try {
    const before = structure(current, source);
    const next = structure(after, { start: source.start, end: source.start + replacement.length });
    if (!before.path || before.path !== next.path || before.signature !== next.signature) return fail('protected');
  } catch {
    return fail('protected');
  }
  return { ok: true, value: { before: source, after, inserted: { start: source.start, end: source.start + replacement.length }, replacement } };
}

export function undoReview(current: string, revision: number, edit: ReviewEdit): Check<string> {
  if (current !== edit.after || revision !== edit.before.revision + 1) return fail('stale');
  return { ok: true, value: edit.before.text };
}
