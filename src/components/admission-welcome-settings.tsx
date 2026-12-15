'use client';
import {useEffect,useState} from 'react';
import {waKeys,type WaSettings,type WaKey} from '@/lib/wa-settings';
import {privateMutation} from '@/lib/private-memory-cache';

type History={student_id:string;name:string;status:string;created_at:string;updated_at:string};
type Settings={settings:WaSettings;enabled:boolean;girlsLink:string;boysLink:string;crmEnabled:boolean;configured:boolean;history:History[]};
const states:Record<string,string>={queued:'Queued (not yet sent)',sending:'In progress / check delivery',submitted:'Submitted to WhatsApp',failed:'Failed — check CRM',check_delivery:'Delivery unknown — verify first',skipped:'Skipped (settings or recipient changed)'};

const labels:Record<WaKey,string>={master:'WhatsApp CRM master switch',feeReceipt:'Regular fee receipt',admissionReceipt:'Admission fee receipt',autoReminder:'Automatic fee reminders',manualReminder:'Manual fee reminders',custom:'Custom student message',inquiry:'Inquiry follow-up message',hold:'Hold confirmation',resume:'Resume confirmation'};
export default function AdmissionWelcomeSettings({onClose,onSaved}:{onClose:()=>void;onSaved?:(s:WaSettings)=>void}) {
 const [data,setData]=useState<Settings|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function load(){
  setBusy(true);setError('');
  try{const r=await fetch('/api/admission-welcome',{cache:'no-store'});const v=await r.json();if(!r.ok)throw Error(v.error);setData(v);}
  catch(e){setError(e instanceof Error?e.message:'Unable to load settings');}finally{setBusy(false);}
 }
 useEffect(()=>{void load();},[]);
 async function save(e:React.FormEvent){
  e.preventDefault();if(!data||busy)return;setBusy(true);setError('');setNotice('');
  try{const r=await privateMutation('/api/admission-welcome',{method:'POST',headers:{'Content-Type':'application/json','x-library-app':'1'},body:JSON.stringify({settings:data.settings,enabled:data.enabled,girlsLink:data.girlsLink,boysLink:data.boysLink})});const v=await r.json();if(!r.ok)throw Error(v.error);setNotice('Settings saved. No redeploy needed.');onSaved?.(data.settings);}
  catch(e){setError(e instanceof Error?e.message:'Unable to save settings');}finally{setBusy(false);}
 }
 const field='w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900';
 return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 p-4" role="dialog" aria-modal="true" aria-label="WhatsApp settings">
  <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-3xl bg-white p-5 shadow-xl space-y-4">
   <div className="flex justify-between items-start gap-3"><div><h2 className="text-lg font-black">WhatsApp Settings</h2><p className="text-xs text-slate-500">Control each message separately for your library.</p></div><button type="button" onClick={onClose} className="rounded-xl border px-3 py-2 text-sm font-bold" aria-label="Close settings">Close</button></div>
   {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
   {notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
   {!data&&!error&&<p>Loading settings…</p>}
   {!data&&error&&<button type="button" onClick={load} disabled={busy} className="rounded-xl border px-3 py-2">Retry loading</button>}
   {data&&<>
    <p className={`rounded-xl p-3 text-xs ${data.settings.master&&data.configured?'bg-emerald-50 text-emerald-800':'bg-amber-50 text-amber-900'}`}>WhatsApp CRM: {data.settings.master?'ON':'OFF'} · {data.configured?'Configured':'Not configured'}. Master OFF prevents all V3 CRM messages. Auto reminders also require the separate deployment cron flag.</p>
    <form onSubmit={save} className="space-y-4">
     <div className="divide-y rounded-2xl border border-slate-200">
      {waKeys.map(k=><label key={k} className={`flex items-center justify-between gap-3 px-3 py-3 ${k==='master'?'bg-slate-50 rounded-t-2xl':''}`}><span className="font-semibold text-sm">{labels[k]}<span className="block text-[11px] text-slate-500">{k!=='master'&&!data.settings.master?'Paused by master':data.settings[k]?'Enabled':'Disabled'}</span></span><input type="checkbox" role="switch" checked={data.settings[k]} disabled={busy} onChange={e=>setData({...data,settings:{...data.settings,[k]:e.target.checked}})} className="h-5 w-5 accent-emerald-600"/></label>)}
     </div>
     <h3 className="text-sm font-black">Admission group invitation</h3>
     <label className="flex items-center justify-between gap-3 rounded-xl border p-3"><span className="font-bold text-sm">Automatic welcome message</span><input type="checkbox" checked={data.enabled} disabled={busy} onChange={e=>setData({...data,enabled:e.target.checked})}/></label>
     <label className="block text-sm font-semibold">Girls WhatsApp Group Link<input type="url" className={field+' mt-1'} placeholder="https://chat.whatsapp.com/…" maxLength={100} required={data.enabled} disabled={busy} value={data.girlsLink} onChange={e=>setData({...data,girlsLink:e.target.value})}/></label>
     <label className="block text-sm font-semibold">Boys WhatsApp Group Link<input type="url" className={field+' mt-1'} placeholder="https://chat.whatsapp.com/…" maxLength={100} required={data.enabled} disabled={busy} value={data.boysLink} onChange={e=>setData({...data,boysLink:e.target.value})}/></label>
     <p className="text-xs text-slate-500">Only new admissions with student consent and male/female selected. Receptionist requests must be approved. Existing students, edits and re-admissions are not messaged.</p>
     <button disabled={busy} className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">{busy?'Please wait…':'Save welcome settings'}</button>
    </form>
    <div className="border-t pt-3"><div className="flex items-center justify-between"><h3 className="font-bold text-sm">Recent invitation activity</h3><button type="button" onClick={load} disabled={busy} className="text-xs text-indigo-700 font-bold">Refresh</button></div>
     <p className="text-xs text-slate-500 my-2">Submission is not proof of delivery. Uncertain or stale jobs are not automatically resent.</p>
     {!data.history.length?<p className="text-xs text-slate-500">No invitations queued yet.</p>:<ul className="divide-y">{data.history.map(h=><li key={h.student_id} className="py-2 text-xs"><strong>{h.name}</strong><span className="block text-slate-600">{h.status==='queued'&&Date.now()-new Date(h.created_at).getTime()>600000?'Not submitted (queue expired)':states[h.status]||h.status} · {new Date(h.created_at).toLocaleString('en-IN')}</span></li>)}</ul>}
    </div>
   </>}
  </div>
 </div>;
}
