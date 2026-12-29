import nodemailer from 'nodemailer';
import { optionValue } from './db/options';

function fromAddress(from: string, name: string) {
  return name ? `${name} <${from}>` : from;
}

class RejectedEmail extends Error {
  readonly code = 'NOT_SENT';
}

// Only a definite rejection is safe to retry. A connection lost after DATA may
// have succeeded. Outbox clients retain an uncertain result for human review.
export function deliveryRejected(error:unknown){
  const {code,responseCode}=(error??{}) as {code?:string;responseCode?:number};
  return ['NOT_SENT','EAUTH','EOAUTH2','EDNS','EENVELOPE'].includes(code??'') ||
    (typeof responseCode==='number' && responseCode>=400 && responseCode<600);
}

async function providerError(res:Response,provider:string):Promise<never>{
  const detail=`${provider} 返回 ${res.status}: ${await res.text()}`;
  if(res.status>=400 && res.status<500 && ![408,409].includes(res.status))throw new RejectedEmail(detail);
  throw new Error(detail);
}

export async function sendConfiguredEmail(to: string, subject: string, html: string, deliveryId?:string) {
  const provider = (await optionValue('email_provider', 'smtp')).trim() || 'smtp';
  const from = await optionValue('email_from', '');
  const fromName = await optionValue('email_from_name', '');
  if (!to || !from) throw new RejectedEmail('收件人和发件人不能为空');

  if (provider === 'resend') {
    const apiKey = await optionValue('resend_api_key', '');
    if (!apiKey) throw new RejectedEmail('Resend API Key 未配置');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal:AbortSignal.timeout(30_000), redirect:'error',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json',
        ...(deliveryId?{'Idempotency-Key':'comment/'+deliveryId}:{}) },
      body: JSON.stringify({ from: fromAddress(from, fromName), to: [to], subject, html }),
    });
    if (!res.ok) await providerError(res,'Resend');
    return;
  }

  if (provider === 'sendflare') {
    const apiKey = await optionValue('sendflare_api_key', '');
    if (!apiKey) throw new RejectedEmail('Sendflare API Key 未配置');
    const res = await fetch('https://api.sendflare.com/v1/send', {
      method: 'POST', signal:AbortSignal.timeout(30_000), redirect:'error',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: fromAddress(from, fromName), to, subject, body: html }),
    });
    if (!res.ok) await providerError(res,'Sendflare');
    return;
  }

  const host = await optionValue('smtp_host', '');
  const port = Number(await optionValue('smtp_port', '587')) || 587;
  const user = await optionValue('smtp_user', '');
  const pass = await optionValue('smtp_pass', '');
  const encryption = await optionValue('smtp_encryption', 'tls');
  if (!host) throw new RejectedEmail('SMTP Host 未配置');
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: encryption === 'ssl' || port === 465,
    auth: user ? { user, pass } : undefined,
    requireTLS: encryption === 'tls' || port === 587,
  });
  await transporter.sendMail({
    from: fromAddress(from || user, fromName),
    to,
    subject,
    html,
  });
}
