import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../src/graph.ts';
import { Stroke, defaultBrush, randomStream } from '../src/brush.ts';
import { BrushWorkQueue } from '../src/brush-work.ts';
import { ConnectGesture, smoothDab } from '../src/dense-brushes.ts';
import { solidGeometry } from '../src/solids.ts';

function fixture() {
  const graph=new Graph(),random=randomStream(512);
  for(let i=0;i<540;i++){
    const x=60+random()*95,y=60+random()*55,d=i%3 ? 60 : random()*400;
    graph.add(x,y,d,i===0?85:random()*6+1,'sphere',random());
    if(i>1 && i%11===0) graph.connect(i,i+1,1);
  }
  return graph;
}
function finish(generator) {while(!generator.next().done) {}}
const positions=[[68,75],[89,84],[118,96],[70,85]];
test('packed Smooth matches snapshot means across cell boundaries and successive dabs',()=>{
  const before=fixture(),after=Graph.load(before.snapshot());
  for(const reach of [2,16,50]) for(const [x,y] of positions) {
    before.begin();after.begin();
    const changes=before.nearby(x,y,32).map(p=>{
      let depth=0,tone=0,total=0;
      for(const q of before.nearby(p.x,p.y,reach)) {
        const weight=1/(1+((q.x-p.x)**2+(q.y-p.y)**2)/(reach*.3125)**2);
        depth+=weight*q.d;tone+=weight*q.tone;total+=weight;
      }
      const a=.27*Math.max(0,1-Math.hypot(x-p.x,y-p.y)/32);
      return [p.id,p.d+(depth/total-p.d)*a,p.tone+(tone/total-p.tone)*a];
    });
    for(const args of changes) before.changeDepth(...args);
    finish(smoothDab(after,x,y,32,reach,27));before.finish();after.finish();
    assert.deepEqual(after.dots.data,before.dots.data);
    assert.deepEqual(after.segments.data,before.segments.data);
  }
});

test('incremental Connect matches a full neighbor sort including saturated nodes and giant footprints',()=>{
  for(const gap of [0,33,Infinity]){
    const old=fixture(),graph=Graph.load(old.snapshot()),touched=new Set(),gesture=new ConnectGesture(gap);
    for(const [x,y] of positions) {
      const fresh=old.overlappingDots(x,y,19).filter(p=>!touched.has(p.id));
      fresh.forEach(p=>touched.add(p.id));
      for(const p of fresh) {
        const room=4-old.degree(p.id);if(room<=0) continue;
        const matches=old.overlappingDots(p.x,p.y,p.r+18)
          .filter(q=>q.id!==p.id && touched.has(q.id) && Math.abs(p.d-q.d)<=gap && old.degree(q.id)<4 && !old.hasLink(p.id,q.id))
          .map(q=>{const length=Math.hypot(q.x-p.x,q.y-p.y,q.d-p.d);return {id:q.id,length,gap:Math.max(0,length-p.r-q.r)};})
          .sort((a,b)=>a.gap-b.gap || a.length-b.length || a.id-b.id);
        for(const q of matches.slice(0,room)) old.connect(p.id,q.id,.9);
      }
      finish(gesture.dab(graph,x,y,19,.9));
      assert.deepEqual(Array.from(graph.links.values()),Array.from(old.links.values()));
    }
  }
});

test('queued pointer-up, a second stroke and Undo run in order; cancel rolls back partial work',()=>{
  const g=fixture(),original=g.snapshot(),queue=new BrushWorkQueue(),done=[];
  const brush={...defaultBrush,tool:'connect',radius:100},point={x:100,y:85,time:0};
  const abandoned=new Stroke(g,brush,point,8,false,queue);
  while(g.links.size===original.edges.length) queue.drain(0);
  assert.ok(queue.pending);abandoned.cancel();
  assert.deepEqual(g.snapshot().edges,original.edges);
  const first=new Stroke(g,brush,point,8,false,queue);
  first.finish(changed=>done.push(changed));
  const second=new Stroke(g,{...defaultBrush,value:95},{x:500,y:600,time:50},99,false,queue);
  second.finish(changed=>done.push(changed));
  queue.submit({},()=>g.undo());
  while(queue.pending) queue.drain(.25);
  assert.deepEqual(done,[true,true]);
  assert.equal(g.dots.count,original.nodes.length);assert.ok(g.links.size>original.edges.length);
  g.undo();assert.deepEqual(g.snapshot().edges,original.edges);
  assert.deepEqual(g.snapshot().nodes,original.nodes);
});

test('interactive meshes keep every shape and reduce sphere and rod triangle counts',()=>{
  for(const shape of ['sphere','link','cube','star','prism']){
    const full=solidGeometry(shape),draft=solidGeometry(shape,true);
    const triangles=g=>(g.index?.count??g.attributes.position.count)/3;
    if(['sphere','link'].includes(shape)) assert.ok(triangles(draft)<=triangles(full)/2);
    else assert.equal(triangles(draft),triangles(full));
    full.dispose();draft.dispose();
  }
});
