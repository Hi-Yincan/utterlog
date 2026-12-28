/** v1 page numbers start at one. An empty result still has one page. */
export function pageMeta(total: number, page: number, perPage: number) {
  return { total, page, per_page: perPage, total_pages: Math.max(1, Math.ceil(total / perPage)) };
}

export function pageResult<T>(data: T, total: number, page: number, perPage: number) {
  const meta = pageMeta(total, page, perPage);
  return { data, meta, pagination: meta };
}
