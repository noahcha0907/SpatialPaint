import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import { Graph, cellSize, linkDepthUnderDisk } from './graph.ts';

export type Layer = {
  graph:Graph; frame:Matrix4; visible:boolean; zoom:number; panX:number; panY:number;
};
type HistoryEntry = {undoable?:()=>boolean;undo:()=>void; redo:()=>void};
type Point = {x:number;y:number;d:number};
type Footprint = {a:Point;b:Point;r:number};

function layer(graph:Graph,frame=new Matrix4()):Layer {
  return {graph,frame,visible:true,zoom:1,panX:0,panY:0};
}

// Largest centered paper rectangle inside the visible orthographic bounds.
export function fitCapture(root:Graph,viewWidth:number,viewHeight:number) {
  const fit=Math.min(viewWidth/root.width,viewHeight/root.height);
  return {width:root.width*fit,height:root.height*fit};
}

// Layer XY are paper coordinates; positive paint depth is local -Z.
export function capturedLayer(center:Vector3,rotation:Quaternion,width:number,height:number,depthSpan:number) {
  const g=new Graph();
  g.width=Math.fround(width);g.height=Math.fround(height);g.depthSpan=depthSpan;
  const frame=new Matrix4().makeRotationFromQuaternion(rotation);
  frame.setPosition(center.clone().sub(new Vector3(g.width/2,g.height/2,-depthSpan/2).applyMatrix4(frame)));
  return layer(g,frame);
}

// The index contains only immutable projections of other, visible layers.
// Long links use one overflow entry rather than filling a large rectangle.
class ProjectedSurface {
  private cells=new Map<string,Footprint[]>();
  private broad:Footprint[]=[];
  constructor(layers:Layer[],active:Layer) {
    const inverse=active.frame.clone().invert();
    for(const other of layers) {
      if(other===active || !other.visible) continue;
      const transform=new Matrix4().multiplyMatrices(inverse,other.frame);
      const v=new Vector3();
      function project(x:number,y:number,d:number):Point {
        v.set(x,y,-d).applyMatrix4(transform);
        return {x:v.x,y:v.y,d:-v.z};
      }
      for(const rec of other.graph.solids) {
        const data=rec.data;
        for(let i=0;i<rec.count*rec.stride;i+=rec.stride) {
          const p=project(data[i],data[i+1],data[i+2]);
          this.add({a:p,b:p,r:data[i+3]});
        }
      }
      const rec=other.graph.segments,data=rec.data;
      for(let i=0;i<rec.count*rec.stride;i+=rec.stride) {
        this.add({a:project(data[i],data[i+1],data[i+9]),b:project(data[i+3],data[i+4],data[i+10]),r:data[i+6]});
      }
    }
  }
  private add(f:Footprint) {
    const left=Math.floor((Math.min(f.a.x,f.b.x)-f.r)/cellSize),right=Math.floor((Math.max(f.a.x,f.b.x)+f.r)/cellSize);
    const low=Math.floor((Math.min(f.a.y,f.b.y)-f.r)/cellSize),high=Math.floor((Math.max(f.a.y,f.b.y)+f.r)/cellSize);
    if((right-left+1)*(high-low+1)>64 || ![left,right,low,high].every(Number.isSafeInteger)) {this.broad.push(f);return;}
    for(let x=left;x<=right;x++) for(let y=low;y<=high;y++) {
      const key=x+','+y,bin=this.cells.get(key);
      if(bin) bin.push(f);else this.cells.set(key,[f]);
    }
  }
  depth(x:number,y:number,r:number) {
    let nearest=Infinity;
    const visit=(f:Footprint)=>{
      const d=linkDepthUnderDisk(f.a,f.b,f.r,x,y,r);
      nearest=Math.min(nearest,d-f.r);
    };
    for(const f of this.broad) visit(f);
    for(let i=Math.floor((x-r)/cellSize);i<=Math.floor((x+r)/cellSize);i++)
      for(let j=Math.floor((y-r)/cellSize);j<=Math.floor((y+r)/cellSize);j++)
        this.cells.get(i+','+j)?.forEach(visit);
    return nearest;
  }
}

export class PaintingLayers {
  items:Layer[];
  active:Layer;
  private past:HistoryEntry[]=[];
  private future:HistoryEntry[]=[];
  constructor(root:Graph) {this.active=layer(root);this.items=[this.active];}
  get root() {return this.items[0].graph;}
  select(next:Layer) {
    this.active.graph.foreignDepth=undefined;
    this.active=next;
    if(!next.visible || !this.items.some(l=>l!==next && l.visible && l.graph.dots.count)) return;
    let projection:ProjectedSurface|undefined;
    next.graph.foreignDepth=(x,y,r)=>(projection??=new ProjectedSurface(this.items,next)).depth(x,y,r);
  }
  private record(entry:HistoryEntry) {this.past.push(entry);this.future=[];}
  capture(next:Layer) {
    const previous=this.active;
    const redo=()=>{this.items.push(next);this.select(next);};
    redo();this.record({redo,undo:()=>{this.items.pop();this.select(previous);}});
  }
  toggle(item:Layer) {
    const toggle=()=>{item.visible=!item.visible;this.select(this.active);};
    toggle();this.record({undo:toggle,redo:toggle});
  }
  stroke() {
    const owner=this.active;
    this.record({undoable:()=>owner.graph.canUndo,undo:()=>{owner.graph.undo();this.select(owner);},redo:()=>{owner.graph.redo();this.select(owner);}});
  }
  get canUndo() {const entry=this.past.at(-1);return !!entry && (entry.undoable?.()??true);}
  get canRedo() {return this.future.length>0;}
  history(redo:boolean) {
    if(!redo && !this.canUndo) return;
    const entry=(redo?this.future:this.past).pop();
    if(!entry) return;
    if(redo) {entry.redo();this.past.push(entry);} else {entry.undo();this.future.push(entry);}
  }
}

// Conservative layer-local bounds are already maintained by the graph on edits.
export function layerBounds(layers:Layer[],includeHidden=false,space=new Matrix4()) {
  const result=new Box3();
  for(const l of layers) {
    if(!l.visible && !includeHidden) continue;
    const transform=new Matrix4().multiplyMatrices(space,l.frame),g=l.graph;
    for(const [i,b] of [...g.solidBounds,g.linkBounds].entries()) {
      if(!(g.solids[i]??g.segments).count) continue;
      result.union(new Box3(new Vector3(b.minX,b.minY,b.minZ),new Vector3(b.maxX,b.maxY,b.maxZ)).applyMatrix4(transform));
    }
  }
  return result;
}
