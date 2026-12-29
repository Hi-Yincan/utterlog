// A receipt can point outside the latest page. The page and the anonymous
// detail are concurrent reads. A late page must not replace either decision.
export type MomentItem = {
  id: number;
  content: string;
  created_at: number;
  visibility?: string;
  mood?: string;
  liked?: boolean;
  like_count?: number;
  comment_count?: number;
};

type Target =
  | { id: number; status: 'pending' | 'unavailable' }
  | { id: number; status: 'ready'; item: MomentItem };

export type Feed = {
  page: MomentItem[];
  target: Target | null;
  unavailable: ReadonlySet<number>;
};

type Action =
  | { type: 'list'; page: MomentItem[] }
  | { type: 'locate'; id: number | null }
  | { type: 'resolve'; id: number; item: MomentItem | null }
  | { type: 'update'; id: number; change: (item: MomentItem) => MomentItem };

export function momentIdFromHash(hash: string) {
  const match = /^#moment-([1-9]\d{0,9})$/.exec(hash);
  return match ? Number(match[1]) : null;
}

export function initialFeed(page: MomentItem[]): Feed {
  // Older pre-rendered pages do not carry visibility. Refreshes must have it.
  return {
    page: page.filter(item => item.visibility == null || item.visibility === 'public'),
    target: null, unavailable: new Set(),
  };
}

// A detail read omits the visitor's like flag. Keep list-only counters from
// older servers, without copying stale content, photos or moderation fields.
function refreshTarget(page: MomentItem[], target: Target | null) {
  if (target?.status !== 'ready') return page;
  const index = page.findIndex(item => Number(item.id) === target.id);
  if (index < 0) return page;
  const { liked, like_count, comment_count } = page[index];
  const rows = page.slice();
  rows[index] = { liked, like_count, comment_count, ...target.item };
  return rows;
}

export function momentFeed(state: Feed, action: Action): Feed {
  const { target, page } = state;
  switch (action.type) {
    case 'list': {
      const latest = action.page.filter(item => item.visibility === 'public' && !state.unavailable.has(Number(item.id)));
      return { ...state, page: refreshTarget(latest, target) };
    }
    case 'locate': {
      if (!target && action.id === null) return state;
      const next: Target | null = action.id === null ? null : { id: action.id, status: 'pending' };
      if (target?.status !== 'pending' || target.id === action.id) return { ...state, target: next };
      // An interrupted check cannot make a cached entry public again.
      return {
        page: page.filter(item => Number(item.id) !== target.id),
        unavailable: new Set(state.unavailable).add(target.id),
        target: next,
      };
    }
    case 'resolve': {
      const { id, item } = action;
      if (target?.id !== id || target.status !== 'pending') return state;
      const unavailable = new Set(state.unavailable);
      if (!item || Number(item.id) !== id || item.visibility !== 'public') {
        unavailable.add(id);
        return { unavailable, page: page.filter(m => Number(m.id) !== id), target: { id, status: 'unavailable' } };
      }
      unavailable.delete(id);
      const ready: Target = { id, status: 'ready', item };
      return { unavailable, page: refreshTarget(page, ready), target: ready };
    }
    case 'update': {
      const updated = page.map(item => Number(item.id) === action.id ? action.change(item) : item);
      if (target?.status !== 'ready' || target.id !== action.id) return { ...state, page: updated };
      const item = updated.find(item => Number(item.id) === target.id) ?? action.change(target.item);
      return { ...state, page: updated, target: { ...target, item } };
    }
  }
}

export function visibleMoments({ page, target }: Feed) {
  if (!target) return page;
  const index = page.findIndex(item => Number(item.id) === target.id);
  if (target.status !== 'ready') return index < 0 ? page : page.filter(item => Number(item.id) !== target.id);
  return index < 0 ? [target.item, ...page] : page;
}
