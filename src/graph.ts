import { plateDepthLimits } from './plate.ts';

export const shapes = ['sphere', 'cube', 'prism', 'star'] as const;
export type MarkShape = typeof shapes[number];
export type Dot = { id:number; x:number; y:number; d:number; r:number; tone:number; shape:MarkShape; order:number; sculpt?:number };
export type Link = { id: number; a: number; b: number; r: number };
type RecordChange<T> = { before?: T; after?: T };
type Delta = { dots: Map<number, RecordChange<Dot>>; links: Map<number, RecordChange<Link>> };
export type Painting = {
  version: 1|2|3|4|5|6; id: string; revision: string; name: string; width: number; height: number;
  depthSpan: number; units: 'document'; tone: 'srgb'; nodes: Dot[]; edges: Link[];
};
export type PaintingHeader=Omit<Painting,'nodes'|'edges'>;
export const cellSize = 24;
const cellKey = (x: number, y: number) => x + ',' + y;
const pair = (a: number, b: number) => a < b ? a + ':' + b : b + ':' + a;
const validId = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff;
const positive = (value: number) => Number.isFinite(value) && value >= 0.00001 && value <= 100000;
const newDelta = (): Delta => ({dots: new Map(), links: new Map()});
// Sample the center, interior and rim of the incoming authoring footprint.
const coverageProbes = [[0,0], ...[0.5,0.95].flatMap((radius,ring)=>
  Array.from({length:8},(_,i)=>{
    const angle=(i+ring/2)*Math.PI/4;
    return [radius*Math.cos(angle),radius*Math.sin(angle)];
  }))];
const inFrontOf=(p:Dot,q:Dot)=>p.d<q.d ||
  (p.d===q.d && (p.order>q.order || (p.order===q.order && p.id>q.id)));

// Nearest centerline depth under a projected brush disk. A point probe uses
// the same projection with radius zero. Link caps retain their endpoint depth.
export function linkDepthUnderDisk(a:Pick<Dot,'x'|'y'|'d'>,b:Pick<Dot,'x'|'y'|'d'>,width:number,x:number,y:number,r:number) {
  const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
  if(length<0.00001) return Math.hypot(x-a.x,y-a.y)<=r+width ? Math.min(a.d,b.d) : Infinity;
  const along=((x-a.x)*dx+(y-a.y)*dy)/length,across=Math.abs((y-a.y)*dx-(x-a.x)*dy)/length;
  const beyond=Math.max(0,-along,along-length);
  if(beyond*beyond+across*across>(r+width)**2) return Infinity;
  const gap=Math.max(0,across-width),reach=Math.sqrt(Math.max(0,r*r-gap*gap));
  const t=Math.max(0,Math.min(1,(along+(a.d<=b.d ? -reach : reach))/length));
  return a.d+(b.d-a.d)*t;
}

function noise(id:number,salt:number) {
  let n=Math.imul(id ^ salt, 0x85ebca6b);
  n=Math.imul(n ^ n>>>13, 0xc2b2ae35);
  return ((n ^ n>>>16)>>>0)/4294967296;
}

// Two independent uniforms give a triangular band. Reflect overflow to keep
// black and white lively without piling samples onto a clipped depth plane.
export function paintDepth(id:number,tone:number,spread:number,span:number) {
  const z=tone+spread*(noise(id,0x5da1)-noise(id,0xb954));
  return (z<0 ? -z : z>1 ? 2-z : z)*span;
}

// Conservative world-space bounds for a whole instanced draw. Edits can
// expand a box cheaply. A deletion may leave it loose, which is safe to cull.
export class DrawBounds {
  minX=Infinity;minY=Infinity;minZ=Infinity;
  maxX=-Infinity;maxY=-Infinity;maxZ=-Infinity;
  revision=0;
  include(x:number,y:number,depth:number,r:number) {
    const z=-depth;
    if(x-r>=this.minX && y-r>=this.minY && z-r>=this.minZ &&
       x+r<=this.maxX && y+r<=this.maxY && z+r<=this.maxZ) return;
    this.minX=Math.min(this.minX,x-r);this.maxX=Math.max(this.maxX,x+r);
    this.minY=Math.min(this.minY,y-r);this.maxY=Math.max(this.maxY,y+r);
    this.minZ=Math.min(this.minZ,z-r);this.maxZ=Math.max(this.maxZ,z+r);
    this.revision++;
  }
}

