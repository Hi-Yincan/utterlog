import type { PostListQuery } from '../../../shared/api/articles';

function positive(raw: string | null, fallback: number) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** /posts accepts limit as a v1 alias. /comments historically only takes per_page. */
function pagination(q: URLSearchParams, acceptsLimit: boolean) {
  return {
    page: positive(q.get('page'), 1),
    perPage: positive(q.get('per_page') || (acceptsLimit ? q.get('limit') : null), 20),
  };
}

export function postListOptions(q: URLSearchParams, isAdmin: boolean) {
  const string = (key: keyof PostListQuery) => q.get(key) || '';
  return {
    ...pagination(q, true),
    authed: isAdmin, status: isAdmin ? string('status') : 'publish',
    type: string('type') || 'post', search: string('search'),
    category: string('category'), categoryId: positive(q.get('category_id'), 0),
    tag: string('tag'), tagId: positive(q.get('tag_id'), 0),
    videoType: string('video_type'), region: string('region'), year: string('year'),
    genre: string('genre'), orderBy: string('order_by'), order: string('order'),
  };
}

export function commentListOptions(q: URLSearchParams, isAdmin: boolean) {
  return {
    ...pagination(q, false),
    authed: isAdmin, viewerIsAdmin: isAdmin,
    status: isAdmin ? q.get('status') || 'approved' : 'approved',
    userId: isAdmin ? positive(q.get('user_id'), 0) : 0,
    search: isAdmin ? q.get('search') || '' : '',
    postId: positive(q.get('post_id'), 0),
    topLevel: q.get('top_level') === 'true',
    excludeAdmin: ['1', 'true'].includes(q.get('exclude_admin') || ''),
    order: q.get('order') || 'desc',
    viewerVisitorId: q.get('visitor_id') || '',
  };
}

/** An unfiltered request is the legacy picker mode. include_empty alone does not enable pagination. */
export function metaListOptions(q: URLSearchParams, type: 'tag' | 'category', isAdmin: boolean) {
  const paginated = ['page', 'per_page', 'limit', 'search', 'q'].some(key => q.has(key));
  return {
    paginated,
    includeEmpty: type === 'category' || q.get('include_empty') === 'true',
    page: Number(q.get('page') || 1),
    perPage: Number(q.get('per_page') || q.get('limit') || (paginated ? 20 : 500)),
    search: q.get('search') || q.get('q') || '',
    authed: isAdmin,
  };
}
