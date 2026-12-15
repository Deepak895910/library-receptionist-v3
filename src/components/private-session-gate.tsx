'use client';
import {useEffect,useState,type ReactNode} from 'react';

// The server checks the initial route; this also covers cached navigations and resumed PWAs.
export default function PrivateSessionGate({children,role,libraryId,staffId}:{children:ReactNode;role:string;libraryId:string|null;staffId:string|null}){
 const [unavailable,setUnavailable]=useState(false);
 useEffect(()=>{
  let alive=true,busy=false,hadFailure=false;
  async function check(){
   if(busy||!alive)return;busy=true;
   try{
    const r=await fetch('/api/app-auth',{cache:'no-store',credentials:'same-origin'});
    if(!alive)return;
    if(r.status===401||r.status===403){clearAndExit();return;}
    if(!r.ok){hadFailure=true;setUnavailable(true);return;}
    const {actor}=await r.json();if(!alive)return;
    if(!actor||actor.role!==role||actor.library_id!==libraryId||actor.staff_id!==staffId){clearAndExit();return;}
    if(hadFailure){window.location.reload();return;}
    setUnavailable(false);
   }catch{if(alive){hadFailure=true;setUnavailable(true);}}finally{busy=false;}
  }
  function clearAndExit(){
   setUnavailable(true);
   try{for(const k of Object.keys(localStorage))if(k.startsWith('lib_full_cache_')||k==='active_library_id'||k==='auth_token')localStorage.removeItem(k);sessionStorage.clear();}catch{}
   window.location.replace('/');
  }
  const visible=()=>{if(document.visibilityState==='visible')void check();};
  void check();const interval=window.setInterval(visible,60000);
  document.addEventListener('visibilitychange',visible);window.addEventListener('focus',visible);window.addEventListener('online',visible);window.addEventListener('pageshow',visible);
  return()=>{alive=false;window.clearInterval(interval);document.removeEventListener('visibilitychange',visible);window.removeEventListener('focus',visible);window.removeEventListener('online',visible);window.removeEventListener('pageshow',visible);};
 },[role,libraryId,staffId]);
 return <><div hidden={unavailable}>{children}</div>{unavailable&&<div role="status" className="min-h-screen flex items-center justify-center p-6 text-center"><div><p className="font-bold">Connection unavailable or session verification pending.</p><p className="text-sm">Your login has not been cleared. Reconnect to continue.</p><button className="mt-4 rounded-lg border px-4 py-2" onClick={()=>window.location.reload()}>Retry</button></div></div>}</>;
}
