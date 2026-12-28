import { describe, expect, test } from 'bun:test';
import { callMatches, operations } from '../../../scripts/api/dispatch';
import { readHandlers, signature } from '../../../scripts/api/surface';
import { entries, examplePath, requestExample, siteOrigin } from '../src/lib/reading-guide';

const handlers = operations(readHandlers());
function matching(method: string, suffix: string) {
  return callMatches(handlers, { method, path: '/api/v1/' + suffix, file: 'example.ts', line: 1 }).map(signature);
}

describe('public reading guide', () => {
  test('every response describes typed fields on the correct object or list item', () => {
    for (const item of entries) {
      const { data } = item.responses['200'].content['application/json'].example as { data?: unknown };
      expect(item.result.location).toBe(Array.isArray(data) ? 'data[]' : 'data');
      expect(item.result.fields.length).toBeGreaterThan(0);
      for (const field of item.result.fields) {
        expect(field.type).toBeTruthy();
        expect(field.description).toBeTruthy();
        if (!field.optional) expect(Array.isArray(data) ? data[0] : data).toHaveProperty(field.name);
      }
    }
  });

  test('all examples resolve to their own paths, never send credentials and only use HTTP origins', () => {
    expect(siteOrigin('javascript:alert(1)')).toBe('');
    expect(siteOrigin('https://user:pass@example.test/path')).toBe('https://example.test');
    for (const item of entries) {
      const url = examplePath(item);
      expect(url).not.toContain('{');
      expect(matching('GET', url.split('?')[0].slice('/api/v1/'.length))).toContain('GET ' + item.path);
      expect(requestExample(item, 'https://example.test', 'cURL')).toContain('https://example.test' + url);
      expect(requestExample(item, 'https://example.test', 'JavaScript')).toContain("credentials: 'omit'");
    }
  });
});
