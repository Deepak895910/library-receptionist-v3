import 'server-only';
import {db} from '@/lib/staff-auth';
import {isActiveLibrary,isMessagingLibrary,normalizeIndianPhone,sendCrm} from '@/lib/whatsapp-server';
import {waAllowed,waColumns} from '@/lib/wa-settings';
export async function sendHoldNotice(s:ReturnType<typeof db>,lib:string,id:string){
 const {data:claim,error}=await s.from('hold_requests_v3').update({whatsapp_status:'sending'}).eq('id',id).eq('library_id',lib).eq('status','approved').eq('whatsapp_status','queued').gte('decided_at',new Date(Date.now()-600000).toISOString()).select('student_id,kind').maybeSingle();
 if(error||!claim)return;
 let status='failed';
 try{
  const [l,stu]=await Promise.all([s.from('libraries').select('name,plan_status,expiry_date,'+waColumns).eq('id',lib).maybeSingle(),s.from('students').select('name,phone,status').eq('library_id',lib).eq('id',claim.student_id).maybeSingle()]);
  if(l.error||stu.error)throw Error('Lookup failed');
  const library=l.data as any,student=stu.data,kind=claim.kind==='hold'?'hold':'resume',phone=normalizeIndianPhone(student?.phone);
  if(!library||!student||!phone||!isActiveLibrary(library)||!isMessagingLibrary(lib)||!waAllowed(library,kind)||(kind==='hold'?student.status!=='hold':['hold','left'].includes(student.status)))status='skipped';
  else{const result=await sendCrm({phone,message:`नमस्कार ${student.name}, ${library.name} में आपका membership ${kind==='hold'?'Hold':'Resume'} कर दिया गया है। अधिक जानकारी के लिए लाइब्रेरी से संपर्क करें।`},'hold-notice-'+id);status=result.ok?'submitted':([404,503].includes(result.status)?'failed':'check_delivery');}
 }catch{status='failed';}
 await s.from('hold_requests_v3').update({whatsapp_status:status}).eq('id',id).eq('library_id',lib).eq('whatsapp_status','sending');
}
