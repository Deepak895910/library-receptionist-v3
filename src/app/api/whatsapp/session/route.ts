import { NextRequest, NextResponse } from 'next/server';
import { sameOrigin } from '@/lib/staff-auth';
import { WA_COOKIE, cookieOptions } from '@/lib/whatsapp-server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:NextRequest) {
  if(!sameOrigin(request,'x-library-wa')) return NextResponse.json({error:'Forbidden'},{status:403});
  // Compatibility: clear old messaging cookie only. Owner login lives in /api/app-auth.
  const response=NextResponse.json({success:true},{headers:{'Cache-Control':'no-store'}});
  response.cookies.set(WA_COOKIE,'',{...cookieOptions,maxAge:0});
  return response;
}
