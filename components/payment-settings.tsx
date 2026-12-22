'use client';
import Image from 'next/image';
import {useEffect,useState} from 'react';
import type {PaymentConfig} from '../lib/payments';

type Config = PaymentConfig & {geideaConfigured:boolean};
type Option = ['cash'|'instapay'|'paymob'|'geidea',string,string,string];
export default function PaymentSettings(){
  const [config,setConfig]=useState<Config|null>(null);
  const [saved,setSaved]=useState(false), [error,setError]=useState(''), [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    fetch('/api/payments',{cache:'no-store'}).then(async response=>{
      if(!response.ok) throw Error();
      const c=await response.json<Config>();
      if(active) setConfig(c);
    }).catch(()=>{if(active)setError('تعذّر تحميل طرق الدفع')});
    // Keep any unsaved switches when credentials are saved in another tab.
    function configured(){setConfig(old=>old && {...old,geideaConfigured:true});setError('');}
    window.addEventListener('geidea-configured',configured);
    return ()=>{active=false;window.removeEventListener('geidea-configured',configured)};
  },[]);
  async function update(file?:File){
    if(!config||busy)return;
    setBusy(true);setSaved(false);setError('');
    const form=new FormData();
    if(file)form.set('image',file);
    try{
      const {cash,instapay,paymob,geidea}=config;
      const response=await fetch('/api/payments',file?{method:'POST',body:form}:{
        method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({cash,instapay,paymob,geidea}),
      });
      const data=await response.json<{error?:string;config:PaymentConfig}>();
      if(!response.ok)return setError(data.error||'تعذّر الحفظ');
      setConfig(old=>old && (file?{...old,instapayImage:data.config.instapayImage}:{...old,...data.config}));
      setSaved(!file);
    }catch{setError('تعذّر الاتصال بالمتجر')}finally{setBusy(false)}
  }
  if(!config)return <p role="status">{error||'جاري التحميل…'}</p>;
  const options:Option[]=[
    ['cash','💵','الدفع عند الاستلام','تحصيل عند التسليم'],
    ['instapay','▣','إنستاباي',config.instapayImage?'صورة التحويل جاهزة':'أضف صورة الدفع'],
    ['paymob','💳','فيزا وكروت بنكية — Paymob',config.paymobConfigured?'الربط جاهز':'في انتظار بيانات Paymob'],
    ['geidea','G','جيديا — Geidea',config.geideaConfigured?'بطاقات بنكية · EGP':'أضف بيانات التشغيل من «ربط جيديا»'],
  ];
  return <section className="payment-settings card">
    <div className="toolbar"><h2>طرق الدفع في الموقع</h2>
      <button className="primary" disabled={busy} onClick={()=>update()}>حفظ طرق الدفع</button>
    </div>
    <div className="payment-toggle-list">
      {options.map(([key,icon,title,note])=><button key={key} type="button" role="switch"
        aria-checked={config[key]} aria-label={title} className={config[key]?'enabled':''}
        disabled={busy||(key==='geidea'&&!config.geideaConfigured&&!config.geidea)}
        onClick={()=>{setConfig({...config,[key]:!config[key]});setSaved(false);setError('')}}>
        <i aria-hidden="true">{icon}</i><span><b>{title}</b><small>{note}</small></span>
        <em>{config[key]?'✓ مفعّل':'غير مفعّل'}</em>
      </button>)}
    </div>
    {saved&&<div role="status" className="form-success">تم حفظ طرق الدفع.</div>}
    {error&&<div role="alert" className="form-error">{error}</div>}
    <div className="instapay-upload">
      <div><h3>صورة الدفع عبر Instapay</h3><p>ستظهر للعميل عند اختيار إنستاباي.</p></div>
      {config.instapayImage&&<Image unoptimized width={800} height={800} src={config.instapayImage} alt="Instapay QR"/>}
      <label>{config.instapayImage?'استبدال الصورة':'رفع صورة Instapay'}
        <input type="file" accept="image/*" onChange={e=>{const file=e.target.files?.[0];if(file)void update(file)}} disabled={busy}/>
      </label>
    </div>
  </section>;
}
