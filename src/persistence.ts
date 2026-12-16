import type { StudyFile } from './painting-file.ts';
let dbPromise:Promise<IDBDatabase> | undefined;
function database() {
  if(!dbPromise) dbPromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open('spatial-paint',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('documents');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  return dbPromise;
}
export async function recover():Promise<Blob|StudyFile|undefined> {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const req=db.transaction('documents').objectStore('documents').get('current');
    req.onsuccess=()=>{
      const value=req.result;
      resolve(value instanceof ArrayBuffer ? new Blob([value],{type:'application/octet-stream'}) : value);
    };
    req.onerror=()=>reject(req.error);
  });
}
let pendingSave:Promise<void>=Promise.resolve();
export function remember(file:Blob) {
  // Flatten before IndexedDB serialization. WebKit can store the entire
  // backing painting when a composite Blob contains a reference-image slice.
  const save=pendingSave.then(async()=>{
    const bytes=await file.arrayBuffer();
    if(bytes.byteLength!==file.size) throw Error('Incomplete local painting snapshot.');
    const db=await database();
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('documents','readwrite');
      tx.objectStore('documents').put(bytes,'current');
      tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); tx.onabort=()=>reject(tx.error);
    });
  });
  pendingSave=save.catch(()=>{});
  return save;
}
export function download(file:Blob,name:string,extension:'.chacad'|'.chalab'='.chacad') {
  const url=URL.createObjectURL(file);
  const a=document.createElement('a');
  a.href=url; a.download=(name.trim() || 'Untitled')+extension; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
