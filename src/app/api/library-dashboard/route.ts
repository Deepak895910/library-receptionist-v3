import {NextRequest} from 'next/server';
import {actorContext,COOKIE,db,json,tokenHash} from '@/lib/staff-auth';
export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(r:NextRequest) {
 const start=performance.now();
 try {
  const h=tokenHash(r.cookies.get(COOKIE)?.value);if(!h)return json({error:'Login required'},401);
  const s=db(),view=r.nextUrl.searchParams.get('view');
  if(view==='photos'){
   const ctx=await actorContext(r),a=ctx?.actor;if(!a||!a.library_id||a.role==='admin')return json({error:'Login required'},401);
   if(a.role==='staff'&&(ctx?.permissions.photo!==true||!['students','admission','collect'].some(k=>ctx?.permissions[k]===true)))return json({photos:[]});
   // Only explicit, library-owned student IDs, not caller-supplied storage paths.
   const ids=(r.nextUrl.searchParams.get('ids')||'').split(',').filter(x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)).slice(0,60);
   if(!ids.length)return json({photos:[]});
   let q=s.from('students').select('id,photo_path').eq('library_id',a.library_id).in('id',ids);
   if(a.role==='staff')q=q.neq('status','left');
   const {data,error}=await q;if(error)throw error;
   const visible=(data||[]).filter(x=>typeof x.photo_path==='string'&&x.photo_path.startsWith(a.library_id+'/'));
   const paths=[...new Set<string>(visible.map(x=>x.photo_path))];if(!paths.length)return json({photos:[]});
   const signed=await s.storage.from('student-photos').createSignedUrls(paths,300);
   if(signed.error)throw signed.error;
   const map=new Map((signed.data||[]).map(x=>[x.path,x.signedUrl]));
   return json({photos:visible.map(x=>({id:x.id,path:x.photo_path,url:map.get(x.photo_path)||null}))});
  }
  if(view==='feedbacks'){
   const a=(await actorContext(r))?.actor;if(a?.role!=='owner'||!a.library_id)return json({error:'Owner only'},403);
   const all:any[]=[];for(let from=0;;from+=500){const {data,error}=await s.from('library_feedbacks').select('*').eq('library_id',a.library_id).order('created_at',{ascending:false}).order('id').range(from,from+499);if(error)throw error;all.push(...(data||[]));if(!data||data.length<500)break;}
   return json({feedbacks:all});
  }
  if(view&&view!=='meta')return json({error:'Unknown view'},400);
  const {data,error}=await s.rpc('v3_fast_dashboard',{p_token_hash:h,p_metadata_only:view==='meta'});
  if(error)throw error;if(!data)return json({error:'Login required'},401);
  const response=json(data);
  response.headers.set('Server-Timing',`dashboard;dur=${Math.round(performance.now()-start)}`);
  return response;
 }catch{return json({error:'Dashboard unavailable; check new V3 SQL migration and connection'},503);}
}
