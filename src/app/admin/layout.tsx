import type {ReactNode} from 'react';
import PrivateSessionGate from '@/components/private-session-gate';
import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {actorFromToken,COOKIE} from '@/lib/staff-auth';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export default async function PrivateLayout({children}:{children:ReactNode}){
 const token=(await cookies()).get(COOKIE)?.value;
 const a=await actorFromToken(token).catch(()=>null);
 if(!a||!['admin'].includes(a.role))redirect('/');
 return <PrivateSessionGate verifiedAt={Date.now()} role={a.role} libraryId={a.library_id} staffId={a.staff_id}>{children}</PrivateSessionGate>;
}
