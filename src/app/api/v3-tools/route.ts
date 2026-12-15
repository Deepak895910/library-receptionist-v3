import {NextRequest,after} from 'next/server';
import {actorContext,db,json,sameOrigin,uuid,COOKIE,hash} from '@/lib/staff-auth';
import {flushV3Push,validPushEndpoint,pushPublicKey} from '@/lib/v3-push';
import {sendHoldNotice} from '@/lib/hold-whatsapp';
import {isMessagingLibrary} from '@/lib/whatsapp-server';
export const runtime='nodejs'; export const dynamic='force-dynamic';
const date=(x:unknown)=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x);
export async function GET(r:NextRequest){try{
 const ctx=await actorContext(r),a=ctx?.actor;if(!a||!a.library_id||a.role==='admin')return json({error:'Login required'},401);
 const s=db(),lib=a.library_id,owner=a.role==='owner',view=r.nextUrl.searchParams.get('view');
 if(view==='push')return json({publicKey:pushPublicKey()});
 if(view==='notifications'){
  let q=s.from('app_notifications_v3').select('id,source,event,created_at,read_at').eq('library_id',lib).order('created_at',{ascending:false}).limit(60);
  q=owner?q.is('staff_id',null):q.eq('staff_id',a.staff_id);
  const {data,error}=await q;if(error)throw error;return json({notifications:data||[]});
 }
 if(view==='collectors'){
  if(!owner)return json({error:'Owner only'},403);
  const {data,error}=await s.from('library_staff_v3').select('id,name,active').eq('library_id',lib).order('name');if(error)throw error;return json({members:data||[]});
 }
 if(view==='holds'){
  if(!owner&&ctx?.permissions.students!==true)return json({error:'Student permission required'},403);
  let requests=s.from('hold_requests_v3').select('*').eq('library_id',lib).order('created_at',{ascending:false}).limit(500);if(!owner)requests=requests.eq('staff_id',a.staff_id);
  const [h,q]=await Promise.all([s.from('student_holds_v3').select('*').eq('library_id',lib).order('held_on',{ascending:false}).limit(500),requests]);if(h.error||q.error)throw h.error||q.error;return json({holds:h.data||[],requests:q.data||[]});
 }
 if(view==='whatsapp'&&owner){const {data,error}=await s.from('libraries').select('whatsapp_crm_enabled').eq('id',lib).single();if(error)throw error;return json({enabled:data.whatsapp_crm_enabled===true,configured:isMessagingLibrary(lib)&&!!process.env.WA_SECRET});}
 return json({error:'Unknown view'},400);
}catch{return json({error:'Settings unavailable; check V3 migration'},503);}}
export async function POST(r:NextRequest){if(!sameOrigin(r))return json({error:'Forbidden'},403);try{
 const ctx=await actorContext(r),a=ctx?.actor;if(!a||!a.library_id||a.role==='admin')return json({error:'Login required'},401);const lib=a.library_id,owner=a.role==='owner',s=db(),b=await r.json();
 if(b.action==='subscribePush'||b.action==='unsubscribePush'){
  if(!validPushEndpoint(b.endpoint))return json({error:'Unsupported push endpoint'},400);const token=r.cookies.get(COOKIE)?.value;if(!token)return json({error:'Login required'},401);const session=hash(token);
  if(b.action==='unsubscribePush'){const {error}=await s.from('v3_push_subscriptions').delete().eq('endpoint',b.endpoint).eq('session_hash',session);if(error)throw error;return json({success:true});}
  if(!pushPublicKey())return json({error:'Push keys not configured'},503);
  const {error}=await s.from('v3_push_subscriptions').upsert({endpoint:b.endpoint,session_hash:session,library_id:lib,staff_id:owner?null:a.staff_id},{onConflict:'endpoint'});if(error)throw error;return json({success:true});
 }
 if(b.action==='read'){
  if(!Array.isArray(b.ids)||b.ids.length>60||!b.ids.every(uuid))return json({error:'Invalid IDs'},400);
  if(!b.ids.length)return json({success:true});let q=s.from('app_notifications_v3').update({read_at:new Date().toISOString()}).eq('library_id',lib).in('id',b.ids);q=owner?q.is('staff_id',null):q.eq('staff_id',a.staff_id);const {error}=await q;if(error)throw error;return json({success:true});
 }
 if(b.action==='whatsapp'){
  if(!owner||typeof b.enabled!=='boolean')return json({error:'Owner only'},403);
  if(b.enabled&&(!isMessagingLibrary(lib)||!process.env.WA_SECRET||process.env.WA_SECRET.length<24))return json({error:'Configure CRM environment first'},400);
  const {error}=await s.from('libraries').update({whatsapp_crm_enabled:b.enabled}).eq('id',lib);if(error)throw error;return json({success:true,enabled:b.enabled});
 }
 if(b.action==='hold'||b.action==='resume'){
  if(!owner&&ctx?.permissions.students!==true)return json({error:'Student permission required'},403);
  if(!uuid(b.student)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>500||b.expectedReturn&&!date(b.expectedReturn)||b.seat&&(typeof b.seat!=='string'||b.seat.length>50))return json({error:'Invalid hold details'},400);
  const {data,error}=await s.rpc('v7_request_hold',{p_lib:lib,p_student:b.student,p_staff:owner?null:a.staff_id,p_kind:b.action,p_reason:b.reason.trim(),p_return:b.expectedReturn||null,p_pause:b.pause===true,p_seat:b.seat||null,p_actor:a.name,p_whatsapp_opt_in:b.whatsappOptIn===true});if(error)return json({error:error.message},400);if(owner&&uuid(data))after(async()=>{try{await sendHoldNotice(s,lib,data);}catch{}});after(()=>flushV3Push(lib));return json({success:true,id:data,pending:!owner});
 }
 if(b.action==='decideHold'){
  if(!owner||!uuid(b.id)||typeof b.approve!=='boolean')return json({error:'Owner only'},403);
  const {error}=await s.rpc('v3_decide_hold',{p_lib:lib,p_id:b.id,p_approve:b.approve,p_note:String(b.note||'').slice(0,500),p_actor:a.name});if(error)return json({error:error.message},400);if(b.approve)after(async()=>{try{await sendHoldNotice(s,lib,b.id);}catch{}});after(()=>flushV3Push(lib));return json({success:true});
 }
 return json({error:'Unknown action'},400);
}catch{return json({error:'Request failed; check connection and migration'},503);}}
