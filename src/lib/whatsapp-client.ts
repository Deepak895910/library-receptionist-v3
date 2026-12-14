'use client';
let loginPending: Promise<boolean> | null = null;
let loginLibrary: string | null = null;
let deniedUntil = 0;
const headers = {'Content-Type':'application/json','X-Library-WA':'1'};
async function unlock(id: string): Promise<boolean> {
  if (loginPending) return loginLibrary === id ? loginPending : false;
  if (Date.now() < deniedUntil) return false;
  loginLibrary = id;
  loginPending = (async()=>{
    const password = window.prompt('WhatsApp messaging access password (set by library administrator):');
    if (!password) return false;
    try {
      const r = await fetch('/api/whatsapp/session',{method:'POST',headers,body:JSON.stringify({libraryId:id,password}),credentials:'same-origin'});
      if (!r.ok) window.alert('WhatsApp access denied or configuration missing. Contact administrator.');
      return r.ok;
    } catch { return false; }
  })();
  try { const ok = await loginPending; if (!ok) deniedUntil = Date.now() + 15000; return ok; } finally { loginPending=null; loginLibrary=null; }
}
export async function sendLibraryWhatsApp(phone: string,message: string,fileBase64?: string,fileType: 'pdf'|'image'='pdf',fileName?: string): Promise<boolean> {
  try {
    const id = localStorage.getItem('active_library_id');
    if (!id) return false;
    const requestId = crypto.randomUUID();
    const body = JSON.stringify({libraryId:id,phone,message,fileBase64,fileType,fileName,requestId});
    const submit = ()=>fetch('/api/whatsapp/send',{method:'POST',headers,body,credentials:'same-origin'});
    let response = await submit();
    // Only repeat a request rejected before sending (no valid messaging session).
    if (response.status === 401 && await unlock(id)) response=await submit();
    const data = await response.json().catch(()=>null);
    if (!response.ok || data?.success !== true) { console.warn('WhatsApp not confirmed:',response.status,data?.error); return false; }
    return true;
  } catch { console.warn('WhatsApp submission unknown; check recipient before retrying'); return false; }
}
export async function clearMessagingSession() {
  try { await fetch('/api/whatsapp/session',{method:'POST',headers,body:JSON.stringify({logout:true}),credentials:'same-origin'}); } catch { /* short-lived cookie still expires */ }
}
