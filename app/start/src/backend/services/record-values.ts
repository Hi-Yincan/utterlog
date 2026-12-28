export function simpleSlug(input: unknown) {
  const slug = String(input || '').trim().toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180);
  return slug || crypto.randomUUID().slice(0, 8);
}

export function normalizeJsonbValue(value: unknown) {
  if (value === undefined || value === null || value === '') return '{}';
  return typeof value === 'string' ? value : JSON.stringify(value);
}
