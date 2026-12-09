import test from 'node:test';
import assert from 'node:assert/strict';
import {Graph,shapes,paintDepth} from '../src/graph.ts';
import {Stroke,defaultBrush} from '../src/brush.ts';
import {solidGeometry} from '../src/solids.ts';

test('normal spray lays new ink at the previous front and pushes the old solid proportionally',()=>{
  for(const tone of [0.25,0.5,1]) {
    const g=new Graph(),old=g.add(80,100,8,16,'star',0),neighbor=g.add(120,100,12,3,'prism',0);
    g.connect(old,neighbor);
    const before=g.snapshot();
    const brush={...defaultBrush,value:tone*100,radius:5,particle:1,depthSpread:0,rate:600};
    const stroke=new Stroke(g,brush,{x:80,y:100,time:0},931);
    stroke.move({x:80,y:100,time:100});
    g.finish();
    const after=g.snapshot(),fresh=after.nodes.slice(2);
    assert.ok(fresh.length>1 && fresh.every(p=>p.d===8 && p.tone===tone && g.degree(p.id)===0));
    assert.deepEqual(g.node(old),{...before.nodes[0],d:8+tone*220});
    assert.deepEqual(g.node(neighbor),before.nodes[1]);
    assert.equal(g.segments.data[2],8+tone*220);assert.equal(g.segments.data[5],12);
    assert.deepEqual(after.edges,before.edges);
    g.undo();assert.deepEqual(g.snapshot().nodes,before.nodes);
    g.redo();assert.deepEqual(Graph.load(g.snapshot()).snapshot().nodes,after.nodes);
  }
});

test('repeated colors stack past the nominal span and a cancelled stroke restores every layer',()=>{
  const g=new Graph(),base=g.add(100,100,0,8,'sphere',0);
  const deposit=tone=>g.deposit(100,100,8,tone,0,'cube',g.paintOrder+1);
  g.begin();const white=deposit(1);g.finish();
  g.begin();const black=deposit(0);g.finish();
  assert.deepEqual([black,white,base].map(id=>g.node(id).d),[0,220,440]);
  assert.deepEqual([black,white,base].map(id=>g.node(id).tone),[0,1,0]);
  assert.equal(g.depthExtent,448);
  const snapshot=g.snapshot();
  assert.deepEqual(Graph.load(snapshot).snapshot(),snapshot);
  assert.throws(()=>Graph.load({...snapshot,version:2}));
  g.begin();deposit(1);g.cancel();assert.deepEqual(g.snapshot(),snapshot);
  g.undo();assert.equal(g.depthExtent,228);g.redo();assert.equal(g.depthExtent,448);
});

test('same-tone spray can cross painted rims to fill holes and skips covered area of that tone',()=>{
  const g=new Graph();g.add(100,100,0,10,'star',0);
  g.begin();
  assert.equal(g.deposit(100,100,2,0,0,'sphere',1),undefined);
  assert.ok(g.deposit(110,100,4,0,0,'sphere',1)); // center on the old rim
  assert.equal(g.deposit(110,100,4,0,0,'star',1),undefined);
  const white=g.deposit(100,100,2,1,0,'prism',1);
  assert.ok(white);
  g.finish();assert.equal(g.node(1).tone,0);
});

test('repeating a coarse spray in the same spot places particles at fresh positions',()=>{
  const g=new Graph(),point={x:100,y:100,time:0};
  const brush={...defaultBrush,radius:30,particle:16,rate:100,depthSpread:0};
  for(const seed of [12,48]) {
    const stroke=new Stroke(g,brush,point,seed);
    stroke.move({...point,time:20});g.finish();
  }
  const nodes=g.snapshot().nodes;
  assert.ok(nodes.some(p=>p.order===1) && nodes.some(p=>p.order===2));
  assert.equal(new Set(nodes.map(p=>[p.x,p.y].join(','))).size,nodes.length);
});

test('a quick white sweep edits each original solid while a single existing boundary link stretches',()=>{
  const g=new Graph();
  const marks=shapes.map((shape,i)=>g.add(22+i*19,40+(i%2)*2,0,1,shape));
  const outside=g.add(115,48,0,1);
  g.connect(marks[0],marks[1],0.8);g.connect(marks[1],outside,1.1);
  const before=g.snapshot();
  const stroke=new Stroke(g,{...defaultBrush,value:100,radius:4,rate:20,depthSpread:0},{x:20,y:40,time:0},5,true);
  stroke.move({x:85,y:40,time:1}); // interval shorter than one spray emission
  g.finish();
  const after=g.snapshot();
  assert.equal(after.nodes.length,before.nodes.length);
  assert.deepEqual(after.edges,before.edges);
  for(const p of before.nodes) {
    const edited=g.node(p.id);
    assert.deepEqual([edited.x,edited.y,edited.shape,edited.r],[p.x,p.y,p.shape,p.r]);
    assert.equal(edited.d,p.id===outside ? 0 : g.depthSpan);
    assert.equal(edited.tone,p.id===outside ? 0 : 1);
    assert.equal(g.solids[shapes.indexOf(p.shape)].data[g.solids[shapes.indexOf(p.shape)].slots.get(p.id)*6+2],edited.d);
  }
  assert.equal(g.degree(marks[2]),0);
  assert.deepEqual([g.segments.data[2],g.segments.data[5]],[220,220]);
  assert.deepEqual([g.segments.data[g.segments.stride+2],g.segments.data[g.segments.stride+5]],[220,0]);
  g.undo();assert.deepEqual(g.snapshot().nodes,before.nodes);
  g.redo();assert.deepEqual(Graph.load(g.snapshot()).snapshot().nodes,after.nodes);
});

