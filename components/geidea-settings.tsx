'use client';
import {useEffect,useState,type FormEvent} from 'react';
import styles from './settings-tabs.module.css';

type Mode='test'|'live';
const labels={pending:'في انتظار تأكيد جيديا',paid:'نجح الاختبار وتأكد الدفع',failed:'لم يكتمل الدفع',expired:'انتهت المهلة دون تأكيد',review:'يحتاج مراجعة'};
type LastTest={state:keyof typeof labels;updatedAt:string};
type Data={test:{savedAt:string;lastTest:LastTest|null}|null;live:{savedAt:string}|null;webhook:string|null};
// This draft contains only public store URLs. Never interpolate form fields.
const requestBody=`Dear Geidea Egypt Support,

Could you please help us obtain a test merchant account for Neo Coffee Store? We need to test Geidea Hosted Payment Page (HPP) Checkout v2 with card payments in EGP.

Storefront: https://neocoffeestore.com/
Webhook: https://neocoffeestore.com/api/geidea/webhook
Return page: https://neocoffeestore.com/payment/geidea (with a unique reference per session)

Please confirm the Egypt sandbox endpoints and how to access the test Merchant Public Key and API Password securely through your portal. Please do not send passwords or API keys by email.

This request is for sandbox testing only. Please keep live payments disabled.

Thank you,
Neo Coffee Store`;
const requestUrl='mailto:customersupport.eg@geidea.net?subject='+encodeURIComponent('Egypt sandbox account request for Neo Coffee Store (EGP)')+'&body='+encodeURIComponent(requestBody);

async function readSettings(){
  const r=await fetch('/api/geidea/config',{cache:'no-store'});
  if(!r.ok)throw Error();
  return r.json<Data>();
}
export default function GeideaSettings(){
  const [data,setData]=useState<Data|null>(null), [mode,setMode]=useState<Mode>('test');
  const [busy,setBusy]=useState(false), [error,setError]=useState(''), [message,setMessage]=useState('');
  useEffect(()=>{
    let active=true;
    readSettings().then(value=>{if(active)setData(value)}).catch(()=>{if(active)setError('تعذّر تحميل إعدادات جيديا')});
    return ()=>{active=false};
  },[]);
  const last=mode==='test'?data?.test?.lastTest:null;
  async function refresh(){
    setBusy(true);setError('');
    try{setData(await readSettings())}catch{setError('تعذّر تحديث حالة الاختبار')}finally{setBusy(false)}
  }
  async function submit(event?:FormEvent<HTMLFormElement>){
    event?.preventDefault();
    if(busy)return;
    setError('');setMessage('');setBusy(true);
    const form=event?.currentTarget;
    const body=form?{...Object.fromEntries(new FormData(form)),mode,action:'save'}:{action:'test'};
    try{
      const r=await fetch('/api/geidea/config',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
      const result=await r.json<Data & {error?:string;checkout?:string}>();
      if(!r.ok)return setError(result.error||'تعذّر تنفيذ الطلب');
      if(!form && result.checkout){window.location.assign(result.checkout);return;}
      setData(result);
      if(result.live)window.dispatchEvent(new Event('geidea-configured'));
      setMessage(mode==='test'?'تم حفظ بيانات الاختبار.':'تم الحفظ. تقدر تفعّل جيديا من طرق الدفع.');
    }catch{setError('تعذّر الاتصال بالمتجر')}finally{form?.reset();setBusy(false)}
  }
  return <section className="payment-settings card">
    <div className="toolbar">
      <h2>جيديا مصر · Geidea</h2>
      <span dir="ltr">EGP · Hosted Checkout</span>
    </div>
    {data&&<>
      <div className={styles.geideaModes} role="group" aria-label="نوع الحساب">
        {(['test','live'] as const).map(m=><button key={m} type="button" aria-pressed={mode===m} disabled={busy}
          onClick={()=>{setMode(m);setError('');setMessage('')}}>
          {m==='test'?'حساب الاختبار':'حساب التشغيل'}{data[m]?' ✓':''}
        </button>)}
      </div>
      <p>{data[mode]?'آخر حفظ '+new Date(data[mode]!.savedAt).toLocaleString('ar-EG'):'بيانات الحساب غير مضافة'}</p>
      <div className={styles.geideaLinks}>
        {mode==='test'&& !data.test && <a href={requestUrl}>طلب حساب اختبار بالبريد</a>}
        <a target="_blank" rel="noopener noreferrer" href="https://www.merchant.geidea.net/eg/merchant-portal">بوابة جيديا مصر ↗</a>
        {mode==='test'&& <a target="_blank" rel="noopener noreferrer" href="https://docs.geidea.net/docs/test-cards">بطاقات الاختبار ↗</a>}
      </div>
      {last&&<div className={styles.geideaStatus} role="status">
        <div><strong>آخر اختبار · {labels[last.state]}</strong>
          <time dateTime={last.updatedAt}>{new Date(last.updatedAt).toLocaleString('ar-EG')}</time>
        </div>
        <button type="button" className="secondary" disabled={busy} onClick={refresh}>تحديث النتيجة</button>
      </div>}
      <form key={mode} className={styles.geideaForm} onSubmit={submit} autoComplete="off">
        <label>Merchant Public Key<input dir="ltr" name="publicKey" type="password" autoComplete="off" required maxLength={256}/></label>
        <label>API Password<input dir="ltr" name="apiPassword" type="password" autoComplete="new-password" required maxLength={512}/></label>
        <label>كلمة مرور النظام<input type="password" name="password" autoComplete="current-password" required maxLength={256}/></label>
        <button className="primary" disabled={busy}>{mode==='test'?'حفظ بيانات الاختبار':'حفظ بيانات التشغيل'}</button>
      </form>
      {mode==='test'&&<button type="button" className="secondary" disabled={!data.test||busy}
        onClick={()=>void submit()}>اختبار الحساب المحفوظ بمبلغ ١٠ ج.م</button>}
      {mode==='test'&&<p>استخدم مفاتيح حساب Test فقط. نوع الحساب هو اللي بيحدد الخصم الفعلي.</p>}
      <label className={styles.geideaUrl}>رابط إشعار الدفع
        <input dir="ltr" value={data.webhook||''} readOnly onFocus={e=>e.target.select()}/>
      </label>
    </>}
    {message&&<div role="status" className="form-success">{message}</div>}
    {error&&<div role="alert" className="form-error">{error}</div>}
  </section>;
}
