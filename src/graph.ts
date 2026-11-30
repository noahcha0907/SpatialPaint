export type Dot = { id: number; x: number; y: number; d: number; r: number };
export type Link = { id: number; a: number; b: number; r: number };
type RecordChange<T> = { before?: T; after?: T };
type Delta = { dots: Map<number, RecordChange<Dot>>; links: Map<number, RecordChange<Link>> };
export type Painting = {
  version: 1; id: string; revision: string; name: string; width: number; height: number;
  depthSpan: number; units: 'document'; tone: 'srgb'; nodes: Dot[]; edges: Link[];
};
const cellSize = 24;
const cellKey = (x: number, y: number) => x + ',' + y;
const pair = (a: number, b: number) => a < b ? a + ':' + b : b + ':' + a;
const validId = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 0xffffffff;
const positive = (value: number) => Number.isFinite(value) && value >= 0.00001 && value <= 100000;
const newDelta = (): Delta => ({dots: new Map(), links: new Map()});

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
  id = crypto.randomUUID() as string;
  revision = crypto.randomUUID() as string;
  name = 'Untitled';
  width = 720; height = 720; depthSpan = 220;
  dots = new PackedRecords(4);
  segments = new PackedRecords(7);
  links = new Map<number, Link>();
  private adjacency = new Map<number, Set<number>>();
  private pairs = new Set<string>();
  private cells = new Map<string, Set<number>>();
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
    const i = slot * 4, a = this.dots.data;
    return {id, x:a[i], y:a[i+1], d:a[i+2], r:a[i+3]};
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
  private put(p: Dot) {
    const old = this.node(p.id);
    this.dots.write(p.id, [p.x, p.y, p.d, p.r]);
    const stored = this.node(p.id)!;
    const key = this.dotCell(stored);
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
    this.bucket(this.cells, this.dotCell(p), id, false);
    this.dots.remove(id);
  }
  private syncEdge(edge: Link, reindex: boolean) {
    const a = this.node(edge.a)!, b = this.node(edge.b)!;
    this.segments.write(edge.id, [a.x,a.y,a.d,b.x,b.y,b.d,edge.r]);
    if (!reindex) return;
    for (const key of this.edgeKeys.get(edge.id) ?? []) this.bucket(this.edgeCells,key,edge.id,false);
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
  add(x: number,y: number,d: number,r: number) {
    if (!validId(this.nextDot)) throw Error('Node ID limit reached.');
    const p = {id:this.nextDot, x,y,d,r};
    this.put(p); this.track(this.stroke?.dots,p.id,undefined,this.node(p.id)); return p.id;
  }
  connect(a: number,b: number,r = 1) {
    if (a===b || this.pairs.has(pair(a,b)) || !this.dots.slots.has(a) || !this.dots.slots.has(b)) return;
    if (!validId(this.nextLink)) throw Error('Edge ID limit reached.');
    const edge = {id:this.nextLink,a,b,r};
    this.attach(edge); this.track(this.stroke?.links,edge.id,undefined,edge);
  }
  degree(id: number) { return this.adjacency.get(id)?.size ?? 0; }
  changeEdgeRadius(id:number,r:number) {
    const before=this.links.get(id);
    if(!before || before.r===r || !positive(r)) return;
    const after={...before,r};
    this.links.set(id,after);
    this.syncEdge(after,true);
    this.track(this.stroke?.links,id,before,after);
  }
  changeDepth(id: number,d: number) {
    const p = this.node(id);
    if (!p || p.d===Math.fround(d)) return;
    this.put({...p,d}); this.track(this.stroke?.dots,id,p,this.node(id));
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
  private visit(index: Map<string, Set<number>>,x: number,y: number,r: number, fn:(id:number)=>void) {
    for (let i=Math.floor((x-r)/cellSize); i<=Math.floor((x+r)/cellSize); i++)
      for (let j=Math.floor((y-r)/cellSize); j<=Math.floor((y+r)/cellSize); j++)
        for (const id of index.get(cellKey(i,j)) ?? []) fn(id);
  }
  nearby(x: number,y: number,r: number) {
    const hits: Dot[] = [];
    this.visit(this.cells,x,y,r,id=>{
      const p=this.node(id)!;
      if ((p.x-x)**2+(p.y-y)**2<=r*r) hits.push(p);
    });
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
  snapshot(): Painting {
    if(this.drawing) throw Error('Finish the current stroke before saving.');
    return {version:1,id:this.id,revision:this.revision,name:this.name,width:this.width,height:this.height,depthSpan:this.depthSpan,units:'document',tone:'srgb',
      nodes:Array.from(this.dots.slots.keys(), id=>this.node(id)!), edges:Array.from(this.links.values(),e=>({...e}))};
  }
  static load(value: unknown) {
    const v=value as Painting;
    if (!v || v.version!==1 || v.units!=='document' || v.tone!=='srgb' || typeof v.name!=='string' ||
        typeof v.id!=='string' || typeof v.revision!=='string' || !v.id || !v.revision ||
        ![v.width,v.height,v.depthSpan].every(positive) || !Array.isArray(v.nodes) || !Array.isArray(v.edges) ||
        v.nodes.length>300000 || v.edges.length>600000) throw Error('Unsupported or invalid ChaCAD document.');
    const g=new Graph();
    g.id=v.id; g.revision=v.revision; g.name=v.name.slice(0,100); g.width=v.width; g.height=v.height; g.depthSpan=v.depthSpan;
    for (const p of v.nodes) {
      if (!p || !validId(p.id) || g.dots.slots.has(p.id) || ![p.x,p.y,p.d].every(Number.isFinite) ||
          p.x<0 || p.x>v.width || p.y<0 || p.y>v.height || p.d<0 || p.d>v.depthSpan || !positive(p.r)) throw Error('Invalid or duplicate node.');
      g.put(p);
    }
    for (const e of v.edges) {
      if (!e || !validId(e.id) || g.links.has(e.id) || e.a===e.b || g.pairs.has(pair(e.a,e.b)) ||
          !g.dots.slots.has(e.a) || !g.dots.slots.has(e.b) || !positive(e.r)) throw Error('Invalid or duplicate edge.');
      g.attach({...e});
    }
    return g;
  }
}
