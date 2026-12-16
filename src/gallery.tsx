import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Color } from 'three';
import { addGalleryModel, galleryModel, readGallery, removeGalleryModel, type GalleryEntry, type GalleryItem } from './gallery-collection.ts';
import { galleryExamples, loadGalleryExample } from './gallery-examples.ts';
import { GalleryLab } from './gallery-lab.tsx';
import { exampleHidden, hideExample, readBackdrop, readLook, readScene, saveBackdrop, saveLook, saveScene, type Backdrop, type GalleryScene } from './gallery-look.ts';
import { openLabFile, saveLabFile } from './gallery-file.ts';
import { checkFragment } from './gallery-shaders.ts';
import { download } from './persistence.ts';
import { GalleryRenderer } from './gallery-renderer.ts';
import { BackgroundPicker } from './background-picker.tsx';
import { Icon } from './icons.tsx';
import { GlassToolbar, LiquidToolRail } from './components/ui/liquid-glass-toolbar.tsx';
import { openPainting } from './painting-file.ts';
import { defaultBackgrounds, readBackgrounds, type StudioRenderer } from './renderer.ts';

// Choose the grid with the largest available square for each turntable.
function columnsFor(n:number,width:number,height:number) {
  let best=1,size=0;
  for(let cols=1;cols<=n;cols++) {
    if(n===6 && n%cols!==0) continue;
    const rows=Math.ceil(n/cols),side=Math.min(width/cols,height/rows);
    if(side>size || (side===size && cols*rows<best*Math.ceil(n/best))) {size=side;best=cols;}
  }
  return best;
}
function captionColor(background:string) {
  const {r,g,b}=new Color(background);
  const luminance=0.2126*r+0.7152*g+0.0722*b;
  return (luminance+0.05)/0.05 >= 1.05/(luminance+0.05) ? '#000' : '#fff';
}
export function Gallery({view,background,onBackgroundChange,onExit}:{
  view:StudioRenderer;background:string;onBackgroundChange:(color:string)=>void;onExit:()=>void
}) {
  const [examples,setExamples]=useState<GalleryEntry[]>([]),[imports,setImports]=useState<GalleryItem[]>([]);
  const items=useMemo(()=>[...examples,...imports],[examples,imports]);
  const [selected,setSelected]=useState<GalleryEntry['id']|null>(null);
  const [cols,setCols]=useState(1),[hand,setHand]=useState(false),[loading,setLoading]=useState('Opening gallery…');
  const [loadingExamples,setLoadingExamples]=useState(true);
  const [error,setError]=useState(''),[sessionOnly,setSessionOnly]=useState(false);
  const [backdrop,setBackdrop]=useState(readBackdrop);
  const [paused,setPaused]=useState(false),[downloading,setDownloading]=useState(false);
  const [sceneEdits,setSceneEdits]=useState(new Map<GalleryEntry['id'],GalleryScene>());
  const storedScenes=useMemo(()=>{
    const map=new Map<GalleryEntry['id'],GalleryScene>();
    for(const item of items) {const scene=readScene(item);if(scene) map.set(item.id,scene);}
    return map;
  },[items]);
  const scenes=useMemo(()=>new Map([...storedScenes,...sceneEdits]),[storedScenes,sceneEdits]);
  const gridScroll=useRef(0);
  const [colorOpen,setColorOpen]=useState(false);
  const colorMenu=useRef<HTMLDivElement>(null),colorButton=useRef<HTMLButtonElement>(null);
  const host=useRef<HTMLElement>(null),grid=useRef<HTMLDivElement>(null),picker=useRef<HTMLInputElement>(null);
  const detail=useRef<HTMLDivElement>(null),display=useRef<GalleryRenderer|null>(null);
  const addButton=useRef<HTMLButtonElement>(null),lastSelected=useRef<GalleryEntry['id']|null>(null);
  const lifetime=useRef<AbortController|null>(null),queue=useRef(Promise.resolve());
  const index=items.findIndex(item=>item.id===selected),current=items[index];
  const scene=(current && scenes.get(current.id))??{color:background,backdrop};
  const backgroundLabel=current?'Painting background':'Gallery background';

  useEffect(()=>{
    const job=new AbortController();lifetime.current=job;
    queue.current=readGallery().then(({items,unavailable})=>{
      if(job.signal.aborted) return;
      setImports(items);setSessionOnly(unavailable || items.some(item=>item.id<0));setLoading('');
    });
    async function openExamples() {
      const missing:string[]=[];
      for(const example of galleryExamples) {
        if(exampleHidden(example.id)) continue;
        try {
          const entry=await loadGalleryExample(example,job.signal);
          if(!job.signal.aborted) setExamples(list=>[...list,entry]);
        }
        catch {missing.push(example.name);}
        if(job.signal.aborted) return;
      }
      if(missing.length) setError(previous=>[previous,'Could not load '+missing.join(' and ')+'. Reopen the gallery to try again.'].filter(Boolean).join('\n'));
      setLoadingExamples(false);
    }
    void openExamples();
    return ()=>job.abort();
  },[]);
  useLayoutEffect(()=>{
    const engine=new GalleryRenderer(view);display.current=engine;
    return ()=>{display.current=null;engine.dispose();};
  },[view]);
  useLayoutEffect(()=>{display.current?.setBackground(scene.color,scene.backdrop);},[view,scene.color,scene.backdrop]);
  useEffect(()=>{
    if(!colorOpen) return;
    const outside=(e:PointerEvent)=>{if(!colorMenu.current?.contains(e.target as Node)) setColorOpen(false);};
    document.addEventListener('pointerdown',outside);
    return ()=>document.removeEventListener('pointerdown',outside);
  },[colorOpen]);
  useLayoutEffect(()=>{
    const surfaces=new Map<string,HTMLElement>();
    for(const el of host.current!.querySelectorAll<HTMLElement>('[data-painting]')) surfaces.set(el.dataset.painting!,el);
    display.current?.setViews(items,surfaces,selected,scenes);
  },[view,items,selected,scenes]);
  useLayoutEffect(()=>{display.current?.setPaused(paused);},[view,paused,selected]);
  useLayoutEffect(()=>{
    display.current?.setHand(hand);
  },[hand,selected]);
  useLayoutEffect(()=>{
    if(current) {detail.current?.focus({preventScroll:true});lastSelected.current=current.id;}
    else {
      const tile=host.current?.querySelector<HTMLButtonElement>(`button[data-entry="${lastSelected.current}"]`);
      if(grid.current) grid.current.scrollTop=gridScroll.current;
      (tile??addButton.current)?.focus({preventScroll:true});
      tile?.scrollIntoView({block:'nearest'});
    }
  },[selected]);
  useLayoutEffect(()=>{
    const el=grid.current;
    if(!el) return;
    const fit=()=>{setCols(columnsFor(Math.min(6,items.length),el.clientWidth,el.clientHeight));view.request();};
    fit();
    const observer=new ResizeObserver(fit);observer.observe(el);
    return ()=>observer.disconnect();
  },[items.length,selected,view]);

  function add(files:File[]) {
    const job=lifetime.current;
    if(!job || files.length===0) return;
    queue.current=queue.current.then(async()=>{
      if(job.signal.aborted) return;
      const errors:string[]=[];setError('');
      for(const file of files) {
        if(job.signal.aborted) return;
        try {
          setLoading('Adding '+file.name+'…');
          let model;
          if(/\.chalab$/i.test(file.name)) {
            const edition=await openLabFile(file,job.signal);
            const custom=new Set(edition.lab.look.filter(b=>b.effect==='custom').map(b=>b.code));
            for(const code of custom) {
              const message=checkFragment(view.renderer.getContext() as WebGL2RenderingContext,code);
              if(message) throw Error('Custom shader: '+message);
            }
            model=edition;
          } else if(/\.chacad$/i.test(file.name)) {
            const {graph,settings}=await openPainting(file,job.signal);
            model=galleryModel(graph,file.name,readBackgrounds(settings.view?.backgrounds).space,settings.layers);
          } else throw Error('Choose a .chacad or .chalab painting.');
          job.signal.throwIfAborted();
          const item=await addGalleryModel(model);
          if(job.signal.aborted) return;
          setImports(list=>[...list,item]);if(item.id<0) setSessionOnly(true);
        } catch(e) {
          if(job.signal.aborted) return;
          errors.push(file.name+' — '+(e instanceof Error?e.message:'Could not open painting.'));
        }
      }
      setError(errors.join('\n'));setLoading('');
    });
  }
  function select(id:GalleryEntry['id']|null) {
    setSelected(id);setHand(false);setColorOpen(false);
    setPaused(items.find(item=>item.id===id)?.lab?.view.paused??false);
  }
  function changeScene(next:GalleryScene) {
    if(current) {
      if(!saveScene(current.id,next)) setSessionOnly(true);
      setSceneEdits(prev=>new Map(prev).set(current.id,next));
    } else {
      if(next.color!==background) onBackgroundChange(next.color);
      if(next.backdrop!==backdrop) {setBackdrop(next.backdrop);if(!saveBackdrop(next.backdrop)) setSessionOnly(true);}
    }
  }
  async function exportLab() {
    const pose=display.current?.snapshot(),job=lifetime.current;
    if(!current || !pose || !job || downloading) return;
    setDownloading(true);setError('');
    try {
      const file=await saveLabFile(current,{look:readLook(current.id,current.lab?.look),scene,view:pose});
      if(!job.signal.aborted) download(file,current.name,'.chalab');
    } catch(e) {if(!job.signal.aborted) setError(e instanceof Error?e.message:'Could not save the lab file.');}
    finally {if(!job.signal.aborted) setDownloading(false);}
  }
  function step(delta:number) {
    if(items.length>1 && index>=0) select(items[(index+delta+items.length)%items.length].id);
  }
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.altKey || e.ctrlKey || e.metaKey) return;
      if(colorOpen) {
        if(e.key==='Escape') {e.preventDefault();setColorOpen(false);colorButton.current?.focus();}
        return;
      }
      if(e.target instanceof HTMLElement && e.target.closest('textarea,input,select,[role=slider]')) return;
      if(e.key==='Escape') {e.preventDefault();if(current) select(null);else onExit();}
      if(current && (e.key==='ArrowLeft' || e.key==='ArrowRight')) {e.preventDefault();step(e.key==='ArrowLeft'?-1:1);}
    };
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  });
  async function remove() {
    if(!current) return;
    try {
      if(typeof current.id==='number') await removeGalleryModel(current.id);
      else if(!hideExample(current.id)) setSessionOnly(true);
      saveLook(current.id,null);saveScene(current.id,null);
      if(lifetime.current?.signal.aborted) return;
      setExamples(list=>list.filter(item=>item.id!==current.id));
      setImports(list=>list.filter(item=>item.id!==current.id));select(null);
    } catch {setError('Could not remove this painting from the gallery.');}
  }
  return <section className="turntable-panel gallery-panel" ref={host} aria-label="Painting gallery"
    onDragOver={e=>{if(e.dataTransfer.types.includes('Files')) e.preventDefault();}}
    onDrop={e=>{e.preventDefault();add(Array.from(e.dataTransfer.files));}}>
    <GlassToolbar className="editor-bar gallery-bar">
      {current ? <>
        <button type="button" onClick={()=>select(null)} aria-label="Back to gallery" title="Back to gallery">
          <Icon name="previous"/><span>Back<span className="gallery-back-destination"> to gallery</span></span>
        </button>
        <span className="line"/><span className="gallery-name" title={current.name}>{current.name}</span><span className="grow"/>
        <button type="button" aria-label="Previous painting" title="Previous painting (←)" disabled={items.length<2} onClick={()=>step(-1)}><Icon name="previous"/></button>
        <span className="gallery-position">{index+1} / {items.length}</span>
        <button type="button" aria-label="Next painting" title="Next painting (→)" disabled={items.length<2} onClick={()=>step(1)}><Icon name="next"/></button>
        <span className="line"/><button type="button" aria-label="Download .chalab" title="Download .chalab" disabled={downloading} onClick={exportLab}><Icon name="download"/></button>
        <button type="button" aria-label="Remove from gallery" title="Remove from gallery" onClick={remove}><Icon name="remove"/></button>
      </> : <>
        <span className="editor-title"><Icon name="gallery"/>Gallery</span><span className="line"/>
        <button type="button" ref={addButton} onClick={()=>picker.current?.click()}><Icon name="add"/>Add paintings</button>
        <span className="grow"/>
      </>}
      <div className="menu-anchor" ref={colorMenu} onBlur={e=>{
        if(!e.currentTarget.contains(e.relatedTarget)) setColorOpen(false);
      }}>
        <button ref={colorButton} type="button" className="background-button" title={backgroundLabel}
          aria-label={backgroundLabel} aria-expanded={colorOpen} onClick={()=>setColorOpen(open=>!open)}>
          <i style={{background:scene.color}}/>
        </button>
        {colorOpen && <BackgroundPicker color={scene.color} original={current?.background??defaultBackgrounds.space}
          label={backgroundLabel} onChange={color=>changeScene({...scene,color})}>
          <label className="lab-row">Backdrop<select aria-label="Background effect" value={scene.backdrop}
            onChange={e=>changeScene({...scene,backdrop:e.target.value as Backdrop})}>
            <option value="solid">Solid</option><option value="spotlight">Spotlight</option><option value="grain">Fine grain</option>
          </select></label>
        </BackgroundPicker>}
      </div>
      <button type="button" aria-label="Return to editor" title="Return to editor" onClick={onExit}><Icon name="close"/></button>
      <input type="file" ref={picker} hidden multiple accept=".chacad,.chalab" aria-label="Gallery files"
        onChange={e=>{add(Array.from(e.target.files??[]));e.target.value='';}}/>
    </GlassToolbar>
    {(loading || loadingExamples || sessionOnly) && <div className="gallery-status" role="status">{loading || (loadingExamples?'Opening examples…':'Browser storage is limited. Some paintings are available for this session only.')}</div>}
    {error && <div className="gallery-error" role="alert"><span>{error}</span><button type="button" aria-label="Dismiss gallery error" onClick={()=>setError('')}><Icon name="close"/></button></div>}
    {current ? <div className="spatial-body">
      <div ref={detail} className="viewport space" tabIndex={0} data-painting={current.id} aria-label="Gallery turntable viewport"
        onPointerMove={e=>{const r=e.currentTarget.getBoundingClientRect();display.current?.setMouse((e.clientX-r.left)/r.width,1-(e.clientY-r.top)/r.height);}}/>
      <GalleryLab key={current.id} item={current} gl={view.renderer.getContext() as WebGL2RenderingContext}
        onChange={look=>{if(!saveLook(current.id,look)) setSessionOnly(true);display.current?.setLook(current.id,look);}}/>
      <LiquidToolRail className="spatial-tools" label="Preview navigation" activeIndex={hand?1:0}>
        <button type="button" title="Rotate preview" aria-label="Rotate preview" aria-pressed={!hand} onClick={()=>setHand(false)}><Icon name="orbit"/></button>
        <button type="button" title="Pan preview" aria-label="Pan preview" aria-pressed={hand} onClick={()=>setHand(true)}><Icon name="pan"/></button>
        <button type="button" title={paused?'Resume rotation':'Pause rotation'} aria-label={paused?'Resume rotation':'Pause rotation'}
          onClick={()=>setPaused(value=>!value)}><Icon name={paused?'play':'pause'}/></button>
      </LiquidToolRail>
    </div> : <div className="gallery-grid" ref={grid} onScroll={e=>{gridScroll.current=e.currentTarget.scrollTop;view.request();}} style={{
      color:captionColor(background),
      gridTemplateColumns:`repeat(${cols},minmax(0,1fr))`,
      gridAutoRows:`${100/Math.max(1,Math.ceil(Math.min(items.length,6)/cols))}%`,
    }}>
      {items.map(item=><button type="button" className="gallery-tile" key={item.id} data-entry={item.id} style={{color:captionColor(scenes.get(item.id)?.color??item.background)}}
        aria-label={'Preview '+item.name} onClick={()=>select(item.id)}>
        <span className="gallery-surface" data-painting={item.id}/><span className="gallery-caption">{item.name}</span>
      </button>)}
      {!items.length && !loading && !loadingExamples && <button type="button" className="gallery-empty" onClick={()=>picker.current?.click()}>
        <Icon name="open"/>Drop .chacad or .chalab paintings here</button>}
    </div>}
  </section>;
}
