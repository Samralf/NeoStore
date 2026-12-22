'use client';
import {useEffect,useState,type FormEvent} from 'react';
import styles from './settings-tabs.module.css';

type Mode='test'|'live';
type Data={test:{savedAt:string}|null;live:{savedAt:string}|null;webhook:string|null};
export default function GeideaSettings(){
  const [data,setData]=useState<Data|null>(null), [mode,setMode]=useState<Mode>('test');
  const [busy,setBusy]=useState(false), [error,setError]=useState(''), [message,setMessage]=useState('');
  useEffect(()=>{
    fetch('/api/geidea/config',{cache:'no-store'}).then(async r=>{
      if(!r.ok)throw Error();
      setData(await r.json<Data>());
    }).catch(()=>setError('تعذّر تحميل إعدادات جيديا'));
  },[]);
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
