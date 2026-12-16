import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { OrthographicCamera, Vector3 } from 'three';
import { Graph } from '../src/graph.ts';
import { galleryModel } from '../src/gallery-collection.ts';
import { galleryExamples } from '../src/gallery-examples.ts';
import { openPainting } from '../src/painting-file.ts';
import { TurntableFraming } from '../src/turntable.ts';
import { openLabFile, saveLabFile } from '../src/gallery-file.ts';
import { plainBand } from '../src/gallery-look.ts';
import { unpackFile } from '../src/painting-file.ts';

test('the default gallery ships both spatial paintings in order without embedded reference photos',async()=>{
  assert.deepEqual(galleryExamples.map(example=>example.name),['Example 1','Example 2']);
  for(const example of galleryExamples) {
    const file=new Blob([await readFile(new URL(example.url))]);
    const {graph,settings}=await openPainting(file);
    assert.equal(graph.name,example.id==='face-1'?'Face 1':'Skull 1');
    assert.ok(graph.dots.count && graph.links.size && graph.sculptedCount);
    assert.equal(settings.reference,undefined);
  }
});

test('a gallery copy retains sculpted solids, link depths and its own immutable buffers',()=>{
  const graph=new Graph();
  const a=graph.add(20,40,30,3,'star',.4),b=graph.add(60,40,60,4,'cube',.85);
  graph.connect(a,b,2);graph.sculptDepth(a,125);
  const model=galleryModel(graph,'Archive.chacad','#143352');
  assert.equal(model.name,'Archive');assert.equal(model.background,'#143352');
  const star=model.batches.find(batch=>batch.kind==='star');
  const link=model.batches.find(batch=>batch.kind==='link');
  assert.equal(star.data.length,star.stride);
  assert.equal(link.data.length,link.stride);
  graph.sculptDepth(a,70);
  assert.equal(star.data[2],125);assert.equal(link.data[9],125);
  assert.equal(model.bounds.minZ,-128);
});

test('the full turn fits the viewport for a deep painting and for an empty painting',()=>{
  const graph=new Graph();
  graph.add(140,25,1950,10);graph.add(75,300,20,20);
  for(const g of [graph,new Graph()]) {
    const box=galleryModel(g,'Test.chacad','#123456').bounds,framing=new TurntableFraming(box);
    const camera=new OrthographicCamera();
    for(const [w,h] of [[70,240],[230,55]]) for(let i=0;i<24;i++) {
      framing.face(camera,i*Math.PI/12);framing.fit(camera,w,h);camera.updateMatrixWorld();
      for(const x of [box.minX,box.maxX]) for(const y of [box.minY,box.maxY]) for(const z of [box.minZ,box.maxZ]) {
        const p=new Vector3(x,y,z).project(camera);
        assert.ok(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))<1);
      }
    }
  }
});

test('gallery swatches reflect original particle bands and skip empty bands',async()=>{
  const {availableBands}=await import('../src/gallery-look.ts');
  const g=new Graph();
  const a=g.add(20,20,10,4,'sphere',.19),b=g.add(60,20,90,4,'cube',1);
  g.connect(a,b,2);g.add(30,20,40,4,'star',.20);
  const entry={...galleryModel(g,'Study.chacad','#000000'),id:1};
  assert.deepEqual(availableBands(entry),[0,1,4]);
});

test('session-only gallery looks keep separate bands, custom code and mapping per painting',async()=>{
  const {saveLook,readLook,plainBand}=await import('../src/gallery-look.ts');
  const look=readLook(-120);
  look[2]={...plainBand(),color:'#2badc4',space:'particle',code:'void main(){}',effect:'custom',
    lighting:false,finish:'glass',opacity:27,ambient:109,specular:167,diffuse:55,gloss:84,farColor:75};
  saveLook(-120,look);
  assert.deepEqual(readLook(-120),look);
  assert.deepEqual(readLook(-121)[2],plainBand());
  saveLook(-120,null);assert.deepEqual(readLook(-120)[2],plainBand());
});

