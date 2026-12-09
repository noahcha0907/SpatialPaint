import { Graph } from './graph.ts';

export type Point = {x:number; y:number};
type Segment = {a:Point; b:Point};

// Even–odd fill includes boundary points. Only edges spanning the point's Y band
// participate, so long freehand paths do not require a full scan for every dot.
export function* visitLasso(graph:Graph, points:readonly Point[], visit:(id:number,tone:number)=>void) {
  if(points.length<3) return false;
  const first=points[0], second=points.find(p=>p.x!==first.x || p.y!==first.y);
  if(!second || !points.some(p=>Math.abs((second.x-first.x)*(p.y-first.y)-(second.y-first.y)*(p.x-first.x))>1e-8)) return false;
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity;
  for(const p of points) {
    left=Math.min(left,p.x); right=Math.max(right,p.x); bottom=Math.min(bottom,p.y); top=Math.max(top,p.y);
  }
  const bands:Segment[][]=Array.from({length:Math.min(64,points.length)},()=>[]);
  const band=(y:number)=>Math.max(0,Math.min(bands.length-1,Math.floor((y-bottom)/(top-bottom)*bands.length)));
  for(let i=0;i<points.length;i++) {
    const a=points[i],b=points[(i+1)%points.length];
    if(a.x===b.x && a.y===b.y) continue;
    const seg={a,b};
    for(let j=band(Math.min(a.y,b.y));j<=band(Math.max(a.y,b.y));j++) bands[j].push(seg);
  }
  function contains(x:number,y:number) {
    let inside=false;
    for(const {a,b} of bands[band(y)]) {
      const dx=b.x-a.x,dy=b.y-a.y;
      const cross=(x-a.x)*dy-(y-a.y)*dx;
      if(Math.abs(cross)<=1e-7*Math.max(1,Math.abs(dx),Math.abs(dy)) &&
          x>=Math.min(a.x,b.x) && x<=Math.max(a.x,b.x) && y>=Math.min(a.y,b.y) && y<=Math.max(a.y,b.y)) return true;
      if((a.y>y)!==(b.y>y) && x<a.x+(y-a.y)*dx/dy) inside=!inside;
    }
    return inside;
  }
  const dots=graph.dots;
  let visited=0;
  for(const [id,slot] of dots.slots) {
    const i=slot*dots.stride,x=dots.data[i],y=dots.data[i+1];
    if(x>=left && x<=right && y>=bottom && y<=top && contains(x,y)) visit(id,dots.data[i+4]);
    if(++visited%512===0) yield;
  }
}

export function setLassoDepth(graph:Graph,points:readonly Point[],value:number) {
  if(!Number.isFinite(value)) return false;
  const depth=graph.depthSpan*Math.max(0,Math.min(100,value))/100;
  graph.begin();
  const scan=visitLasso(graph,points,id=>graph.changeDepth(id,depth));
  while(!scan.next().done) { /* single lasso edit */ }
  return graph.finish();
}
