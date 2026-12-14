import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { WA_COOKIE, cookieOptions, createMessagingSession, equalSecret, isMessagingLibrary, isActiveLibrary } from '@/lib/whatsapp-server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
function reply(body: object, status = 200) { return NextResponse.json(body,{status,headers:{'Cache-Control':'no-store'}}); }
export async function POST(request: NextRequest) {
  if (request.headers.get('x-library-wa') !== '1' || request.headers.get('sec-fetch-site') === 'cross-site') return reply({error:'Forbidden'},403);
  if (Number(request.headers.get('content-length') || 0) > 4096) return reply({error:'Request too large'},413);
  const text = await request.text();
  if (text.length > 4096) return reply({error:'Request too large'},413);
  let body; try { body = JSON.parse(text); } catch { return reply({error:'Invalid request'},400); }
  if (body?.logout === true) {
    const response = reply({success:true});
    response.cookies.set(WA_COOKIE,'',{...cookieOptions,maxAge:0});
    return response;
  }
  if (typeof body?.phone !== 'string' || !/^\d{10}$/.test(body.phone) || typeof body?.password !== 'string' || !body.password || body.password.length > 512) return reply({error:'Invalid library credentials'},401);
  try {
    // Uses the original legacy libraries table, not the separate secure-v2 Auth project.
    const {data,error} = await supabase.from('libraries').select('id,password,plan_status,expiry_date').eq('phone',body.phone).maybeSingle();
    if (error) return reply({error:'Library login unavailable'},503);
    if (!data || !equalSecret(body.password,data.password)) return reply({error:'Invalid library mobile number or password'},401);
    let token: string | undefined;
    if (isMessagingLibrary(data.id) && isActiveLibrary(data)) {
      try { token = createMessagingSession(data.id); } catch { /* owner login remains available if WA configuration is missing */ }
    }
    const response = reply({success:true,libraryId:data.id,messagingEnabled:!!token});
    response.cookies.set(WA_COOKIE,token || '',{...cookieOptions,maxAge:token ? cookieOptions.maxAge : 0});
    return response;
  } catch { return reply({error:'Library login unavailable'},503); }
}
