import { z } from 'zod';
import { authorId, authorLogin, authorPlatform, authorSession } from './author';

// A single registered private client. Never take the callback or an exchange URL
// from the query string without exact comparison to these registered constants.
export const nativeClient='org.utterlog.author';
export const nativeCallback=nativeClient+':/complete';
export const nativePlatform=authorPlatform.exclude(['web']);
const client=z.literal(nativeClient);
const redirect=z.literal(nativeCallback);
const authorizationCode=z.string().regex(/^uc_[a-zA-Z0-9_-]{43}$/);
const refresh=z.string().regex(/^ur_[a-zA-Z0-9_-]{43}$/);
const nonce=z.string().regex(/^[a-zA-Z0-9_-]{43}$/);
const clock=z.int().positive();
export const authorizationRequest=z.strictObject({
  client_id:client,redirect_uri:redirect,response_type:z.literal('code'),
  code_challenge:nonce,code_challenge_method:z.literal('S256'),state:nonce,platform:nativePlatform,
});
export const nativeApproval=authorLogin.omit({platform:true}).extend({request:authorizationRequest});
export const authorizedCode=z.strictObject({
  code:authorizationCode,state:nonce,iss:z.string(),expiresAt:clock,
});
export const nativeExchange=z.discriminatedUnion('grant_type',[
  z.strictObject({
    grant_type:z.literal('authorization_code'),client_id:client,redirect_uri:redirect,
    code:authorizationCode,code_verifier:z.string().regex(/^[a-zA-Z0-9._~-]{43,128}$/),
  }),
  z.strictObject({grant_type:z.literal('refresh_token'),client_id:client,refresh_token:refresh}),
]);
export const nativeSession=z.strictObject({
  session:authorSession.omit({csrf:true}).extend({deviceId:authorId}),
  iss:z.string(),access_token:z.string().regex(/^ua_[a-zA-Z0-9_-]{43}$/),
  token_type:z.literal('Bearer'),refresh_token:refresh,expires_in:clock,refresh_expires_at:clock,
});
export type AuthorizationRequest=z.infer<typeof authorizationRequest>;
export type NativeApproval=z.infer<typeof nativeApproval>;
export type AuthorizedCode=z.infer<typeof authorizedCode>;
export type NativeExchange=z.infer<typeof nativeExchange>;
export type NativeSession=z.infer<typeof nativeSession>;

export function parseConnect(hash:string):AuthorizationRequest|null{
  if(!hash.startsWith('#connect?') || hash.length>1400)return null;
  const query=new URLSearchParams(hash.slice(9));
  if(new Set(query.keys()).size!==query.size)return null;
  const result=authorizationRequest.safeParse(Object.fromEntries(query));
  return result.success?result.data:null;
}
export function callbackFor(input:AuthorizationRequest,value:AuthorizedCode,origin:string){
  const {iss,code,state}=authorizedCode.parse(value);
  if(iss!==origin || input.state!==state || authorizationRequest.parse(input).redirect_uri!==nativeCallback)throw new Error('INVALID_AUTHORIZATION');
  return nativeCallback+'?'+new URLSearchParams({iss,code,state});
}
