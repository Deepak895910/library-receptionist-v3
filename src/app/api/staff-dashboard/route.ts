import {NextRequest} from 'next/server';
import {actor,db,json} from '@/lib/staff-auth';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(r:NextRequest){try{
 const a=await actor(r);if(!a||a.role!=='staff'||!a.library_id)return json({error:'Staff login required'},401);
 const s=db();const {data:staff,error:se}=await s.from('library_staff_v3').select('permissions').eq('id',a.staff_id).eq('library_id',a.library_id).eq('active',true).single();
 if(se||!staff)return json({error:'Staff access unavailable'},403);
 const p=staff.permissions||{};const permissions={students:p.students===true,collect:p.collect===true,admission:p.admission===true,photo:p.photo===true,discount:p.discount===true};
 const {data:library,error:le}=await s.from('libraries').select('id,name,plan_status,expiry_date,seats_config,logo_url').eq('id',a.library_id).single();if(le||!library)throw Error('Library unavailable');
 const students:any[]=[];
 if(permissions.students||permissions.collect||permissions.admission){for(let from=0;;from+=500){const {data,error}=await s.from('students').select('id,name,phone,seat_no,shift,monthly_fee,joining_date,billing_cycle_day,last_paid_date,last_payment_date,last_payment_mode,due_date,status,balance_due,gender,created_at,reminder_pause_until,photo_path').eq('library_id',a.library_id).neq('status','left').order('created_at',{ascending:false}).order('id').range(from,from+499);if(error)throw error;students.push(...(data||[]));if(!data||data.length<500)break;}}
 const pending=await s.from('staff_payment_requests_v3').select('student_id').eq('library_id',a.library_id).eq('staff_id',a.staff_id).eq('status','pending');if(pending.error)throw pending.error;
 const visibleStudents=await Promise.all(students.map(async x=>{const path=permissions.photo&&typeof x.photo_path==='string'&&x.photo_path.startsWith(a.library_id+'/')?x.photo_path:null;const signed=path?await s.storage.from('student-photos').createSignedUrl(path,300):null;return {...x,photo_path:path,photo_url:signed?.data?.signedUrl||null};}));
 return json({library,permissions,students:visibleStudents,pending:(pending.data||[]).map(x=>x.student_id)});
}catch{return json({error:'Staff dashboard unavailable'},503);}}