test('older gallery looks keep their matte appearance and invalid material levels fall back or clamp',async()=>{
  const {saveLook,readLook,plainBand}=await import('../src/gallery-look.ts');
  saveLook(-122,[{color:'#030303',effect:'owl'},{ambient:'bad',opacity:-20,specular:300,finish:'bad'}]);
  const look=readLook(-122);
  assert.deepEqual(look[0],{...plainBand(),color:'#030303',effect:'owl'});
  assert.deepEqual(look[1],{...plainBand(),opacity:0,specular:200});
  saveLook(-122,null);
});

test('gallery color depth uses world-space particle centers, including sculpt and captured layers',async()=>{
  const {particleDepthRange}=await import('../src/gallery-look.ts');
  const {Matrix4}=await import('three');
  const g=new Graph();g.add(60,40,90,200,'sphere',.5);
  const model=galleryModel(g,'Depth.chacad','#000000');
  const batch=model.batches[0];
  assert.equal(particleDepthRange(model).inverseSpan,0);
  assert.equal(particleDepthRange({batches:[]}).inverseSpan,0);
  const frame=new Matrix4().makeRotationY(Math.PI/2).setPosition(2,3,70).toArray();
  const layered={batches:[batch,{...batch,frame}]};
  const {near,inverseSpan}=particleDepthRange(layered);
  assert.ok(Math.abs(near+10)<1e-6);
  assert.ok(Math.abs(inverseSpan-.01)<1e-6);
});

test('a portable lab edition round-trips displayed geometry, layer frames, shader bands, backdrop and paused framing',async()=>{
  const g=new Graph();g.name='Blue study';
  const a=g.add(12,21,32,3,'prism',.3),b=g.add(42,51,72,6,'star',.9);
  g.connect(a,b,1.5);g.sculptDepth(a,55);
  const model=galleryModel(g,'blue.chacad','#010203');
  model.batches[1].frame=[0,0,-1,0,0,1,0,0,1,0,0,0,11,12,13,1];
  const look=Array.from({length:5},plainBand);
  look[1]={...look[1],effect:'custom',code:'void main(){gl_FragColor=vec4(1.);}',space:'particle',color:'#88ccdd',finish:'glass',opacity:38,farColor:61};
  const lab={look,scene:{color:'#aabbcc',backdrop:'spotlight'},view:{eye:[4,5,6],target:[1,2,3],zoom:2.5,paused:true}};
  const restored=await openLabFile(await saveLabFile(model,lab));
  assert.deepEqual(restored.lab,lab);
  assert.equal(restored.name,model.name);assert.equal(restored.background,model.background);
  assert.deepEqual(restored.bounds,model.bounds);
  assert.deepEqual(restored.batches,model.batches);
  assert.deepEqual((await openLabFile(await saveLabFile(restored,lab))).batches,model.batches);
});

test('lab import accepts an empty edition and rejects invalid or incomplete packages',async()=>{
  const model=galleryModel(new Graph(),'Empty.chacad','#000000');
  const lab={look:Array.from({length:5},plainBand),scene:{color:'#112233',backdrop:'solid'},view:{eye:[0,0,1],target:[0,0,0],zoom:1,paused:false}};
  const file=await unpackFile(await saveLabFile(model,lab));
  assert.deepEqual((await openLabFile(file)).batches,[]);
  await assert.rejects(openLabFile(new Blob(['CHALAB02'])),/version/);
  await assert.rejects(openLabFile(file.slice(0,16)),/Incomplete/);
  await assert.rejects(openLabFile(new Blob([file,'!'])),/Unexpected/);
  await assert.rejects(openLabFile(await saveLabFile(model,{...lab,view:{...lab.view,zoom:0}})),/settings/);
  await assert.rejects(openLabFile(await saveLabFile(model,{...lab,scene:{...lab.scene,color:'bad'}})),/settings/);
});
