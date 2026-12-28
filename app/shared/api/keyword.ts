// Shared by the browser registration, manual input, HTTP route and generated contract.
// The public client can validate a small payload without importing a schema runtime.
export const queryLimit = 5;
export const keywordLength = 60;
export const titleLength = 90;
export const publicPath = /^\/posts\/(?:[a-zA-Z0-9._~-]|%[A-F0-9]{2}){1,1800}$/;
export const publicRef = /^public-[1-9]\d{0,9}$/;
export type KeywordQuery = { q: string; limit?: number };
export type KeywordHit = { ref: string; title: string; path: string };

export function keywordInput(data: unknown): Required<KeywordQuery> | null {
  if (typeof data !== 'object' || !data || Array.isArray(data) ||
      Object.keys(data).some(k => k !== 'q' && k !== 'limit')) return null;
  const {q, limit = queryLimit} = data as KeywordQuery;
  if (typeof q !== 'string' || !Number.isSafeInteger(limit) || limit < 1 || limit > queryLimit ||
      !q.trim() || q.length > keywordLength || /[\p{Cc}\p{Cs}]/u.test(q)) return null;
  return { q: q.trim(), limit };
}

// Keep one stable, same-site route even when an administrator changes the permalink format.
// A path supplied by an article or returned by an external service must never become a link.
export function readingPath(slug: string) {
  if (!slug || slug !== slug.trim() || slug.length>400 || slug==='.' || slug==='..' ||
      /[\\/%?#\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(slug)) return null;
  const url = '/posts/' + encodeURIComponent(slug).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
  return publicPath.test(url) ? url : null;
}

export function isPublicHit(data:unknown):data is KeywordHit {
  if (!data || typeof data!=='object' || Object.keys(data).some(k=>!['ref','title','path'].includes(k))) return false;
  const {ref,title,path} = data as KeywordHit;
  if (typeof ref!=='string' || !publicRef.test(ref) || typeof title!=='string' || !title ||
      Array.from(title).length > titleLength || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(title) ||
      typeof path!=='string' || !publicPath.test(path)) return false;
  try { return readingPath(decodeURIComponent(path.slice('/posts/'.length)))===path; }
  catch { return false; }
}
