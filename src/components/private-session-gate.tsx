'use client';
import {clearPrivateMemory,privateCacheScope} from '@/lib/private-memory-cache';
import V3Notifications from './v3-notifications';
import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';

const PrivateIdentity=createContext<{role:string;libraryId:string|null;staffId:string|null;cacheScope?:string;cacheReady?:boolean}|null>(null);
export function usePrivateIdentity(){return useContext(PrivateIdentity);}
// The server checks the initial route; this also covers cached navigations and resumed PWAs.
export default function PrivateSessionGate({children,role,libraryId,staffId,permissions,verifiedAt}:{children:ReactNode;role:string;libraryId:string|null;staffId:string|null;permissions?:Record<string,unknown>;verifiedAt?:number}){
 const [unavailable,setUnavailable]=useState(false);
 const scope=privateCacheScope(role,libraryId,staffId,permissions);
 const [verifiedScope,setVerifiedScope]=useState<string|null>(()=>verifiedAt&&Math.abs(Date.now()-verifiedAt)<5000?scope:null);

 useEffect(()=>{
  let alive=true,busy=false,hadFailure=false;
  async function check(){
   if(busy||!alive)return;busy=true;
   try{
    const r=await fetch('/api/app-auth',{cache:'no-store',credentials:'same-origin'});
    if(!alive)return;
    if(r.status===401||r.status===403){clearAndExit();return;}
    if(!r.ok){hadFailure=true;clearPrivateMemory();setUnavailable(true);return;}
    const {actor,permissions:currentPermissions}=await r.json();if(!alive)return;
    if(!actor||actor.role!==role||actor.library_id!==libraryId||actor.staff_id!==staffId){clearAndExit();return;}
    if(role!=='admin'&&privateCacheScope(role,libraryId,staffId,currentPermissions)!==scope){clearPrivateMemory();setUnavailable(true);window.location.reload();return;}
    setVerifiedScope(scope);
    if(hadFailure){window.location.reload();return;}
    setUnavailable(false);
   }catch{if(alive){hadFailure=true;clearPrivateMemory();setUnavailable(true);}}finally{busy=false;}
  }
  function clearAndExit(){
   clearPrivateMemory();setUnavailable(true);
   try{for(const k of Object.keys(localStorage))if(k.startsWith('lib_full_cache_')||k==='active_library_id'||k==='auth_token')localStorage.removeItem(k);sessionStorage.clear();}catch{}
   window.location.replace('/');
  }
  const visible=()=>{if(document.visibilityState==='visible')void check();};
  const invalidate=()=>clearPrivateMemory();
  window.addEventListener('v3-request-changed',invalidate,true);window.addEventListener('staff-collection-changed',invalidate,true);
  const first=window.setTimeout(check,verifiedAt&&Math.abs(Date.now()-verifiedAt)<5000?1200:0);const interval=window.setInterval(visible,60000);
  document.addEventListener('visibilitychange',visible);window.addEventListener('focus',visible);window.addEventListener('online',visible);window.addEventListener('pageshow',visible);
  return()=>{alive=false;window.removeEventListener('v3-request-changed',invalidate,true);window.removeEventListener('staff-collection-changed',invalidate,true);window.clearTimeout(first);window.clearInterval(interval);document.removeEventListener('visibilitychange',visible);window.removeEventListener('focus',visible);window.removeEventListener('online',visible);window.removeEventListener('pageshow',visible);};
 },[role,libraryId,staffId,scope,verifiedAt]);
 return <><PrivateIdentity.Provider value={{role,libraryId,staffId,cacheScope:scope,cacheReady:verifiedScope===scope&&!unavailable}}><div hidden={unavailable}>{children}{role!=='admin'&&<V3Notifications/>}</div></PrivateIdentity.Provider>{unavailable&&<div role="status" className="min-h-screen flex items-center justify-center p-6 text-center"><div><p className="font-bold">Connection unavailable or session verification pending.</p><p className="text-sm">Your login has not been cleared. Reconnect to continue.</p><button className="mt-4 rounded-lg border px-4 py-2" onClick={()=>window.location.reload()}>Retry</button></div></div>}</>;
}