// Dense numeric slots feed the GPU directly. Persistent references always use IDs.
export class PackedRecords {
  stride: number;
  data: Float32Array;
  ids = new Uint32Array(256);
  slots = new Map<number, number>();
  dirtyStart = Infinity;
  dirtyEnd = 0;
  constructor(stride: number) { this.stride = stride; this.data = new Float32Array(256 * stride); }
  get count() { return this.slots.size; }
  write(id: number, values: number[]) {
    let slot = this.slots.get(id);
    if (slot === undefined) {
      slot = this.count;
      if (slot === this.ids.length) {
        const ids = new Uint32Array(slot * 2);
        const data = new Float32Array(slot * 2 * this.stride);
        ids.set(this.ids); data.set(this.data);
        this.ids = ids; this.data = data;
      }
      this.ids[slot] = id;
      this.slots.set(id, slot);
    }
    this.data.set(values, slot * this.stride);
    this.mark(slot);
  }
  remove(id: number) {
    const slot = this.slots.get(id);
    if (slot === undefined) return;
    const last = this.count - 1;
    if (slot !== last) {
      this.data.copyWithin(slot * this.stride, last * this.stride, (last + 1) * this.stride);
      this.ids[slot] = this.ids[last]; this.slots.set(this.ids[slot], slot);
      this.mark(slot);
    }
    this.slots.delete(id);
  }
  private mark(slot: number) {
    this.dirtyStart = Math.min(this.dirtyStart, slot);
    this.dirtyEnd = Math.max(this.dirtyEnd, slot + 1);
  }
}

