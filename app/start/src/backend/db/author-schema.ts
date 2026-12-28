import type { TransactionSql } from 'postgres';
import { table } from '../config';

export async function migrateAuthorWorkspace(tx: TransactionSql) {
  // No data backfill. A legacy row is linked only when its author opens a work copy.
  await tx.unsafe(`create table if not exists ${table('author_sessions')} (
    id uuid primary key,
    site text not null,
    owner_id integer not null references ${table('users')}(id) on delete cascade,
    secret_hash text not null unique,
    token_version integer not null,
    platform text not null check (platform in ('web','android','ios','macos')),
    label text not null,
    issued_at bigint not null,
    last_seen bigint not null,
    expires_at bigint not null,
    revoked_at bigint
  )`);
  await tx.unsafe(`create index if not exists ${table('author_sessions_owner')} on ${table('author_sessions')}
    (site, owner_id, last_seen desc) where revoked_at is null`);
  await tx.unsafe(`create table if not exists ${table('author_documents')} (
    document_id uuid primary key,
    site text not null,
    owner_id integer not null references ${table('users')}(id) on delete cascade,
    kind text not null check (kind in ('post', 'moment')),
    revision integer not null default 1 check (revision > 0),
    post_id integer references ${table('posts')}(id) on delete set null,
    moment_id integer references ${table('moments')}(id) on delete set null,
    baseline text,
    changed boolean not null default true,
    draft jsonb not null,
    updated_at bigint not null,
    check ((kind = 'post' and moment_id is null) or (kind = 'moment' and post_id is null)),
    unique (site, owner_id, post_id),
    unique (site, owner_id, moment_id)
  )`);
  await tx.unsafe(`create index if not exists ${table('author_documents_owner')} on ${table('author_documents')}
    (site, owner_id, updated_at desc, document_id)`);
  await tx.unsafe(`create table if not exists ${table('author_receipts')} (
    site text not null,
    owner_id integer not null references ${table('users')}(id) on delete cascade,
    operation_key uuid not null,
    request_hash text not null,
    result jsonb not null,
    created_at bigint not null,
    primary key (site, owner_id, operation_key)
  )`);
}
