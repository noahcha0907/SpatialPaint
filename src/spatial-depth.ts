import { BrushWorkQueue } from './brush-work.ts';
import { Graph } from './graph.ts';
import { plateDepthLimits } from './plate.ts';

export type SpatialTool='orbit'|'hand'|'sculpt';
export type SpatialProjection={matrix:readonly number[];centerX:number;centerY:number;scale:number};
type Mark={id:number;x:number;y:number;z:number;r:number;tone:number};
const tile=(x:number,y:number)=>x+','+y;

// x/y are CSS pixels and z is camera distance in the same units. The
// orthographic camera makes this metric independent of distance from the eye.
function project(id:number,x:number,y:number,d:number,r:number,tone:number,view:SpatialProjection):Mark {
  const {matrix:m,centerX,centerY,scale:s}=view;
  return {id,x:centerX+s*(m[0]*x+m[4]*y-m[8]*d+m[12]),
    y:centerY-s*(m[1]*x+m[5]*y-m[9]*d+m[13]),
    z:-s*(m[2]*x+m[6]*y-m[10]*d+m[14]),r:r*s,tone};
}

// Splat and gather with the same tent kernel in three dimensions. Subtract
// the mark's own contribution so an isolated particle has zero neighbors.
function density(grid:Map<string,number>,p:Mark,cell:number,writing:boolean) {
  const x=p.x/cell,y=p.y/cell,z=p.z/cell;
  const ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z);
  const fx=x-ix,fy=y-iy,fz=z-iz;
  let total=0,self=0;
  for(let i=0;i<2;i++) for(let j=0;j<2;j++) for(let k=0;k<2;k++) {
    const w=(i?fx:1-fx)*(j?fy:1-fy)*(k?fz:1-fz);
    if(!w) continue;
    const key=(ix+i)+','+(iy+j)+','+(iz+k),count=grid.get(key)??0;
    if(writing) grid.set(key,count+w);
    else {total+=count*w;self+=w*w;}
  }
  return writing ? 0 : Math.max(0,total/self-1);
}

export class SpatialDepthStroke {
  private bins=new Map<string,Set<Mark>>();
  private large=new Set<Mark>();
  private begun=false;
  private last:{x:number;y:number};
  private untilDab:number;
  private graph:Graph;
  private queue:BrushWorkQueue;
  private view:SpatialProjection;
  private radius:number;
  private strength:number;
  constructor(graph:Graph,queue:BrushWorkQueue,view:SpatialProjection,radius:number,strength:number,x:number,y:number,pull:boolean) {
    this.graph=graph;this.queue=queue;this.view=view;this.radius=radius;this.strength=strength;
    this.last={x,y};this.untilDab=this.spacing;
    queue.submit(this,this.index());
    queue.submit(this,this.dab(x,y,pull));
  }
  private get spacing() {return Math.max(2,this.radius*0.3);}
  private key(p:Mark) {return tile(Math.floor(p.x/this.radius),Math.floor(p.y/this.radius));}
  private insert(p:Mark) {
    if(p.r>this.radius) {this.large.add(p);return;}
    const key=this.key(p);
    let bucket=this.bins.get(key);
    if(!bucket) {bucket=new Set();this.bins.set(key,bucket);}
    bucket.add(p);
  }
  private *index() {
    const g=this.graph,{data,slots,stride}=g.dots;
    let indexed=0;
    g.begin();this.begun=true;
    for(const [id,slot] of slots) {
      const k=slot*stride;
      this.insert(project(id,data[k],data[k+1],data[k+2]+data[k+7],data[k+3],data[k+4],this.view));
      if(++indexed%512===0) yield;
    }
  }
  private *candidates(x:number,y:number) {
    const r=this.radius,cx=Math.floor(x/r),cy=Math.floor(y/r);
    for(let i=cx-2;i<=cx+2;i++) for(let j=cy-2;j<=cy+2;j++) {
      const bin=this.bins.get(tile(i,j));
      if(bin) yield* bin;
    }
    yield* this.large;
  }
  private *dab(x:number,y:number,pull:boolean) {
    const radius=this.radius,cell=radius*0.35,grid=new Map<string,number>();
    const hits:{p:Mark;radial:number}[]=[];
    let front=Infinity,frontTone=0,bestRadial=-1,visited=0;
    for(const p of this.candidates(x,y)) {
      if(++visited%128===0) yield;
      const t=Math.hypot(p.x-x,p.y-y)/(radius+p.r);
      if(t>=1) continue;
      const radial=(1-t*t)**2,surface=p.z-p.r;
      if(surface<front || (surface===front && radial>bestRadial)) {
        front=surface;frontTone=p.tone;bestRadial=radial;
      }
      hits.push({p,radial});density(grid,p,cell,true);
    }
    const {matrix:m,scale}=this.view,limits=plateDepthLimits(this.graph.depthSpan);
    const amount=(pull?-1:1)*radius/scale*0.38*this.strength/100;
    for(let i=0;i<hits.length;i++) {
      if(i && i%64===0) yield;
      const {p,radial}=hits[i],neighbors=density(grid,p,cell,false);
      const depth=(p.z-p.r-front)/radius;
      const proximity=1/(1+depth*depth)**2;
      const crowd=0.3+0.7*neighbors/(neighbors+4);
      const affinity=0.55+0.45*Math.exp(-((p.tone-frontTone)**2)/0.08);
      const dot=this.graph.node(p.id)!,current=dot.d+(dot.sculpt??0);
      const step=amount*radial*proximity*crowd*affinity;
      // Pre-existing overhangs can return toward the plate without snapping.
      const target=step<0 ? Math.min(current,Math.max(limits.front+dot.r,current+step))
                          : Math.max(current,Math.min(limits.back-dot.r,current+step));
      const delta=Math.fround(target-dot.d)-(dot.sculpt??0);
      if(!delta) continue;
      this.graph.sculptDepth(p.id,target);
      // Only world Z moved. Update the projected index for the next dab.
      const key=this.key(p);
      p.x-=scale*m[8]*delta;p.y+=scale*m[9]*delta;p.z+=scale*m[10]*delta;
      if(p.r<=radius && this.key(p)!==key) {
        const bucket=this.bins.get(key)!;
        bucket.delete(p);if(!bucket.size) this.bins.delete(key);
        this.insert(p);
      }
    }
  }
  move(x:number,y:number,pull:boolean) {
    const dx=x-this.last.x,dy=y-this.last.y,length=Math.hypot(dx,dy);
    while(this.untilDab<=length) {
      const t=this.untilDab/length;
      this.queue.submit(this,this.dab(this.last.x+t*dx,this.last.y+t*dy,pull));
      this.untilDab+=this.spacing;
    }
    this.untilDab-=length;this.last={x,y};
  }
  finish(done:(changed:boolean)=>void) {
    this.queue.submit(this,()=>{this.begun=false;done(this.graph.finish());});
  }
  cancel() {
    this.queue.discard(this);
    if(this.begun) this.graph.cancel();
    this.begun=false;
  }
}
