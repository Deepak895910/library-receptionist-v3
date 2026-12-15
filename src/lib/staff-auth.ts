import 'server-only';
import {createClient} from '@supabase/supabase-js';
import {createHash, randomBytes, scrypt, scryptSync, timingSafeEqual} from 'node:crypto';
import {NextRequest, NextResponse} from 'next/server';
import {isActiveLibrary} from '@/lib/whatsapp-server';
export const COOKIE='lib_staff_auth_v1';
export type Actor={role:'owner'|'staff'|'admin'; library_id:string|null; staff_id:string|null; name:string};
export function db(){const url=process.env.NEXT_PUBLIC_SUPABASE_URL;const key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!url||!key||key.startsWith('sb_publishable_'))throw Error('Server Supabase key missing');if(url!=='https://ledcmfbaoubtyouewwty.supabase.co'||process.env.STAFF_V3_TEST_SUPABASE_URL!==url)throw Error('Staging database not explicitly configured');return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});}
export const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export function eq(a:string,b:string){return timingSafeEqual(Buffer.from(hash(a),'hex'),Buffer.from(hash(b),'hex'));}
export function passwordHash(p:string){const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(p,salt,64).toString('hex');}
export function passwordCheck(p:string,h:string){try{if(typeof h!=='string'||! /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(h)||typeof p!=='string'||p.length>256)return false;const [salt,stored]=h.split(':');return eq(scryptSync(p,salt,64).toString('hex'),stored);}catch{return false;}}
export async function passwordCheckAsync(p:string,h:string){try{if(typeof h!=='string'||! /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(h)||typeof p!=='string'||p.length>256)return false;const [salt,stored]=h.split(':');const derived=await new Promise<Buffer>((resolve,reject)=>scrypt(p,salt,64,(error,key)=>error?reject(error):resolve(key)));return eq(derived.toString('hex'),stored);}catch{return false;}}
export const accountPasswordCheckAsync=(p:string,h:string)=>typeof h==='string'&&h.startsWith('scrypt$')?passwordCheckAsync(p,h.slice(7)):Promise.resolve(false);
export const accountPasswordHash=(p:string)=>'scrypt$'+passwordHash(p);
export const accountPasswordCheck=(p:string,h:string)=>typeof h==='string'&&h.startsWith('scrypt$')&&passwordCheck(p,h.slice(7));
export const isAccountHash=(h:unknown):h is string=>typeof h==='string'&&/^scrypt\$[a-f0-9]{32}:[a-f0-9]{128}$/.test(h);
export function accountFingerprint(h:unknown){return isAccountHash(h)?hash(h):null;}
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function json(data:object,status=200){return NextResponse.json(data,{status,headers:{'Cache-Control':'no-store'}});}
export function sameOrigin(r:NextRequest,header='x-library-app'){
 if(r.headers.get(header)!=='1'||r.headers.get('sec-fetch-site')==='cross-site')return false;
 const origin=r.headers.get('origin');return !origin||origin===r.nextUrl.origin;
}
type ActorContext={actor:Actor; permissions:Record<string,unknown>; library:{id:string;name:string;plan_status:string;expiry_date:string;seats_config:string|null;logo_url:string|null}|null};
export async function actorContextFromToken(token:string|undefined):Promise<ActorContext|null>{
 if(!token||!/^[a-f0-9]{64}$/.test(token))return null;
 const s=db();const {data,error}=await s.from('app_sessions_v3').select('role,library_id,staff_id,name,credential_fingerprint').eq('token_hash',hash(token)).gt('expires_at',new Date().toISOString()).maybeSingle();
 if(error)throw Error('Session lookup unavailable');
 if(!data||!['owner','staff','admin'].includes(data.role))return null;
 let permissions:Record<string,unknown>={};let library:ActorContext['library']=null;
 if(data.role==='admin'){
   const {data:admin,error:e}=await s.from('admin_users').select('password').eq('username',data.name).maybeSingle();
   if(e)throw Error('Account lookup unavailable');
   const fp=accountFingerprint(admin?.password);if(!fp||fp!==data.credential_fingerprint||data.library_id||data.staff_id)return null;
 }else{
   if(!uuid(data.library_id))return null;
   if(data.role==='staff'&&!uuid(data.staff_id))return null;
   const [libraryResult,staffResult]=await Promise.all([
     s.from('libraries').select('id,name,plan_status,expiry_date,password,seats_config,logo_url').eq('id',data.library_id).maybeSingle(),
     data.role==='staff'?s.from('library_staff_v3').select('active,name,password_hash,permissions').eq('id',data.staff_id).eq('library_id',data.library_id).maybeSingle():Promise.resolve(null)
   ]);
   const {data:lib,error:e}=libraryResult;
   if(e)throw Error('Library lookup unavailable');
   if(!lib||!isActiveLibrary(lib))return null;
   library={id:lib.id,name:lib.name,plan_status:lib.plan_status,expiry_date:lib.expiry_date,seats_config:lib.seats_config,logo_url:lib.logo_url};
   if(data.role==='owner'){
     const fp=accountFingerprint(lib.password);if(!fp||fp!==data.credential_fingerprint||data.staff_id)return null;data.name=lib.name;
   }else{
     if(!uuid(data.staff_id))return null;
     if(!staffResult)return null;const {data:staff,error:se}=staffResult;
     if(se)throw Error('Staff lookup unavailable');
     if(!staff?.active||typeof staff.password_hash!=='string'||hash(staff.password_hash)!==data.credential_fingerprint)return null;data.name=staff.name;permissions=staff.permissions||{};
   }
 }
 return {actor:{role:data.role,library_id:data.library_id,staff_id:data.staff_id,name:data.name},permissions,library};
}
export async function actorFromToken(token:string|undefined):Promise<Actor|null>{return (await actorContextFromToken(token))?.actor||null;}
export async function actorContext(r:NextRequest){return actorContextFromToken(r.cookies.get(COOKIE)?.value);}
export async function actor(r:NextRequest){return actorFromToken(r.cookies.get(COOKIE)?.value);}
export async function issue(a:Actor,fingerprint:string){
 const token=randomBytes(32).toString('hex');const {error}=await db().from('app_sessions_v3').insert({...a,credential_fingerprint:fingerprint,token_hash:hash(token),expires_at:new Date(Date.now()+24*3600000).toISOString()});if(error)throw error;
 const res=json({actor:a});res.cookies.set(COOKIE,token,{httpOnly:true,secure:process.env.NODE_ENV==='production',sameSite:'strict',path:'/',maxAge:24*3600});return res;
}
