import { Matrix4, Quaternion, Vector3 } from 'three';
import { PaintingLayers } from './layers.ts';
import { Graph, shapes, type Dot, type Link, type Painting, type PaintingHeader } from './graph.ts';
import type { Brush } from './brush.ts';
import type { ViewState } from './renderer.ts';
import { photoSource, type ReferencePhoto } from './reference-photo.ts';

export type StudySettings={brush?:Brush;view?:ViewState;reference?:ReferencePhoto;layers?:PaintingLayers;referenceLayer?:number};
export type StudyFile=Painting & StudySettings;

const signature=new TextEncoder().encode('CHACAD01');
const photoSignature=new TextEncoder().encode('CHACAD02');
const sculptSignature=new TextEncoder().encode('CHACAD03');
const layerSignature=new TextEncoder().encode('CHACAD04');
const prefixBytes=20,baseNodeBytes=32,sculptNodeBytes=36,edgeBytes=20;
const maxBytes=256*1024*1024;
export function checkSize(bytes:number) {
  if(bytes>maxBytes) throw Error('Painting exceeds the 256 MiB file limit before compression.');
}

// Snapshot only persistent data. IDs stay integers, particles use the graph's
// stored float32s, and link radii retain their original float64 precision.
function fileLayout(graph:Graph,{brush,view,reference}:StudySettings) {
  const placement=reference && {x:reference.x,y:reference.y,scale:reference.scale,opacity:reference.opacity,bytes:reference.source.size};
  const meta=new TextEncoder().encode(JSON.stringify({...graph.header(),brush,view,reference:placement}));
  const nodeBytes=graph.sculptedCount ? sculptNodeBytes : baseNodeBytes;
  const length=prefixBytes+meta.byteLength+graph.dots.count*nodeBytes+graph.links.size*edgeBytes;
  checkSize(length+(reference?.source.size??0));
  return {meta,length,nodeBytes};
}
export function checkReferenceFits(graph:Graph,settings:StudySettings) {
  let total=fileLayout(graph,settings).length+(settings.reference?.source.size??0);
  for(const l of settings.layers?.items.slice(1)??[]) total+=fileLayout(l.graph,{}).length;
  checkSize(total);
}

export function packPainting(graph:Graph,settings:StudySettings):Blob {
  const stack=settings.layers;
  if(stack && (stack.items.length>1 || !stack.active.visible)) {
    const parts:Blob[]=[],layers=[];
    let total=12;
    for(const [i,l] of stack.items.entries()) {
      const options:StudySettings=i===0?{...settings,layers:undefined}:{};
      const size=fileLayout(l.graph,options).length+(options.reference?.source.size??0);
      total+=size;checkSize(total);
      parts.push(packPainting(l.graph,options));
      layers.push({size,visible:l.visible,origin:new Vector3().setFromMatrixPosition(l.frame).toArray(),
        rotation:new Quaternion().setFromRotationMatrix(l.frame).toArray(),zoom:l.zoom,panX:l.panX,panY:l.panY});
    }
    const meta=new TextEncoder().encode(JSON.stringify({layers,active:stack.items.indexOf(stack.active),referenceLayer:settings.referenceLayer??0}));
    checkSize(total+meta.length);
    const prefix=new Uint8Array(12);prefix.set(layerSignature);new DataView(prefix.buffer).setUint32(8,meta.length,true);
    return new Blob([prefix,meta,...parts],{type:'application/octet-stream'});
  }
  const {meta,length,nodeBytes}=fileLayout(graph,settings),dots=graph.dots,edges=graph.links;
  const buffer=new ArrayBuffer(length),bytes=new Uint8Array(buffer),data=new DataView(buffer);
  bytes.set(graph.sculptedCount ? sculptSignature : settings.reference ? photoSignature : signature);
  data.setUint32(8,meta.byteLength,true);data.setUint32(12,dots.count,true);data.setUint32(16,edges.size,true);
  bytes.set(meta,prefixBytes);
  let offset=prefixBytes+meta.byteLength;
  for(const [id,slot] of dots.slots) {
    const start=slot*dots.stride;
    data.setUint32(offset,id,true);
    for(let i=0;i<5;i++) data.setFloat32(offset+4+i*4,dots.data[start+i],true);
    data.setUint32(offset+24,dots.data[start+5],true);
    data.setUint32(offset+28,dots.data[start+6],true);
    if(nodeBytes===sculptNodeBytes) data.setFloat32(offset+32,dots.data[start+7],true);
    offset+=nodeBytes;
  }
  for(const edge of edges.values()) {
    data.setUint32(offset,edge.id,true);data.setUint32(offset+4,edge.a,true);data.setUint32(offset+8,edge.b,true);
    data.setFloat64(offset+12,edge.r,true);offset+=edgeBytes;
  }
  return new Blob(settings.reference ? [buffer,settings.reference.source] : [buffer],{type:'application/octet-stream'});
}

