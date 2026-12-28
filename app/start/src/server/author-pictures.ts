import { maxImageBytes } from '../../../shared/api/pictures';
import { putPicture, pictures, privatePicture, publicPicture } from '../backend/author/pictures';
import { uuid } from '../backend/author/domain';
import { withAuthor } from './author';
import { apiOk } from './http';
import { readRawBytes } from './read-body';

export const mediaList=(request:Request)=>withAuthor(request,async actor=>
  apiOk(await pictures(actor,new URL(request.url).searchParams)));
export const receivePicture=(request:Request,id:string)=>withAuthor(request,async actor=>{
  const key=uuid(id);
  const type=request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || '';
  return apiOk(await putPicture(actor,key,await readRawBytes(request,maxImageBytes),type));
});

function photoResponse(bytes:Uint8Array) {
  return new Response(new Uint8Array(bytes),{ headers:{
    'content-type':'image/webp','x-content-type-options':'nosniff','cache-control':'private, no-store',
    'content-security-policy':"default-src 'none'; sandbox",'referrer-policy':'no-referrer',
  }});
}

export const getPicture=(request:Request,id:string)=>withAuthor(request,async actor=>
  photoResponse(await privatePicture(actor,uuid(id))));

export async function publicPhoto(_request:Request,id:string) {
  const absent=()=>new Response(null,{status:404,headers:{'cache-control':'no-store'}});
  try {
    const bytes=await publicPicture(uuid(id));
    return bytes ? photoResponse(bytes) : absent();
  } catch { return absent(); }
}
