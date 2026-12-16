import { galleryModel, type GalleryEntry } from './gallery-collection.ts';
import { openPainting } from './painting-file.ts';
import { readBackgrounds } from './renderer.ts';

export const galleryExamples=[
  {id:'face-1',name:'Example 1',url:new URL('../examples/gallery/face-1.chacad',import.meta.url).href},
  {id:'skull-1',name:'Example 2',url:new URL('../examples/gallery/skull-1.chacad',import.meta.url).href},
];

const loaded=new Map<string,GalleryEntry>();
export async function loadGalleryExample(example:typeof galleryExamples[number],signal:AbortSignal) {
  const cached=loaded.get(example.id);
  if(cached) return cached;
  const response=await fetch(example.url,{signal});
  if(!response.ok) throw Error('Could not fetch '+example.name);
  const {graph,settings}=await openPainting(await response.blob(),signal);
  signal.throwIfAborted();
  const entry={...galleryModel(graph,example.name,readBackgrounds(settings.view?.backgrounds).space,settings.layers),id:example.id,name:example.name};
  loaded.set(example.id,entry);
  return entry;
}
