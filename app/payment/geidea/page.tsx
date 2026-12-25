'use client';
import {useEffect,useState} from 'react';

type Result={state:'pending'|'paid'|'failed'|'expired'|'review';test:boolean;orderNumber:string|null};

function clearPaidCart(ref:string){
  try{
    const snapshot=JSON.parse(sessionStorage.getItem('neo-geidea-'+ref)||'null');
    const draft=JSON.parse(sessionStorage.getItem('neo-checkout-draft')||'null');
    const cart=JSON.parse(localStorage.getItem('neo-store-cart')||'{}');
    if(snapshot?.key && snapshot.key===draft?.checkoutKey){
      if(JSON.stringify(snapshot.cart)===JSON.stringify(cart)) localStorage.removeItem('neo-store-cart');
      sessionStorage.removeItem('neo-checkout-draft');
    }
    sessionStorage.removeItem('neo-geidea-'+ref);
  }catch{}
}

export default function GeideaReturn(){
  const [result,setResult]=useState<Result|null>(null), [error,setError]=useState(false);
  const [arabic,setArabic]=useState(true), [retry,setRetry]=useState(0);
  useEffect(()=>{
    const ref=new URLSearchParams(location.search).get('ref')||'';
    let useArabic=true;
    try{
      const saved=JSON.parse(sessionStorage.getItem('neo-geidea-'+ref)||'null');
      useArabic=(saved?.lang||localStorage.getItem('neo-store-language'))!=='en';
    }catch{}
    let stopped=false, timer:number|undefined, checks=0;
    async function check(){
      try{
        const response=await fetch('/api/geidea/status?ref='+encodeURIComponent(ref),{cache:'no-store'});
        if(!response.ok)throw Error();
        const data=await response.json<Result>();
        if(stopped)return;
        if(data.state==='paid'&&!data.test)clearPaidCart(ref);
        setArabic(useArabic);setResult(data);setError(false);
        if(data.state==='pending'&& ++checks<12)timer=window.setTimeout(check,3000);
      }catch{if(!stopped){setArabic(useArabic);setError(true)}}
    }
    void check();
    return ()=>{stopped=true;clearTimeout(timer)};
  },[retry]);
  const tr=(ar:string,en:string)=>arabic?ar:en;
  const labels={
    pending:tr('في انتظار تأكيد جيديا. لا تكرر الدفع.','Waiting for Geidea. Please do not pay again.'),
    paid:tr('تم تأكيد الدفع','Payment confirmed'),
    failed:tr('لم تكتمل عملية الدفع','Payment unsuccessful'),
    expired:tr('انتهت المهلة دون تأكيد. لو تم الخصم تواصل معنا.','No confirmation received. Contact us if charged.'),
    review:tr('الدفع قيد المراجعة. لا تكرر الدفع.','Payment under review. Please do not pay again.'),
  };
  return <main dir={arabic?'rtl':'ltr'} lang={arabic?'ar':'en'} style={{maxWidth:540,margin:'10vh auto',padding:16}}>
    <section className="payment-settings card" style={{display:'grid',gap:20,textAlign:'center'}}>
      <b>NEO COFFEE · Geidea</b>
      {result?.test && <span>{tr('اختبار الإدارة','Admin test')}</span>}
      <h2 aria-live="polite">{error?tr('تعذّر التحقق من الدفع','Could not verify payment'):result?labels[result.state]:tr('جاري التحقق…','Checking…')}</h2>
      {result?.orderNumber && <strong dir="ltr">{result.orderNumber}</strong>}
      {(error||result?.state==='pending'||result?.state==='review')&&<button className="primary" onClick={()=>setRetry(n=>n+1)}>{tr('تحديث الحالة','Check again')}</button>}
      <a className="secondary" href={result?.test?'/store?view=الإعدادات&tab=geidea':'/'}>{result?.test?tr('العودة لإعدادات جيديا','Back to Geidea settings'):tr('العودة للمتجر','Back to store')}</a>
    </section>
  </main>;
}
