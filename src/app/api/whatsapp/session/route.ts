import { NextRequest, NextResponse } from 'next/server';
import { WA_COOKIE, cookieOptions, createMessagingSession, equalSecret, libraryPassword } from '@/lib/whatsapp-server';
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
  const expected = libraryPassword(body?.libraryId);
  if (!expected || typeof body?.password !== 'string' || !equalSecret(body.password,expected)) return reply({error:'Messaging access denied'},403);
  try {
    const response = reply({success:true});
    response.cookies.set(WA_COOKIE,createMessagingSession(body.libraryId),cookieOptions);
    return response;
  } catch { return reply({error:'Messaging configuration missing'},503); }
}
