import {NextRequest} from 'next/server';
import {actorContext,db,json} from '@/lib/staff-auth';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(r:NextRequest){try{
 const ctx=await actorContext(r);const a=ctx?.actor;if(!ctx||!a||a.role!=='staff'||!a.library_id||!a.staff_id||!ctx.library)return json({error:'Staff login required'},401);
 const s=db(),lib=a.library_id,staff=a.staff_id;const p=ctx.permissions;
 const permissions={students:p.students===true,collect:p.collect===true,admission:p.admission===true,photo:p.photo===true,discount:p.discount===true};
 async function readStudents(){const students:any[]=[];if(!(permissions.students||permissions.collect||permissions.admission))return students;
 for(let from=0;;from+=500){const {data,error}=await s.from('students').select('id,name,phone,seat_no,shift,monthly_fee,joining_date,billing_cycle_day,last_paid_date,last_payment_date,last_payment_mode,due_date,status,balance_due,gender,created_at,reminder_pause_until,photo_path').eq('library_id',lib).neq('status','left').order('created_at',{ascending:false}).order('id').range(from,from+499);if(error)throw error;students.push(...(data||[]));if(!data||data.length<500)return students;}}
 const [students,pending]=await Promise.all([readStudents(),s.from('staff_payment_requests_v3').select('student_id').eq('library_id',lib).eq('staff_id',staff).eq('status','pending')]);if(pending.error)throw pending.error;
 const visible=students.map(x=>({...x,photo_path:permissions.photo&&typeof x.photo_path==='string'&&x.photo_path.startsWith(lib+'/')?x.photo_path:null,photo_url:null as string|null}));
 if(r.nextUrl.searchParams.get('photos')!=='1')return json({library:ctx.library,permissions,students:visible,pending:(pending.data||[]).map(x=>x.student_id)});
 const paths=[...new Set<string>(visible.flatMap(x=>x.photo_path?[x.photo_path]:[]))];const signed=new Map<string,string>();
 // Batch requests in bounded groups; a photo error must not block student data.
 for(let i=0;i<paths.length;i+=50){try{const {data}=await s.storage.from('student-photos').createSignedUrls(paths.slice(i,i+50),300);for(const entry of data||[])if(entry.path&&entry.signedUrl&&paths.includes(entry.path))signed.set(entry.path,entry.signedUrl);}catch{}}
 return json({photos:visible.filter(x=>x.photo_path).map(x=>({id:x.id,path:x.photo_path,url:signed.get(x.photo_path)||null}))});
}catch{return json({error:'Staff dashboard unavailable'},503);}}
