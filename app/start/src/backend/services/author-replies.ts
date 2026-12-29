import type { TransactionSql } from 'postgres';
import type { DocumentKind } from '../../../../shared/api/author';
import { table } from '../config';
import { runnerOne } from '../db/runner';
import { many } from '../db/helpers';

type ReplyFields = {
  kind:DocumentKind; parentId:number; sourceId:number; parentName:string;
  userId:number; name:string; email:string; text:string; at:number;
};

// Only database writes here. An outer transaction owns moderation, totals, the
// optional delivery job and idempotency. No mail is sent from the transaction.
export async function insertAuthorReply(tx:TransactionSql|null,fields:ReplyFields){
  const insert=async(query:string, binds:unknown[])=>tx ?
    runnerOne<{id:number}>(tx,query,binds) : (await many<{id:number}>(query,binds))[0];
  const {kind,parentId,sourceId,parentName,userId,name,email,text,at}=fields;
  const result = kind==='post' ?
    await insert(`insert into ${table('comments')}
      (post_id, parent_id, user_id, author_name, author_email, content, status, source, created_at, updated_at)
      values ($1,$2,$3,$4,$5,$6,'approved','local',$7,$7) returning id`,
      [sourceId,parentId,userId,name,email,text,at]) :
    await insert(`insert into ${table('moment_comments')}
      (moment_id,reply_to,author_name,author_email,author_url,content,visitor_id,created_at,is_admin,status)
      values ($1,$2,$3,$4,'',$5,'',$6,true,'approved') returning id`,
      [sourceId,parentId,name,email,parentName?'@'+parentName+' '+text:text,at]);
  if(!result)throw new Error('Reply insert did not return an identifier');
  return result.id;
}