export class Graph {
  foreignDepth?: (x:number,y:number,r:number)=>number;
  id = crypto.randomUUID() as string;
  revision = crypto.randomUUID() as string;
  name = 'Untitled';
  width = 720; height = 720; depthSpan = 220;
  dots = new PackedRecords(8); // XY, ink depth, radius, tone, shape, paint order, sculpt offset
  sculptedCount=0;
  solids = shapes.map(()=>new PackedRecords(6)); // XY, depth, radius, tone, rotation
  solidBounds=shapes.map(()=>new DrawBounds());
  linkBounds=new DrawBounds();
  segments = new PackedRecords(11); // ink endpoints, radius, tones, sculpted endpoint depths
  paintOrder = 0;
  private inkOrderDirty=false;
  private compareInkSlots(a:number,b:number) {
    const {data,stride,ids}=this.dots;
    return data[a*stride+6]-data[b*stride+6] || ids[a]-ids[b];
  }
  private checkInkOrder(slot:number) {
    if(slot>0 && this.compareInkSlots(slot-1,slot)>0 ||
       slot+1<this.dots.count && this.compareInkSlots(slot,slot+1)>0) this.inkOrderDirty=true;
  }
  // The depth buffer resolves overlaps. Submit coplanar marks in paint order
  // so ties also survive erasing, undoing, and reopening a document.
  prepareInkOrder() {
    if(!this.inkOrderDirty) return;
    const {count,stride,data,ids,slots}=this.dots;
    const sorted=Array.from({length:count},(_,i)=>i).sort((a,b)=>this.compareInkSlots(a,b));
    const records=new Float32Array(count*stride),orderedIds=new Uint32Array(count);
    for(let i=0;i<count;i++) {
      const from=sorted[i],id=ids[from];
      for(let j=0;j<stride;j++) records[i*stride+j]=data[from*stride+j];
      orderedIds[i]=id;slots.set(id,i);
    }
    data.set(records);ids.set(orderedIds);
    this.dots.dirtyStart=0;this.dots.dirtyEnd=count;
    this.inkOrderDirty=false;
  }
  private maxDepth = 0;
  private minDepth = 0;
  private extentDirty = false;
  private updateDepthBounds() {
    if(this.extentDirty) {
      this.maxDepth=0;this.minDepth=0;
      for(let i=0;i<this.dots.count*this.dots.stride;i+=this.dots.stride) {
        this.minDepth=Math.min(this.minDepth,this.dots.data[i+2]);
        this.maxDepth=Math.max(this.maxDepth,this.dots.data[i+2]+this.dots.data[i+3]);
      }
      this.extentDirty=false;
    }
  }
  get frontDepth() {this.updateDepthBounds();return this.minDepth;}
  get depthExtent() {
    this.updateDepthBounds();return Math.max(this.depthSpan,this.maxDepth);
  }
  links = new Map<number, Link>();
  private adjacency = new Map<number, Set<number>>();
  private pairs = new Set<string>();
  private cells = new Map<string, Set<number>>();
  private footprints = new Map<string, Set<number>>();
  private largeDots = new Set<number>();
  private edgeCells = new Map<string, Set<number>>();
  private edgeKeys = new Map<number, string[]>();
  private broadEdges = new Set<number>();
  private nextDot = 1;
  private nextLink = 1;
  private stroke?: Delta;
  private past: Delta[] = [];
  private future: Delta[] = [];
  private historyBytes = 0;
  get drawing() { return !!this.stroke; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  node(id: number): Dot | undefined {
    const slot = this.dots.slots.get(id);
    if (slot === undefined) return;
    const i = slot * this.dots.stride, a = this.dots.data;
    return {id, x:a[i], y:a[i+1], d:a[i+2], r:a[i+3],tone:a[i+4],shape:shapes[a[i+5]],order:a[i+6],...(a[i+7]?{sculpt:a[i+7]}:{})};
  }
  begin() { if (this.stroke) throw Error('Finish the current gesture first.'); this.stroke = newDelta(); }
  private track<T>(map: Map<number, RecordChange<T>> | undefined, id: number, before?: T, after?: T) {
    if (!map) return;
    const change = map.get(id);
    if (change) change.after = after;
    else map.set(id, {before, after});
  }
  private bucket(index: Map<string, Set<number>>, key: string, id: number, add: boolean) {
    let bucket = index.get(key);
    if (add) {
      if (!bucket) { bucket = new Set(); index.set(key, bucket); }
      bucket.add(id);
    } else if (bucket) {
      bucket.delete(id);
      if (!bucket.size) index.delete(key);
    }
  }
  private dotCell(p: Dot) { return cellKey(Math.floor(p.x / cellSize), Math.floor(p.y / cellSize)); }
  private indexFootprint(p:Dot,add:boolean) {
    if(p.r>cellSize*3) {
      if(add) this.largeDots.add(p.id); else this.largeDots.delete(p.id);
      return;
    }
    for(let x=Math.floor((p.x-p.r)/cellSize);x<=Math.floor((p.x+p.r)/cellSize);x++)
      for(let y=Math.floor((p.y-p.r)/cellSize);y<=Math.floor((p.y+p.r)/cellSize);y++)
        this.bucket(this.footprints,cellKey(x,y),p.id,add);
  }
  private put(p: Dot) {
    const old = this.node(p.id);
    const shape=shapes.indexOf(p.shape);
    const offset=Math.fround(p.sculpt??0),depth=Math.fround(p.d+offset);
    this.sculptedCount+=Number(!!offset)-Number(!!old?.sculpt);
    this.dots.write(p.id, [p.x,p.y,p.d,p.r,p.tone,shape,p.order,offset]);
    if(!this.inkOrderDirty && (!old || old.order!==p.order)) this.checkInkOrder(this.dots.slots.get(p.id)!);
    this.solids[shape].write(p.id,[p.x,p.y,depth,p.r,p.tone,noise(p.id,0x71fe)*2*Math.PI]);
    this.paintOrder=Math.max(this.paintOrder,p.order);
    const stored = this.node(p.id)!;
    this.solidBounds[shape].include(stored.x,stored.y,depth,stored.r);
    if(old && old.d+old.r===this.maxDepth && stored.d+stored.r<this.maxDepth) this.extentDirty=true;
    if(old && old.d<0 && old.d===this.minDepth && stored.d>old.d) this.extentDirty=true;
    this.minDepth=Math.min(this.minDepth,stored.d);
    this.maxDepth=Math.max(this.maxDepth,stored.d+stored.r);
    const key = this.dotCell(stored);
    if(!old || old.x!==stored.x || old.y!==stored.y || old.r!==stored.r) {
      if(old) this.indexFootprint(old,false);
      this.indexFootprint(stored,true);
    }
    if (!old || this.dotCell(old) !== key) {
      if (old) this.bucket(this.cells, this.dotCell(old), p.id, false);
      this.bucket(this.cells, key, p.id, true);
    }
    this.nextDot = Math.max(this.nextDot, p.id + 1);
    for (const edge of this.adjacency.get(p.id) ?? []) this.syncEdge(this.links.get(edge)!, !!old && (old.x!==stored.x || old.y!==stored.y));
  }
  private drop(id: number) {
    const p = this.node(id);
    if (!p) return;
    if(p.sculpt) this.sculptedCount--;
    if(p.d+p.r===this.maxDepth || (p.d<0 && p.d===this.minDepth)) this.extentDirty=true;
    this.bucket(this.cells, this.dotCell(p), id, false);
    this.indexFootprint(p,false);
    this.solids[shapes.indexOf(p.shape)].remove(id);
    const slot=this.dots.slots.get(id)!;
    this.dots.remove(id);
    if(!this.inkOrderDirty && slot<this.dots.count) this.checkInkOrder(slot);
  }
  private syncEdge(edge: Link, reindex: boolean) {
    const a = this.node(edge.a)!, b = this.node(edge.b)!;
    const da=Math.fround(a.d+(a.sculpt??0)),db=Math.fround(b.d+(b.sculpt??0));
    this.segments.write(edge.id, [a.x,a.y,a.d,b.x,b.y,b.d,edge.r,a.tone,b.tone,da,db]);
    const radius=Math.fround(edge.r);
    this.linkBounds.include(a.x,a.y,da,radius);this.linkBounds.include(b.x,b.y,db,radius);
    if (!reindex) return;
    for (const key of this.edgeKeys.get(edge.id) ?? []) this.bucket(this.edgeCells,key,edge.id,false);
    // Most painted links fit in one or two cells. Index their tight bounds
    // directly instead of storing a ring of unused neighbors per link.
    const x0=Math.floor((Math.min(a.x,b.x)-edge.r)/cellSize),x1=Math.floor((Math.max(a.x,b.x)+edge.r)/cellSize);
    const y0=Math.floor((Math.min(a.y,b.y)-edge.r)/cellSize),y1=Math.floor((Math.max(a.y,b.y)+edge.r)/cellSize);
    if((x1-x0+1)*(y1-y0+1)<=9) {
      const keys:string[]=[];
      for(let x=x0;x<=x1;x++) for(let y=y0;y<=y1;y++) {
        const key=cellKey(x,y);
        keys.push(key);this.bucket(this.edgeCells,key,edge.id,true);
      }
      this.broadEdges.delete(edge.id);this.edgeKeys.set(edge.id,keys);return;
    }
    // Sampling every half-cell plus a radius margin conservatively covers diagonals.
    const steps = Math.max(1, Math.ceil(2 * Math.hypot(a.x-b.x, a.y-b.y) / cellSize));
    const margin = Math.ceil(edge.r / cellSize), keys = new Set<string>();
    if(steps*(margin*2+1)**2>2048) {
      this.edgeKeys.delete(edge.id); this.broadEdges.add(edge.id); return;
    }
    this.broadEdges.delete(edge.id);
    for (let i=0; i<=steps; i++) {
      const x = Math.floor((a.x+(b.x-a.x)*i/steps)/cellSize);
      const y = Math.floor((a.y+(b.y-a.y)*i/steps)/cellSize);
      for (let u=x-margin; u<=x+margin; u++)
        for (let v=y-margin; v<=y+margin; v++) keys.add(cellKey(u,v));
    }
    for (const key of keys) this.bucket(this.edgeCells,key,edge.id,true);
    this.edgeKeys.set(edge.id, [...keys]);
  }
  private attach(edge: Link) {
    this.links.set(edge.id, edge); this.pairs.add(pair(edge.a,edge.b));
    for (const id of [edge.a,edge.b]) {
      if (!this.adjacency.has(id)) this.adjacency.set(id,new Set());
      this.adjacency.get(id)!.add(edge.id);
    }
    this.nextLink = Math.max(this.nextLink,edge.id+1);
    this.syncEdge(edge,true);
  }
  private detach(edge: Link) {
    this.links.delete(edge.id); this.pairs.delete(pair(edge.a,edge.b));
    for (const id of [edge.a,edge.b]) {
      const set = this.adjacency.get(id)!;
      set.delete(edge.id); if (!set.size) this.adjacency.delete(id);
    }
    for (const key of this.edgeKeys.get(edge.id) ?? []) this.bucket(this.edgeCells,key,edge.id,false);
    this.edgeKeys.delete(edge.id); this.segments.remove(edge.id);
    this.broadEdges.delete(edge.id);
  }
  add(x:number,y:number,d:number,r:number,shape:MarkShape='sphere',tone=d/this.depthSpan,order=0) {
    if (!validId(this.nextDot)) throw Error('Node ID limit reached.');
    const p = {id:this.nextDot,x,y,d,r,shape,tone,order};
    this.put(p); this.track(this.stroke?.dots,p.id,undefined,this.node(p.id)); return p.id;
  }
  connect(a: number,b: number,r = 1) {
    if (a===b || this.pairs.has(pair(a,b)) || !this.dots.slots.has(a) || !this.dots.slots.has(b)) return;
    if (!validId(this.nextLink)) throw Error('Edge ID limit reached.');
    const edge = {id:this.nextLink,a,b,r};
    this.attach(edge); this.track(this.stroke?.links,edge.id,undefined,edge);
  }
  degree(id: number) { return this.adjacency.get(id)?.size ?? 0; }
  hasLink(a:number,b:number) { return this.pairs.has(pair(a,b)); }
  changeEdgeRadius(id:number,r:number) {
    const before=this.links.get(id);
    if(!before || before.r===r || !positive(r)) return;
    const after={...before,r};
    this.links.set(id,after);
    this.syncEdge(after,true);
    this.track(this.stroke?.links,id,before,after);
  }
  changeDepth(id:number,d:number,tone:number|'preserve'=d/this.depthSpan,order?:number) {
    const p = this.node(id);
    if (!p) return;
    const nextTone=tone==='preserve' ? p.tone : tone;
    if (p.d===Math.fround(d) && p.tone===Math.fround(nextTone) && (order??p.order)===p.order) return;
    this.put({...p,d,tone:nextTone,order:order??p.order}); this.track(this.stroke?.dots,id,p,this.node(id));
  }
  sculptDepth(id:number,depth:number) {
    const before=this.node(id);
    if(!before) return;
    const offset=Math.fround(depth-before.d);
    if(offset===(before.sculpt??0)) return;
    this.put({...before,sculpt:offset});
    this.track(this.stroke?.dots,id,before,this.node(id));
  }
  private repaintAt(x:number,y:number,tone:number,spread:number,order:number) {
    let top:Dot|undefined;
    const hits:Dot[]=[];
    const consider=(id:number)=>{
      // Resolve visibility against the start of this stroke. A moved dot or a
      // fresh deposit must not change which original object another hit selects.
      const change=this.stroke?.dots.get(id);
      const p=change ? change.before : this.node(id);
      if(!p || (x-p.x)**2+(y-p.y)**2>p.r*p.r) return;
      hits.push(p);
      if(!top || inFrontOf(p,top)) top=p;
    };
    this.footprints.get(cellKey(Math.floor(x/cellSize),Math.floor(y/cellSize)))?.forEach(consider);
    this.largeDots.forEach(consider);
    if(!top) return;
    const d=paintDepth(top.id,tone,spread,this.depthSpan);
    // Moving the visible mark back can uncover another dark mark on this ray.
    // Repaint those intervening centers, leaving deeper layers available to orbit.
    for(const p of hits) {
      if(p.id===top.id || p.d<=d)
        this.changeDepth(p.id,paintDepth(p.id,tone,spread,this.depthSpan),tone,order);
    }
  }
  repaintAlong(x:number,y:number,endX:number,endY:number,r:number,tone:number,spread:number,order:number) {
    const dx=endX-x,dy=endY-y,length2=dx*dx+dy*dy;
    const candidates=new Set(this.largeDots);
    // Short bounds cover the swept disk without scanning a long diagonal's
    // entire bounding rectangle. Each candidate receives an exact distance test.
    const steps=Math.max(1,Math.ceil(Math.sqrt(length2)/Math.max(r,cellSize)));
    const reach=r+Math.max(Math.abs(dx),Math.abs(dy))/(2*steps);
    for(let i=0;i<steps;i++) {
      const t=(i+0.5)/steps;
      this.visit(this.footprints,x+dx*t,y+dy*t,reach,id=>candidates.add(id));
    }
    for(const id of candidates) {
      const p=this.node(id)!;
      if(p.order===order && p.tone===Math.fround(tone)) continue;
      const t=length2 ? Math.max(0,Math.min(1,((p.x-x)*dx+(p.y-y)*dy)/length2)) : 0;
      const vx=x+t*dx-p.x,vy=y+t*dy-p.y,distance=Math.hypot(vx,vy);
      if(distance>r+p.r) continue;
      // If only the edge of a disk was brushed, pick within the intersection.
      const offset=distance>r ? (distance-r)/distance : 0;
      this.repaintAt(p.x+vx*offset,p.y+vy*offset,tone,spread,order);
    }
  }
  *scanOverlappingDots(x:number,y:number,r:number,hit:(p:Dot)=>void) {
    const seen=new Set<number>();
    const buckets=(2*r/cellSize+2)**2>Math.max(64,this.dots.count)
      ? [this.dots.slots.keys()] : this.buckets(this.footprints,x,y,r);
    let work=0;
    for(const groups of [[this.largeDots],buckets]) for(const group of groups) for(const id of group) {
      if(++work%512===0) yield;
      if(seen.has(id)) continue;
      seen.add(id);
      const p=this.node(id)!;
      if((p.x-x)**2+(p.y-y)**2<=(p.r+r)**2) hit(p);
    }
  }
  overlappingDots(x:number,y:number,r:number) {
    const hits:Dot[]=[];
    const scan=this.scanOverlappingDots(x,y,r,p=>hits.push(p));
    while(!scan.next().done) { /* synchronous spray query */ }
    return hits;
  }
  deposit(x:number,y:number,r:number,tone:number,spread:number,shape:MarkShape,order:number) {
    const hits=this.overlappingDots(x,y,r);
    const ink=Math.fround(tone);
    const links=this.links.size ? this.edgesAt(x,y,r).map(id=>{
      const e=this.links.get(id)!;
      return {a:this.node(e.a)!,b:this.node(e.b)!,width:e.r};
    }) : [];
    const covered=hits.length>0 && coverageProbes.every(([u,v])=>{
      const px=x+r*u,py=y+r*v;
      if(px<0 || py<0 || px>this.width || py>this.height) return true;
      let visible:Dot|undefined;
      for(const p of hits) {
        if((p.x-px)**2+(p.y-py)**2>p.r*p.r) continue;
        if(!visible || inFrontOf(p,visible)) visible=p;
      }
      if(!visible || visible.tone!==ink || (this.foreignDepth?.(px,py,0)??Infinity)<visible.d) return false;
      const depth=visible.d;
      return !links.some(e=>linkDepthUnderDisk(e.a,e.b,e.width,px,py,0)<depth);
    });
    if(covered) return;

    // Measure every emission against the surface at pointer-down. One pass
    // can lay many grains on a large object without pushing it once per grain.
    const originals:Dot[]=[];
    let depth=Infinity;
    for(const p of hits) {
      const change=this.stroke?.dots.get(p.id);
      const original=change ? change.before : p;
      if(!original) continue;
      originals.push(original);
      depth=Math.min(depth,original.d);
    }
    const foreign=this.foreignDepth?.(x,y,r)??Infinity;
    depth=Math.min(depth,foreign-r);
    if(originals.length) {
      let shift=0;
      for(const p of originals) {
        const spacing=Math.max(r+p.r,Math.abs(ink-p.tone)*this.depthSpan);
        shift=Math.max(shift,depth+spacing-p.d);
      }
      for(const p of originals) {
        const target=p.d+shift;
        if(target>this.node(p.id)!.d) this.changeDepth(p.id,target,'preserve');
      }
    } else if(!Number.isFinite(depth)) depth=paintDepth(this.nextDot,tone,spread,this.depthSpan);
    // A fresh mark can also cover a crossing link with both endpoints outside
    // the brush. The mark wins at equal depth through the canvas draw order.
    for(const e of links) depth=Math.min(depth,linkDepthUnderDisk(e.a,e.b,e.width,x,y,r));
    return this.add(x,y,depth,r,shape,tone,order);
  }
  erase(id: number) {
    const p = this.node(id);
    if (!p) return;
    for (const edgeId of Array.from(this.adjacency.get(id) ?? [])) {
      const edge = this.links.get(edgeId)!;
      this.track(this.stroke?.links,edge.id,edge); this.detach(edge);
    }
    this.track(this.stroke?.dots,id,p); this.drop(id);
  }
  private *buckets(index:Map<string,Set<number>>,x:number,y:number,r:number) {
    for(let i=Math.floor((x-r)/cellSize);i<=Math.floor((x+r)/cellSize);i++)
      for(let j=Math.floor((y-r)/cellSize);j<=Math.floor((y+r)/cellSize);j++) {
        const bucket=index.get(cellKey(i,j));
        if(bucket) yield bucket;
      }
  }
  private visit(index:Map<string,Set<number>>,x:number,y:number,r:number,fn:(id:number)=>void) {
    for(const bucket of this.buckets(index,x,y,r)) for(const id of bucket) fn(id);
  }
  *scanNearby(x:number,y:number,r:number,hit:(p:Dot)=>void) {
    let work=0;
    for(const bucket of this.buckets(this.cells,x,y,r)) for(const id of bucket) {
      if(++work%512===0) yield;
      const p=this.node(id)!;
      if((p.x-x)**2+(p.y-y)**2<=r*r) hit(p);
    }
  }
  nearby(x:number,y:number,r:number) {
    const hits:Dot[]=[];
    const scan=this.scanNearby(x,y,r,p=>hits.push(p));
    while(!scan.next().done) { /* synchronous picking */ }
    return hits;
  }
  edgesAt(x: number,y: number,r: number) {
    const candidates = new Set(this.broadEdges);
    this.visit(this.edgeCells,x,y,r,id=>candidates.add(id));
    return [...candidates].filter(id=>{
      const e=this.links.get(id)!, a=this.node(e.a)!, b=this.node(e.b)!;
      const dx=b.x-a.x, dy=b.y-a.y, length=dx*dx+dy*dy;
      const t=length ? Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/length)) : 0;
      return Math.hypot(x-a.x-t*dx,y-a.y-t*dy)<=r+e.r;
    });
  }
  private apply(delta: Delta, side: 'before'|'after') {
    for (const [id] of delta.links) { const e=this.links.get(id); if (e) this.detach(e); }
    for (const [id,change] of delta.dots) { const p=change[side]; if(p) this.put(p); else this.drop(id); }
    for (const change of delta.links.values()) { const edge=change[side]; if(edge) this.attach(edge); }
  }
  finish() {
    const delta=this.stroke; this.stroke=undefined;
    if (!delta || !(delta.dots.size+delta.links.size)) return false;
    // Approximate JS record and map storage. Keep the most recent gesture undoable.
    const bytes=(d:Delta)=>160*d.dots.size+128*d.links.size;
    for(const discarded of this.future) this.historyBytes-=bytes(discarded);
    this.future=[]; this.past.push(delta); this.historyBytes+=bytes(delta);
    while(this.historyBytes>64*1024*1024 && this.past.length>1) this.historyBytes-=bytes(this.past.shift()!);
    this.revision=crypto.randomUUID(); return true;
  }
  cancel() { if(this.stroke) this.apply(this.stroke,'before'); this.stroke=undefined; }
  undo() {
    if(this.drawing) return;
    const d=this.past.pop(); if(!d) return;
    this.apply(d,'before'); this.future.push(d); this.revision=crypto.randomUUID();
  }
  redo() {
    if(this.drawing) return;
    const d=this.future.pop(); if(!d) return;
    this.apply(d,'after'); this.past.push(d); this.revision=crypto.randomUUID();
  }
  header(): PaintingHeader {
    if(this.drawing) throw Error('Finish the current stroke before saving.');
    return {version:this.frontDepth<Math.min(0,Math.fround(plateDepthLimits(this.depthSpan).front)) ? 6 : this.sculptedCount ? 5 : this.frontDepth<0 ? 4 : 3,id:this.id,revision:this.revision,name:this.name,width:this.width,height:this.height,depthSpan:this.depthSpan,units:'document',tone:'srgb'};
  }
  snapshot(): Painting {
    return {...this.header(),
      nodes:Array.from(this.dots.slots.keys(), id=>this.node(id)!), edges:Array.from(this.links.values(),e=>({...e}))};
  }
  static load(value: unknown) {
    const v=value as Painting;
    if(!Array.isArray(v?.nodes) || !Array.isArray(v.edges)) throw Error('Invalid painting records.');
    const work=Graph.restore(v,v.nodes,v.edges);
    let step;do {step=work.next();} while(!step.done);
    return step.value;
  }
  static *restore(v:PaintingHeader,nodes:Iterable<Dot>,edges:Iterable<Link>) {
    if (!v || ![1,2,3,4,5,6].includes(v.version) || v.units!=='document' || v.tone!=='srgb' || typeof v.name!=='string' ||
        typeof v.id!=='string' || typeof v.revision!=='string' || !v.id || !v.revision ||
        ![v.width,v.height,v.depthSpan].every(positive)) throw Error('Unsupported or invalid ChaCAD document.');
    const g=new Graph();
    g.id=v.id; g.revision=v.revision; g.name=v.name.slice(0,100); g.width=v.width; g.height=v.height; g.depthSpan=v.depthSpan;
    const minDepth=v.version===6 ? -Infinity : v.version>=4 ? Math.min(0,Math.fround(plateDepthLimits(v.depthSpan).front)) : 0;
    let processed=0;
    for (const p of nodes) {
      if (!p || !validId(p.id) || g.dots.slots.has(p.id) || ![p.x,p.y,p.d].every(Number.isFinite) ||
          p.x<0 || p.x>v.width || p.y<0 || p.y>v.height || p.d<minDepth || !Number.isFinite(Math.fround(p.d)) ||
          (v.version<3 && p.d>v.depthSpan) || !positive(p.r)) throw Error('Invalid or duplicate node.');
      if(p.sculpt!==undefined && (v.version<5 || !Number.isFinite(Math.fround(p.sculpt)) ||
          !Number.isFinite(Math.fround(p.d+p.sculpt)))) throw Error('Invalid sculpt depth.');
      if(v.version===1) g.put({...p,tone:p.d/g.depthSpan,shape:'sphere',order:0});
      else {
        if(!Number.isFinite(p.tone) || p.tone<0 || p.tone>1 || !shapes.includes(p.shape) ||
            !Number.isSafeInteger(p.order) || p.order<0 || p.order>16777215) throw Error('Invalid mark appearance.');
        g.put(p);
      }
      if(++processed%2048===0) yield;
    }
    for (const e of edges) {
      if (!e || !validId(e.id) || g.links.has(e.id) || e.a===e.b || g.pairs.has(pair(e.a,e.b)) ||
          !g.dots.slots.has(e.a) || !g.dots.slots.has(e.b) || !positive(e.r)) throw Error('Invalid or duplicate edge.');
      g.attach({...e});
      if(++processed%2048===0) yield;
    }
    return g;
  }
}
