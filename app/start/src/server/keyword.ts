import { keywordParams, lookupPublic, publicToolsEnabled } from '@backend/services/keyword';
import { requestIp } from '@backend/request-ip';
import { checkPublicWriteThrottle } from './public-write-throttle';
import { apiFail, apiOk } from './http';

export async function searchKeyword(request:Request) {
  const noStore=(r:Response)=>{
    r.headers.set('cache-control','no-store');
    r.headers.set('x-robots-tag','noindex');
    return r;
  };
  if (!publicToolsEnabled()) return noStore(apiFail(404,'NOT_FOUND','未开启公开关键词检索'));
  const params = keywordParams(new URL(request.url).searchParams);
  if (!params) return noStore(apiFail(400,'INVALID_QUERY','请缩短检索词并检查条数'));
  const throttled = checkPublicWriteThrottle('search:keyword',requestIp(request));
  if (throttled) return noStore(throttled);
  try {
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(1750)]);
    const results=await lookupPublic(params,signal);
    if (!publicToolsEnabled()) return noStore(apiFail(404,'NOT_FOUND','未开启公开关键词检索'));
    return noStore(apiOk({results}));
  } catch {
    return noStore(apiFail(503,'SEARCH_UNAVAILABLE','暂时无法检索，请稍后重试'));
  }
}
