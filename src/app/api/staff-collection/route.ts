import {NextRequest} from 'next/server';
import {actor,db,json,today} from '@/lib/staff-auth';
import {collectionSummary} from '@/lib/staff-collection';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(r:NextRequest){try{
 const a=await actor(r);if(!a)return json({error:'Login required'},401);
 if(a.role!=='staff'||!a.library_id||!a.staff_id)return json({error:'Staff only'},403);
 const s=db(),lib=a.library_id,staff=a.staff_id;
 const member=await s.from('library_staff_v3').select('id').eq('id',staff).eq('library_id',lib).eq('active',true).maybeSingle();
 if(member.error)throw member.error;if(!member.data)return json({error:'Staff unavailable'},403);
 // Keep row scope on the server: neither query parameters nor client storage determine identity.
 async function read(table:string,fields:string){const out:any[]=[];for(let start=0;;start+=500){const {data,error}=await s.from(table).select(fields).eq('library_id',lib).eq('staff_id',staff).order('id').range(start,start+499);if(error)throw error;out.push(...(data||[]));if(!data||data.length<500)return out;}}
 const [payments,admissions,handovers]=await Promise.all([
 read('staff_payment_requests_v3','id,cash,online,status,payment_date'),
 read('staff_admission_requests_v3','id,initial_cash,initial_online,status,initial_payment_date'),
 read('cash_handovers_v3','id,amount,status')]);
 return json(collectionSummary(today(),payments,admissions,handovers));
}catch{return json({error:'Collection summary unavailable. Please refresh.'},503);}}
