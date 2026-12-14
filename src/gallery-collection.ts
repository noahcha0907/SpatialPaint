import { shapes, type Graph, type MarkShape } from './graph.ts';
import { artworkBounds, type ArtworkBounds } from './turntable.ts';

export type GalleryBatch={kind:MarkShape|'link';stride:number;data:Float32Array};
export type GalleryModel={name:string;background:string;bounds:ArtworkBounds;batches:GalleryBatch[]};
export type GalleryItem=GalleryModel & {id:number};
export type GalleryEntry=GalleryModel & {id:number|string};

export function galleryModel(graph:Graph,filename:string,background:string):GalleryModel {
  const batches:GalleryBatch[]=[];
  for(const [i,records] of [graph.segments,...graph.solids].entries()) {
    if(records.count) batches.push({kind:i===0?'link':shapes[i-1],stride:records.stride,
      data:records.data.slice(0,records.count*records.stride)});
  }
  const name=graph.name.trim();
  return {name:name && name!=='Untitled'?name:filename.replace(/\.chacad$/i,'')||'Untitled',
    background,bounds:artworkBounds(graph),batches};
}

// A separate database lets existing editor tabs keep their autosave connection.
let connection:Promise<IDBDatabase>|undefined;
function database() {
  if(!connection) {
    connection=new Promise<IDBDatabase>((resolve,reject)=>{
      const req=indexedDB.open('chacad-gallery',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('paintings',{keyPath:'id',autoIncrement:true});
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result;
        db.onversionchange=()=>{db.close();connection=undefined;};
        resolve(db);
      };
    }).catch(error=>{connection=undefined;throw error;});
  }
  return connection;
}
async function transact<T>(mode:IDBTransactionMode,action:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T> {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('paintings',mode),req=action(tx.objectStore('paintings'));
    tx.oncomplete=()=>resolve(req.result);
    tx.onabort=()=>reject(tx.error??Error('Gallery storage is unavailable.'));
  });
}
// Keep imports viewable even when private browsing or a full disk prevents a write.
const sessionItems=new Map<number,GalleryItem>();
let nextSessionId=-1;
export async function readGallery() {
  let saved:GalleryItem[]=[];
  let unavailable=false;
  try {saved=await transact('readonly',store=>store.getAll());}
  catch { unavailable=true; }
  return {items:[...saved,...sessionItems.values()],unavailable};
}
export async function addGalleryModel(model:GalleryModel):Promise<GalleryItem> {
  try {
    const id=Number(await transact('readwrite',store=>store.add(model)));
    return {...model,id};
  } catch {
    const item={...model,id:nextSessionId--};
    sessionItems.set(item.id,item);return item;
  }
}
export async function removeGalleryModel(id:number) {
  if(id<0) sessionItems.delete(id);
  else await transact('readwrite',store=>store.delete(id));
}
