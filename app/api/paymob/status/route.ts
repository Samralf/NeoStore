import {env} from 'cloudflare:workers';
import {isAuthenticated} from '../../../../lib/auth';
import {setupPaymob,reply,unseal,isPaymobTester,paymobReason, type PaymobAttempt} from '../../../../lib/paymob';
import {customerId} from '../../../../lib/customer-session';
export async function GET(r:Request){
 const admin = await isAuthenticated(r);
 const customer = admin ? null : await customerId(r);
 if(!admin && !isPaymobTester(customer))return reply({error:'Sign in with the account used to start this test'},401);
 await setupPaymob();
 const id=new URL(r.url).searchParams.get('attempt');
 if(!id||id.length>64)return reply({error:'Invalid attempt'},400);
 const a=await env.DB.prepare('SELECT * FROM paymob_attempts WHERE id=? AND order_id IS NULL AND mode=\'test\'').bind(id).first<PaymobAttempt>();
 if(!a || (!admin && !a.reference.startsWith(`TEST-SHOP-${customer}-`)))return reply({error:'Test not found'},404);
 const diagnostic=admin && a.state==='error'?await env.DB.prepare('SELECT http_status,reason FROM paymob_diagnostics WHERE attempt_id=?').bind(id).first<{http_status:number|null;reason:string}>():null;
 if(diagnostic) diagnostic.reason=paymobReason(diagnostic.http_status,diagnostic.reason);
 return reply({reference:a.reference,amount:a.amount_cents/100,mode:a.mode,state:a.state==='ready'&&a.expires_at<Date.now()?'expired':a.state,checkoutUrl:a.state==='ready'&&a.expires_at>Date.now()&&a.checkout_cipher?await unseal(a.checkout_cipher):null,diagnostic});
}