export async function compressPainting(packed:Blob) {
  if(typeof CompressionStream==='undefined') return packed;
  const compressed=await new Response(packed.stream().pipeThrough(new CompressionStream('gzip'))).blob();
  return compressed.size<packed.size ? compressed : packed;
}

async function inflate(file:Blob) {
  if(typeof DecompressionStream==='undefined') throw Error('This browser cannot decompress paintings. Open the file in a browser with gzip support.');
  let size=0;
  const limit=new TransformStream<Uint8Array,Uint8Array>({
    transform(chunk,controller) {
      size+=chunk.byteLength;checkSize(size);controller.enqueue(chunk);
    },
  });
  return new Response(file.stream().pipeThrough(new DecompressionStream('gzip')).pipeThrough(limit)).blob();
}

export async function unpackFile(source:Blob) {
  checkSize(source.size);
  const first=new Uint8Array(await source.slice(0,2).arrayBuffer());
  return first[0]===0x1f && first[1]===0x8b ? inflate(source) : source;
}

function* readNodes(data:DataView,start:number,count:number,nodeBytes:number):Generator<Dot> {
  for(let i=0;i<count;i++) {
    const o=start+i*nodeBytes;
    yield {id:data.getUint32(o,true),x:data.getFloat32(o+4,true),y:data.getFloat32(o+8,true),
      d:data.getFloat32(o+12,true),r:data.getFloat32(o+16,true),tone:data.getFloat32(o+20,true),
      shape:shapes[data.getUint32(o+24,true)],order:data.getUint32(o+28,true),sculpt:nodeBytes===sculptNodeBytes?data.getFloat32(o+32,true):undefined};
  }
}
function* readEdges(data:DataView,start:number,count:number):Generator<Link> {
  for(let i=0;i<count;i++) {
    const o=start+i*edgeBytes;
    yield {id:data.getUint32(o,true),a:data.getUint32(o+4,true),b:data.getUint32(o+8,true),r:data.getFloat64(o+12,true)};
  }
}

async function restore(header:PaintingHeader & StudySettings,nodes:Iterable<Dot>,edges:Iterable<Link>,signal?:AbortSignal):Promise<{graph:Graph;settings:StudySettings}> {
  const work=Graph.restore(header,nodes,edges);
  let deadline=performance.now()+12;
  for(;;) {
    signal?.throwIfAborted();
    const next=work.next();
    if(next.done) return {graph:next.value,settings:{brush:header.brush,view:header.view}};
    if(performance.now()>=deadline) {
      await new Promise(resolve=>setTimeout(resolve,0));
      deadline=performance.now()+12;
    }
  }
}

