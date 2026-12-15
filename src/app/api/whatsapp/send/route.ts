import { NextRequest, NextResponse } from 'next/server';
import { actor, db, sameOrigin } from '@/lib/staff-auth';
import { isMessagingLibrary, parsePayload, sendCrm, isActiveLibrary } from '@/lib/whatsapp-server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 90;
function reply(body: object, status = 200) { return NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}}); }
export async function POST(request: NextRequest) {
  if (!sameOrigin(request,'x-library-wa')) return reply({error:'Forbidden'},403);
  if (Number(request.headers.get('content-length') || 0) > 4_000_000) return reply({error:'PDF too large'},413);
  const raw = await request.text();
  if (raw.length > 4_000_000) return reply({error:'PDF too large'},413);
  let body; try { body = JSON.parse(raw); } catch { return reply({error:'Invalid request'},400); }
  const id = body?.libraryId;
  try {
    const a=await actor(request);
    if (!a) return reply({error:'Library login required for WhatsApp'},401);
    if (a.role !== 'owner' || a.library_id !== id || !isMessagingLibrary(id)) return reply({error:'Messaging access denied'},403);
  } catch { return reply({error:'Library access check unavailable'},503); }
  const payload = parsePayload(body);
  if (!payload) return reply({error:'Invalid number, message or PDF'},400);
  const phone = payload.phone;
  const variants = [phone.slice(2),phone,'+'+phone];
  try {
    const supabase = db();
    const {data: library, error: libraryError} = await supabase.from('libraries').select('plan_status,expiry_date,whatsapp_crm_enabled').eq('id',id).maybeSingle();
    if (libraryError) return reply({error:'Library access check unavailable'},503);
    if(library?.whatsapp_crm_enabled!==true)return reply({error:'WhatsApp CRM is switched OFF'},403);
    if (!library || !isActiveLibrary(library)) return reply({error:'Library inactive or expired'},403);
    const results = await Promise.all(['students','inquiries'].map(table=>supabase.from(table).select('id').eq('library_id',id).in('phone',variants).limit(1)));
    if (!results.some(result=>!result.error && result.data && result.data.length > 0)) return reply({error:'Recipient not found in this library'},403);
    const requestId = typeof body.requestId === 'string' && /^[\w.:-]{1,128}$/.test(body.requestId) ? body.requestId : undefined;
    const result = await sendCrm(payload,requestId);
    return result.ok ? reply({success:true,deliveryStatus:'submitted',messageId:result.messageId}) : reply({success:false,error:result.error},result.status);
  } catch { return reply({error:'Messaging request failed; check before retrying'},502); }
}
