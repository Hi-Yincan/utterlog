import { exec } from './helpers';

/** postgres.js returns a RowList with the affected count on the list itself. */
export function rowsChanged(result: unknown) {
  return result && typeof result === 'object' && 'count' in result ? Number(result.count || 0) : 0;
}

/** Best-effort maintenance only. Keep transaction failures visible on user writes. */
export async function execChanged(query: string, params: unknown[] = []) {
  return rowsChanged(await exec(query, params).catch(() => null));
}
