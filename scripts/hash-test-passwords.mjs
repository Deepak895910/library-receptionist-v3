// TEST ONLY. Never run against live database. No credentials printed.
import { createClient } from '@supabase/supabase-js';
import { randomBytes, scryptSync } from 'node:crypto';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
const expected='https://ledcmfbaoubtyouewwty.supabase.co';
if(process.argv[2]!=='--confirm-test'||url!==expected||process.env.STAFF_V3_TEST_SUPABASE_URL!==expected||!key||key.startsWith('sb_publishable_'))throw Error('Only the specified test project is permitted; check .env.local and confirmation flag');
const s=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
const {data:demo,error:de}=await s.from('libraries').select('id').eq('phone','6000000000').eq('name','DEMO TEST LIBRARY').maybeSingle();
if(de||!demo)throw Error('Synthetic test library not found');
const {error:se}=await s.from('app_sessions_v3').select('credential_fingerprint').limit(1);if(se)throw Error('Run STAFF-V3-SECURITY-TEST.sql first');
const pattern=/^scrypt\$[a-f0-9]{32}:[a-f0-9]{128}$/;
for(const table of ['libraries','admin_users']){
 let changed=0;
 for(let start=0;;start+=200){
   const {data,error}=await s.from(table).select('id,password').order('id').range(start,start+199);
   if(error)throw Error('Cannot read test accounts: '+table);
   for(const row of data||[]){
     if(pattern.test(row.password))continue;
     if(typeof row.password!=='string'||!row.password.length||row.password.length>256)throw Error('Invalid test account password; reset privately before migration');
     const salt=randomBytes(16).toString('hex');const password='scrypt$'+salt+':'+scryptSync(row.password,salt,64).toString('hex');
     // Compare-and-set prevents overwriting a concurrently changed password.
     const {data:updated,error:e}=await s.rpc('v3_migrate_test_password',{p_table:table,p_id:row.id,p_old:row.password,p_new:password});
     if(e||updated!==true)throw Error('Password update failed or changed concurrently; stop and rerun');changed++;
   }
   if(!data||data.length<200)break;
 }
 console.log(table+': '+changed+' password(s) migrated');
}
console.log('Test password migration completed. Use the same original login passwords.');
