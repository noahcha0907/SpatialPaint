import { Graph, shapes } from './graph.ts';
import { ConnectGesture, smoothDab } from './dense-brushes.ts';
import { BrushWorkQueue, type BrushWork } from './brush-work.ts';

export type Tool = 'spray' | 'connect' | 'smooth' | 'lasso' | 'shade' | 'erase' | 'pan';
export type Brush = {
  tool:Tool; value:number; radius:number; rate:number; particle:number; depthSpread:number;
  edgeWidth:number; depthReach:number; strength:number; smoothReach:number;
  linkMode:'draw'|'resize'; lassoMode:'freehand'|'polygon';
};
export const defaultBrush: Brush = {
  tool:'spray',value:20,radius:32,rate:600,particle:3,depthSpread:6,
  edgeWidth:1.9,depthReach:15,strength:22,smoothReach:16,linkMode:'draw',lassoMode:'freehand',
};
export type Sample = { x:number; y:number; time:number };

export function randomStream(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let n = Math.imul(seed ^ seed >>> 15, seed | 1);
    n ^= n + Math.imul(n ^ n >>> 7, n | 61);
    return ((n ^ n >>> 14) >>> 0) / 4294967296;
  };
}

// Each emission has a time or travel distance. Rendering only schedules the work.
export class Stroke {
  graph:Graph; brush:Brush; last:Sample; random:()=>number; nextTime:number;
  private untilDab=0;
  private connect?:ConnectGesture;
  private queue?:BrushWorkQueue;
  private begun=false;
  private order=0;
  readonly replaceOnly:boolean;
  constructor(graph:Graph, brush:Brush, start:Sample, seed:number, replaceOnly=false,queue?:BrushWorkQueue) {
    this.graph=graph; this.brush={...brush}; this.last=start; this.random=randomStream(seed);
    this.nextTime=start.time;this.queue=queue;
    this.replaceOnly=brush.tool==='spray' && replaceOnly;
    if(brush.tool==='connect' && brush.linkMode==='draw')
      this.connect=new ConnectGesture(brush.depthReach===100 ? Infinity : graph.depthSpan*brush.depthReach/100);
    this.submit(()=>{
      this.order=Math.min(16777215,graph.paintOrder+1);
      graph.begin();this.begun=true;
      if(this.replaceOnly) this.repaint(start,start);
    });
    this.move(start);
  }
  private submit(work:BrushWork) {
    if(this.queue) this.queue.submit(this,work);
    else if(typeof work==='function') work();
    else while(!work.next().done) { /* synchronous document operation */ }
  }
  finish(done:(changed:boolean)=>void) {
    this.submit(()=>{this.begun=false;done(this.graph.finish());});
  }
  cancel() {
    this.queue?.discard(this);
    if(this.begun) this.graph.cancel();
    this.begun=false;
  }
  private repaint(start:Sample,end:Sample) {
    const b=this.brush;
    this.graph.repaintAlong(start.x,start.y,end.x,end.y,b.radius,b.value/100,b.depthSpread/100,this.order);
  }
  move(end:Sample) {
    const start=this.last, b=this.brush;
    const dt=Math.max(0,end.time-start.time);
    if(this.replaceOnly) {
      if(start.x!==end.x || start.y!==end.y) this.submit(()=>this.repaint(start,end));
      this.last=end;
      return;
    }
    if (b.tool==='spray' || b.tool==='smooth') {
      const interval=b.tool==='spray' ? 1000/b.rate : 1000/24;
      // A suspended tab never deposits a backlog of hidden paint.
      if (dt>160) this.nextTime=Math.max(this.nextTime,end.time-40);
      while (this.nextTime<=end.time) {
        const t=dt ? Math.max(0,(this.nextTime-start.time)/dt) : 1;
        this.dab(start.x+(end.x-start.x)*t,start.y+(end.y-start.y)*t);
        this.nextTime+=interval;
      }
    } else {
      const length=Math.hypot(end.x-start.x,end.y-start.y);
      while (this.untilDab<=length) {
        const t=length ? this.untilDab/length : 0;
        this.dab(start.x+(end.x-start.x)*t,start.y+(end.y-start.y)*t);
        this.untilDab+=Math.max(1,b.radius/3);
      }
      this.untilDab-=length;
    }
    this.last=end;
  }
  private dab(x:number,y:number) {
    const g=this.graph,b=this.brush;
    if(this.connect) {this.submit(this.connect.dab(g,x,y,b.radius,b.edgeWidth/2));return;}
    if(b.tool==='smooth') {this.submit(smoothDab(g,x,y,b.radius,b.smoothReach,b.strength));return;}
    this.submit(()=>this.immediateDab(x,y));
  }
  private immediateDab(x:number,y:number) {
    const g=this.graph,b=this.brush;
    if (b.tool==='spray') {
      const radius=b.radius*Math.sqrt(this.random()), angle=2*Math.PI*this.random();
      const px=x+radius*Math.cos(angle),py=y+radius*Math.sin(angle);
      if (px>=0 && px<=g.width && py>=0 && py<=g.height) {
        const shape=shapes[Math.floor(this.random()*shapes.length)];
        g.deposit(px,py,b.particle,b.value/100,b.depthSpread/100,shape,this.order);
      }
      return;
    }
    if(b.tool==='connect' && b.linkMode==='resize') {
      for(const id of g.edgesAt(x,y,b.radius)) g.changeEdgeRadius(id,b.edgeWidth/2);
      return;
    }
    if(b.tool==='erase') for(const p of g.nearby(x,y,b.radius)) g.erase(p.id);
  }
}
