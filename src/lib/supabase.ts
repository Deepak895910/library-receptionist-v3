import {privateMutation} from './private-memory-cache';
import { createClient } from '@supabase/supabase-js';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
export const supabase=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:async(input,init)=>{const target=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);if(typeof window==='undefined'||target.origin!==new URL(url).origin)throw Error('Use server database client');const headers=new Headers(init?.headers);headers.delete('apikey');headers.delete('authorization');headers.set('x-library-app','1');const method=(init?.method||(typeof Request!=='undefined'&&input instanceof Request?input.method:'GET')).toUpperCase();const send=method==='GET'||method==='HEAD'?fetch:privateMutation;return send('/api/data'+target.pathname+target.search,{...init,headers,credentials:'same-origin'});}}});
