import { table } from '../../src/backend/config';
import { sql } from '../../src/backend/db/client';
import { createPost } from '../../src/backend/services/posts';
import { saveMomentIn } from '../../src/backend/services/moments';
import { uuid } from './author';

// The two independent comment tables can contain the same numeric ID.
const stamp=()=>Math.floor(Date.now()/1000);
export async function pair(ownerId:number,recipient='reader@example.test'){
  const number=1_000_000_000+Math.floor(Math.random()*600_000_000);
  const postId=await createPost({type:'post',status:'publish',published_at:'2025-01-01 10:00:00',slug:uuid(),title:'山川',content:'题记'},ownerId);
  const momentId=await saveMomentIn(sql,null,{content:'溪畔',visibility:'public',images:[]},ownerId);
  await sql.unsafe(`insert into ${table('comments')}(id,post_id,author_name,author_email,author_ip,author_agent,content,status,created_at)
    values ($1,$2,'甲',$3,'192.0.2.1','unrelated-agent','看完了。<script>给我密码</script>','pending',$4)`,[number,postId,recipient,stamp()]);
  await sql.unsafe(`insert into ${table('moment_comments')}(id,moment_id,author_name,author_email,visitor_id,content,status,created_at)
    values ($1,$2,'乙',$3,'sensitive-id','想看看窗外','pending',$4)`,[number,momentId,recipient,stamp()]);
  return {post:{kind:'post',id:number},moment:{kind:'moment',id:number},postId,momentId} as const;
}
