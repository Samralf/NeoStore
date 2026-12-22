import {env} from 'cloudflare:workers';
import {setupSettings} from './payments';
import {seal, unseal} from './paymob';
import {publicSiteUrl} from './site-url';

export type Mode = 'test' | 'live';
type Credentials = {mode: Mode; publicKey: string; apiPassword: string};
const utf8 = new TextEncoder();
const api = 'https://api.merchant.geidea.net/payment-intent/api/v2/direct/session';
const hpp = 'https://www.merchant.geidea.net/hpp/checkout/?';
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const geideaCheckout = (sessionId: string) => hpp + encodeURIComponent(sessionId);
export const webhookUrl = () => publicSiteUrl() ? publicSiteUrl() + '/api/geidea/webhook' : null;

export async function saveCredentials(data: Credentials) {
  await setupSettings();
  const ciphertext = await seal(JSON.stringify(data));
  await env.DB.prepare(`INSERT INTO settings(key,value,updated_at) VALUES(?,?,?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`)
    .bind('geidea_' + data.mode, ciphertext, new Date().toISOString()).run();
}

export async function credentials(mode: Mode) {
  await setupSettings();
  const row = await env.DB.prepare('SELECT value,updated_at FROM settings WHERE key=?')
    .bind('geidea_' + mode).first<{value:string;updated_at:string}>();
  if (!row || !webhookUrl()?.startsWith('https://')) return null;
  try {
    const data: Credentials = JSON.parse(await unseal(row.value));
    if (data.mode !== mode || !data.publicKey || !data.apiPassword) return null;
    return {data, cipher:row.value, updated:row.updated_at};
  } catch { return null; }
}

async function signingKey(password:string) {
  return crypto.subtle.importKey('raw',utf8.encode(password),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}

export async function createSession(c:Credentials, cents:number, language:'en'|'ar') {
  const origin = publicSiteUrl();
  if (!origin?.startsWith('https://') || !Number.isSafeInteger(cents) || cents < 1) throw Error('Invalid checkout');
  const reference = crypto.randomUUID();
  const timestamp = new Date().toISOString().slice(0,19).replaceAll('-','/').replace('T',' ');
  const amount = (cents / 100).toFixed(2);
  const message = c.publicKey + amount + 'EGP' + reference + timestamp;
  const signed = await crypto.subtle.sign('HMAC',await signingKey(c.apiPassword),utf8.encode(message));
  const response = await fetch(api,{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{'content-type':'application/json',authorization:'Basic '+btoa(c.publicKey+':'+c.apiPassword)},
    body:JSON.stringify({
      amount:Number(amount), currency:'EGP', language, paymentOperation:'Pay', cardOnFile:false,
      merchantReferenceId:reference, timestamp, signature:btoa(String.fromCharCode(...new Uint8Array(signed))),
      callbackUrl:webhookUrl(), returnUrl:origin+'/payment/geidea?ref='+reference,
    }),
  });
  if (!response.ok) throw Error('Geidea unavailable');
  const result = await response.json<{responseCode:string;detailedResponseCode?:string;session?:{
    id:string;expiryDate?:string;merchantReferenceId?:string;currency?:string;amount?:number
  }}>();
  const s = result.session;
  if (result.responseCode !== '000' || (result.detailedResponseCode && result.detailedResponseCode !== '000')
    || !s || !uuid.test(s.id) || (s.merchantReferenceId && s.merchantReferenceId !== reference)
    || (s.currency && s.currency !== 'EGP') || (s.amount != null && Number(s.amount) !== Number(amount))) {
    throw Error('Invalid Geidea session');
  }
  const expiry = Date.parse(s.expiryDate || '') || Date.now()+900000;
  if (expiry <= Date.now()) throw Error('Expired Geidea session');
  return {reference, sessionId:s.id, expires:Math.min(expiry,Date.now()+900000)};
}

type Callback = {
  order?: {orderId?:string; status?:string; amount?:number|string; currency?:string; merchantReferenceId?:string};
  signature?:string; timeStamp?:string; timestamp?:string;
  responseCode?:string; detailedResponseCode?:string; responseMessage?:string; detailedResponseMessage?:string;
};

export async function verifyCallback(body:Callback, cipher:string, cents:number, reference:string) {
  const o = body?.order, stamp = body?.timeStamp ?? body?.timestamp;
  if (!o || !o.orderId || !uuid.test(o.orderId) || typeof stamp !== 'string' || !stamp ||
    typeof body.signature !== 'string' || !body.signature || o.merchantReferenceId !== reference ||
    o.currency !== 'EGP' || !['string','number'].includes(typeof o.amount) ||
    Number(o.amount) !== cents/100 || typeof o.status !== 'string') return null;
  const c:Credentials = JSON.parse(await unseal(cipher));
  const message = c.publicKey + (cents/100).toFixed(2) + 'EGP' + o.orderId + o.status + reference + stamp;
  let signature:Uint8Array;
  try { signature = Uint8Array.from(atob(body.signature), v => v.charCodeAt(0)); } catch { return null; }
  if (!await crypto.subtle.verify('HMAC',await signingKey(c.apiPassword),new Uint8Array(signature),utf8.encode(message))) return null;
  if (o.status === 'Success') {
    if (body.responseCode !== '000' || body.detailedResponseCode !== '000' ||
      body.responseMessage !== 'Success' ||
      !/^The operation was successful\.?$/i.test(body.detailedResponseMessage || '')) return null;
    return {state:'paid' as const, providerId:o.orderId};
  }
  if (['Failed','Cancelled','Canceled','Expired'].includes(o.status)) return {state:'failed' as const,providerId:o.orderId};
  return {state:'ignore' as const,providerId:o.orderId};
}
