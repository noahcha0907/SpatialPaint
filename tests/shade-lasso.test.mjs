import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../src/graph.ts';
import { BrushWorkQueue } from '../src/brush-work.ts';
import { collectShades, ShadeShift } from '../src/shade-depth.ts';
import { plateDepthLimits, unitsPerMm, bedDepth } from '../src/plate.ts';

const loop=[{x:20,y:20},{x:100,y:20},{x:100,y:100},{x:20,y:100}];
function shades(graph,points=loop) {
  const scan=collectShades(graph,points);
  let step;do {step=scan.next();} while(!step.done);
  return step.value;
}
function drain(q) {while(q.pending) q.drain(1);}
function shift(g,group,...moves) {
  const q=new BrushWorkQueue(),edit=new ShadeShift(g,q,group);
  for(const d of moves) {edit.move(d);drain(q);}
  let changed;
  edit.finish(result=>changed=result);drain(q);return changed;
}

test('the lasso groups nearby shades across overlapping layers and includes its boundary',()=>{
  const g=new Graph();
  const a=g.add(60,60,0,2,'sphere',.5),b=g.add(60,60,110,3,'cube',.5);
  const close=g.add(20,30,25,2,'prism',.50000006),black=g.add(70,45,50,1,'star',0);
  g.add(101,50,60,5,'sphere',.5);
  assert.deepEqual(shades(g),[{band:0,ids:[black]},{band:2,ids:[a,b,close]}]);
  assert.deepEqual(shades(g,loop.slice(0,2)),[]);
  const empty=loop.map(p=>({x:p.x+200,y:p.y}));assert.deepEqual(shades(g,empty),[]);
});

test('a full gradient fills five bands with each boundary in the higher band and white in the last',()=>{
  const g=new Graph();
  const ids=[0,.19999999,.2,.39999997,.4,.59999996,.6,.79999995,.8,1]
    .map(tone=>g.add(60,60,20,2,'cube',tone));
  assert.deepEqual(shades(g),Array.from({length:5},(_,band)=>({band,ids:ids.slice(band*2,band*2+2)})));
});

test('dragging a band changes only its depth and attached endpoint positions, including undo and save',()=>{
  const g=new Graph(),a=g.add(40,40,20,2,'star',.41,1),b=g.add(50,60,35,3,'cube',.59,2);
  const c=g.add(65,70,33,4,'sphere',.6),d=g.add(160,40,40,2,'prism',.5);
  g.connect(a,c);g.connect(b,d);
  const before=g.snapshot(),group=shades(g)[0],q=new BrushWorkQueue(),edit=new ShadeShift(g,q,group);
  edit.move(5);edit.move(-80);drain(q);
  assert.deepEqual([g.node(a).d,g.node(b).d],[-60,-45]);
  assert.deepEqual([g.node(a).tone,g.node(b).tone],[Math.fround(.41),Math.fround(.59)]);
  assert.deepEqual([g.segments.data[7],g.segments.data[8]],[Math.fround(.41),Math.fround(.6)]);
  assert.equal(g.node(c).d,33);assert.equal(g.node(d).d,40);
  edit.finish(()=>{});drain(q);const after=g.snapshot();
  assert.deepEqual(after.edges,before.edges);
  for(let i=0;i<2;i++) assert.deepEqual(after.nodes[i],{...before.nodes[i],d:before.nodes[i].d-80});
  assert.deepEqual(after.nodes.slice(2),before.nodes.slice(2));
  assert.equal(g.segments.data[2],-60);assert.equal(g.segments.data[5],33);
  assert.equal(after.version,4);assert.deepEqual(Graph.load(after).snapshot(),after);
  assert.throws(()=>Graph.load({...after,version:3}));
  g.undo();assert.deepEqual(g.snapshot().nodes,before.nodes);assert.equal(g.canUndo,false);
  g.redo();assert.deepEqual(g.snapshot().nodes,after.nodes);
});

test('moving 30% gray past an overlapping mark changes the visible spray target and retains band membership',()=>{
  const g=new Graph(),behind=g.add(50,50,60,9,'sphere',.8,1),gray=g.add(50,50,30,9,'cube',.3,2);
  const isolated=g.add(80,60,30,4,'star',.32,2),before=g.snapshot(),selection=shades(g);
  const q=new BrushWorkQueue(),edit=new ShadeShift(g,q,selection[0]);
  edit.move(100);drain(q);
  assert.equal(g.node(gray).d,130);
  assert.equal(g.node(behind).d,60);
  assert.equal(g.node(gray).tone,Math.fround(.3));
  assert.equal(g.node(isolated).tone,Math.fround(.32));
  assert.deepEqual(shades(g),selection);
  // Spraying the already visible tone is a no-op, even when the newer
  // particle shares the footprint and has been moved behind the older one.
  assert.equal(g.deposit(50,50,1,.8,0,'sphere',3),undefined);
  edit.move(-50);drain(q);
  assert.equal(g.deposit(50,50,1,.3,0,'sphere',3),undefined);
  edit.move(0);edit.finish(changed=>assert.equal(changed,false));drain(q);
  assert.deepEqual(g.snapshot(),before);
});

test('coplanar canvas draws keep paint order and stable ID through packing, deletion, undo and reload',()=>{
  const g=new Graph();
  const late=g.add(50,50,30,5,'sphere',.2,8),early=g.add(50,50,30,5,'sphere',.7,1);
  const last=g.add(50,50,30,5,'sphere',.3,8);
  function order(graph) {
    graph.prepareInkOrder();
    return Array.from(graph.dots.ids.subarray(0,graph.dots.count));
  }
  assert.deepEqual(order(g),[early,late,last]);
  g.begin();g.erase(early);g.finish();
  assert.deepEqual(order(g),[late,last]);
  g.undo();assert.deepEqual(order(g),[early,late,last]);
  assert.deepEqual(order(Graph.load(g.snapshot())),[early,late,last]);
  assert.equal(g.deposit(50,50,1,.3,0,'sphere',9),undefined);
});

test('both physical stops include particle radii and repeat drags preserve the original relief',()=>{
  const g=new Graph();g.depthSpan=300;
  const a=g.add(40,40,20,3,'sphere',0),b=g.add(50,50,50,8,'star',0),group=shades(g)[0];
  const {front,back}=plateDepthLimits(g.depthSpan);
  assert.equal(back-front,bedDepth*unitsPerMm);
  shift(g,group,-2000);assert.equal(g.node(a).d-3,front);assert.equal(g.node(b).d-g.node(a).d,30);
  shift(g,group,3000);assert.equal(g.node(b).d+8,back);assert.equal(g.node(b).d-g.node(a).d,30);
  const currentGroup=shades(g)[0];
  assert.equal(shift(g,currentGroup,300),false);
  const old=g.snapshot().nodes;assert.equal(shift(g,currentGroup,-40,0),false);assert.deepEqual(g.snapshot().nodes,old);
});

test('an overhanging stack moves inward without snapping, and cancelling a partly applied drag restores the graph',()=>{
  const g=new Graph();
  for(let i=0;i<1200;i++) g.add(25+i%60,30,600+i%13,2,'sphere',.2);
  const group=shades(g)[0],before=g.snapshot(),q=new BrushWorkQueue();
  assert.equal(shift(g,group,200),false);
  const edit=new ShadeShift(g,q,group);edit.move(-5);
  while(g.node(1).d===600 && q.pending)q.drain(0);
  assert.equal(g.node(1).d,595);assert.ok(q.pending);edit.cancel();assert.ok(!q.pending);
  assert.deepEqual(g.snapshot(),before);
});
