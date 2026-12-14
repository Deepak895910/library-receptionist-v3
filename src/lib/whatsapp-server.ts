import 'server-only';
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';

export const WA_COOKIE = 'library_wa_session';
const TTL = 24 * 60 * 60;
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
export function equalSecret(a: unknown, b: unknown) {
  if (typeof a !== 'string' || typeof b !== 'string' || !b) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function isMessagingLibrary(id: unknown): id is string {
  if (!validId(id)) return false;
  const allowed = [process.env.WA_LIBRARY_ID, ...(process.env.WA_LIBRARY_IDS || '').split(',')];
  return allowed.some(value => value?.trim() === id);
}
export function isActiveLibrary(row: { plan_status?: string | null; expiry_date?: string | null }) {
  if (row.plan_status !== 'active') return false;
  if (!row.expiry_date) return true;
  const today = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const get = (type: string) => today.find(part => part.type === type)?.value || '';
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  const expiry = String(row.expiry_date).slice(0,10);
  return /^\d{4}-\d{2}-\d{2}$/.test(expiry) && expiry >= date;
}
function sign(value: string) {
  const key = process.env.WA_SESSION_SIGNING_KEY;
  if (!key || key.length < 32) throw Error('Messaging session signing key missing');
  return createHmac('sha256', key).update('library-wa-owner-v2:' + value).digest('base64url');
}
export function createMessagingSession(id: string) {
  const body = Buffer.from(JSON.stringify({ id, exp: Math.floor(Date.now()/1000) + TTL })).toString('base64url');
  return `${body}.${sign(body)}`;
}
export function verifyMessagingSession(token: string | undefined, id: unknown) {
  if (!token || !validId(id) || !isMessagingLibrary(id) || token.length > 512) return false;
  try {
    const [body, mac, extra] = token.split('.');
    if (extra || !equalSecret(mac, sign(body))) return false;
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return data.id === id && Number.isSafeInteger(data.exp) && data.exp > Math.floor(Date.now()/1000);
  } catch { return false; }
}
export const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const, path: '/', maxAge: TTL };
export function normalizeIndianPhone(value: unknown) {
  if (typeof value !== 'string' || !/^\+?[0-9 ()-]+$/.test(value.trim())) return null;
  const digits = value.replace(/\D/g, '');
  const local = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return /^[6-9]\d{9}$/.test(local) ? `91${local}` : null;
}
export type WhatsAppPayload = { phone: string; message: string; fileBase64?: string; fileType?: 'pdf'; fileName?: string };
export function parsePayload(body: any): WhatsAppPayload | null {
  if (!body || typeof body !== 'object') return null;
  const phone = normalizeIndianPhone(body.phone);
  if (!phone || typeof body.message !== 'string' || body.message.length > 16000) return null;
  if (body.fileBase64 == null || body.fileBase64 === '') return body.message.trim() ? {phone, message:body.message} : null;
  if (typeof body.fileBase64 !== 'string' || body.fileBase64.length > 3_800_000 || (body.fileType && body.fileType !== 'pdf')) return null;
  const data = body.fileBase64.replace(/^data:application\/pdf;base64,/i, '').replace(/\s/g,'');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 === 1 || Buffer.from(data,'base64').subarray(0,5).toString() !== '%PDF-') return null;
  return {phone,message:body.message,fileBase64:data,fileType:'pdf',fileName:typeof body.fileName === 'string' ? body.fileName.slice(0,120) : 'Fee_Receipt.pdf'};
}
export type SendResult = { ok: boolean; status: number; error?: string; messageId?: string };
export async function sendCrm(payload: WhatsAppPayload, requestId: string = randomUUID()): Promise<SendResult> {
  const secret = process.env.WA_SECRET;
  if (!secret || secret.length < 24) return {ok:false,status:503,error:'CRM secret not configured'};
  try {
    const base = new URL(process.env.WA_CRM_URL || 'https://whatsapp-crm-service.onrender.com');
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') return {ok:false,status:503,error:'Invalid CRM base URL'};
    const r = await fetch(new URL('/api/send-message',base), {method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${secret}`,'X-Request-ID':requestId},body:JSON.stringify(payload),cache:'no-store',signal:AbortSignal.timeout(60_000)});
    const data = await r.json().catch(()=>null);
    if (r.ok && data?.success === true) return {ok:true,status:200,messageId:typeof data.messageId === 'string' ? data.messageId : undefined};
    return {ok:false,status:r.status === 401 || r.status === 403 ? 502 : r.ok ? 502 : r.status,error:r.status === 401 || r.status === 403 ? 'CRM authentication failed; check server configuration' : r.status === 503 ? 'WhatsApp not ready' : r.status === 404 ? 'Number not registered on WhatsApp' : 'CRM did not confirm submission; check before retrying'};
  } catch { return {ok:false,status:502,error:'CRM request failed or timed out; delivery unknown, check before retrying'}; }
}
