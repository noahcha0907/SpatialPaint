import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph } from '../src/graph.ts';
import { Stroke, defaultBrush } from '../src/brush.ts';
import { setLassoDepth } from '../src/lasso.ts';

const dab=(graph,tool,settings={})=>{
  new Stroke(graph,{...defaultBrush,tool,...settings},{x:100,y:100,time:0},1);
  return graph.finish();
};
const outline=[[90,90],[110,90],[110,95],[95,95],[95,110],[90,110]].map(([x,y])=>({x,y}));

test('a concave lasso sets stacked, interior and boundary nodes to the selected depth in one command',()=>{
  const g=new Graph();
  const a=g.add(92,92,0,1), b=g.add(92,92,220,1), boundary=g.add(95,105,17,1);
  const notch=g.add(105,106,120,1), outside=g.add(120,120,10,1);
  g.connect(a,outside);g.connect(notch,outside);
  const before=g.snapshot();
  assert.ok(setLassoDepth(g,outline,50));
  for(const id of [a,b,boundary]) assert.equal(g.node(id).d,110);
  assert.equal(g.node(notch).d,120);assert.equal(g.node(outside).d,10);
  assert.deepEqual(g.snapshot().edges,before.edges);
  assert.equal(g.segments.data[2],110);
  const changed=g.snapshot();
  g.undo();assert.deepEqual(g.snapshot().nodes,before.nodes);assert.equal(g.canUndo,false);
  g.redo();assert.deepEqual(Graph.load(g.snapshot()).snapshot().nodes,changed.nodes);
  assert.equal(setLassoDepth(g,outline,50),false);
});

test('empty, collinear and repeated-corner outlines handle degenerate input',()=>{
  const g=new Graph();g.add(92,92,10,1);
  for(const path of [[],outline.slice(0,2),[0,1,2].map(i=>({x:90+i,y:90+i}))])
    assert.equal(setLassoDepth(g,path,100),false);
  assert.equal(g.canUndo,false);
  assert.equal(setLassoDepth(g,[...outline,outline[0]],100),true);
});

test('Connect depth reach admits cross-depth proposals and width is a diameter',()=>{
  const g=new Graph();g.add(99,100,0,1);g.add(102,100,220,1);
  assert.equal(dab(g,'connect',{depthReach:0}),false);
  assert.equal(dab(g,'connect',{depthReach:100,edgeWidth:6}),true);
  assert.equal(g.snapshot().edges[0].r,3);
});

test('Connect brushes the rims of large particles and joins marks touched in successive dabs',()=>{
  const g=new Graph(),a=g.add(60,100,0,16),b=g.add(106,100,0,16);
  const untouched=g.add(106,145,0,16),tooFar=g.add(165,100,0,16);
  const brush={...defaultBrush,tool:'connect',radius:3};
  const stroke=new Stroke(g,brush,{x:62,y:116,time:0},11);
  stroke.move({x:165,y:116,time:70});g.finish();
  assert.ok(g.hasLink(a,b));assert.equal(g.degree(untouched),0);assert.equal(g.degree(tooFar),0);
  assert.equal(g.links.size,1);
  g.undo();assert.equal(g.links.size,0);g.redo();assert.ok(g.hasLink(a,b));
});

test('full depth reach can join stacked layers beyond the nominal span',()=>{
  const g=new Graph();g.add(100,100,0,16,'sphere',1);g.add(120,100,440,16,'cube',0);
  assert.equal(dab(g,'connect',{depthReach:99}),false);
  assert.ok(dab(g,'connect',{depthReach:100}));
});

test('resizing a crossing edge refreshes rendering, picking, undo and redo',()=>{
  const g=new Graph(),a=g.add(60,100,0,1),b=g.add(140,100,220,1);
  g.connect(a,b,1);
  dab(g,'connect',{radius:2,linkMode:'resize',edgeWidth:12});
  assert.deepEqual(g.edgesAt(100,105,0),[1]);assert.equal(g.segments.data[6],6);
  g.undo();assert.deepEqual(g.edgesAt(100,105,0),[]);assert.equal(g.segments.data[6],1);
  g.redo();assert.equal(Graph.load(g.snapshot()).links.get(1).r,6);
});

test('stronger smoothing moves depth further and preserves topology',()=>{
  const base=new Graph(),a=base.add(100,100,0,1),b=base.add(105,100,220,1);
  base.connect(a,b);
  const at=strength=>{
    const g=Graph.load(base.snapshot());dab(g,'smooth',{strength});
    assert.deepEqual(g.snapshot().edges,base.snapshot().edges);
    return g.node(a).d;
  };
  assert.equal(at(0),0);assert.ok(at(22)>0);assert.ok(at(100)>3*at(22));
});
