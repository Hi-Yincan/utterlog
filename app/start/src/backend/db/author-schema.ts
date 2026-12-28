import type { TransactionSql } from 'postgres';
import { table } from '../config';

export async function migrateAuthorWorkspace(tx: TransactionSql) {
  // No data backfill. A legacy row is linked only when its author opens a work copy.
  await tx.unsafe(`create table if not exists ${table('author_metric_days')} (
    day date not null,
    zone text not null,
    first_minute bigint not null,
    last_minute bigint not null,
    samples integer not null,
    failed boolean not null default false,
    primary key (day,zone)
  )`);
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
  await tx.unsafe(`alter table ${table('author_documents')} add column if not exists last_review jsonb`);
  await tx.unsafe(`create index if not exists ${table('author_documents_owner')} on ${table('author_documents')}
    (site, owner_id, updated_at desc, document_id)`);
  await tx.unsafe(`alter table ${table('moments')} add column if not exists image_alts text[] not null default '{}'`);
  await tx.unsafe(`create table if not exists ${table('author_confirmations')} (
    device_id uuid not null references ${table('author_sessions')}(id) on delete cascade,
    subject text not null,
    token_hash text not null,
    intent_hash text not null,
    expires_at bigint not null,
    primary key (device_id,subject)
  )`);
  await tx.unsafe(`create table if not exists ${table('author_pictures')} (
    id uuid primary key,
    owner_id integer not null references ${table('users')}(id) on delete cascade,
    site text not null,
    source_hash text not null,
    created_at bigint not null,
    width integer not null,
    height integer not null,
    size integer not null check (size between 1 and 4194304),
    data bytea not null
  )`);
  await tx.unsafe(`create index if not exists ${table('author_pictures_owner')} on ${table('author_pictures')}
    (site,owner_id,created_at desc,id)`);
  await tx.unsafe(`create table if not exists ${table('author_picture_refs')} (
    picture_id uuid not null references ${table('author_pictures')}(id) on delete cascade,
    document_id uuid not null references ${table('author_documents')}(document_id) on delete cascade,
    primary key(picture_id,document_id)
  )`);
  await tx.unsafe(`create index if not exists ${table('author_picture_refs_document')} on ${table('author_picture_refs')}(document_id)`);
  await tx.unsafe(`create table if not exists ${table('author_receipts')} (
    site text not null,
    owner_id integer not null references ${table('users')}(id) on delete cascade,
    operation_key uuid not null,
    request_hash text not null,
    result jsonb not null,
    created_at bigint not null,
    primary key (site, owner_id, operation_key)
  )`);
  await tx.unsafe(`create table if not exists ${table('author_runs')} (
    run_id uuid primary key,
    thread_id uuid not null,
    parent_id uuid,
    site text not null,
    owner_id integer not null references ${table('users')}(id) on delete cascade,
    document_id uuid not null references ${table('author_documents')}(document_id) on delete cascade,
    revision integer not null,
    request_hash text not null,
    phase text not null,
    selection jsonb not null,
    proposal_id uuid unique,
    proposal jsonb,
    events jsonb not null,
    created_at bigint not null,
    expires_at bigint not null,
    updated_at bigint not null
  )`);
  await tx.unsafe(`create unique index if not exists ${table('author_runs_thread')} on ${table('author_runs')}
    (site, owner_id, thread_id) where parent_id is null`);
  await tx.unsafe(`create index if not exists ${table('author_runs_document')} on ${table('author_runs')}
    (site,owner_id,document_id,created_at desc) where parent_id is null`);
  await tx.unsafe(`create index if not exists ${table('author_runs_ttl')} on ${table('author_runs')}(created_at)`);
}
