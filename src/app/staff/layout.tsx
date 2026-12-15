import type {ReactNode} from 'react';
import PrivateSessionGate from '@/components/private-session-gate';
import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {actorContextFromToken,COOKIE} from '@/lib/staff-auth';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export default async function PrivateLayout({children}:{children:ReactNode}){
 const token=(await cookies()).get(COOKIE)?.value;
 const ctx=await actorContextFromToken(token).catch(()=>null);
 const a=ctx?.actor;
 if(!a||!['owner','staff'].includes(a.role))redirect('/');
 return <PrivateSessionGate verifiedAt={Date.now()} role={a.role} libraryId={a.library_id} staffId={a.staff_id} permissions={ctx!.permissions}>{children}</PrivateSessionGate>;
}
