import 'server-only';
import {db} from '@/lib/staff-auth';
import {isActiveLibrary,isMessagingLibrary,normalizeIndianPhone,sendCrm} from '@/lib/whatsapp-server';
import {groupForGender,welcomeText} from '@/lib/admission-welcome-rules';

type Db = ReturnType<typeof db>;

// An atomic claim and stable CRM request ID prevent a second application attempt.
// Never automatically retry a timeout or ambiguous CRM response.
export async function sendAdmissionWelcome(s:Db,library:string,student:string) {
  const cutoff=new Date(Date.now()-10*60_000).toISOString();
  const {data:job,error}=await s.from('admission_welcome_jobs_v3')
    .update({status:'sending',updated_at:new Date().toISOString()})
    .eq('library_id',library).eq('student_id',student).eq('status','queued')
    .gte('created_at',cutoff).select('student_id,phone,gender').maybeSingle();
  if(error||!job)return;
  let status='failed';
  try {
    const [lib,settings,recipient]=await Promise.all([
      s.from('libraries').select('name,plan_status,expiry_date,whatsapp_crm_enabled').eq('id',library).maybeSingle(),
      s.from('admission_welcome_settings_v3').select('enabled,girls_link,boys_link').eq('library_id',library).maybeSingle(),
      s.from('students').select('name,phone,gender,status').eq('library_id',library).eq('id',student).maybeSingle(),
    ]);
    if(lib.error||settings.error||recipient.error)throw Error('Welcome lookup failed');
    const l=lib.data,w=settings.data,p=recipient.data;
    const phone=normalizeIndianPhone(job.phone);
    const link=groupForGender(job.gender,w?.girls_link,w?.boys_link);
    if(!l||!w?.enabled||l.whatsapp_crm_enabled!==true||!isActiveLibrary(l)||!isMessagingLibrary(library)
      ||!p||!phone||normalizeIndianPhone(p.phone)!==phone||p.gender!==job.gender
      ||['left','hold'].includes(String(p.status).toLowerCase())||!link) {
      status='skipped';
    } else {
      const result=await sendCrm({phone,message:welcomeText(String(p.name),String(l.name),link)},'welcome-'+student);
      status=result.ok?'submitted':([404,503].includes(result.status)||result.error==='CRM authentication failed; check server configuration')?'failed':'check_delivery';
    }
  } catch { status='failed'; }
  await s.from('admission_welcome_jobs_v3').update({status,updated_at:new Date().toISOString()})
    .eq('library_id',library).eq('student_id',student).eq('status','sending');
}
