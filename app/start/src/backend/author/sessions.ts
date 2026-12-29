import { randomBytes, randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import type { AuthorLogin, AuthorRevoke, AuthorSession, Device } from '../../../../shared/api/author';
import { table } from '../config';
import { verifyAccessToken } from '../auth/jwt';
import { sql } from '../db/client';
import { nowUnix, one, exec } from '../db/helpers';
import { runnerOne } from '../db/runner';
import { AuthServiceError, verifyPasswordAccount } from '../services/auth';
import { verifyTotpCode } from '../services/auth-security';
import { access, authorSettings, denied, expired, type Access } from './policy';
import { isWrite, missing, reject, sha256 } from './domain';

const lifetime = 14 * 86_400;
const cookieName = (secure: boolean) => secure ? '__Host-utterlog-author' : 'utterlog-author-local';
function sessionCookie(secure: boolean, value = '') {
  return `${cookieName(secure)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? lifetime : 0}${secure ? '; Secure' : ''}`;
}
const csrfFor = (secret: string) => sha256('utterlog:author:csrf:' + secret);
export type Actor = AuthorSession & {
  version: number;
  channel: Access['channel'];
  secure: boolean;
  email: string;
};

export function sessionView(actor: Actor): AuthorSession {
  const { site, name, ownerId, expiresAt, deviceId, review, csrf } = actor;
  return { site, name, ownerId, deviceId, expiresAt, review, ...(csrf ? { csrf } : {}) };
}

async function verifyOwner(input: Pick<AuthorLogin, 'email' | 'password' | 'code'>) {
  const user = await verifyPasswordAccount(input).catch(error => {
    if (error instanceof AuthServiceError) reject(401, 'LOGIN_FAILED', '无法验证账号或密码');
    throw error;
  });
  if (user.role !== 'admin') denied();
  if (user.totp_enabled) {
    if (!input.code) reject(401, 'TOTP_REQUIRED', '请输入六位动态验证码');
    const row = await one<{ secret: string }>(
      `select totp_secret as secret from ${table('users')} where id = $1 and totp_enabled`, [user.id]);
    if (!row?.secret || !verifyTotpCode(row.secret, input.code)) reject(401, 'TOTP_INVALID', '动态验证码无效');
    return { user, secret: row.secret };
  }
  return { user, secret: '' };
}

export async function signIn(request: Request, input: AuthorLogin) {
  const { site, channel, secure } = access(request);
  if (channel === 'admin' || (channel === 'web') !== (input.platform === 'web')) denied();
  const { user, secret } = await verifyOwner(input);
  const deviceId = randomUUID();
  const token = 'ua_' + randomBytes(32).toString('base64url');
  const time = nowUnix();
  const expiresAt = time + lifetime;
  await sql.begin(async tx => {
    const version = Number(user.token_version);
    // Check credentials are still current after potentially slow password verification.
    const valid = await runnerOne(tx, `select id from ${table('users')}
      where id=$1 and status='active' and role='admin' and coalesce(token_version,0)=$2
        and password=$3 and (case when totp_enabled then totp_secret else '' end)=$4 for update`,
      [user.id, version, user.password, secret]);
    if (!valid) expired();
    const binds = [site, user.id, time];
    await tx.unsafe(`delete from ${table('author_sessions')} where site=$1 and owner_id=$2
      and (revoked_at is not null or expires_at <= $3 or token_version <> $4)`, [...binds, version]);
    const count = await runnerOne<{ count: number }>(tx, `select count(*)::int as count from ${table('author_sessions')}
      where site=$1 and owner_id=$2`, [site, user.id]);
    if (Number(count?.count) >= 30) reject(409, 'DEVICE_LIMIT', '请先在已登录的设备上移除不再使用的会话');
    await tx.unsafe(`insert into ${table('author_sessions')}
        (site,owner_id,issued_at,last_seen,expires_at,id,platform,label,token_version,secret_hash)
        values ($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)`,
      [...binds, expiresAt, deviceId, input.platform, input.label, version, sha256(token)]);
  });
  const data: AuthorSession = {
    site, name: user.nickname || user.username, ownerId: user.id, deviceId, expiresAt, review: authorSettings().review,
    ...(channel === 'web' ? { csrf: csrfFor(token) } : { token }),
  };
  return { data, cookie: channel === 'web' ? sessionCookie(secure, token) : '' };
}

type Account = {
  owner_id: number; name: string; email: string; token_version: number; device_id: string | null;
  expires_at: number; last_seen: number;
};
const account = `u.id as owner_id, coalesce(nullif(u.nickname,''), u.username) as name, u.email,
  coalesce(u.token_version,0) as token_version`;
const active = "u.role='admin' and u.status='active'";
const current = `s.token_version=coalesce(u.token_version,0) and s.expires_at > extract(epoch from clock_timestamp()) and s.revoked_at is null`;

export async function authenticateAuthor(request: Request): Promise<Actor> {
  const grant = access(request);
  const auth = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1] || '';
  let row: Account | null;
  let csrf: string | undefined;
  if (grant.channel === 'admin') {
    const verified = await verifyAccessToken(auth).catch(() => expired());
    row = await one<Account>(`select ${account}, null as device_id, $3::bigint as expires_at, 0 as last_seen
      from ${table('users')} u where u.id=$1 and ${active} and coalesce(u.token_version,0)=$2`,
      [verified.userId, verified.tokenVersion, verified.payload.exp || 0]);
  } else {
    let token = auth;
    if (grant.channel === 'web') {
      const prefix = cookieName(grant.secure) + '=';
      const matches = (request.headers.get('cookie') || '').split(';').map(p => p.trim()).filter(p => p.startsWith(prefix));
      if (matches.length !== 1) expired();
      token = matches[0].slice(prefix.length);
      csrf = csrfFor(token);
      const binding = request.headers.get('x-utterlog-csrf');
      // A second tab may have signed in to a different account. Pin authenticated reads
      // from an already opened author workspace to its existing session as well.
      if (!isWrite(request.method) && binding !== null && binding !== csrf) expired();
      if (isWrite(request.method) && binding !== csrf) denied();
    }
    if (!/^ua_[A-Za-z0-9_-]{43}$/.test(token)) expired();
    row = await one<Account>(`select ${account}, s.id as device_id, s.expires_at, s.last_seen
      from ${table('author_sessions')} s join ${table('users')} u on u.id=s.owner_id
      where s.site=$1 and s.secret_hash=$2 and (s.platform='web')=$3 and ${active} and ${current}`,
      [grant.site, sha256(token), grant.channel === 'web']);
  }
  if (!row || Number(row.expires_at) <= nowUnix()) expired();
  if (row.device_id && Number(row.last_seen) < nowUnix() - 120) {
    await exec(`update ${table('author_sessions')} set last_seen=$2 where id=$1 and last_seen=$3 and revoked_at is null`,
      [row.device_id, nowUnix(), row.last_seen]);
  }
  return {
    ...grant, ownerId: row.owner_id, deviceId: row.device_id, expiresAt: Number(row.expires_at),
    name: row.name, email: row.email, version: row.token_version, review: authorSettings().review, ...(csrf ? { csrf } : {}),
  };
}

