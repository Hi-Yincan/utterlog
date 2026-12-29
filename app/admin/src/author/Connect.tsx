import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowUpRight, LockKeyhole, Smartphone } from 'lucide-react';
import { callbackFor, parseConnect } from '../../../shared/api/native';
import { AuthorClient, messageOf } from './client';
import { Brand, Problem } from './common';

export function Credentials({label}:{label:string}) {
  return <>
        <label>邮箱<input type="email" required name="email" autoComplete="username" autoCapitalize="none" maxLength={320}/></label>
        <label>密码<input required type="password" name="password" maxLength={1024} autoComplete="current-password"/></label>
        <label>动态验证码<input name="code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" autoComplete="one-time-code" placeholder="启用两步验证时填写"/></label>
        <label>设备名称<input name="device" required autoComplete="off" defaultValue={label} maxLength={60}/></label>
  </>;
}

const names={ios:'iPhone 或 iPad',android:'Android',macos:'Mac'};
export function Connect(){
  const request=useMemo(()=>parseConnect(location.hash),[]);
  const [waiting,wait]=useState(false);
  const [cancelled,cancel]=useState(false);
  const [error,note]=useState('');
  const [result,show]=useState<{href:string;until:number}|null>(null);
  const clear=()=>history.replaceState(null,'',location.pathname);
  const [expired,expire]=useState(false);
  useEffect(()=>{
    if(!result)return;
    const end=window.setTimeout(()=>expire(true),Math.max(0,result.until-Date.now()));
    return ()=>window.clearTimeout(end);
  },[result]);
  function back(){
    if(!result)return;
    if(Date.now()>=result.until){expire(true);return;}
    location.replace(result.href);
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(waiting || !request)return;
    const form=e.currentTarget;
    const data=new FormData(form);
    wait(true);note('');
    try{
      const reply=await new AuthorClient().authorize({
        request,email:String(data.get('email')).trim(),password:String(data.get('password')),
        code:String(data.get('code')||'')||undefined,label:String(data.get('device')).trim(),
      });
      const href=callbackFor(request,reply,location.origin);
      clear();
      show({href,until:reply.expiresAt*1000});
    }catch(err){note(messageOf(err));}
    finally{wait(false);}
  }
  return <div className="centered">
    <section className="signin">
      <Brand/>
      {cancelled || !request || expired?<><h1>{expired?'授权已到期':cancelled?'已取消':'请求无效'}</h1><p>请关闭本页，从作者客户端重新开始。</p></>:
        result?<><h1>验证完成</h1>
          <p>在 90 秒内返回发起登录的客户端，完成设备绑定。请勿转发此页面。</p>
          {error && <Problem text={error}/>}
          <button className="primary" onClick={back}>返回 Utterlog <ArrowUpRight size={18}/></button>
        </>:<>
          <h1>登录作者客户端</h1>
          <p className="muted"><LockKeyhole size={15}/>{location.host}</p>
          <p className="inline"><Smartphone size={18}/>{names[request.platform]} · {request.code_challenge.slice(0,8)}</p>
          <p className="help">请核对 App 显示的 8 位标识。登录后这台设备可读写草稿，确认发布并处理评论。可随时在「站点」撤销。</p>
          <form onSubmit={submit} className="fields">
            <Credentials label={names[request.platform]+' 客户端'}/>
            {error && <Problem text={error}/>}
            <button className="primary" type="submit" disabled={waiting}>{waiting?'验证中…':'核对无误，允许登录'}</button>
            <button className="plain" type="button" disabled={waiting} onClick={()=>{clear();cancel(true);}}>取消</button>
          </form>
        </>}
    </section>
  </div>;
}
