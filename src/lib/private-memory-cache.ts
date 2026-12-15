// Browser-only, short-lived snapshots. No disk storage or server-side shared cache.
const TTL = 30_000;
type Entry = {value: unknown; expires: number; timer: ReturnType<typeof setTimeout>};
const entries = new Map<string, Entry>();
let generation = 0;
let pendingWrites=0;
const keys = ['students','collect','admission','photo','discount','edit_profile','inquiries','inquiry_delete'];
export function privateCacheScope(role: string, libraryId: string | null, staffId: string | null, permissions: Record<string,unknown> = {}) {
  return JSON.stringify([role,libraryId,staffId,...keys.map(k=>permissions[k]===true)]);
}
export function cacheGeneration(){return generation;}
function remove(key:string){const e=entries.get(key);if(e)clearTimeout(e.timer);entries.delete(key);}
export function clearPrivateMemory(){generation++;for(const key of entries.keys())remove(key);}
export function readPrivateMemory<T>(scope:string|undefined,resource:string):T|undefined {
  if(typeof window==='undefined'||!scope||pendingWrites>0)return;
  const key=JSON.stringify([scope,resource]);const e=entries.get(key);
  if(!e)return;if(e.expires<=Date.now()){remove(key);return;}
  return e.value as T;
}
export function writePrivateMemory(scope:string|undefined,resource:string,value:unknown,started:number){
  if(typeof window==='undefined'||!scope||started!==generation||pendingWrites>0)return;
  const key=JSON.stringify([scope,resource]);remove(key);
  // Bounded memory; even idle tabs release references after TTL.
  if(entries.size>=8){const oldest=entries.keys().next().value;if(oldest!==undefined)remove(oldest);}
  entries.set(key,{value,expires:Date.now()+TTL,timer:setTimeout(()=>remove(key),TTL)});
}
export function privateMutation(input:RequestInfo|URL,init?:RequestInit){
  // Invalidate before and after every write, including failed/ambiguous responses.
  pendingWrites++;clearPrivateMemory();return Promise.resolve().then(()=>fetch(input,init)).finally(()=>{pendingWrites--;clearPrivateMemory();});
}
