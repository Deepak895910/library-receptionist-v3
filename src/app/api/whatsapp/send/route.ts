import {NextRequest} from 'next/server';
import {actorContext,db,json,sameOrigin} from '@/lib/staff-auth';
import {isMessagingLibrary,parsePayload,sendCrm,isActiveLibrary} from '@/lib/whatsapp-server';
import {waAllowed,waColumns,type ManualWaPurpose} from '@/lib/wa-settings';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=90;
export async function POST(r:NextRequest){
 if(!sameOrigin(r,'x-library-wa'))return json({error:'Forbidden'},403);
 if(Number(r.headers.get('content-length')||0)>4_000_000)return json({error:'Payload too large'},413);
 try{
  const raw=await r.text();if(raw.length>4_000_000)return json({error:'Payload too large'},413);
  const body=JSON.parse(raw);const ctx=await actorContext(r),a=ctx?.actor;
  if(!a||!a.library_id||a.role==='admin')return json({error:'Library login required'},401);
  const id=a.library_id,kind=(body.purpose??'custom') as ManualWaPurpose;
  if(body.libraryId&&body.libraryId!==id||!isMessagingLibrary(id)||!['feeReceipt','manualReminder','custom','inquiry'].includes(kind))return json({error:'Messaging access denied'},403);
  if(a.role==='staff'&&(kind!=='inquiry'||ctx?.permissions.inquiries!==true))return json({error:'Inquiry permission required; other messaging is owner only'},403);
  const payload=parsePayload(body);if(!payload||kind==='inquiry'&&payload.fileBase64)return json({error:'Invalid phone, message or PDF'},400);
  const variants=[payload.phone.slice(2),payload.phone,'+'+payload.phone],s=db();
  const recipient=kind==='inquiry'?s.from('inquiries').select('id').eq('library_id',id).in('phone',variants).eq('whatsapp_opt_in',true).limit(1):s.from('students').select('id').eq('library_id',id).in('phone',variants).limit(1);
  const [library,found]=await Promise.all([s.from('libraries').select('plan_status,expiry_date,'+waColumns).eq('id',id).maybeSingle(),recipient]);
  if(library.error||found.error)return json({error:'Messaging access check unavailable'},503);
  if(!library.data||!isActiveLibrary(library.data as any)||!waAllowed(library.data,kind))return json({error:'This WhatsApp message type is switched OFF'},403);
  if(!found.data?.length)return json({error:kind==='inquiry'?'Inquiry recipient or WhatsApp consent missing':'Student not found in this library'},403);
  const requestId=typeof body.requestId==='string'&&/^[\w.:-]{1,128}$/.test(body.requestId)?body.requestId:undefined;
  const result=await sendCrm(payload,requestId);
  return result.ok?json({success:true,deliveryStatus:'submitted',messageId:result.messageId}):json({success:false,error:result.error},result.status);
 }catch{return json({error:'Messaging request failed; check before retrying'},502);}
}
