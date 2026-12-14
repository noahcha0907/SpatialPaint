import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { OrthographicCamera, Vector3 } from 'three';
import { Graph } from '../src/graph.ts';
import { galleryModel } from '../src/gallery-collection.ts';
import { galleryExamples } from '../src/gallery-examples.ts';
import { openPainting } from '../src/painting-file.ts';
import { TurntableFraming } from '../src/turntable.ts';

test('the default gallery ships both spatial paintings in order without embedded reference photos',async()=>{
  assert.deepEqual(galleryExamples.map(example=>example.name),['Face 1','Skull 1']);
  for(const example of galleryExamples) {
    const file=new Blob([await readFile(new URL(example.url))]);
    const {graph,settings}=await openPainting(file);
    assert.equal(graph.name,example.name);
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
