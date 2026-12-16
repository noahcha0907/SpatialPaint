import { Box3, Vector3 } from 'three';
import type { PaintingLayers } from './layers.ts';
import { shapes, type Graph, type MarkShape } from './graph.ts';
import { artworkBounds, type ArtworkBounds, type TurntableView } from './turntable.ts';
import type { GalleryLook, GalleryScene } from './gallery-look.ts';

export type GalleryBatch={kind:MarkShape|'link';stride:number;data:Float32Array<ArrayBuffer>;frame?:number[]};
export type GalleryLabSettings={look:GalleryLook;scene:GalleryScene;view:TurntableView};
export type GalleryModel={name:string;background:string;bounds:ArtworkBounds;batches:GalleryBatch[];lab?:GalleryLabSettings};
export type GalleryItem=GalleryModel & {id:number};
export type GalleryEntry=GalleryModel & {id:number|string};

export function galleryModel(graph:Graph,filename:string,background:string,layers?:PaintingLayers):GalleryModel {
  const batches:GalleryBatch[]=[];
  const box=new Box3();
  for(const l of layers?.items??[{graph,frame:undefined,visible:true}]) {
    if(!l.visible) continue;
    for(const [i,records] of [l.graph.segments,...l.graph.solids].entries()) {
      if(records.count) batches.push({kind:i===0?'link':shapes[i-1],stride:records.stride,
        frame:l.frame?.toArray(),data:records.data.slice(0,records.count*records.stride)});
    }
    if(l.graph.dots.count) {
      const b=artworkBounds(l.graph);
      const local=new Box3(new Vector3(b.minX,b.minY,b.minZ),new Vector3(b.maxX,b.maxY,b.maxZ));
      box.union(l.frame?local.applyMatrix4(l.frame):local);
    }
  }
  const bounds=box.isEmpty()?artworkBounds(graph):{minX:box.min.x,minY:box.min.y,minZ:box.min.z,maxX:box.max.x,maxY:box.max.y,maxZ:box.max.z};
  const name=graph.name.trim();
  return {name:name && name!=='Untitled'?name:filename.replace(/\.chacad$/i,'')||'Untitled',
    background,bounds,batches};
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
