import test from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Matrix4, OrthographicCamera, Quaternion, Vector3 } from 'three';
import { buildPlate, placePlate } from '../src/bed.ts';
import { Graph } from '../src/graph.ts';
import { PaintingLayers, capturedLayer, fitCapture } from '../src/layers.ts';
import { openPainting, packPainting } from '../src/painting-file.ts';
import { galleryModel } from '../src/gallery-collection.ts';

const side=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),Math.PI/2);
const center=new Vector3(360,350,-110);
const capture=()=>capturedLayer(center,side,400,240,220);

test('a side capture retains crop center, scale and depth direction without copying marks',()=>{
  const l=capture(),p=new Vector3(200,120,-110).applyMatrix4(l.frame);
  assert.ok(p.distanceTo(center)<1e-8);
  assert.ok(new Vector3(0,0,-1).transformDirection(l.frame).distanceTo(new Vector3(-1,0,0))<1e-8);
  assert.ok(new Vector3(400,240,-110).applyMatrix4(l.frame).distanceTo(new Vector3(360,470,-310))<1e-8);
  assert.equal(l.graph.dots.count,0);
});

test('new captures inscribe the original paper aspect at the current pan and zoom',()=>{
  const root=new Graph(),rotation=new Quaternion().setFromEuler(new Euler(-.5,.8,.3));
  for(const [w,h] of [[720,720],[900,600],[400,720]]) {
    root.width=w;root.height=h;
    for(const [vw,vh,scale] of [[350,900,2],[900,350,.5],[w,h,1]]) {
      const crop=fitCapture(root,vw/scale,vh/scale);
      assert.ok(Math.abs(crop.width/crop.height-w/h)<1e-9);
      assert.ok(crop.width*scale<=vw+1e-8 && crop.height*scale<=vh+1e-8);
      assert.ok(Math.min(Math.abs(crop.width*scale-vw),Math.abs(crop.height*scale-vh))<1e-8);
      const l=capturedLayer(center,rotation,crop.width,crop.height,220);
      const corner=new Vector3(l.graph.width,l.graph.height,-110).applyMatrix4(l.frame)
        .sub(center).applyQuaternion(rotation.clone().invert()).multiplyScalar(scale);
      assert.ok(corner.distanceTo(new Vector3(crop.width*scale/2,crop.height*scale/2,0))<1e-4);
    }
  }
});

test('spraying over locked solids or a crossing link adds foreground ink, with live updates after edits and visibility changes',()=>{
  const root=new Graph(),id=root.add(360,350,110,10,'star',0);
  const a=root.add(370,300,70,3),b=root.add(370,400,70,3);
  root.connect(a,b,2);
  const stack=new PaintingLayers(root),l=capture();
  stack.capture(l);
  const before=root.snapshot();
  const p=l.graph.deposit(200,120,3,1,0,'cube',1);
  assert.equal(l.graph.node(p).tone,1);
  assert.ok(l.graph.node(p).d<100);
  const overLink=l.graph.deposit(160,120,2,1,0,'sphere',1);
  assert.ok(l.graph.node(overLink).d<100);
  l.graph.begin();l.graph.erase(p);l.graph.finish();stack.stroke();
  assert.deepEqual(root.snapshot(),before);
  stack.select(stack.items[0]);root.erase(id);stack.select(l);
  assert.equal(l.graph.foreignDepth(200,120,2),Infinity);
  stack.toggle(stack.items[0]);
  assert.equal(l.graph.foreignDepth,undefined);
  stack.history(false);assert.ok(l.graph.foreignDepth(160,120,2)<100);
});

