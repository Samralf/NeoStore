import {verifyCallback, uuid} from '../../../../lib/geidea';
import {getAttempt, settle} from '../../../../lib/geidea-attempts';
import {reply} from '../../../../lib/paymob';

export async function POST(request:Request) {
  if (Number(request.headers.get('content-length')) > 262144) return reply({error:'Too large'},413);
  const raw = await request.text();
  if (raw.length > 262144) return reply({error:'Too large'},413);
  let body;
  try { body = JSON.parse(raw); } catch { return reply({error:'Invalid JSON'},400); }
  const ref = body?.order?.merchantReferenceId;
  if (typeof ref !== 'string' || !uuid.test(ref)) return reply({error:'Invalid reference'},400);
  const a = await getAttempt(ref);
  if (!a) return reply({error:'Unknown payment'},404);
  const result = await verifyCallback(body,a.credential_cipher,a.amount_cents,ref);
  if (!result) return reply({error:'Unverified callback'},403);
  if (result.state !== 'ignore' && !await settle(a,result.state,result.providerId))
    return reply({error:'Unexpected order'},409);
  return reply({ok:true});
}
