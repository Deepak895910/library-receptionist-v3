import {NextRequest} from 'next/server';
import {actorContext,db,json,sameOrigin,uuid} from '@/lib/staff-auth';
import {normalizeIndianPhone} from '@/lib/whatsapp-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const columns='id,name,phone,interested_shift,interested_seat,notes,status,created_at,last_called_at,gender,expected_joining_date,follow_up_date,whatsapp_opt_in';
const date=(x:unknown)=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&!isNaN(Date.parse(x));
export async function GET(r:NextRequest){try{
 const ctx=await actorContext(r),a=ctx?.actor;if(!a||!a.library_id||a.role==='admin')return json({error:'Login required'},401);
 if(a.role!=='owner'&&ctx?.permissions.inquiries!==true)return json({error:'Inquiry permission required'},403);
 const s=db(),all:any[]=[];for(let from=0;;from+=500){const {data,error}=await s.from('inquiries').select(columns).eq('library_id',a.library_id).order('created_at',{ascending:false}).order('id').range(from,from+499);if(error)throw error;all.push(...(data||[]));if(!data||data.length<500)break;}
 return json({inquiries:all});
}catch{return json({error:'Inquiries unavailable'},503);}}
export async function POST(r:NextRequest){if(!sameOrigin(r))return json({error:'Forbidden'},403);try{
 const ctx=await actorContext(r),a=ctx?.actor;if(!a||!a.library_id||a.role==='admin')return json({error:'Login required'},401);
 const owner=a.role==='owner';if(!owner&&ctx?.permissions.inquiries!==true)return json({error:'Inquiry permission required'},403);
 const raw=await r.text();if(raw.length>8000)return json({error:'Request too large'},413);const b=JSON.parse(raw),s=db(),lib=a.library_id;
 if(b.action==='delete'){
  if(!owner&&ctx?.permissions.inquiry_delete!==true)return json({error:'Delete permission required'},403);
  if(!uuid(b.id))return json({error:'Invalid inquiry'},400);
  const {data,error}=await s.from('inquiries').delete().eq('library_id',lib).eq('id',b.id).select('id').maybeSingle();if(error)throw error;if(!data)return json({error:'Inquiry missing'},404);return json({success:true});
 }
 if(b.action==='call'){
  if(!uuid(b.id))return json({error:'Invalid inquiry'},400);const {data,error}=await s.from('inquiries').update({last_called_at:new Date().toISOString()}).eq('library_id',lib).eq('id',b.id).select(columns).maybeSingle();if(error)throw error;if(!data)return json({error:'Inquiry missing'},404);return json({inquiry:data});
 }
 if(!['create','edit'].includes(b.action))return json({error:'Invalid action'},400);
 const clean=normalizeIndianPhone(b.phone);const name=typeof b.name==='string'?b.name.trim():'';
 if(!clean||!name||name.length>150||!['Morning','Evening','Full Day','Random'].includes(b.interested_shift)||!['','male','female','other'].includes(b.gender??'')||!['pending','interested','closed','admitted'].includes(b.status)||b.expected_joining_date&&!date(b.expected_joining_date)||b.follow_up_date&&!date(b.follow_up_date)||typeof b.notes!=='string'||b.notes.length>1000||typeof b.interested_seat!=='string'||b.interested_seat.length>80)return json({error:'Check name, phone, dates and inquiry details'},400);
 const values={name,phone:clean.slice(2),interested_shift:b.interested_shift,interested_seat:b.interested_seat.trim()||null,notes:b.notes.trim(),gender:b.gender||null,expected_joining_date:b.expected_joining_date||null,follow_up_date:b.follow_up_date||null,whatsapp_opt_in:b.whatsapp_opt_in===true,status:b.status};
 if(b.action==='create'){
  if(b.status==='admitted')return json({error:'Admission required'},400);
  const {data,error}=await s.from('inquiries').insert({...values,library_id:lib}).select(columns).single();if(error)throw error;return json({inquiry:data});
 }
 if(!uuid(b.id))return json({error:'Invalid inquiry'},400);
 // A converted inquiry stays admitted. No staff or owner inquiry edit can create a student.
 const old=await s.from('inquiries').select('status,phone').eq('id',b.id).eq('library_id',lib).maybeSingle();if(old.error)throw old.error;if(!old.data)return json({error:'Inquiry missing'},404);
 if(old.data.status==='admitted'){values.status='admitted';if(normalizeIndianPhone(old.data.phone)!==clean)return json({error:'Cannot change the phone of an admitted inquiry'},400);}
 else if(b.status==='admitted')return json({error:'Admission required'},400);
 if(normalizeIndianPhone(old.data.phone)!==clean)values.whatsapp_opt_in=false;
 // Avoid overwriting an admission conversion that occurred while the form was open.
 const query=s.from('inquiries').update(values).eq('library_id',lib).eq('id',b.id);const {data,error}=await (old.data.status===null?query.is('status',null):query.eq('status',old.data.status)).select(columns).maybeSingle();if(error)throw error;if(!data)return json({error:'Inquiry changed; refresh and retry'},409);return json({inquiry:data});
}catch{return json({error:'Inquiry save failed; refresh before retrying'},503);}}
