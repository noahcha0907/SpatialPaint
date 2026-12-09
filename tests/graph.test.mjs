import test from 'node:test';
import assert from 'node:assert/strict';
import {Graph} from '../src/graph.ts';
import {Stroke,defaultBrush} from '../src/brush.ts';

function content(g) {
  const doc=g.snapshot();
  return [doc.nodes.sort((a,b)=>a.id-b.id),doc.edges.sort((a,b)=>a.id-b.id)];
}
test('overlapping depths, end-on edge and crossing edge survive delete, history and reopen',()=>{
  const g=new Graph();
  const a=g.add(100,100,0,2), b=g.add(100,100,220,2);
  const c=g.add(10,100,45,2), d=g.add(190,100,77,2);
  g.connect(a,b);g.connect(c,d);const original=content(g);
  assert.equal(g.edgesAt(100,100,2).length,2);
  assert.equal(g.nearby(100,100,2).length,2);
  g.begin();g.erase(a);g.changeDepth(c,60);g.finish();
  const erased=content(g);
  assert.equal(g.degree(b),0);
  g.undo();assert.deepEqual(content(g),original);
  g.redo();assert.deepEqual(content(g),erased);
  g.undo();assert.deepEqual(content(Graph.load(JSON.parse(JSON.stringify(g.snapshot())))),original);
});
test('stroke cancel restores old records and a new edit after undo gets a distinct revision',()=>{
  const g=new Graph(), a=g.add(0,0,5,1);
  g.begin();g.changeDepth(a,80);g.add(290,290,20,2);g.cancel();
  assert.equal(g.dots.count,1);assert.equal(g.node(a).d,5);
  g.begin();g.changeDepth(a,60);g.finish();const previous=g.revision;
  g.undo();g.begin();g.changeDepth(a,40);g.finish();
  assert.notEqual(g.revision,previous);assert.equal(g.canRedo,false);
});
test('malformed imports are rejected without mutating the current painting',()=>{
  const g=new Graph();g.add(10,2,0,2);const d=g.snapshot();
  for (const bad of [{...d,depthSpan:0},{...d,nodes:[...d.nodes,...d.nodes]},{...d,edges:[{id:1,a:1,b:99,r:1}]}])
    assert.throws(()=>Graph.load(bad));
  assert.deepEqual(g.snapshot(),d);
});
test('same seeded linear path has identical particles across frame schedules, including dwell',()=>{
  function draw(fps) {
    const g=new Graph();
    let emissions=0;
    const deposit=g.deposit.bind(g);
    g.deposit=(...args)=>{emissions++;deposit(...args);};
    const stroke=new Stroke(g,{...defaultBrush,rate:240,radius:10},{x:100,y:100,time:0},327);
    for(let i=1;i<=fps;i++) stroke.move({x:100+96*i/fps,y:100,time:1000*i/fps});
    for(let i=1;i<=fps;i++) stroke.move({x:196,y:100,time:1000+1000*i/fps});
    g.finish();assert.ok(emissions>=480);return content(g)[0];
  }
  const base=draw(30);assert.ok(base.length>0 && base.length<480);assert.deepEqual(base,draw(60));assert.deepEqual(base,draw(120));
});
test('uniform disk covers the expected area and clips at the document boundary',()=>{
  const g=new Graph();
  const samples=[],deposit=g.deposit.bind(g);
  g.deposit=(...args)=>{samples.push(args.slice(0,2));return deposit(...args);};
  const stroke=new Stroke(g,{...defaultBrush,radius:50,rate:1600},{x:100,y:100,time:0},123);
  for(let i=1;i<=400;i++) stroke.move({x:100,y:100,time:i*10});
  g.finish();
  // Coverage rejection favors unpainted rims once the inner disk fills.
  const p=g.snapshot().nodes, inner=samples.filter(([x,y])=>Math.hypot(x-100,y-100)<=25);
  assert.ok(Math.abs(inner.length/samples.length-0.25)<0.02);
  assert.ok(p.every(p=>Math.hypot(p.x-100,p.y-100)<=50.0001));
  const edge=new Stroke(g,defaultBrush,{x:0,y:0,time:0},1);
  for(let i=1;i<=10;i++) edge.move({x:0,y:0,time:i*10});
  g.finish();assert.ok(g.snapshot().nodes.every(p=>p.x>=0 && p.y>=0));
});
test('brush-created edges obey degree limits and smoothing can be undone',()=>{
  const g=new Graph();
  for(let i=0;i<16;i++) g.add(98+i%4,98+Math.floor(i/4),20+i,1);
  new Stroke(g,{...defaultBrush,tool:'connect'},{x:100,y:100,time:0},1);
  g.finish();assert.ok(g.links.size>0);
  for(const id of g.dots.slots.keys()) assert.ok(g.degree(id)<=4);
  const previous=content(g);
  new Stroke(g,{...defaultBrush,tool:'smooth'},{x:100,y:100,time:0},1);
  g.finish();assert.notDeepEqual(content(g),previous);
  g.undo();assert.deepEqual(content(g),previous);
});
