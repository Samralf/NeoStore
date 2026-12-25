'use client';

import {useRef, useState, type KeyboardEvent} from 'react';
import PaymentSettings from './payment-settings';
import GeideaSettings from './geidea-settings';
import PaymobSettings from './paymob-settings';
import SmsGatewayManager from './sms-gateway-manager';
import SmsReport from './sms-report';
import AccountSettings from './account-settings';
import EmailSettings from './email-settings';
import styles from './settings-tabs.module.css';

const topics = [
  {id:'payments', title:'طرق الدفع', icon:'▣', Component:PaymentSettings},
  {id:'geidea', title:'ربط جيديا', icon:'↗', Component:GeideaSettings},
  {id:'paymob', title:'ربط Paymob', icon:'↗', Component:PaymobSettings},
  {id:'messages', title:'بوابة الرسائل', icon:'✉', Component:SmsGatewayManager},
  {id:'email', title:'البريد الإلكتروني', icon:'@', Component:EmailSettings},
  {id:'message-reports', title:'تقارير الرسائل', icon:'▤', Component:SmsReport},
  {id:'account', title:'الحساب والأمان', icon:'◇', Component:AccountSettings},
];

export default function SettingsTabs({initialTab}:{initialTab?:string}){
  const first=Math.max(0,topics.findIndex(topic=>topic.id===initialTab));
  const [active,setActive]=useState(first);
  const [visited,setVisited]=useState(()=>new Set([first]));
  const buttons=useRef<(HTMLButtonElement|null)[]>([]);
  function select(index:number){setActive(index);setVisited(previous=>new Set([...previous,index]));}
  // RTL arrow navigation with a single tab stop, plus Home / End shortcuts.
  function navigate(e:KeyboardEvent<HTMLButtonElement>,index:number){
    const next=e.key==='ArrowLeft'?(index+1)%topics.length:e.key==='ArrowRight'?(index+topics.length-1)%topics.length:e.key==='Home'?0:e.key==='End'?topics.length-1:null;
    if(next===null)return;
    e.preventDefault();select(next);buttons.current[next]?.focus();
  }
  return <div className={styles.settings} dir="rtl">
    <header className={styles.intro}>
      <span className={styles.headingIcon} aria-hidden="true">⚙</span>
      <div><h2>إعدادات المتجر</h2></div>
    </header>
    <div className={styles.tablist} role="tablist" aria-label="أقسام الإعدادات">
      {topics.map((topic,index)=><button key={topic.id} type="button" role="tab" id={`settings-tab-${topic.id}`} aria-controls={`settings-panel-${topic.id}`} aria-selected={active===index} tabIndex={active===index?0:-1} ref={node=>{buttons.current[index]=node;}} onClick={()=>select(index)} onKeyDown={e=>navigate(e,index)}><span aria-hidden="true">{topic.icon}</span>{topic.title}</button>)}
    </div>
    {/* Mount on first visit, then retain drafts when switching between topics. */}
    {topics.map(({id,Component},index)=><section key={id} id={`settings-panel-${id}`} role="tabpanel" aria-labelledby={`settings-tab-${id}`} tabIndex={0} hidden={active!==index} className={styles.panel}>
      {visited.has(index)&&<Component/>}
    </section>)}
  </div>;
}
