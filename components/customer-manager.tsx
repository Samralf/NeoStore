"use client";
import {useEffect,useState} from "react";

type Customer = {
  id:number; customer_code:string; name:string; phone:string; email:string|null; governorate:string|null;
  address:string|null; has_account:number; phone_verified_at:string|null; order_count:number; total_spent:number; last_order:string|null;
};
type HistoryOrder = {
  id:number; order_number:string; created_at:string; status:string; subtotal:number; discount:number; charged_shipping:number; total:number;
  items:{product_id:number;product_name:string;quantity:number;unit_price:number}[];
};
const statusNames:Record<string,string> = {awaiting_payment:"في انتظار الدفع",new:"طلب جديد",preparing:"جاري التجهيز",shipped:"تم الشحن",awaiting_delivery:"في انتظار التسليم",delivered:"تم التسليم",cancelled:"ملغي"};
const money = (n:number) => Number(n).toLocaleString("ar-EG",{maximumFractionDigits:2})+" ج.م";
const dateTime = (date:string) => new Date(date).toLocaleString("ar-EG",{timeZone:"Africa/Cairo",dateStyle:"medium",timeStyle:"short"});

export default function CustomerManager({initialId}: {initialId?:number}) {
  const [rows,setRows]=useState<Customer[]>([]), [loading,setLoading]=useState(true), [error,setError]=useState("");
  const [query,setQuery]=useState(""), [selected,setSelected]=useState<Customer|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    async function load() {
      try {
        const response=await fetch("/api/customers",{signal:controller.signal,cache:"no-store"});
        if(!response.ok) throw Error("تعذر تحميل العملاء");
        const customers=await response.json<Customer[]>();
        if(controller.signal.aborted)return;
        setRows(customers);
        if(initialId) setSelected(customers.find(c=>c.id===initialId) || null);
      } catch { if(!controller.signal.aborted)setError("تعذر تحميل العملاء"); }
      finally { if(!controller.signal.aborted)setLoading(false); }
    }
    void load();
    return ()=>controller.abort();
  },[initialId]);
  const term=query.trim().toLowerCase();
  const shown=rows.filter(c=>[c.customer_code,c.name,c.phone,c.email].some(v=>v?.toLowerCase().includes(term)));
  return <section className="page card">
    <div className="toolbar"><h2>العملاء</h2><label className="table-search">
      <input aria-label="بحث العملاء" placeholder="الكود، الاسم، الموبايل أو الإيميل" value={query} onChange={e=>setQuery(e.target.value)} />
    </label></div>
    <div className="customer-summary">
      <div><small>إجمالي العملاء</small><b>{rows.length}</b></div>
      <div><small>حسابات مسجلة</small><b>{rows.filter(c=>c.has_account).length}</b></div>
      <div><small>إجمالي الطلبات</small><b>{rows.reduce((n,c)=>n+c.order_count,0)}</b></div>
    </div>
    <div className="ctable">
      <div className="crow th"><span>العميل</span><span>الهاتف</span><span>النوع</span><span>الطلبات</span><span>إجمالي المشتريات</span><span>آخر طلب</span></div>
      {loading ? <div className="loading-row">جاري تحميل العملاء…</div> : error ? <p role="alert">{error}</p> : !shown.length ? <div className="loading-row">لا يوجد عملاء مطابقون.</div> : shown.map(c=>
        <button className="crow" key={c.customer_code} onClick={()=>setSelected(c)}>
          <span className="customer-name"><i>{c.name[0]}</i><span><b>{c.name}</b><small className="crm-code" dir="ltr">{c.customer_code}</small></span></span>
          <span dir="ltr">{c.phone}</span>
          <span><em className={c.has_account?"account-badge":"guest-badge"}>{c.has_account?"حساب عميل":"ضيف"}</em></span>
          <b>{c.order_count}</b><b>{money(c.total_spent)}</b><span>{c.last_order ? dateTime(c.last_order) : "—"}</span>
        </button>)}
    </div>
    {selected && <CustomerProfile key={selected.customer_code} customer={selected} close={()=>setSelected(null)}/>}
  </section>;
}

function CustomerProfile({customer:c,close}:{customer:Customer;close:()=>void}) {
  const [history,setHistory]=useState(false);
  return <aside className="drawer">
    <button className="close" aria-label="إغلاق" onClick={close}>×</button>
    <h2>{c.name}</h2><b className="crm-code" dir="ltr">{c.customer_code}</b>
    <div className="filters" role="group" aria-label="ملف العميل">
      <button aria-pressed={!history} className={!history?"active":""} onClick={()=>setHistory(false)}>بيانات العميل</button>
      <button aria-pressed={history} className={history?"active":""} onClick={()=>setHistory(true)} lang="en">History</button>
    </div>
    {history ? <CustomerHistory code={c.customer_code}/> : <>
      <div className="metrics">
        <div><small>نوع العميل</small><b>{c.has_account?"حساب مسجل":"ضيف"}</b></div>
        <div><small>عدد الطلبات</small><b>{c.order_count}</b></div>
        <div><small>إجمالي المشتريات</small><b>{money(c.total_spent)}</b></div>
      </div>
      <div className="customer-info">
        <label>الموبايل<strong dir="ltr">{c.phone||"—"}</strong></label>
        <label>الإيميل<strong dir="ltr">{c.email||"—"}</strong></label>
        <label>المحافظة<strong>{c.governorate||"—"}</strong></label>
        <label>العنوان<strong>{c.address||"—"}</strong></label>
      </div>
      {c.phone_verified_at&&<div className="verified-phone">رقم الهاتف مؤكد</div>}
    </>}
  </aside>;
}

function CustomerHistory({code}:{code:string}) {
  const [orders,setOrders]=useState<HistoryOrder[]|null>(null), [error,setError]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/customers?code="+encodeURIComponent(code),{signal:controller.signal,cache:"no-store"})
      .then(async response=>{
        if(!response.ok) throw Error("history");
        const data=await response.json<{orders:HistoryOrder[]}>();
        if(!controller.signal.aborted)setOrders(data.orders);
      }).catch(()=>{if(!controller.signal.aborted)setError(true);});
    return ()=>controller.abort();
  },[code]);
  if(error)return <p role="alert">تعذر تحميل سجل الطلبات.</p>;
  if(!orders)return <p role="status">جاري تحميل الطلبات…</p>;
  if(!orders.length)return <p>لا توجد طلبات لهذا العميل.</p>;
  return <section aria-label="سجل الطلبات" className="customer-order-history">
    {orders.map(order=><article key={order.id} className="crm-order">
      <header><b dir="ltr">{order.order_number}</b><time dateTime={order.created_at}>{dateTime(order.created_at)}</time></header>
      <small>{statusNames[order.status]||order.status}</small>
      <div className="order-items">{order.items.map((item,i)=><div key={i}>
        <span><b>{item.product_name}</b><small>{item.quantity} × {money(item.unit_price)}</small></span>
        <strong>{money(item.quantity*item.unit_price)}</strong>
      </div>)}</div>
      <div className="detail-totals">
        <div><span>المنتجات</span><b>{money(order.subtotal)}</b></div>
        {order.discount>0&&<div><span>الخصم</span><b>− {money(order.discount)}</b></div>}
        <div><span>الشحن</span><b>{order.charged_shipping?money(order.charged_shipping):"مجاني"}</b></div>
        <div><strong>الإجمالي</strong><strong>{money(order.total)}</strong></div>
      </div>
    </article>)}
  </section>;
}
