import { join } from 'node:path';
import { config } from '../config';
import { fileResponse } from '../static/response';
import { authorSettings, isAuthorPath } from './policy';

const noEntry=()=>new Response(null,{status:404});
const asset=/^\/assets\/[a-zA-Z0-9_-]+-[a-zA-Z0-9_-]{6,}\.(?:js|css)$/;

export function authorHeaders(response:Response,site:URL|null,html=false) {
  const headers=new Headers(response.headers);
  headers.set('content-security-policy',html ? [
    "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'", "form-action 'none'",
    "script-src 'self'", "connect-src 'self'", "style-src 'self'", "font-src 'self'",
    "img-src 'self' blob:" + (site?' '+site.origin+'/uploads/':''),
  ].join('; ') : "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  headers.set('x-content-type-options','nosniff');
  headers.set('x-frame-options','DENY');
  headers.set('referrer-policy','no-referrer');
  headers.set('cross-origin-resource-policy','same-origin');
  headers.set('cross-origin-opener-policy','same-origin');
  headers.set('permissions-policy','camera=(), microphone=(), geolocation=(), payment=()');
  headers.set('x-robots-tag','noindex, nofollow, noarchive');
  // Keep the private login page and event stream intact through intermediary proxies.
  headers.set('cache-control','private, no-store, no-transform');
  for (const key of [...headers.keys()]) if (key.toLowerCase().startsWith('access-control-')) headers.delete(key);
  return new Response(response.body,{status:response.status,headers});
}

// An author hostname must never fall through to SSR or the public uploads directory.
// The dedicated distribution sits next to dist/client, outside the admin file server.
export async function authorEntry(request:Request,serve:(request:Request)=>Promise<Response|null|undefined>) {
  const {enabled,site,native}=authorSettings();
  const path=new URL(request.url).pathname;
  const reject=()=>authorHeaders(noEntry(),site);
  if(!enabled) return reject();
  if (isAuthorPath(path) && /^\/api\/v1\/author\/[a-z0-9\-/]+$/i.test(path) && !path.includes('//')) {
    const reply=await serve(request);
    const type=reply?.headers.get('content-type')?.split(';')[0];
    if(!reply || reply.headers.has('location') || !['application/json','text/event-stream','image/webp'].includes(type||'')) return reject();
    return authorHeaders(reply,site);
  }
  const page=path==='/' || (path==='/connect' && native);
  const icon=path==='/apple-touch-icon.png' || path==='/favicon.ico';
  if(!['GET','HEAD'].includes(request.method) || (!page && !icon && !asset.test(path))) return reject();
  const dir=join(config.adminDistDir,'..','author');
  const file=page?'index.html':icon?'apple-touch-icon.png':path.slice(1);
  const response=await fileResponse(join(dir,file),request.headers.get('accept-encoding')||'');
  if(!response) return reject();
  const secured=authorHeaders(response,site,page);
  if (!page && !icon) secured.headers.set('cache-control','private, max-age=31536000, immutable');
  return request.method==='HEAD' ? new Response(null,{headers:secured.headers}) : secured;
}
