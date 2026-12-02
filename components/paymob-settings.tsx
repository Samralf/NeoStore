'use client';
import {useEffect,useState} from 'react';
type SecretField='apiKey'|'secretKey'|'hmacSecret';
type Status={mode:'test'|'live';publicKey:string;integrationIds:number[];hasApiKey:boolean;hasSecretKey:boolean;hasHmac:boolean;testVerified:boolean;savedAt:string|null;expectedMid:number;currency:string;lastTest?:{created_at:string;state:string;integration_ids:string;http_status:number|null;reason:string|null}|null;webhookUrl:string;redirectUrl:string};
export default function PaymobSettings(){
 const [testMethods,setTestMethods]=useState('cart');
 const [status,setStatus]=useState<Status|null>(null),[publicKey,setPublic]=useState(''),[ids,setIds]=useState(''),[apiKey,setApi]=useState(''),[secretKey,setSecret]=useState(''),[hmacSecret,setHmac]=useState(''),[password,setPassword]=useState(''),[testPassword,setTestPassword]=useState(''),[phone,setPhone]=useState(''),[email,setEmail]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[testMessage,setTestMessage]=useState(''),[accountMessage,setAccountMessage]=useState('');
 const [revealPassword,setRevealPassword]=useState(''),[revealed,setRevealed]=useState<{field:SecretField;value:string}|null>(null),[revealMessage,setRevealMessage]=useState(''),[revealing,setRevealing]=useState(false);
 async function load(){const r=await fetch('/api/paymob/config');const d=await r.json<Status&{error?:string}>();if(!r.ok)throw new Error(d.error||'تعذر تحميل الإعدادات');setStatus(d);setPublic(d.publicKey);setIds(d.integrationIds.join(', '));}
 useEffect(()=>{load().catch(e=>setMessage(e.message));},[]);
 useEffect(()=>{if(!revealed)return;const timer=setTimeout(()=>setRevealed(null),30000);const hide=()=>{if(document.hidden)setRevealed(null);};document.addEventListener('visibilitychange',hide);return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',hide);};},[revealed]);
 async function reveal(field:SecretField){
  if(revealing||!revealPassword)return;
  setRevealed(null);setRevealing(true);setRevealMessage('جاري التحقق…');
  try{
   const r=await fetch('/api/paymob/config',{method:'POST',headers:{'content-type':'application/json'},cache:'no-store',body:JSON.stringify({action:'reveal',field,password:revealPassword})});
   const d=await r.json<{field?:SecretField;value?:string;error?:string}>();
   if(!r.ok||d.field!==field||!d.value)throw new Error(d.error||'تعذر إظهار القيمة.');
   setRevealed({field,value:d.value});setRevealMessage('القيمة ظاهرة لمدة 30 ثانية فقط.');
  }catch(e){setRevealMessage(e instanceof Error?e.message:'تعذر إظهار القيمة.');}
  finally{setRevealPassword('');setRevealing(false);}
 }
 async function submit(action:'save'|'test'|'account'){
  if(busy)return;
  const notify=action==='save'?setMessage:action==='account'?setAccountMessage:setTestMessage;
  if(action==='test'&&(!status?.hasSecretKey||!status?.hasHmac)){notify('احفظ Secret Key وHMAC في الإعدادات أولًا.');return;}
  setBusy(true);notify(action==='test'?'جاري الاتصال بـ Paymob وتجهيز صفحة الدفع…':action==='account'?'جاري فحص رقم حساب Paymob…':'جاري حفظ الإعدادات…');
  try{
   let payload;
   if(action==='save') payload={action,password,mode:'test',publicKey,apiKey,secretKey,hmacSecret,integrationIds:ids.split(/[,\s]+/).filter(Boolean).map(Number)};
   else if(action==='test') payload={action,password:testPassword,methods:testMethods==='cart'?'cart':Number(testMethods),phone:phone.trim(),email:email.trim()};
   else payload={action,password:testPassword};
   const r=await fetch('/api/paymob/config',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(35000),body:JSON.stringify(payload)});
   const d=await r.json<{error?:string;url?:string;mid?:number;expectedMid?:number;match?:boolean;diagnostics?:{integrationIds:number[];httpStatus:number|null;reason:string}[]}>();
   if(!r.ok)throw new Error([d.error||'تعذر تنفيذ الطلب. حاول مرة أخرى.',...(d.diagnostics||[]).map(item=>`ID ${item.integrationIds.join(', ')}: ${item.httpStatus||'اتصال'} — ${item.reason}`)].join('\n'));
   if(action==='account'){notify(d.match?`API Key يخص MID ${d.mid} — مطابق للحساب المطلوب.`:`API Key يخص MID ${d.mid} وليس ${d.expectedMid}. انسخ مفاتيح Test من حساب MID ${d.expectedMid} واحفظها.`);return;}
   if(action==='test'){
    if(!d.url?.startsWith('/payment/return?attempt='))throw new Error('لم يتم تجهيز رابط الاختبار. حاول مرة أخرى.');
    setTestPassword('');notify('جاري فتح صفحة الدفع التجريبي…');window.location.assign(d.url);return;
   }
   setPassword('');setApi('');setSecret('');setHmac('');setRevealed(null);setTestMethods('cart');setAccountMessage('');setTestMessage('');await load();notify('تم حفظ مفاتيح الاختبار مشفّرة. افتح الاختبار من النموذج أدناه.');
  }catch(e){notify(e instanceof Error&&e.name==='TimeoutError'?'الاتصال استغرق وقتًا طويلًا. حدّث الصفحة وتحقق من الاتصال قبل المحاولة مرة أخرى.':e instanceof Error?e.message:'تعذر الاتصال');}finally{setBusy(false);}
 }
 return <section className="card payment-settings" dir="rtl">
  <h2>ربط Paymob — وضع الاختبار</h2>
  <p>العميل ينتقل إلى صفحة Paymob للدفع. هذه المرحلة لا تخصم أموالًا حقيقية ولا تفعّل الدفع للعملاء.</p>
  <p>التكامل يستخدم Paymob لاستقبال المدفوعات فقط. لا توجد في الموقع عمليات سحب أو تحويل أو استرداد عبر Paymob. صلاحيات حساب Paymob نفسه تُدار من لوحة Paymob.</p>
  <p>من Paymob: Settings ← API Keys. استخدم مفاتيح Test. اترك الحقول السرية فارغة للاحتفاظ بالقيم المحفوظة.</p>
  {status&&<div style={{display:'grid',gap:12,maxWidth:760,margin:'20px 0'}}>
   <h3>القيم المحفوظة حاليًا</h3>
   <p>الوضع: <b>{status.mode.toUpperCase()}</b> · العملة: <b>{status.currency}</b> · MID المطلوب: <b dir="ltr">{status.expectedMid}</b></p>
   <p>آخر حفظ: {status.savedAt?new Date(status.savedAt).toLocaleString('ar-EG'):'لا توجد إعدادات محفوظة'}</p>
   <label>Public Key المحفوظ<input dir="ltr" readOnly value={status.publicKey}/></label>
   <label>Integration IDs المحفوظة<input dir="ltr" readOnly value={status.integrationIds.join(', ')}/></label>
   <p>حسب رسالة دعم Paymob: Card ID <b dir="ltr">4870529</b> · Wallet ID <b dir="ltr">6049320</b>. تأكد أن القيم المحفوظة تطابق الأرقام دي وأن Secret Key من نفس حساب MID.</p>
   <label>Webhook URL<input dir="ltr" readOnly value={status.webhookUrl}/></label>
   <label>Redirect URL<input dir="ltr" readOnly value={status.redirectUrl}/></label>
   <p>API Key: {status.hasApiKey?'محفوظ':'غير محفوظ'} · Secret Key: {status.hasSecretKey?'محفوظ':'غير محفوظ'} · HMAC: {status.hasHmac?'محفوظ':'غير محفوظ'}</p>
   <label>كلمة مرور النظام لإظهار قيمة سرية محفوظة<input type="password" autoComplete="current-password" value={revealPassword} onChange={e=>setRevealPassword(e.target.value)}/></label>
   <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
    {([['apiKey','API Key',status.hasApiKey],['secretKey','Secret Key',status.hasSecretKey],['hmacSecret','HMAC',status.hasHmac]] as const).map(([field,label,available])=><button key={field} type="button" className="secondary" disabled={!available||!revealPassword||revealing} onClick={()=>void reveal(field)}>إظهار {label}</button>)}
    {revealed&&<button type="button" className="secondary" onClick={()=>setRevealed(null)}>إخفاء القيمة</button>}
   </div>
   {revealed&&<label>{revealed.field==='hmacSecret'?'HMAC':revealed.field==='apiKey'?'API Key':'Secret Key'} — القيمة المحفوظة<input dir="ltr" readOnly value={revealed.value} onFocus={e=>e.currentTarget.select()}/></label>}
   <small role="status" aria-live="polite">{revealMessage}</small>
  </div>}
  <form onSubmit={e=>{e.preventDefault();void submit('save');}} style={{display:'grid',gap:16,maxWidth:760}}>
   <label>Public Key<input dir="ltr" value={publicKey} onChange={e=>setPublic(e.target.value)} autoComplete="off" required/></label>
   <label>API Key {status?.hasApiKey?'— محفوظ':''}<input type="password" value={apiKey} onChange={e=>setApi(e.target.value)} autoComplete="new-password" placeholder="اختياري للربط الحالي"/></label>
   <label>Secret Key {status?.hasSecretKey?'— محفوظ':''}<input type="password" value={secretKey} onChange={e=>setSecret(e.target.value)} autoComplete="new-password" required={!status?.hasSecretKey}/></label>
   <label>HMAC (HM) {status?.hasHmac?'— محفوظ':''}<input type="password" value={hmacSecret} onChange={e=>setHmac(e.target.value)} autoComplete="new-password" required={!status?.hasHmac}/></label>
   <label>Integration IDs — افصل الأرقام بفاصلة<input dir="ltr" value={ids} onChange={e=>setIds(e.target.value)} required/></label>
   <label>كلمة مرور دخول النظام لتأكيد التغيير<input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password" required/></label>
   <button className="primary" disabled={busy||!status}>{busy?'جاري التنفيذ…':'حفظ إعدادات الاختبار'}</button>
  </form>
  <p role="status" aria-live="polite">{message}</p>
  {status&&<div style={{marginTop:24,display:'grid',gap:12}}>
   <div className={status.lastTest?.state==='error'?'form-error':'form-success'} role="status" style={{whiteSpace:'pre-line',overflowWrap:'anywhere'}}>{status.lastTest?`آخر اختبار بعد حفظ المفاتيح: ${status.lastTest.state} — ${status.lastTest.created_at}\nIntegration IDs: ${status.lastTest.integration_ids}${status.lastTest.http_status?`\nرد Paymob: ${status.lastTest.http_status} ${status.lastTest.reason||''}`:''}`:'لم يُجرَ اختبار بعد آخر حفظ للمفاتيح.'}</div>
   <h3>اختبار دفع 100 جنيه — دون خصم حقيقي</h3>
   <p>لا ينشئ طلب عميل ولا يحجز مخزونًا. أدخل بيانات الاختبار هنا. استخدم بيانات بطاقة الاختبار التي يوفرها Paymob فقط.</p>
   <form onSubmit={e=>{e.preventDefault();void submit('test');}} aria-busy={busy} style={{display:'grid',gap:16,maxWidth:760}}>
    <label>طرق الدفع للاختبار<select value={testMethods} onChange={e=>setTestMethods(e.target.value)}>
     <option value="cart">نفس طرق الدفع المرسلة من السلة</option>
     {status.integrationIds.map(id=><option key={id} value={id}>اختبار منفصل — {id}</option>)}
    </select></label>
    <label>موبايل الاختبار<input dir="ltr" type="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)} required placeholder="01012345678"/></label>
    <label>إيميل الاختبار<input dir="ltr" type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} required/></label>
    <label>كلمة مرور نظام Neo Coffee لفتح الاختبار<input type="password" autoComplete="current-password" value={testPassword} onChange={e=>setTestPassword(e.target.value)} required aria-describedby="paymob-test-password-help"/></label>
    <small id="paymob-test-password-help">اكتب كلمة مرور دخول النظام، وليست كلمة مرور Paymob. حفظ الإعدادات لا يحفظ كلمة المرور.</small>
    <button type="submit" className="primary" disabled={busy}>{busy?'جاري التنفيذ…':'فتح اختبار Paymob بالإعدادات المحفوظة'}</button>
    <button type="button" className="secondary" disabled={busy||!status.hasApiKey} onClick={()=>void submit('account')}>فحص رقم الحساب المرتبط بـ API Key</button>
    <small>الفحص يؤكد حساب API Key فقط. نجاح إنشاء الدفع هو الاختبار النهائي لتطابق Secret Key مع Integration IDs.</small>
    <p role="status" aria-live="polite" style={{whiteSpace:'pre-line',overflowWrap:'anywhere'}}>{accountMessage}</p>
    <p role="status" aria-live="polite" style={{whiteSpace:'pre-line',overflowWrap:'anywhere'}}>{testMessage}</p>
   </form>
   <p>{status.testVerified?'أكّد Paymob دفعة تجريبية بطرق الدفع المرسلة من السلة.':'لم يؤكّد Paymob دفعة تجريبية بإعدادات السلة الحالية.'}</p>
  </div>}
 </section>;
}
