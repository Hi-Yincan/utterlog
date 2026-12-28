export interface ApiMeta {
  request_id: string;
  timestamp: string;
}

export interface Success<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}

export interface Page<T> extends Success<T[]> {
  meta: ApiMeta & { total: number; page: number; per_page: number; total_pages: number; has_more: boolean };
}
