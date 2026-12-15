import {NextRequest} from 'next/server';
import {COOKIE,db,json,tokenHash} from '@/lib/staff-auth';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(r:NextRequest){try{
 const h=tokenHash(r.cookies.get(COOKIE)?.value);if(!h)return json({error:'Login required'},401);
 const {data,error}=await db().rpc('v3_fast_collection',{p_token_hash:h});
 if(error)throw error;if(!data)return json({error:'Staff login required'},403);
 return json(data);
}catch{return json({error:'Collection summary unavailable. Please refresh.'},503);}}