test('history reverses layer creation, strokes and visibility in document order',()=>{
  const root=new Graph(),stack=new PaintingLayers(root),l=capture();
  stack.capture(l);l.graph.begin();l.graph.add(10,10,10,4);l.graph.finish();stack.stroke();
  stack.toggle(l);assert.equal(stack.active.visible,false);
  stack.history(false);assert.equal(l.visible,true);
  stack.history(false);assert.equal(l.graph.dots.count,0);
  stack.history(false);assert.deepEqual(stack.items.map(l=>l.graph),[root]);
  stack.history(true);stack.history(true);
  assert.equal(stack.active,l);assert.equal(l.graph.dots.count,1);
});

test('layered files round-trip local shapes, sculpt, ownership, hidden layers, framing and gallery transforms',async()=>{
  const root=new Graph(),stack=new PaintingLayers(root),l=capture();
  root.add(30,60,90,5);stack.capture(l);
  const id=l.graph.add(100,200,-755,12,'prism',.7);
  l.graph.sculptDepth(id,-710);l.zoom=2.4;l.panX=15;stack.toggle(stack.items[0]);
  const packed=packPainting(root,{layers:stack});
  assert.equal(await packed.slice(0,8).text(),'CHACAD04');
  const {graph,settings}=await openPainting(packed);
  const copy=settings.layers;
  assert.equal(copy.items.length,2);assert.equal(copy.active,copy.items[1]);
  assert.equal(copy.items[0].visible,false);assert.equal(copy.active.zoom,2.4);assert.equal(copy.active.panX,15);
  assert.deepEqual(copy.active.graph.snapshot(),l.graph.snapshot());
  assert.ok(copy.active.frame.elements.every((v,i)=>Math.abs(v-l.frame.elements[i])<1e-9));
  const gallery=galleryModel(graph,'Painting.chacad','#000000',copy);
  assert.deepEqual(gallery.batches.map(b=>b.kind),['prism']);
  assert.deepEqual(gallery.batches[0].frame,copy.active.frame.toArray());
  await assert.rejects(openPainting(packed.slice(0,-2)));
  assert.equal(await packPainting(new Graph(),{}).slice(0,8).text(),'CHACAD01');
});

test('all four drawn platform corners stay rectangular through rolled orbits and layer switches',()=>{
  const root=new Graph(),stack=new PaintingLayers(root),base=stack.active;
  root.add(350,350,110,20);
  const bed=buildPlate(),geometry=bed.sheet.geometry;
  geometry.computeBoundingBox();
  const {min,max}=geometry.boundingBox,vertices=geometry.getAttribute('position');
  for(let i=0;i<vertices.count;i++) {
    assert.ok([min.x,max.x].includes(vertices.getX(i)) && [min.z,max.z].includes(vertices.getZ(i)));
  }
  const cases=[base];
  for(const [pitch,yaw,roll] of [[-.8,.5,1.1],[Math.PI/2,1.2,0],[-Math.PI/2,-1.7,0]]) {
    const rotation=new Quaternion().setFromEuler(new Euler(pitch,yaw,roll,'YXZ'));
    const layer=capturedLayer(new Vector3(15,30,80),rotation,120,90,220);
    stack.capture(layer);cases.push(layer);
  }
  stack.toggle(base);
  const camera=new OrthographicCamera(-700,700,500,-500,.1,5000);
  for(const layer of cases) {
    stack.select(layer);
    for(const pitch of [-Math.PI/2,-.15,0,.65,Math.PI/2]) for(const roll of [0,.24,1.4]) {
      camera.quaternion.setFromEuler(new Euler(pitch,.7,roll,'YXZ'));
      camera.position.set(0,0,1200).applyQuaternion(camera.quaternion).add(center);
      placePlate(bed,stack,camera,1000);
      const corner=(x,z)=>bed.sheet.localToWorld(new Vector3(x,max.y,z)).project(camera);
      const a=corner(min.x,min.z),b=corner(max.x,min.z),c=corner(max.x,max.z),d=corner(min.x,max.z);
      assert.ok(b.x-a.x>.5 && Math.abs(b.y-a.y)<1e-10 && Math.abs(d.y-c.y)<1e-10);
      assert.ok(Math.abs(a.x-d.x)<1e-10 && Math.abs(b.x-c.x)<1e-10);
      const normal=new Vector3(0,1,0).applyQuaternion(bed.quaternion);
      assert.ok(new Vector3(350,350,-110).sub(bed.position).dot(normal)>20);
    }
  }
});

