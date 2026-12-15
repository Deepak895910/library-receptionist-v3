'use client';
import type {ManualWaPurpose} from './wa-settings';
let lastLoginNotice = 0;
const headers = {'Content-Type':'application/json','X-Library-WA':'1'};
export async function sendLibraryWhatsApp(phone: string,message: string,fileBase64?: string,fileType: 'pdf'|'image'='pdf',fileName?: string,purpose:ManualWaPurpose="custom"): Promise<boolean> {
  try {
    const id = localStorage.getItem('active_library_id');
    if (!id) return false;
    const requestId = crypto.randomUUID();
    const body = JSON.stringify({libraryId:id,phone,message,fileBase64,fileType,fileName,requestId,purpose});
    const response = await fetch('/api/whatsapp/send',{method:'POST',headers,body,credentials:'same-origin'});
    if (response.status === 401 && Date.now() - lastLoginNotice > 30000) {
      lastLoginNotice = Date.now();
      window.alert('WhatsApp ke liye apne normal Library account se ek baar Logout karke Login karein. Alag WhatsApp password ki zarurat nahi hai.');
    }
    const data = await response.json().catch(()=>null);
    if (!response.ok || data?.success !== true) { console.warn('WhatsApp not confirmed:',response.status,data?.error); return false; }
    return true;
  } catch { console.warn('WhatsApp submission unknown; check recipient before retrying'); return false; }
}
export async function clearMessagingSession() {
  try { await fetch('/api/whatsapp/session',{method:'POST',headers,body:JSON.stringify({logout:true}),credentials:'same-origin'}); } catch { /* short-lived cookie still expires */ }
}
