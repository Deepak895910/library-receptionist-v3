import {NextRequest} from 'next/server';
import {actor,db,json,sameOrigin} from '@/lib/staff-auth';
import {isMessagingLibrary} from '@/lib/whatsapp-server';
import {waColumns,waSettings,validWaSettings} from '@/lib/wa-settings';
import {validGroupLink} from '@/lib/admission-welcome-rules';
export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(r:NextRequest) {
  try {
    const a=await actor(r);
    if(!a||a.role!=='owner'||!a.library_id)return json({error:'Owner login required'},403);
    const s=db(),id=a.library_id;
    const [settings,library,jobs]=await Promise.all([
      s.from('admission_welcome_settings_v3').select('enabled,girls_link,boys_link').eq('library_id',id).maybeSingle(),
      s.from('libraries').select(waColumns).eq('id',id).single(),
      s.from('admission_welcome_jobs_v3').select('student_id,status,created_at,updated_at').eq('library_id',id).order('created_at',{ascending:false}).limit(20)
    ]);
    if(settings.error||library.error||jobs.error)throw Error('Settings unavailable');
    const rows=jobs.data||[];
    const names=rows.length?await s.from('students').select('id,name').eq('library_id',id).in('id',rows.map(x=>x.student_id)):null;
    if(names?.error)throw Error('Welcome history unavailable');
    const byId=new Map((names?.data||[]).map(x=>[x.id,x.name]));
    return json({enabled:settings.data?.enabled===true,girlsLink:settings.data?.girls_link||'',boysLink:settings.data?.boys_link||'',
      settings:waSettings(library.data),crmEnabled:waSettings(library.data).master,configured:isMessagingLibrary(id)&&(process.env.WA_SECRET||'').length>=24,
      history:rows.map(x=>({...x,name:byId.get(x.student_id)||'Student'}))});
  } catch {return json({error:'Welcome settings unavailable. Check V3-SPEED-INQUIRY-WHATSAPP.sql.'},503);}
}
export async function POST(r:NextRequest) {
  if(!sameOrigin(r))return json({error:'Forbidden'},403);
  try {
    const a=await actor(r);
    if(!a||a.role!=='owner'||!a.library_id)return json({error:'Owner login required'},403);
    const b=await r.json();
    if(!validWaSettings(b.settings)||typeof b.enabled!=='boolean'||typeof b.girlsLink!=='string'||typeof b.boysLink!=='string')return json({error:'Invalid settings'},400);
    const girls=b.girlsLink.trim(),boys=b.boysLink.trim();
    if((girls&&!validGroupLink(girls))||(boys&&!validGroupLink(boys))||(b.enabled&&(!girls||!boys||girls===boys)))
      return json({error:'Enter two different valid WhatsApp group invite links.'},400);
    if(b.settings.master&&(!isMessagingLibrary(a.library_id)||(process.env.WA_SECRET||'').length<24))return json({error:'Configure WA_CRM_URL, WA_SECRET and WA_LIBRARY_ID in V3 first.'},400);
    const s=db();
    const {error}=await s.rpc('v3_save_wa_settings',{p_lib:a.library_id,p_settings:b.settings,p_girls:girls,p_boys:boys,p_welcome:b.enabled});
    if(error)throw error;
    return json({success:true});
  } catch {return json({error:'Could not save welcome settings'},503);}
}
