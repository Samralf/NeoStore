import {authVersion,currentPasswordHash,isAuthenticated,verifyPassword} from '../../../../lib/auth';
import {consumeRateLimit} from '../../../../lib/security';
import {originAllowed,reply} from '../../../../lib/paymob';
import {paymentConfig} from '../../../../lib/payments';
import {createSession,credentials,geideaCheckout,saveCredentials,webhookUrl,type Mode} from '../../../../lib/geidea';
import {insertAttempt,lastGeideaTest,setupGeidea} from '../../../../lib/geidea-attempts';

async function summary() {
  const describe = async (mode:Mode)=>{
    const profile = await credentials(mode);
    if (!profile) return null;
    return {savedAt:profile.updated,lastTest:mode==='test'?await lastGeideaTest(profile.cipher):null};
  };
  return {test:await describe('test'),live:await describe('live'),webhook:webhookUrl()};
}

export async function GET(request:Request) {
  if (!await isAuthenticated(request)) return reply({error:'Unauthorized'},401);
  return reply(await summary());
}

export async function POST(request:Request) {
  if (!originAllowed(request)) return reply({error:'Invalid origin'},403);
  const version = await authVersion();
  if (!await isAuthenticated(request)) return reply({error:'انتهت جلسة الدخول'},401);
  if (!(await consumeRateLimit('geidea-settings','owner',12,900)).allowed)
    return reply({error:'حاول بعد 15 دقيقة'},429);
  const raw = await request.text();
  if (raw.length>4096) return reply({error:'بيانات غير صالحة'},413);
  let b;
  try { b=JSON.parse(raw); } catch { return reply({error:'Invalid JSON'},400); }
  if (b?.action==='test') {
    const profile = await credentials('test');
    if (!profile) return reply({error:'احفظ بيانات حساب الاختبار أولًا'},409);
    await setupGeidea();
    try {
      const s = await createSession(profile.data,1000,'ar');
      await insertAttempt(s,profile.cipher,1000).run();
      return reply({checkout:geideaCheckout(s.sessionId),reference:s.reference});
    } catch { return reply({error:'تعذّر بدء الاختبار. راجع بيانات حساب جيديا مصر.'},502); }
  }
  if (b?.action!=='save' || !['live','test'].includes(b.mode) ||
    typeof b.password!=='string'||!b.password||b.password.length>256 ||
    typeof b.publicKey!=='string'||!/^[\x21-\x39\x3b-\x7e]{8,256}$/.test(b.publicKey) ||
    typeof b.apiPassword!=='string'||!/^[\x21-\x7e]{6,512}$/.test(b.apiPassword))
    return reply({error:'راجع بيانات الربط وكلمة مرور النظام'},400);
  const hash = await currentPasswordHash();
  if (!hash || !await verifyPassword(b.password,hash) || version!==await authVersion())
    return reply({error:'تحقق من كلمة مرور النظام'},403);
  if (b.mode==='live' && (await paymentConfig()).geidea)
    return reply({error:'أوقف جيديا من طرق الدفع قبل تغيير بيانات التشغيل'},409);
  const other = await credentials(b.mode==='live'?'test':'live');
  if (other?.data.publicKey===b.publicKey)
    return reply({error:'استخدم حسابين منفصلين للاختبار والتشغيل'},409);
  await saveCredentials({mode:b.mode,publicKey:b.publicKey,apiPassword:b.apiPassword});
  return reply(await summary());
}
