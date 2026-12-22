import{env}from'cloudflare:workers';import{isAuthenticated}from'../../../lib/auth';import{paymentConfig,savePaymentConfig}from'../../../lib/payments';import{isSafeImage}from'../../../lib/security';
import {credentials} from '../../../lib/geidea';
export async function GET(r:Request){
 if(!await isAuthenticated(r))return Response.json({error:'Unauthorized'},{status:401});
 return Response.json({...await paymentConfig(),geideaConfigured:!!await credentials('live')},{headers:{'cache-control':'no-store'}});
}
export async function PATCH(r:Request) {
 if (!await isAuthenticated(r)) return Response.json({error:'Unauthorized'},{status:401});
 const body = await r.json<{cash?:boolean;instapay?:boolean;paymob?:boolean;geidea?:boolean}>();
 const current = await paymentConfig();
 const geidea = body.geidea===undefined ? current.geidea : body.geidea===true;
 const config = {...current,cash:!!body.cash,instapay:!!body.instapay,paymob:!!body.paymob,geidea,paymobConfigured:false};
 if (geidea && !await credentials('live')) return Response.json({error:'أضف بيانات التشغيل في تبويب ربط جيديا أولًا'},{status:400});
 // Paymob sandbox is available only to the designated tester.
 if (!config.cash && !(config.instapay && config.instapayImage) && !geidea) {
  return Response.json({error:'فعّل طريقة دفع واحدة جاهزة على الأقل.'},{status:400});
 }
 await savePaymentConfig(config);
 return Response.json({ok:true,config});
}
export async function POST(r:Request){if(!await isAuthenticated(r))return Response.json({error:'Unauthorized'},{status:401});const form=await r.formData(),file=form.get('image');if(!(file instanceof File)||!isSafeImage(file))return Response.json({error:'اختر صورة JPG أو PNG أو WebP لا تتجاوز 5MB'},{status:400});const current=await paymentConfig();if(current.instapayImage){const old=new URL(current.instapayImage,'https://local').searchParams.get('key');if(old)await env.FILES.delete(old)}const ext=file.name.split('.').pop()?.replace(/[^a-z0-9]/gi,'')||'jpg',key=`payments/instapay-${crypto.randomUUID()}.${ext}`;await env.FILES.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:file.type}});const config={...current,instapayImage:`/api/store/image?key=${encodeURIComponent(key)}`};await savePaymentConfig(config);return Response.json({ok:true,config})}