test('Option leaves empty space and isolated links alone while plain spray deposits over a link',()=>{
  const g=new Graph(),a=g.add(10,80,0,1),b=g.add(130,80,0,1);
  g.connect(a,b,5);
  const original=g.snapshot(),brush={...defaultBrush,value:100,radius:2,particle:2};
  const stroke=new Stroke(g,brush,{x:60,y:80,time:0},42,true);
  stroke.move({x:65,y:104,time:100});
  assert.equal(g.finish(),false);assert.deepEqual(g.snapshot(),original);
  new Stroke(g,brush,{x:60,y:80,time:0},42);
  g.finish();assert.equal(g.dots.count,3);assert.equal(g.degree(3),0);
  assert.deepEqual(g.snapshot().edges,original.edges);
});

test('a fresh mark lands on the near side of a sloping link that crosses its disk',()=>{
  const g=new Graph(),a=g.add(10,50,20,1,'sphere',.1),b=g.add(110,50,120,1,'sphere',.5);
  g.connect(a,b,2);g.add(60,50,190,10,'sphere',.9);
  g.begin();const id=g.deposit(60,50,4,.9,0,'cube',1);g.finish();
  assert.ok(id);assert.equal(g.node(id).d,66);
  assert.equal(g.node(a).d,20);assert.equal(g.node(b).d,120);
  assert.equal(g.deposit(60,50,4,.9,0,'cube',2),undefined);
});

test('a spray straddling a large object adds on top and beside it at the same flow',()=>{
  const g=new Graph();g.add(200,200,0,150,'cube');
  const stroke=new Stroke(g,{...defaultBrush,radius:10,particle:0.02,value:100,rate:1000,depthSpread:0},
    {x:350,y:200,time:0},912);
  for(let t=10;t<=500;t+=10) stroke.move({x:350,y:200,time:t});
  g.finish();
  const [old,...fresh]=g.snapshot().nodes;
  assert.equal(old.tone,0);assert.equal(old.d,220);
  const onTop=fresh.filter(p=>p.d===0);
  assert.ok(fresh.length>=490 && onTop.length>200 && onTop.length<300);
  assert.ok(fresh.filter(p=>p.d===220).every(p=>Math.hypot(p.x-200,p.y-200)>=150));
  assert.deepEqual(new Set(fresh.map(p=>p.shape)),new Set(shapes));
});

test('depth scatter peaks at the chosen tone, overlaps adjacent values and has no end-plane pileup',()=>{
  for(const tone of [0,0.5,1]) {
    const depths=Array.from({length:12000},(_,i)=>paintDepth(i+1,tone,0.06,1));
    assert.ok(depths.every(d=>d>=0 && d<=1 && Math.abs(d-tone)<=0.06000001));
    const central=depths.filter(d=>Math.abs(d-tone)<0.03).length/depths.length;
    assert.ok(central>0.72 && central<0.78);
    assert.ok(new Set(depths).size>11990);
  }
  assert.equal(paintDepth(55,0.5,0,220),110);
  assert.ok(Array.from({length:500},(_,i)=>paintDepth(i+1,0.52,0.06,1)).some(d=>d<0.5));
});

test('v1 retains exact centers and tones, v2 rejects invalid shape or tone',()=>{
  const g=new Graph();g.add(20,20,95,3);
  const legacy={...g.snapshot(),version:1,nodes:[{id:1,x:20,y:20,d:95,r:3}]};
  const copy=Graph.load(legacy),p=copy.node(1);
  assert.equal(p.d,95);assert.equal(p.tone,Math.fround(95/220));assert.equal(p.shape,'sphere');
  const file={...copy.snapshot(),version:2};
  assert.deepEqual(Graph.load(file).node(1),p);
  for(const edit of [{shape:'unknown'},{tone:1.2},{order:-1}])
    assert.throws(()=>Graph.load({...file,nodes:[{...p,...edit}]}));
});

test('each solid and link has a closed, consistently oriented triangle surface',()=>{
  for(const shape of [...shapes,'link']) {
    const mesh=solidGeometry(shape),pos=mesh.getAttribute('position'),indices=mesh.index;
    const edges=new Map();
    for(let i=0;i<(indices?.count??pos.count);i+=3) {
      const keys=[0,1,2].map(j=>{
        const n=indices?indices.getX(i+j):i+j;
        return [pos.getX(n),pos.getY(n),pos.getZ(n)].join(',');
      });
      assert.equal(new Set(keys).size,3,shape);
      for(let j=0;j<3;j++) {
        const a=keys[j],b=keys[(j+1)%3],key=a<b?a+';'+b:b+';'+a;
        const edge=edges.get(key)??{count:0,winding:0};
        edge.count++;edge.winding+=a<b?1:-1;edges.set(key,edge);
      }
    }
    assert.ok([...edges.values()].every(e=>e.count===2 && e.winding===0),shape);
    mesh.dispose();
  }
});
