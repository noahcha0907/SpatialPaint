import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../src/graph.ts';
import { BrushWorkQueue } from '../src/brush-work.ts';
import { SpatialDepthStroke } from '../src/spatial-depth.ts';
import { packPainting,openPainting } from '../src/painting-file.ts';
import { plateDepthLimits } from '../src/plate.ts';

const front={matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,-1000,1],centerX:0,centerY:0,scale:1};
function dab(g,x=100,y=-100,pull=false,view=front) {
  const queue=new BrushWorkQueue();
  const stroke=new SpatialDepthStroke(g,queue,view,40,100,x,y,pull);
  stroke.finish(()=>{});
  while(queue.pending) queue.drain(100);
}
function offset(g,id) {return g.node(id).sculpt??0;}

test('spatial dabs favor dense, central, near and similarly shaded particles',()=>{
  function sample({neighbors=0,d=35,x=100,tone=.51}) {
    const g=new Graph();
    g.add(100,100,35,1,'sphere',.5);
    const id=g.add(x,100,d,1,'star',tone);
    for(let i=0;i<neighbors;i++) g.add(x+i*.1,100,d,1,'cube',tone);
    dab(g);
    return offset(g,id);
  }
  const center=sample({});
  assert.ok(sample({neighbors:8})>center);
  assert.ok(sample({x:133})<center);
  assert.equal(sample({x:143}),0);
  assert.ok(sample({d:160})<center*.05);
  assert.ok(sample({tone:1})<center);
  assert.ok(Math.abs(sample({tone:.52})-center)<center*.02);
});

test('side-view hit testing uses sculpted coordinates, keeps ink and links, and supports history and file recovery',async()=>{
  const g=new Graph();
  const a=g.add(500,80,30,5,'sphere',.25),b=g.add(500,80,148,10,'cube',.8);
  g.connect(a,b,2);const before=g.snapshot();
  const side={...front,matrix:[0,0,1,0,0,1,0,0,-1,0,0,0,0,0,-1000,1]};
  dab(g,30,-80,false,side);
  const delta=offset(g,a),sculpted=g.snapshot();
  assert.ok(delta>0);assert.equal(offset(g,b),0);
  const {sculpt,...unchanged}=g.node(a);assert.deepEqual(unchanged,before.nodes[0]);
  assert.deepEqual(sculpted.edges,before.edges);
  assert.deepEqual([g.segments.data[2],g.segments.data[5]],[30,148]);
  assert.deepEqual([g.segments.data[9],g.segments.data[10]],[Math.fround(30+delta),148]);
  assert.equal(g.solids[0].data[2],Math.fround(30+delta));
  const settings={view:{backgrounds:{front:'#d9e2db',space:'#201a36'}}};
  const file=packPainting(g,settings);
  assert.equal(await file.slice(0,8).text(),'CHACAD03');
  const restored=await openPainting(file);
  assert.deepEqual(restored.graph.snapshot(),sculpted);assert.deepEqual(restored.settings.view,settings.view);
  g.undo();assert.deepEqual(g.snapshot().nodes,before.nodes);assert.equal(g.sculptedCount,0);
  g.redo();assert.deepEqual(g.snapshot().nodes,sculpted.nodes);assert.equal(g.sculptedCount,1);
  dab(g,30+delta,-80,true,side);assert.ok(offset(g,a)<delta);
});

test('depth strokes respect the plate limits, recover overhangs gently and cancel as one gesture',()=>{
  const g=new Graph(),{front:near,back}=plateDepthLimits(g.depthSpan);
  const id=g.add(100,100,30,2,'prism',.33);
  for(const [limit,pull] of [[back-2,false],[near+2,true]]) {
    g.sculptDepth(id,limit);dab(g,100,-100,pull);
    assert.equal(g.node(id).d+offset(g,id),limit);
  }
  g.sculptDepth(id,back+50);dab(g);assert.equal(g.node(id).d+offset(g,id),back+50);
  dab(g,100,-100,true);assert.ok(g.node(id).d+offset(g,id)>back);
  const before=g.snapshot(),q=new BrushWorkQueue();
  const stroke=new SpatialDepthStroke(g,q,front,40,90,100,-100,true);
  while(q.pending) q.drain(10);
  assert.notDeepEqual(g.node(id),before.nodes[0]);
  stroke.cancel();assert.deepEqual(g.snapshot(),before);
});

test('a sculpted painting with a reference retains both records and rejects a truncated payload',async()=>{
  const g=new Graph();g.sculptDepth(g.add(10,10,4,1),9);
  const source=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE2YAAAAASUVORK5CYII=','base64')],{type:'image/png'});
  const packed=packPainting(g,{reference:{source,x:10,y:10,scale:.5,opacity:.7}});
  const restored=await openPainting(packed);
  assert.equal(restored.settings.reference.source.size,source.size);assert.deepEqual(restored.graph.snapshot(),g.snapshot());
  await assert.rejects(openPainting(packed.slice(0,-1)),/reference/);
});
