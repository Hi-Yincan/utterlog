import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

import { fail, maxReviewUnits, reviewSource, type Check, type ReviewEdit, type ReviewSource, type TextRange } from './review-selection';
export { editorOffset, editorSelection, maxReviewUnits, reviewSource, sourceOffset,
  type Check, type ReviewEdit, type ReviewError, type ReviewSource, type TextRange } from './review-selection';

const syntax = { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] };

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
