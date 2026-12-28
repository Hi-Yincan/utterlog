import type { TransactionSql } from 'postgres';

/**
 * 能执行 SQL 的对象：全局连接与事务连接都算。
 *
 * 事务里的语句必须走同一个连接（tx），走全局连接就等于跑在事务外面 ——
 * 这正是「取号和写号不在一个事务里」这类问题的根源。
 */
export type QueryRunner = Pick<TransactionSql, 'unsafe'>;

export async function runnerOne<T extends Record<string, unknown>>(runner: QueryRunner, query: string, params: unknown[] = []) {
  const rows = await runner.unsafe<T[]>(query, params as any[]);
  return rows[0] || null;
}
