import type { Painting } from './graph.ts';
import type { Brush } from './brush.ts';
import type { ViewState } from './renderer.ts';

export type StudyFile = Painting & { brush?: Brush; view?: ViewState };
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
export async function recover():Promise<StudyFile|undefined> {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const req=db.transaction('documents').objectStore('documents').get('current');
    req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error);
  });
}
export async function remember(file:StudyFile) {
  const db=await database();
  return new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('documents','readwrite');
    tx.objectStore('documents').put(file,'current');
    tx.oncomplete=()=>resolve(); tx.onerror=()=>reject(tx.error); tx.onabort=()=>reject(tx.error);
  });
}
export function download(file:StudyFile) {
  const url=URL.createObjectURL(new Blob([JSON.stringify(file)],{type:'application/json'}));
  const a=document.createElement('a');
  a.href=url; a.download=(file.name.trim() || 'Untitled')+'.chacad.json'; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
