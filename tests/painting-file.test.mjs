import test from 'node:test';
import assert from 'node:assert/strict';
import {Graph} from '../src/graph.ts';
import {fittedPhotoSize,resizeFromCorner,photoSource} from '../src/reference-photo.ts';
import {packPainting,compressPainting,openPainting} from '../src/painting-file.ts';

function study() {
  const graph=new Graph();
  graph.name='Épreuve — 作品';
  const a=graph.add(45,40,-12.25,2.3,'star',.3,77),b=graph.add(45,40,450,7,'prism',1,4);
  graph.connect(a,b,1/3);
  const settings={brush:{tool:'shade',value:30},view:{zoom:2,panX:1.5,panY:-3,eye:[7,12,700],target:[5,6,7],orbitZoom:.833}};
  return {graph,settings};
}

test('raw and compressed painting files preserve all records, high IDs, camera and brush settings',async()=>{
  const {graph,settings}=study(),doc=graph.snapshot();
  doc.nodes[1].id=4000000001;doc.edges[0].b=4000000001;doc.edges[0].id=4100000000;
  const packed=packPainting(Graph.load(doc),settings);
  for(const source of [packed,await compressPainting(packed)]) {
    const restored=await openPainting(source);
    assert.deepEqual(restored.graph.snapshot(),doc);
    assert.deepEqual(restored.settings,settings);
  }
});

test('the packed snapshot remains independent of later edits',async()=>{
  const {graph,settings}=study(),before=graph.snapshot(),packed=packPainting(graph,settings);
  graph.begin();graph.erase(1);
  assert.throws(()=>packPainting(graph,settings));graph.finish();
  assert.deepEqual((await openPainting(packed)).graph.snapshot(),before);
});

for(const [type,encoded] of [
  ['image/png','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE2YAAAAASUVORK5CYII='],
  ['image/jpeg','/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z'],
]) {
  test(type+' reference round-trips with its exact bytes, type and placement',async()=>{
    const {graph,settings}=study(),before=graph.snapshot(),bytes=Buffer.from(encoded,'base64');
    const placement={x:67.5,y:101,scale:1.75,opacity:.4};
    const source=await photoSource(new Blob([bytes],{type:'application/octet-stream'}));
    assert.equal(source.type,type);
    const packed=packPainting(graph,{...settings,reference:{...placement,source}});
    assert.equal(await packed.slice(0,8).text(),'CHACAD02');
    for(const file of [packed,await compressPainting(packed)]) {
      const loaded=await openPainting(file);
      assert.deepEqual(loaded.graph.snapshot(),before);
      const {source,...rest}=loaded.settings.reference;
      assert.deepEqual(rest,placement);
      assert.equal(source.type,type);
      assert.deepEqual(Buffer.from(await source.arrayBuffer()),bytes);
    }
    await assert.rejects(openPainting(packed.slice(0,-1)),/reference/i);
    assert.equal(await packPainting(graph,settings).slice(0,8).text(),'CHACAD01');
  });
}

test('reference import checks the image signature even with a JPEG file extension and MIME type',async()=>{
  await assert.rejects(photoSource(new File(['invalid'],'test.jpg',{type:'image/jpeg'})),/PNG or JPEG/);
});

test('dragging any reference corner keeps its opposite corner fixed, including at scale limits',()=>{
  const size=fittedPhotoSize({naturalWidth:800,naturalHeight:400},{width:200,height:200});
  assert.deepEqual(size,{width:200,height:100});
  const start={x:80,y:30,scale:1,opacity:.5};
  for(const x of [-1,1]) for(const y of [-1,1]) {
    for(const [factor,expected] of [[0.5,1.5],[-3,0.1],[5,3]]) {
      const next=resizeFromCorner(start,size,{x,y},factor*size.width*x,factor*size.height*y);
      assert.equal(next.scale,expected);
      assert.equal(next.x-x*size.width*next.scale/2,start.x-x*size.width/2);
      assert.equal(next.y-y*size.height*next.scale/2,start.y-y*size.height/2);
    }
  }
});

test('legacy JSON files and previously autosaved objects reopen, including version-one shades',async()=>{
  const {graph,settings}=study();
  const doc={...graph.snapshot(),version:1,nodes:[{x:5,y:9,d:45,r:1,id:2}],edges:[],...settings};
  for(const source of [doc,new Blob([JSON.stringify(doc)])]) {
    const restored=await openPainting(source);
    assert.deepEqual(restored.graph.snapshot(),Graph.load(doc).snapshot());
    assert.deepEqual(restored.settings,settings);
  }
});

test('invalid or truncated files fail validation before replacement',async()=>{
  const {graph,settings}=study(),packed=packPainting(graph,settings);
  await assert.rejects(openPainting(packed.slice(0,10)),/header/i);
  await assert.rejects(openPainting(packed.slice(0,-1)),/length/i);
  const broken=await packed.arrayBuffer(),data=new DataView(broken);
  data.setUint32(broken.byteLength-12,999,true); // Missing endpoint
  await assert.rejects(openPainting(new Blob([broken])),/edge/i);
  await assert.rejects(openPainting(new Blob(['{}'])),/records/i);
  const controller=new AbortController();controller.abort();
  await assert.rejects(openPainting(packed,controller.signal),{name:'AbortError'});
});

test('a Safari autosave with repeated backing records reads the first graph and the trailing photo',async()=>{
  const {graph,settings}=study();
  const source=new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aE2YAAAAASUVORK5CYII=','base64')]);
  const original=packPainting(graph,{...settings,reference:{source,x:4,y:7,scale:1,opacity:0}});
  const records=original.slice(0,-source.size);
  class SafariSnapshot extends Blob {get size(){return original.size;}}
  const damaged=new SafariSnapshot([records,records,source]);
  assert.equal(await damaged.slice(records.size,records.size+8).text(),'CHACAD02');
  const loaded=await openPainting(damaged);
  assert.deepEqual(loaded.graph.snapshot(),graph.snapshot());
  assert.deepEqual(await loaded.settings.reference.source.arrayBuffer(),await source.arrayBuffer());
  assert.equal(packPainting(loaded.graph,loaded.settings).size,original.size);
});
