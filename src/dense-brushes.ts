import { Graph, cellSize, type Dot } from './graph.ts';

// Keep the numeric inner loop outside the resumable generator. The running
// sums carry across blocks in double precision, in the same neighbor order.
function accumulate(values:Float32Array,start:number,end:number,x:number,y:number,reach2:number,
                    scale:number,sums:{depth:number;tone:number;weight:number}) {
  let {depth,tone,weight}=sums;
  for(let j=start;j<end;j+=4) {
    const dx=values[j]-x,dy=values[j+1]-y,d2=dx*dx+dy*dy;
    if(d2>reach2) continue;
    const w=1/(1+d2/scale);
    depth+=w*values[j+2];tone+=w*values[j+3];weight+=w;
  }
  sums.depth=depth;sums.tone=tone;sums.weight=weight;
}

// Pack a snapshot of the dab plus its halo in the same cell and insertion
// order as Graph.nearby. Even across frame breaks, every weighted mean reads
// the pre-dab values and accumulates them in the original floating-point order.
export function* smoothDab(graph:Graph,x:number,y:number,radius:number,reach:number,strength:number) {
  if(strength===0) return;
  const halo=radius+reach, left=Math.floor((x-halo)/cellSize), bottom=Math.floor((y-halo)/cellSize);
  const rows=Math.floor((y+halo)/cellSize)-bottom+1, cols=Math.floor((x+halo)/cellSize)-left+1;
  const offsets=new Uint32Array(cols*rows+1), neighbours:Dot[]=[];
  yield* graph.scanNearby(x,y,halo,p=>{
    const cell=(Math.floor(p.x/cellSize)-left)*rows+Math.floor(p.y/cellSize)-bottom;
    offsets[cell+1]+=4;
    neighbours.push(p);
  });
  if(!neighbours.length) return;
  for(let i=1;i<offsets.length;i++) offsets[i]+=offsets[i-1];
  const values=new Float32Array(neighbours.length*4);
  for(let i=0;i<neighbours.length;i++) {
    const p=neighbours[i],j=i*4;
    values[j]=p.x;values[j+1]=p.y;values[j+2]=p.d;values[j+3]=p.tone;
    if((i+1)%512===0) yield;
  }
  const scale=(reach*0.3125)**2,reach2=reach*reach;
  let work=0;
  const sums={depth:0,tone:0,weight:0};
  for(const p of neighbours) {
    if(++work>=2048) {work=0;yield;}
    const distance=Math.hypot(p.x-x,p.y-y);
    if(distance>=radius) continue;
    const minX=Math.max(0,Math.floor((p.x-reach)/cellSize)-left);
    const maxX=Math.min(cols-1,Math.floor((p.x+reach)/cellSize)-left);
    const minY=Math.max(0,Math.floor((p.y-reach)/cellSize)-bottom);
    const maxY=Math.min(rows-1,Math.floor((p.y+reach)/cellSize)-bottom);
    sums.depth=0;sums.tone=0;sums.weight=0;
    for(let col=minX;col<=maxX;col++) {
      const end=offsets[col*rows+maxY+1];
      for(let start=offsets[col*rows+minY];start<end;){
        // Check the scheduler between tight numeric loops, including inside a
        // single exceptionally dense cell.
        const stop=Math.min(end,start+4096);
        accumulate(values,start,stop,p.x,p.y,reach2,scale,sums);
        work+=(stop-start)/4;start=stop;
        if(work>=2048) {work=0;yield;}
      }
    }
    const alpha=strength/100*(1-distance/radius);
    graph.changeDepth(p.id,p.d+(sums.depth/sums.weight-p.d)*alpha,p.tone+(sums.tone/sums.weight-p.tone)*alpha);
  }
}

type Candidate={dot:Dot; room:number};
type Cell={bands:Map<number,Set<Candidate>>};
type Match={candidate:Candidate;gap:number;length:number};
const binSize=32;
const key=(x:number,y:number)=>x+','+y;
const rank=(a:Match,b:Match)=>a.gap-b.gap || a.length-b.length || a.candidate.dot.id-b.candidate.dot.id;

