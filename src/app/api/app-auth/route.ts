import {NextRequest} from 'next/server';
import {actorContext,COOKIE,db,hash,issue,json,passwordCheckAsync,sameOrigin,accountPasswordCheckAsync,accountFingerprint} from '@/lib/staff-auth';
import {isActiveLibrary} from '@/lib/whatsapp-server';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(r:NextRequest){try{const ctx=await actorContext(r);return ctx?json({actor:ctx.actor,permissions:ctx.permissions}):json({error:'Login required'},401);}catch{return json({error:'Server configuration missing'},503);}}
export async function POST(r:NextRequest){if(!sameOrigin(r))return json({error:'Forbidden'},403);try{const b=await r.json();const s=db();if(b.logout){const token=r.cookies.get(COOKIE)?.value;if(token){const {error}=await s.from('app_sessions_v3').delete().eq('token_hash',hash(token));if(error)return json({error:'Logout failed; retry'},503);}const res=json({success:true});res.cookies.delete(COOKIE);res.cookies.delete('library_wa_session');return res;}
if(typeof b.password!=='string'||b.password.length>256||typeof b.login!=='string'||b.login.length>80)return json({error:'Invalid login'},400);
const phone=b.login.replace(/\D/g,'').slice(-10);const role=b.role; if(!['owner','admin','staff'].includes(role))return json({error:'Invalid role'},400);
// Persistent throttle plus account lookup in a single round trip. Password verification stays on the server.
const normalized=role==='admin'?b.login.trim():phone;
const {data:lookup,error:throttle}=await s.rpc('v3_fast_login_lookup',{p_key:hash(role+':'+normalized),p_role:role,p_login:normalized});
if(throttle||!lookup)return json({error:'Login database setup unavailable; check latest V3 migration'},503);
if(lookup.allowed!==true)return json({error:'Too many attempts. Try again in 10 minutes.'},429);
const data=lookup.account;let a:any=null;let fingerprint:string|null=null;
if(role==='owner'&&data&&typeof data.password==='string'&&await accountPasswordCheckAsync(b.password,data.password)&&isActiveLibrary(data)){a={role,library_id:data.id,staff_id:null,name:data.name};fingerprint=accountFingerprint(data.password);}
else if(role==='admin'&&data&&typeof data.password==='string'&&await accountPasswordCheckAsync(b.password,data.password)){a={role,library_id:null,staff_id:null,name:data.username};fingerprint=accountFingerprint(data.password);}
else if(role==='staff'&&data?.active&&isActiveLibrary(data)&&await passwordCheckAsync(b.password,data.password_hash)){a={role,library_id:data.library_id,staff_id:data.id,name:data.name};fingerprint=hash(data.password_hash);}
if(!a||!fingerprint)return json({error:'Invalid login or inactive account'},401);const previous=r.cookies.get(COOKIE)?.value;if(previous){const {error}=await s.from('app_sessions_v3').delete().eq('token_hash',hash(previous));if(error)throw error;}return await issue(a,fingerprint);}catch{return json({error:'Login configuration/database error'},503);}}
