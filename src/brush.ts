import { Graph } from './graph.ts';

export type Tool = 'spray' | 'connect' | 'smooth' | 'lasso' | 'erase' | 'pan';
export type Brush = {
  tool:Tool; value:number; radius:number; rate:number; particle:number;
  edgeWidth:number; depthReach:number; strength:number; smoothReach:number;
  linkMode:'draw'|'resize'; lassoMode:'freehand'|'polygon';
};
export const defaultBrush: Brush = {
  tool:'spray',value:20,radius:32,rate:600,particle:1.7,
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
  private processed=new Set<number>();
  constructor(graph:Graph, brush:Brush, start:Sample, seed:number) {
    this.graph=graph; this.brush={...brush}; this.last=start; this.random=randomStream(seed);
    this.nextTime=start.time;
    graph.begin();
    this.move(start);
  }
  move(end:Sample) {
    const start=this.last, b=this.brush;
    const dt=Math.max(0,end.time-start.time);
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
    if (b.tool==='spray') {
      const radius=b.radius*Math.sqrt(this.random()), angle=2*Math.PI*this.random();
      const px=x+radius*Math.cos(angle),py=y+radius*Math.sin(angle);
      if (px>=0 && px<=g.width && py>=0 && py<=g.height) g.add(px,py,b.value*g.depthSpan/100,b.particle);
      return;
    }
    if(b.tool==='connect' && b.linkMode==='resize') {
      for(const id of g.edgesAt(x,y,b.radius)) g.changeEdgeRadius(id,b.edgeWidth/2);
      return;
    }
    const hits=g.nearby(x,y,b.radius);
    if(b.tool==='erase') { for(const p of hits) g.erase(p.id); return; }
    if(b.tool==='smooth') {
      if(b.strength===0) return;
      const changes=hits.map(p=>{
        const near=g.nearby(p.x,p.y,b.smoothReach);
        let sum=0,weight=0;
        for (const q of near) {
          const w=1/(1+((q.x-p.x)**2+(q.y-p.y)**2)/(b.smoothReach*0.3125)**2); sum+=w*q.d; weight+=w;
        }
        const falloff=Math.max(0,1-Math.hypot(x-p.x,y-p.y)/b.radius);
        return {id:p.id, d:p.d+(sum/weight-p.d)*(b.strength/100)*falloff};
      });
      for(const p of changes) g.changeDepth(p.id,p.d);
      return;
    }
    if(b.tool==='connect') {
      const local=new Set(hits.map(p=>p.id)), proposals:{a:number;b:number;length:number}[]=[];
      for(const p of hits) {
        if(this.processed.has(p.id)) continue;
        this.processed.add(p.id);
        const maxDepthGap=g.depthSpan*b.depthReach/100;
        const near=g.nearby(p.x,p.y,18).filter(q=>q.id!==p.id && local.has(q.id) && Math.abs(q.d-p.d)<=maxDepthGap)
          .map(q=>({a:p.id,b:q.id,length:Math.hypot(q.x-p.x,q.y-p.y,q.d-p.d)}))
          .sort((a,b)=>a.length-b.length || a.b-b.b);
        proposals.push(...near.slice(0,4));
      }
      proposals.sort((a,b)=>a.length-b.length || a.a-b.a || a.b-b.b);
      for(const e of proposals) if(g.degree(e.a)<4 && g.degree(e.b)<4) g.connect(e.a,e.b,b.edgeWidth/2);
    }
  }
}