// Only brushed nodes with room for another link enter the gesture index.
export class ConnectGesture {
  private seen=new Set<number>();
  private cells=new Map<string,Cell>();
  private maxRadius=0;
  private depthGap:number;
  constructor(depthGap:number) {this.depthGap=depthGap;}
  private band(depth:number) {
    if(this.depthGap===0) return depth;
    return this.depthGap===Infinity ? 0 : Math.floor(depth/this.depthGap);
  }
  private candidateCells(p:Dot):Iterable<Cell> {
    const reach=p.r+18+this.maxRadius;
    const x0=Math.floor((p.x-reach)/binSize),x1=Math.floor((p.x+reach)/binSize);
    const y0=Math.floor((p.y-reach)/binSize),y1=Math.floor((p.y+reach)/binSize);
    // This also bounds the work for giant imported radii.
    if((x1-x0+1)*(y1-y0+1)>this.cells.size) return this.cells.values();
    const result:Cell[]=[];
    for(let x=x0;x<=x1;x++) for(let y=y0;y<=y1;y++) {
      const cell=this.cells.get(key(x,y));if(cell) result.push(cell);
    }
    return result;
  }
  private fillSlot(p:Candidate) {
    if(--p.room>0) return;
    const k=key(Math.floor(p.dot.x/binSize),Math.floor(p.dot.y/binSize)),cell=this.cells.get(k)!;
    const z=this.band(p.dot.d),band=cell.bands.get(z)!;
    band.delete(p);
    if(!band.size) cell.bands.delete(z);
    if(!cell.bands.size) this.cells.delete(k);
  }
  *dab(graph:Graph,x:number,y:number,radius:number,edgeRadius:number) {
    const fresh:Candidate[]=[];
    yield* graph.scanOverlappingDots(x,y,radius,p=>{
      if(this.seen.has(p.id)) return;
      this.seen.add(p.id);
      const room=4-graph.degree(p.id);
      if(room<=0) return;
      const cx=Math.floor(p.x/binSize),cy=Math.floor(p.y/binSize),k=key(cx,cy);
      let cell=this.cells.get(k);
      if(!cell) {cell={bands:new Map()};this.cells.set(k,cell);}
      const z=this.band(p.d);
      let band=cell.bands.get(z);
      if(!band) {band=new Set();cell.bands.set(z,band);}
      const entry={dot:p,room};
      band.add(entry);fresh.push(entry);
      this.maxRadius=Math.max(this.maxRadius,p.r);
    });
    let work=0;
    for(const entry of fresh) {
      if(++work%128===0) yield;
      if(entry.room===0) continue;
      const p=entry.dot,best:Match[]=[];
      const z=this.band(p.d);
      const bands=this.depthGap>0 && Number.isFinite(this.depthGap) && Number.isSafeInteger(z) ? [z-1,z,z+1] : [z];
      for(const cell of this.candidateCells(p)) {
        if(++work%256===0) yield;
        for(const band of bands) {
          const candidates=cell.bands.get(band);
          if(!candidates) continue;
          for(const other of candidates) {
            if(++work%256===0) yield;
            const q=other.dot;
            if(q===p || Math.abs(q.d-p.d)>this.depthGap) continue;
            const dx=q.x-p.x,dy=q.y-p.y;
            if(dx*dx+dy*dy>(q.r+(p.r+18))**2) continue;
            const length=Math.hypot(dx,dy,q.d-p.d),gap=Math.max(0,length-p.r-q.r);
            const worst=best[entry.room-1];
            if(worst && (gap>worst.gap || (gap===worst.gap && length>worst.length))) continue;
            if(graph.hasLink(p.id,q.id)) continue;
            const match={candidate:other,gap,length};
            let at=best.length;while(at>0 && rank(match,best[at-1])<0) at--;
            if(at<entry.room) {best.splice(at,0,match);if(best.length>entry.room) best.pop();}
          }
        }
      }
      for(const match of best) {
        graph.connect(p.id,match.candidate.dot.id,edgeRadius);
        this.fillSlot(entry);this.fillSlot(match.candidate);
      }
    }
  }
}
