import { bandCount, shadeBand } from './shade-depth.ts';
import type { GalleryEntry } from './gallery-collection.ts';

export type SurfaceEffect='plain'|'owl'|'contours'|'custom';
export const finishes={
  matte:{ambient:57,diffuse:43,specular:8,gloss:10,opacity:100},
  metal:{ambient:26,diffuse:34,specular:115,gloss:75,opacity:100},
  glass:{ambient:75,diffuse:18,specular:100,gloss:85,opacity:24}
};
export type BandLook={color:string|null;effect:SurfaceEffect;space:'particle'|'painting';code:string;
  farColor:number;lighting:boolean;finish:keyof typeof finishes} & typeof finishes.matte;
export type MaterialLevel='farColor'|keyof typeof finishes.matte;
export const levelMax:Record<MaterialLevel,number>={farColor:100,ambient:150,diffuse:150,specular:200,gloss:100,opacity:100};
export type GalleryLook=BandLook[];
export type Backdrop='solid'|'spotlight'|'grain';
export type GalleryScene={color:string;backdrop:Backdrop};
export function isScene(scene:unknown):scene is GalleryScene {
  if(!scene || typeof scene!=='object') return false;
  const {color,backdrop}=scene as GalleryScene;
  return typeof color==='string' && /^#[0-9a-f]{6}$/i.test(color) && ['solid','spotlight','grain'].includes(backdrop);
}
export const shaderTemplate=`precision highp float;
uniform vec2 u_resolution;
uniform float u_time;

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float wave = 0.5 + 0.5 * sin(12.0 * uv.x + u_time);
  gl_FragColor = vec4(uv.y, wave, 1.0 - wave, 1.0);
}`;
export function plainBand():BandLook {
  return {color:null,effect:'plain',space:'painting',code:'',farColor:0,lighting:true,finish:'matte',...finishes.matte};
}

// Artwork depth is measured from its original front, including each captured layer's transform.
export function particleDepthRange({batches}:GalleryEntry) {
  let near=Infinity,far=-Infinity;
  for(const {kind,data,stride,frame:m} of batches) {
    if(kind==='link') continue;
    for(let i=0;i<data.length;i+=stride) {
      const depth=m?-(m[2]*data[i]+m[6]*data[i+1]-m[10]*data[i+2]+m[14]):data[i+2];
      near=Math.min(near,depth);far=Math.max(far,depth);
    }
  }
  // Ignore differences smaller than the world-space precision of the vertex shader.
  const span=far-near,tolerance=4*2**-23*Math.max(1,Math.abs(near),Math.abs(far));
  return span>tolerance?{near,inverseSpan:1/span}:{near:0,inverseSpan:0};
}

export function availableBands(item:GalleryEntry) {
  const found=new Set<number>();
  for(const {kind,data,stride} of item.batches) {
    if(kind==='link') continue;
    for(let i=4;i<data.length && found.size<bandCount;i+=stride) found.add(shadeBand(data[i]));
  }
  return [...found].sort((a,b)=>a-b);
}

// Keep small gallery preferences separate from the immutable, often large geometry buffers.
const session=new Map<string,string|null>();
function read(key:string) {
  if(session.has(key)) return session.get(key);
  try {return localStorage.getItem('chacad.gallery.'+key);} catch {return null;}
}
function write(key:string,value:string|null) {
  try {
    if(value===null) localStorage.removeItem('chacad.gallery.'+key);
    else localStorage.setItem('chacad.gallery.'+key,value);
    session.delete(key);return true;
  } catch {session.set(key,value);return false;}
}
export function exampleHidden(id:string) {return read('hidden.'+id)==='1';}
export function hideExample(id:string) {return write('hidden.'+id,'1');}
export function saveLook(id:GalleryEntry['id'],look:GalleryLook|null) {
  const value=look?JSON.stringify(look):null;
  if(typeof id==='number' && id<0) {session.set('look.'+id,value);return false;}
  return write('look.'+id,value);
}
export function normalizeLook(raw:unknown):GalleryLook {
  const stored:Partial<BandLook>[]=Array.isArray(raw)?raw:[];
  return Array.from({length:bandCount},(_,i)=>{
    const s=stored[i],out=plainBand();
    if(!s) return out;
    if(typeof s.color==='string' && /^#[0-9a-f]{6}$/i.test(s.color)) out.color=s.color;
    if(s.effect==='owl' || s.effect==='contours' || s.effect==='custom') out.effect=s.effect;
    if(s.space==='particle') out.space=s.space;
    if(typeof s.code==='string') out.code=s.code;
    if(typeof s.lighting==='boolean') out.lighting=s.lighting;
    if(s.finish==='metal'||s.finish==='glass') out.finish=s.finish;
    for(const key of Object.keys(levelMax) as MaterialLevel[]) {
      const value=s[key];
      if(typeof value==='number' && Number.isFinite(value)) out[key]=Math.max(0,Math.min(levelMax[key],value));
    }
    return out;
  });
}
export function readLook(id:GalleryEntry['id'],fallback?:GalleryLook):GalleryLook {
  try {return normalizeLook(JSON.parse(read('look.'+id)??'null')??fallback);}
  catch {return normalizeLook(fallback);}
}
export function readScene(item:GalleryEntry):GalleryScene|undefined {
  try {
    const scene=JSON.parse(read('scene.'+item.id)??'null');
    if(isScene(scene)) return scene;
  } catch { /* use the saved painting */ }
  return item.lab?.scene;
}
export function saveScene(id:GalleryEntry['id'],scene:GalleryScene|null) {
  const key='scene.'+id,value=scene?JSON.stringify(scene):null;
  if(typeof id==='number' && id<0) {session.set(key,value);return false;}
  return write(key,value);
}
export function readBackdrop():Backdrop {
  const saved=read('backdrop');return saved==='spotlight'||saved==='grain'?saved:'solid';
}
export function saveBackdrop(value:Backdrop) {return write('backdrop',value);}
