'use client';
import {useEffect,useState,useSyncExternalStore} from 'react';
import {usePathname} from 'next/navigation';
import {ANALYTICS_READY,readAnalyticsChoice,saveAnalyticsChoice,startAnalytics,trackPage,validMeasurementId,type AnalyticsChoice} from '../lib/analytics';

function watchStoreLanguage(update: () => void) {
  const observer = new MutationObserver(update);
  observer.observe(document.documentElement, {attributes: true, attributeFilter: ['lang']});
  return () => observer.disconnect();
}

export default function StoreAnalytics({measurementId}:{measurementId:string}) {
  const pathname=usePathname();
  const arabic = useSyncExternalStore(watchStoreLanguage, () => document.documentElement.lang === 'ar', () => false);
  const [choice,setChoice]=useState<AnalyticsChoice|null>(null);
  const [ready,setReady]=useState(false);
  const [settings,setSettings]=useState(false);
  useEffect(()=>{
    const timer=setTimeout(()=>{setChoice(readAnalyticsChoice());setReady(true);},0);
    return ()=>clearTimeout(timer);
  },[]);
  useEffect(()=>{
    if(choice!=='granted'||!startAnalytics(measurementId)) return;
    trackPage();
    window.dispatchEvent(new Event(ANALYTICS_READY));
  },[choice,measurementId,pathname]);
  if(!validMeasurementId(measurementId)||!ready) return null;
  function choose(value: AnalyticsChoice) {
    saveAnalyticsChoice(value);setChoice(value);setSettings(false);
    // Reload after revocation/re-grant so the Google library cannot retain an old consent state.
    if(window.neoAnalyticsId) location.reload();
  }
  if (choice !== null && !settings) {
    return <button type="button" className="analytics-settings" onClick={() => setSettings(true)}>
      {arabic ? 'إعدادات الخصوصية' : 'Privacy settings'}
    </button>;
  }
  return (
    <section className="analytics-consent" aria-label={arabic ? 'ملفات الارتباط' : 'Cookies'}>
      <p>{arabic ? 'نستخدم ملفات ارتباط اختيارية (كوكيز) لقياس زيارات المتجر.' : 'We use optional cookies to measure store visits.'}</p>
      <div className="analytics-consent-actions">
        <a href="/privacy">{arabic ? 'الخصوصية' : 'Privacy'}</a>
        <button type="button" onClick={() => choose('denied')}>{arabic ? 'رفض' : 'Decline'}</button>
        <button type="button" onClick={() => choose('granted')}>{arabic ? 'قبول' : 'Accept'}</button>
      </div>
    </section>
  );
}