test('opposing back and front arrows switch rims together and face outward above and below the sheet',()=>{
  const bed=buildPlate(),layers=new PaintingLayers(new Graph());
  const camera=new OrthographicCamera(-600,600,400,-400,.1,5000),height=800;
  assert.equal(bed.backArrow.material.color.getHex(),0xffffff);
  assert.equal(bed.frontArrow.material.color.getHex(),0);
  for(const [yaw,dx,dz] of [[0,0,-1],[Math.PI/2,1,0],[Math.PI,0,1],[-Math.PI/2,-1,0]]) {
    for(const pitch of [-.5,.5,0]) for(const zoom of [.5,3]) {
      camera.quaternion.setFromEuler(new Euler(pitch,yaw,.26,'YXZ'));
      camera.zoom=zoom;camera.updateProjectionMatrix();
      placePlate(bed,layers,camera,height);
      for(const [arrow,sign] of [[bed.backArrow,1],[bed.frontArrow,-1]]) {
        const {x,z}=arrow.position;
        assert.equal(Math.sign(x)||0,dx*sign||0);assert.equal(Math.sign(z)||0,dz*sign||0);
        const p=arrow.localToWorld(new Vector3(0,3,0)).project(camera);
        const q=arrow.localToWorld(new Vector3(0,15,0)).project(camera);
        const screenX=(q.x-p.x)*600,screenY=(q.y-p.y)*400;
        assert.ok(Math.abs(screenX-12*dx*sign)<1e-8);
        assert.ok(Math.abs(screenY-12*dz*sign*(pitch>0?1:-1))<1e-8);
      }
      for(const material of bed.surfaceMaterials) {
        assert.ok(Math.abs(material.opacity-(pitch>0?.2:1))<1e-8);
        assert.equal(material.depthWrite,pitch<=0);
      }
    }
  }
  layers.capture(capture());camera.quaternion.identity();placePlate(bed,layers,camera,height);
  assert.ok(bed.backArrow.position.x<0 && bed.frontArrow.position.x>0);
});

test('a tilted capture sculpts along the full layer normal',async()=>{
  const {BrushWorkQueue}=await import('../src/brush-work.ts');
  const {SpatialDepthStroke}=await import('../src/spatial-depth.ts');
  const root=new Graph(),stack=new PaintingLayers(root);
  root.add(350,350,110,20);
  const rotation=new Quaternion().setFromEuler(new Euler(-.8,.5,0,'YXZ'));
  const l=capturedLayer(new Vector3(350,350,-110),rotation,400,200,220);
  stack.capture(l);
  const id=l.graph.add(200,100,110,3),base=root.snapshot();
  const normal=new Vector3(0,0,-1).applyQuaternion(rotation);
  const viewMatrix=new Matrix4().makeTranslation(0,0,-1000).multiply(l.frame);
  const p=new Vector3(200,100,-110).applyMatrix4(viewMatrix);
  const queue=new BrushWorkQueue(),stroke=new SpatialDepthStroke(l.graph,queue,{matrix:viewMatrix.elements,centerX:0,centerY:0,scale:1},40,100,p.x,-p.y,false);
  stroke.finish(()=>{});while(queue.pending) queue.drain(10);
  const dot=l.graph.node(id);
  assert.ok(dot.sculpt>0);assert.deepEqual(root.snapshot(),base);
  const original=new Vector3(dot.x,dot.y,-dot.d).applyMatrix4(l.frame);
  const sculpted=new Vector3(dot.x,dot.y,-dot.d-dot.sculpt).applyMatrix4(l.frame);
  assert.ok(sculpted.sub(original).normalize().distanceTo(normal)<1e-7);
});
