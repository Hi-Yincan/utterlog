import { table } from '../config';
import { sql } from './client';
import type { QueryRunner } from './runner';

/** Only use for legacy writes that must handle variant schemas. Scope reuse to a single request. */
export async function tableColumns(name: string, db:QueryRunner=sql) {
  const rows = await db.unsafe<{ column_name: string }[]>(
    `select column_name from information_schema.columns where table_schema = 'public' and table_name = $1`,
    [table(name)],
  );
  return new Set(rows.map((row) => row.column_name));
}
