import type { GalleryBatch, GalleryLabSettings, GalleryModel } from './gallery-collection.ts';
import { isScene, normalizeLook } from './gallery-look.ts';
import { shapes } from './graph.ts';
import { checkSize, compressPainting, unpackFile } from './painting-file.ts';
import { bandCount } from './shade-depth.ts';
import type { ArtworkBounds, TurntableView } from './turntable.ts';

// Versioned lab snapshot: JSON presentation and batch layout, followed by little-endian floats.
const magic='CHALAB01',prefixSize=12;
const littleEndian=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
function finiteList(value:unknown,size:number):value is number[] {
  return Array.isArray(value) && value.length===size && value.every(Number.isFinite);
}
function validView(v:TurntableView) {
  return v && finiteList(v.eye,3) && finiteList(v.target,3) && v.eye.some((x,i)=>x!==v.target[i]) &&
    Number.isFinite(v.zoom) && v.zoom>=.1 && v.zoom<=30 && typeof v.paused==='boolean';
}
function validBounds(b:ArtworkBounds) {
  return b && [b.minX,b.minY,b.minZ,b.maxX,b.maxY,b.maxZ].every(Number.isFinite) &&
    b.minX<=b.maxX && b.minY<=b.maxY && b.minZ<=b.maxZ;
}

export async function saveLabFile(item:GalleryModel,lab:GalleryLabSettings) {
  const batches=item.batches.map(({kind,frame,data,stride})=>({kind,frame,count:data.length/stride}));
  const meta=new TextEncoder().encode(JSON.stringify({name:item.name,background:item.background,bounds:item.bounds,batches,lab}));
  checkSize(prefixSize+meta.length+item.batches.reduce((n,b)=>n+b.data.byteLength,0));
  const prefix=new Uint8Array(prefixSize);prefix.set(new TextEncoder().encode(magic));
  new DataView(prefix.buffer).setUint32(8,meta.length,true);
  const parts:BlobPart[]=[prefix,meta];
  for(const {data} of item.batches) {
    if(littleEndian) parts.push(data);
    else {
      const view=new DataView(new ArrayBuffer(data.byteLength));
      for(let i=0;i<data.length;i++) view.setFloat32(i*4,data[i],true);
      parts.push(view.buffer);
    }
  }
  return compressPainting(new Blob(parts,{type:'application/octet-stream'}));
}

export async function openLabFile(source:Blob,signal?:AbortSignal):Promise<GalleryModel & {lab:GalleryLabSettings}> {
  const file=await unpackFile(source);
  signal?.throwIfAborted();
  const prefix=await file.slice(0,prefixSize).arrayBuffer();
  if(prefix.byteLength!==prefixSize || new TextDecoder().decode(prefix.slice(0,8))!==magic) throw Error('Unrecognized .chalab version.');
  let offset=prefixSize+new DataView(prefix).getUint32(8,true);
  if(offset>file.size) throw Error('Incomplete .chalab header.');
  const {name,background,bounds,batches:layout,lab}=JSON.parse(await file.slice(prefixSize,offset).text());
  if(typeof name!=='string' || !isScene({color:background,backdrop:'solid'}) || !validBounds(bounds) ||
    !Array.isArray(layout) || !isScene(lab?.scene) || !validView(lab.view) ||
    !Array.isArray(lab.look) || lab.look.length!==bandCount || !lab.look.every((v:unknown)=>v && typeof v==='object')) {
    throw Error('Invalid painting or lab settings.');
  }
  const batches:GalleryBatch[]=[];
  for(const batch of layout) {
    signal?.throwIfAborted();
    if(!batch || (batch.kind!=='link' && !shapes.includes(batch.kind)) || !Number.isSafeInteger(batch.count) || batch.count<=0 ||
      (batch.frame!==undefined && !finiteList(batch.frame,16))) throw Error('Invalid .chalab geometry batch.');
    const {kind,count,frame}=batch,stride=kind==='link'?11:6;
    const end=offset+count*stride*4;
    if(end>file.size) throw Error('Incomplete .chalab geometry.');
    const buffer=await file.slice(offset,end).arrayBuffer();
    if(buffer.byteLength!==end-offset) throw Error('Incomplete .chalab geometry.');
    const data=new Float32Array(buffer);
    if(!littleEndian) {
      const view=new DataView(buffer);
      for(let i=0;i<data.length;i++) data[i]=view.getFloat32(i*4,true);
    }
    // Yield between chunks of large paintings so a cancelled import can unwind.
    const step=stride*32768;
    for(let i=0;i<data.length;i+=step) {
      if(i) {await new Promise(resolve=>setTimeout(resolve,0));signal?.throwIfAborted();}
      if(!data.subarray(i,i+step).every(Number.isFinite)) throw Error('Invalid .chalab coordinates.');
    }
    batches.push({kind,stride,frame,data});offset=end;
  }
  if(offset!==file.size) throw Error('Unexpected data after .chalab geometry.');
  return {name,background,bounds,batches,lab:{scene:lab.scene,view:lab.view,look:normalizeLook(lab.look)}};
}