async function openLayers(file:Blob,prefix:Uint8Array,signal?:AbortSignal) {
  if(prefix.length<12) throw Error('Incomplete layer header.');
  let offset=12+new DataView(prefix.buffer).getUint32(8,true);
  if(offset>file.size) throw Error('Invalid layer header.');
  const {layers,active,referenceLayer}=JSON.parse(await file.slice(12,offset).text());
  const validIndex=(v:number)=>Number.isInteger(v) && v>=0 && v<layers.length;
  if(!Array.isArray(layers) || !validIndex(active) || !validIndex(referenceLayer)) throw Error('Invalid layer selection.');
  let stack:PaintingLayers|undefined,settings:StudySettings={};
  const ids=new Set<string>();
  for(const l of layers) {
    if(!l || !Number.isSafeInteger(l.size) || l.size<prefixBytes || offset+l.size>file.size ||
       typeof l.visible!=='boolean' || !Array.isArray(l.origin) || l.origin.length!==3 ||
       !Array.isArray(l.rotation) || l.rotation.length!==4 || Math.abs(1-Math.hypot(...l.rotation))>0.00001 ||
       ![...l.origin,...l.rotation,l.zoom,l.panX,l.panY].every(Number.isFinite) || l.zoom<=0) throw Error('Invalid layer frame.');
    const section=file.slice(offset,offset+l.size);offset+=l.size;
    const sig=new Uint8Array(await section.slice(0,8).arrayBuffer());
    if(![signature,photoSignature,sculptSignature].some(s=>s.every((b,i)=>sig[i]===b))) throw Error('Invalid layer records.');
    const part=await openPainting(section,signal);
    if(ids.has(part.graph.id)) throw Error('Duplicate layer identity.');
    ids.add(part.graph.id);
    const frame=new Matrix4().makeRotationFromQuaternion(new Quaternion(...l.rotation).normalize()).setPosition(...l.origin as [number,number,number]);
    if(!stack) {
      if(!frame.equals(new Matrix4())) throw Error('Invalid base layer frame.');
      stack=new PaintingLayers(part.graph);settings=part.settings;
      Object.assign(stack.active,{visible:l.visible,zoom:l.zoom,panX:l.panX,panY:l.panY});
    } else stack.items.push({graph:part.graph,frame,visible:l.visible,zoom:l.zoom,panX:l.panX,panY:l.panY});
  }
  if(!stack || offset!==file.size) throw Error('Invalid layer record lengths.');
  stack.select(stack.items[active]);
  return {graph:stack.root,settings:{...settings,layers:stack,referenceLayer}};
}

export async function openPainting(source:Blob|StudyFile,signal?:AbortSignal):Promise<{graph:Graph;settings:StudySettings}> {
  if(source instanceof Blob) {
    const file=await unpackFile(source);
    signal?.throwIfAborted();
    const prefix=new Uint8Array(await file.slice(0,prefixBytes).arrayBuffer());
    if(layerSignature.every((b,i)=>prefix[i]===b)) return openLayers(file,prefix,signal);
    const sculpted=sculptSignature.every((byte,i)=>prefix[i]===byte);
    const nodeBytes=sculpted ? sculptNodeBytes : baseNodeBytes;
    const photoOnly=photoSignature.every((byte,i)=>prefix[i]===byte);
    if(sculpted || photoOnly || signature.every((byte,i)=>prefix[i]===byte)) {
      if(prefix.length!==prefixBytes) throw Error('Incomplete painting header.');
      const header=new DataView(prefix.buffer);
      const metaLength=header.getUint32(8,true),nodes=header.getUint32(12,true),edges=header.getUint32(16,true);
      const start=prefixBytes+metaLength;
      const end=start+nodes*nodeBytes+edges*edgeBytes;
      if(end>file.size) throw Error('Painting record lengths do not match the file.');
      const meta=JSON.parse(await file.slice(prefixBytes,start).text());
      const hasPhoto=photoOnly || (sculpted && meta.reference!==undefined);
      if(!hasPhoto && end!==file.size) throw Error('Painting record lengths do not match the file.');
      let reference:ReferencePhoto|undefined;
      if(hasPhoto) {
        const p=meta?.reference;
        if(!p || !(p.bytes>0) || p.bytes!==file.size-end || ![p.x,p.y,p.scale,p.opacity].every(Number.isFinite) ||
            p.scale<=0 || p.opacity<0 || p.opacity>1) throw Error('Invalid reference image settings.');
        // A Safari IndexedDB Blob can report its logical size while a positive
        // slice reaches an earlier copy of the parent painting. Read the
        // trailing image by its recorded length and give it its own backing.
        const image=await file.slice(-p.bytes).arrayBuffer();
        if(image.byteLength!==p.bytes) throw Error('Invalid reference image length.');
        const source=await photoSource(new Blob([image]));
        reference={source,x:p.x,y:p.y,scale:p.scale,opacity:p.opacity};
      }
      const records=new DataView(await file.slice(start,end).arrayBuffer());
      const loaded=await restore(meta,readNodes(records,0,nodes,nodeBytes),readEdges(records,nodes*nodeBytes,edges),signal);
      if(reference) loaded.settings.reference=reference;
      return loaded;
    }
    source=JSON.parse(await file.text()) as StudyFile;
  }
  if(!Array.isArray(source?.nodes) || !Array.isArray(source.edges)) throw Error('Invalid painting records.');
  checkSize(prefixBytes+source.nodes.length*(source.version===5?sculptNodeBytes:baseNodeBytes)+source.edges.length*edgeBytes);
  return restore(source,source.nodes,source.edges,signal);
}