// Lock the principal and the current device before any business key, document or comment.
// Revocation and changes to account status/version therefore serialize with in-flight writes.
export async function authorized<T>(actor: Actor, run: (tx: TransactionSql) => Promise<T>, exclusive = false): Promise<T> {
  const result = await sql.begin(async tx => {
    const user = await runnerOne(tx, `select u.id from ${table('users')} u
      where u.id=$1 and coalesce(u.token_version,0)=$2 and ${active} for ${exclusive ? 'update' : 'share'}`,
      [actor.ownerId, actor.version]);
    if (!user || actor.expiresAt <= nowUnix()) expired();
    if (actor.deviceId) {
      const device = await runnerOne(tx, `select id from ${table('author_sessions')}
        where site=$1 and owner_id=$2 and id=$3 and token_version=$4 and revoked_at is null
        and expires_at > extract(epoch from clock_timestamp()) for share`,
        [actor.site, actor.ownerId, actor.deviceId, actor.version]);
      if (!device) expired();
    }
    return { value: await run(tx) };
  });
  return result.value;
}

export async function devices(actor: Actor): Promise<Device[]> {
  const rows = await sql.unsafe(`select id,label,platform,issued_at,last_seen,expires_at
    from ${table('author_sessions')} where site=$1 and owner_id=$2 and token_version=$3
    and revoked_at is null and expires_at > $4 order by last_seen desc,id limit 30`,
    [actor.site, actor.ownerId, actor.version, nowUnix()]);
  return rows.map(s => ({
    id: s.id, label: s.label, platform: s.platform, current: s.id === actor.deviceId,
    issuedAt: Number(s.issued_at), lastSeen: Number(s.last_seen), expiresAt: Number(s.expires_at),
  }));
}

export async function revokeDevice(actor: Actor, id: string, input: AuthorRevoke) {
  if (actor.deviceId === id) reject(409, 'CURRENT_DEVICE', '请使用退出登录结束当前会话');
  const { user, secret } = await verifyOwner({ email: actor.email, ...input });
  if (actor.ownerId !== user.id) denied();
  await authorized(actor, async tx => {
    const valid = await runnerOne(tx, `select id from ${table('users')} where id=$1 and password=$2
      and (case when totp_enabled then totp_secret else '' end)=$3`, [user.id, user.password, secret]);
    if (!valid) expired();
    const target = await runnerOne(tx, `update ${table('author_sessions')} set revoked_at=coalesce(revoked_at,$5)
      where site=$1 and owner_id=$2 and id=$3 and label=$4 returning id`, [actor.site, actor.ownerId, id, input.label, nowUnix()]);
    if (!target) missing();
  }, true);
}

export async function signOut(actor: Actor) {
  if (!actor.deviceId) denied();
  await exec(`update ${table('author_sessions')} set revoked_at=$4 where site=$1 and owner_id=$2 and id=$3`,
    [actor.site, actor.ownerId, actor.deviceId, nowUnix()]);
  return actor.channel === 'web' ? sessionCookie(actor.secure) : '';
}
