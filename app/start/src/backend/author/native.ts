import { createHash,randomBytes } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { nativeSession, type AuthorizedCode, type NativeApproval, type NativeExchange, type NativeSession } from '../../../../shared/api/native';
import { table } from '../config';
import { sql } from '../db/client';
import { nowUnix } from '../db/helpers';
import { runnerOne } from '../db/runner';
import { missing, reject, sha256 } from './domain';
import { access, authorSettings, denied } from './policy';
import { reserveDevice, withVerifiedOwner } from './sessions';

const accessSeconds=15*60;
const grantSeconds=90;
const secret=(type:'uc'|'ua'|'ur')=>type+'_'+randomBytes(32).toString('base64url');
const invalidGrant=():never=>reject(401,'INVALID_GRANT','授权已失效，请从客户端重新登录');
type Project={site:string;issuer:string};
type Owner={id:number;name:string;version:number};
type Grant={owner_id:number;platform:NativeApproval['request']['platform'];label:string;token_version:number};
type TokenRow={device_id:string;owner_id:number;token_version:number;expires_at:string;used_at:string|null};

export function nativeProject(request:Request,channel:'web'|'native'):Project{
  const settings=authorSettings();
  if(!settings.device || !settings.native)missing();
  const grant=access(request);
  if(grant.channel!==channel || request.headers.has('authorization') || request.headers.has('cookie'))denied();
  return {site:grant.site,issuer:settings.device.origin};
}

// Credential entry is confined to the author page opened in a system browser.
// No ambient browser session authorizes a new device. Do not return any app
// credential to this page. Only a short, one-time PKCE-bound code may leave it.
export function authorize(project:Project,approval:NativeApproval):Promise<AuthorizedCode>{
  const {site,issuer}=project;
  const {request,label}=approval;
  const code=secret('uc');
  return withVerifiedOwner(approval,async(tx,user)=>{
    const time=nowUnix();
    const expiresAt=time+grantSeconds;
    await tx.unsafe(`delete from ${table('author_native_grants')} where expires_at<=$1 or
      (site=$2 and owner_id=$3 and challenge=$4)`,[time,site,user.id,request.code_challenge]);
    await tx.unsafe(`insert into ${table('author_native_grants')}
        (code_hash,site,issuer,owner_id,token_version,platform,label,challenge,expires_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [sha256(code),site,issuer,user.id,user.version,request.platform,label,request.code_challenge,expiresAt]);
    return {code,iss:issuer,state:request.state,expiresAt};
  });
}

async function owner(tx:TransactionSql,id:number,version:number){
  return runnerOne<Owner>(tx,`select id,coalesce(nullif(nickname,''),username) as name,coalesce(token_version,0) as version
    from ${table('users')} where id=$1 and coalesce(token_version,0)=$2 and role='admin' and status='active' for update`,[id,version]);
}
async function issue(tx:TransactionSql,{site,issuer}:Project,user:Owner,deviceId:string,until:number,token:string){
  const time=nowUnix();
  const expiresAt=Math.min(time+accessSeconds,until);
  if(expiresAt<=time)return invalidGrant();
  const refresh=secret('ur');
  await tx.unsafe(`insert into ${table('author_refresh_tokens')}(device_id,token_hash,issuer,access_until)
    values ($1,$2,$3,$4)`,[deviceId,sha256(refresh),issuer,expiresAt]);
  return nativeSession.parse({
    session:{site,name:user.name,ownerId:user.id,deviceId,expiresAt,review:authorSettings().review},
    iss:issuer,token_type:'Bearer',access_token:token,refresh_token:refresh,expires_in:expiresAt-time,refresh_expires_at:until,
  });
}

async function redeem(project:Project,input:Extract<NativeExchange,{grant_type:'authorization_code'}>){
  const challenge=createHash('sha256').update(input.code_verifier,'ascii').digest('base64url');
  const {site,issuer}=project;
  const hash=sha256(input.code);
  const result=await sql.begin(async tx=>{
    const grant=await runnerOne<Grant>(tx,`select owner_id,token_version,platform,label from ${table('author_native_grants')}
      where site=$1 and issuer=$2 and code_hash=$3 and challenge=$4`,[site,issuer,hash,challenge]);
    if(!grant)return null;
    const user=await owner(tx,grant.owner_id,grant.token_version);
    if(!user)return null;
    const row=await runnerOne(tx,`delete from ${table('author_native_grants')} where code_hash=$1
      and site=$2 and issuer=$3 and challenge=$4 and expires_at>extract(epoch from clock_timestamp()) returning code_hash`,
      [hash,site,issuer,challenge]);
    if(!row)return null;
    const token=secret('ua');
    const session=await reserveDevice(tx,site,user,grant,token);
    return issue(tx,project,user,session.deviceId,session.expiresAt,token);
  });
  return result ?? invalidGrant();
}

async function rotate(project:Project,refresh:string) {
  const {site,issuer}=project;
  const hash=sha256(refresh);
  const result=await sql.begin(async tx=>{
    // Serialize with owner revocation before locking the session and its current
    // refresh record. A used key identifies its family but never authorizes a read.
    const ref=await runnerOne<Pick<TokenRow,'device_id'|'owner_id'|'token_version'>>(tx,
      `select f.device_id,s.owner_id,s.token_version from ${table('author_refresh_tokens')} f
        join ${table('author_sessions')} s on s.id=f.device_id
        where f.token_hash=$1 and f.issuer=$2 and s.site=$3 and s.platform<>'web'`,[hash,issuer,site]);
    if(!ref)return null;
    const user=await owner(tx,ref.owner_id,ref.token_version);
    if(!user)return null;
    const session=await runnerOne<Pick<TokenRow,'used_at'|'expires_at'>>(tx,`select s.expires_at,f.used_at
      from ${table('author_sessions')} s join ${table('author_refresh_tokens')} f on s.id=f.device_id
      where s.id=$1 and s.site=$2 and f.token_hash=$3 and f.issuer=$4 and s.revoked_at is null
      and s.expires_at>extract(epoch from clock_timestamp()) for update of s,f`,[ref.device_id,site,hash,issuer]);
    if(!session)return null;
    const time=nowUnix();
    if(session.used_at!==null){
      // Commit the revocation before reporting the failure outside this transaction.
      await tx.unsafe(`update ${table('author_sessions')} set revoked_at=$2 where id=$1`,[ref.device_id,time]);
      return null;
    }
    const token=secret('ua');
    await tx.unsafe(`update ${table('author_refresh_tokens')} set used_at=$2 where token_hash=$1`,[hash,time]);
    await tx.unsafe(`update ${table('author_sessions')} set secret_hash=$2,last_seen=$3 where id=$1`,
      [ref.device_id,sha256(token),time]);
    return issue(tx,project,user,ref.device_id,Number(session.expires_at),token);
  });
  return result ?? invalidGrant();
}

export function exchange(project:Project,input:NativeExchange):Promise<NativeSession>{
  return input.grant_type==='authorization_code'?redeem(project,input):rotate(project,input.refresh_token);
}
