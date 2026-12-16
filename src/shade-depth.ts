import { Graph } from './graph.ts';
import { BrushWorkQueue } from './brush-work.ts';
import { visitLasso, type Point } from './lasso.ts';
import { plateDepthLimits } from './plate.ts';

export const bandCount=5;
export const bandPercent=100/bandCount;
export type ShadeGroup={band:number;ids:number[]};
export type ShadeSelection={groups:ShadeGroup[];x:number;y:number};

export function shadeBand(tone:number) {
  return Math.min(bandCount-1,Math.max(0,Math.floor(tone*bandCount)));
}

export function* collectShades(graph:Graph,points:readonly Point[]) {
  const groups:ShadeGroup[]=Array.from({length:bandCount},(_,band)=>({band,ids:[]}));
  yield* visitLasso(graph,points,(id,tone)=>{
    groups[shadeBand(tone)].ids.push(id);
  });
  return groups.filter(group=>group.ids.length>0);
}

// A drag translates one shade band as a rigid group. Capture after
// earlier queued edits commit, and always measure offsets from pointer-down.
export class ShadeShift {
  private graph:Graph;
  private queue:BrushWorkQueue;
  private group:ShadeGroup;
  private depths:Float32Array;
  private minOffset=-Infinity;
  private maxOffset=Infinity;
  private wanted=0;
  private applied=0;
  private scheduled=false;
  private begun=false;

  constructor(graph:Graph,queue:BrushWorkQueue,group:ShadeGroup) {
    this.graph=graph;this.queue=queue;this.group=group;
    this.depths=new Float32Array(group.ids.length);
    queue.submit(this,this.capture());
  }
  private *capture() {
    const {front,back}=plateDepthLimits(this.graph.depthSpan);
    this.graph.begin();this.begun=true;
    for(let i=0;i<this.group.ids.length;i++) {
      const p=this.graph.node(this.group.ids[i]);
      if(p && shadeBand(p.tone)===this.group.band) {
        this.depths[i]=p.d;
        const spatialDepth=p.d+(p.sculpt??0);
        this.minOffset=Math.max(this.minOffset,front+p.r-spatialDepth,front-p.d);
        this.maxOffset=Math.min(this.maxOffset,back-p.r-spatialDepth);
      } else this.depths[i]=NaN;
      if((i+1)%512===0) yield;
    }
    // An imported stack can already overhang. Permit motion back toward the
    // sheet without snapping the group on first contact or flattening it.
    this.minOffset=Math.min(0,this.minOffset);
    this.maxOffset=Math.max(0,this.maxOffset);
  }
  private get offset() {return Math.min(this.maxOffset,Math.max(this.minOffset,this.wanted));}
  move(offset:number) {
    this.wanted=offset;
    if(this.scheduled) return;
    this.scheduled=true;
    this.queue.submit(this,this.update());
  }
  private *update() {
    while(this.applied!==this.offset) {
      const offset=this.offset;
      for(let i=0;i<this.group.ids.length;i++) {
        if(Number.isFinite(this.depths[i]))
          this.graph.changeDepth(this.group.ids[i],this.depths[i]+offset,'preserve');
        if((i+1)%128===0) yield;
      }
      this.applied=offset;
    }
    this.scheduled=false;
  }
  finish(done:(changed:boolean)=>void) {
    this.queue.submit(this,()=>{
      this.begun=false;
      if(this.applied===0) {this.graph.cancel();done(false);}
      else done(this.graph.finish());
    });
  }
  cancel() {
    this.queue.discard(this);
    if(this.begun) this.graph.cancel();
    this.begun=false;
  }
}
