import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PaintingLayers } from './layers.ts';
import { Graph } from './graph.ts';
import { bedSurfaceColor } from './plate.ts';
import { defaultBrush, type Brush, type Tool } from './brush.ts';
import { knotStudy } from './study.ts';
import { StudioRenderer, defaultBackgrounds, readBackgrounds, type Backgrounds } from './renderer.ts';
import { Input } from './input.ts';
import { download, recover, remember } from './persistence.ts';
import { checkReferenceFits, compressPainting, openPainting, packPainting, type StudySettings } from './painting-file.ts';
import { loadPhoto, minPhotoScale, maxPhotoScale, type LoadedPhoto } from './reference-photo.ts';
import type { SpatialTool } from './spatial-depth.ts';
import { BackgroundPicker } from './background-picker.tsx';
import { Gallery } from './gallery.tsx';
import { GlassToolbar, LiquidToolRail } from './components/ui/liquid-glass-toolbar.tsx';
import { ReferenceTransform } from './reference-transform.tsx';
import { Icon } from './icons.tsx';
import { SettingInfo, Slider, type SliderSpec } from './slider.tsx';
import { ShadePalette } from './shade-palette.tsx';
import type { ShadeSelection } from './shade-depth.ts';
import printerDefaults from './profile.json';
import './style.css';

const tools: {id:Tool; name:string; key:string}[]=[
  {id:'spray',name:'Spray',key:'B'},{id:'connect',name:'Connect',key:'C'},{id:'smooth',name:'Smooth',key:'S'},
  {id:'lasso',name:'Depth lasso',key:'L'},{id:'shade',name:'Shade lasso',key:'V'},
  {id:'erase',name:'Erase',key:'E'},{id:'pan',name:'Pan',key:'H'},
];
const integer=new Intl.NumberFormat();
const brushSliders={
  value:{label:'Value',min:0,max:100,step:0.1,unit:'%',gray:true,help:'Choose the painted shade, from black at 0% to white at 100%.'},
  radius:{label:'Radius',min:2,max:100,step:0.1,help:'Sets how far the brush reaches from the cursor, in canvas units.'},
  rate:{label:'Flow',min:20,max:1600,step:1,unit:'/s',help:'Sets how many particles the spray tries to deposit per second.'},
  particle:{label:'Particle',min:0.4,max:16,step:0.01,help:'Sets the radius of each new spray particle, in canvas units.'},
  depthSpread:{label:'Depth spread',min:0,max:20,step:0.1,unit:'%',help:'Scatters particles around the depth of their shade. Higher values give a single shade more depth variation.'},
  edgeWidth:{label:'Edge width',min:0.2,max:16,step:0.01,help:'Sets the full thickness of a connection, in canvas units. Resize links applies it to existing connections.'},
  depthReach:{label:'Depth reach',min:0,max:100,step:0.1,unit:'%',help:'Controls how far apart in depth two particles can be and still connect. At 100%, every depth is eligible.'},
  strength:{label:'Strength',min:0,max:100,step:0.1,unit:'%',help:'Controls how far each pass blends a particle’s shade and depth toward its neighbors.'},
  smoothReach:{label:'Blend reach',min:2,max:50,step:0.1,help:'Sets the distance around each particle used to find neighbors for smoothing.'},
} satisfies Record<string,SliderSpec>;
type BrushSlider=keyof typeof brushSliders;
function restoreBrush(raw?:Brush):Brush {
  const b={...defaultBrush};
  if(!raw) return b;
  if(tools.some(t=>t.id===raw.tool)) b.tool=raw.tool;
  if(raw.lassoMode==='polygon') b.lassoMode='polygon';
  if(raw.linkMode==='resize') b.linkMode='resize';
  for(const key of Object.keys(brushSliders) as BrushSlider[]) {
    const {min,max}=brushSliders[key];
    if(Number.isFinite(raw[key])) b[key]=Math.min(max,Math.max(min,raw[key]));
  }
  return b;
}
type Profile=Record<Exclude<keyof typeof printerDefaults,'printer'>,string>;
const profileKey='spatial-paint.printer.v1';
const platformKey='spatial-paint.show-platform';
const galleryBackgroundKey='spatial-paint.gallery-background';
function readProfile():Profile {
  let saved:Partial<Profile>={};
  try {saved=JSON.parse(localStorage.getItem(profileKey) || '{}') || {};} catch { /* browser storage can be unavailable */ }
  const legacy=!Object.hasOwn(saved,'infill');
  const field=(key:keyof Profile)=>{
    const value=saved[key];
    if(typeof value==='string' && (value!=='' || !legacy)) return value;
    return printerDefaults[key]??'';
  };
  return {nozzleDiameterMm:field('nozzleDiameterMm'),filament:field('filament'),slicerPreset:field('slicerPreset'),
    supports:field('supports'),infill:field('infill'),brim:field('brim'),jobTransfer:field('jobTransfer')};
}
function Button({icon,label,onClick,pressed,disabled,text,className}:{
  icon:string;label:string;onClick:()=>void;pressed?:boolean;disabled?:boolean;text?:string;className?:string
}) {
  return <button type="button" className={className} title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon}/>{text && <span>{text}</span>}</button>;
}
function TurntablePanel({view,onExit}:{view:StudioRenderer;onExit:()=>void}) {
  const surface=useRef<HTMLDivElement>(null);
  const [hand,setHand]=useState(false);
  useLayoutEffect(()=>{
    view.setTurntable(surface.current!);
    surface.current?.focus({preventScroll:true});
    return ()=>view.setTurntable();
  },[view]);
  function navigate(pan:boolean) {
    view.turntable?.setHand(pan);setHand(pan);surface.current?.focus({preventScroll:true});
  }
  return <section className="turntable-panel" aria-label="3D preview">
    <GlassToolbar className="editor-bar"><span className="editor-title"><Icon name="cube"/>3D preview</span><span className="grow"/>
      <Button icon="close" label="Exit preview" text="Exit preview" onClick={onExit}/></GlassToolbar>
    <div className="spatial-body">
      <div className="viewport space" ref={surface} tabIndex={0} aria-label="Turntable viewport"/>
      <LiquidToolRail className="spatial-tools" label="Preview navigation" activeIndex={hand?1:0}>
        <Button icon="orbit" label="Rotate preview" pressed={!hand} onClick={()=>navigate(false)}/>
        <Button icon="pan" label="Pan preview" pressed={hand} onClick={()=>navigate(true)}/>
      </LiquidToolRail>
    </div>
  </section>;
}
type Surface='front'|'space'|'print';
type Menu='file'|'brush'|'profile'|'reference'|'front-color'|'space-color'|'sculpt'|null;
function App({graph,photo,initialFile,initialError}:{graph:{current:Graph};photo:{current?:LoadedPhoto};initialFile?:StudySettings;initialError?:string}) {
  const [layerStore]=useState(()=>({current:initialFile?.layers??new PaintingLayers(graph.current)}));
  const photoOwner=useRef(layerStore.current.items[initialFile?.referenceLayer??0]);
  const renderer=useRef<StudioRenderer|null>(null), input=useRef<Input|null>(null);
  const canvas=useRef<HTMLCanvasElement>(null), front=useRef<HTMLDivElement>(null), space=useRef<HTMLDivElement>(null), print=useRef<HTMLDivElement>(null);
  const cursor=useRef<HTMLDivElement>(null), picker=useRef<HTMLInputElement>(null), shell=useRef<HTMLElement>(null);
  const spatialCursor=useRef<HTMLDivElement>(null);
  const [spatialTool,setSpatialTool]=useState<SpatialTool>('orbit'),[spatialRadius,setSpatialRadius]=useState(44),[spatialStrength,setSpatialStrength]=useState(55);
  const [backgrounds,setBackgrounds]=useState(()=>readBackgrounds(initialFile?.view?.backgrounds));
  const [showPlatform,setShowPlatform]=useState(()=>{
    try {return localStorage.getItem(platformKey)!=='false';} catch {return true;}
  });
  const previewStatus=useRef<HTMLSpanElement>(null);
  const photoPicker=useRef<HTMLInputElement>(null),photoRequest=useRef(0);
  const [placing,setPlacing]=useState(false);
  const lassoOverlay=useRef<SVGSVGElement>(null);
  const [brush,setBrush]=useState(()=>restoreBrush(initialFile?.brush)), currentBrush=useRef(brush);
  const [name,setName]=useState(graph.current.name), [menu,setMenu]=useState<Menu>(null), [split,setSplit]=useState(62),[vertical,setVertical]=useState(53);
  const [preview,setPreview]=useState(false), [mobile,setMobile]=useState<Surface>('front'),[error,setError]=useState(initialError||'');
  const [showTurntable,setShowTurntable]=useState(false);
  const [galleryOpen,setGalleryOpen]=useState(false);
  const [galleryBackground,setGalleryBackground]=useState(()=>{
    try {return readBackgrounds({space:localStorage.getItem(galleryBackgroundKey)??undefined}).space;}
    catch {return defaultBackgrounds.space;}
  });
  const galleryButton=useRef<HTMLButtonElement>(null);
  const [shadeSelection,setShadeSelection]=useState<ShadeSelection|null>(null);
  const [finishing,setFinishing]=useState(false);
  const [zoom,setZoom]=useState(100), [profile,setProfile]=useState(readProfile), [,update]=useState(0);
  const [saveState,setSaveState]=useState(initialFile?'Recovered locally':''), unsaved=useRef(false), saveTimer=useRef(0), generation=useRef(0);
  const importJob=useRef<AbortController|null>(null);
  const [opening,setOpening]=useState(false),[exporting,setExporting]=useState(false);
  const exportBusy=useRef(false);
  currentBrush.current=brush;
  function settings():StudySettings {
    renderer.current?.rememberFraming();
    const layers=layerStore.current,owner=layers.items.indexOf(photoOwner.current);
    return {brush:currentBrush.current,view:renderer.current?.state(),layers,reference:owner>=0?photo.current:undefined,referenceLayer:Math.max(0,owner)};
  }
  function file() {return packPainting(graph.current,settings());}
  const saveLocal=()=>{
    const turn=++generation.current;
    clearTimeout(saveTimer.current);
    saveTimer.current=window.setTimeout(async()=>{
      if(layerStore.current.active.graph.drawing) {saveLocal();return;}
      try {await remember(file());if(generation.current===turn) setSaveState('Saved locally');}
      catch {if(generation.current===turn) setSaveState('Local save unavailable');}
    },500);
  };
  const commit=()=>{graph.current.revision=crypto.randomUUID();unsaved.current=true;setSaveState('Saving…');update(n=>n+1);saveLocal();};
  function replace(g:Graph,f?:StudySettings,reference?:LoadedPhoto) {
    setGalleryOpen(false);
    setShowTurntable(false);
    importJob.current?.abort();importJob.current=null;setOpening(false);
    clearTimeout(saveTimer.current);generation.current++;
    input.current?.cancel();setBackgrounds(readBackgrounds(f?.view?.backgrounds));graph.current=g;layerStore.current=f?.layers??new PaintingLayers(g);
    photoOwner.current=layerStore.current.items[f?.referenceLayer??0];renderer.current?.setGraph(g,layerStore.current);renderer.current?.restore(f?.view);
    photoRequest.current++;photo.current=reference;renderer.current?.setReference(activePhoto());setPlacing(false);
    setBrush(restoreBrush(f?.brush));setName(g.name);setZoom(Math.round((renderer.current?.zoom??1)*100));
    unsaved.current=false;setSaveState('');setMenu(null);setError('');update(n=>n+1);saveLocal();
  }
  function activePhoto() {
    const active=layerStore.current.active;
    return active.visible && active===photoOwner.current?photo.current:undefined;
  }
  function editPhoto(next?:LoadedPhoto) {
    photoRequest.current++;photo.current=next;photoOwner.current=layerStore.current.active;renderer.current?.setReference(next);
    commit();
  }
  function choosePhoto() {setMenu(null);setPlacing(false);photoPicker.current?.click();}
  async function placePhoto(file?:File,center?:{x:number;y:number}) {
    if(!file) return;
    const owner=layerStore.current.active;
    if(!owner.visible) return;
    const request=++photoRequest.current,g=owner.graph;
    setMenu(null);setPlacing(false);
    try {
      const point=center??{x:g.width/2,y:g.height/2};
      const reference={source:file,scale:1,opacity:0.5,...point};
      checkReferenceFits(graph.current,{...settings(),reference});
      const loaded=await loadPhoto(reference);
      if(request===photoRequest.current && layerStore.current.active===owner && owner.visible) {setError('');editPhoto(loaded);adjustReference();}
    } catch(e) {if(request===photoRequest.current) setError(e instanceof Error?e.message:'Could not place the reference image.');}
  }
  function adjustReference() {input.current?.dismissPalette();setMenu(null);setMobile('front');setPlacing(true);}
  function canvasPoint(x:number,y:number) {
    const p=renderer.current!.point(x,y),g=layerStore.current.active.graph;
    return {x:Math.max(0,Math.min(g.width,p.x)),y:Math.max(0,Math.min(g.height,p.y))};
  }
  function canReplace() {return (!unsaved.current && !layerStore.current.active.graph.drawing) || window.confirm('Replace this study? Save a file first to keep a separate copy.');}
  function save() {
    const saveFile=async()=>{
      if(exportBusy.current) return;
      const g=graph.current,revision=g.revision,name=g.name;
      exportBusy.current=true;setExporting(true);setMenu(null);
      try {
        const packed=file();
        download(await compressPainting(packed),name);
        if(graph.current===g && g.revision===revision) {
          unsaved.current=false;setSaveState('File saved');saveLocal();
        }
      } catch(e) {setError(e instanceof Error?e.message:'Could not save this painting.');}
      finally {exportBusy.current=false;setExporting(false);}
    };
    if(input.current) input.current.afterStroke(saveFile);else saveFile();
  }
  function changeLayers(action:(layers:PaintingLayers,view:StudioRenderer)=>void) {
    const view=renderer.current;if(!view) return;
    input.current?.changeLayer(()=>{
      view.rememberFraming();
      action(layerStore.current,view);
      view.activateLayer();view.setReference(activePhoto());
      setPlacing(false);setMenu(null);setZoom(Math.round(view.zoom*100));commit();
    });
  }
  function history(redo:boolean) {
    if(input.current?.dismissPalette()) return;
    if(finishing || (redo?layerStore.current.canRedo:layerStore.current.canUndo)) changeLayers(layers=>layers.history(redo));
  }
  function captureLayer() {
    changeLayers((_,view)=>{view.captureLayer();setMobile('front');});
  }
  useEffect(()=>{
    let view:StudioRenderer;
    try {
      view=new StudioRenderer(canvas.current!,{front:front.current!,space:space.current!,print:print.current!},graph.current,layerStore.current);
    } catch {setError('WebGL 2 is unavailable. Enable hardware acceleration or open this study in another browser.');return;}
    renderer.current=view;view.restore(initialFile?.view);view.setReference(activePhoto());setZoom(Math.round(view.zoom*100));
    view.previewStatus=pending=>{
      const label=pending?'Updating':'Live estimate';
      if(previewStatus.current && previewStatus.current.textContent!==label) previewStatus.current.textContent=label;
    };
    input.current=new Input(front.current!,view,cursor.current!,spatialCursor.current!,lassoOverlay.current!,()=>currentBrush.current,()=>{layerStore.current.stroke();commit();},()=>setZoom(Math.round(view.zoom*100)),setFinishing,setShadeSelection);
    return ()=>{clearTimeout(saveTimer.current);photoRequest.current++;importJob.current?.abort();input.current?.dispose();view.dispose();};
  },[]);
  useEffect(()=>{input.current?.setSpatialTool(spatialTool,spatialRadius,spatialStrength);},[spatialTool,spatialRadius,spatialStrength]);
  useEffect(()=>{renderer.current?.setPlatformVisible(showPlatform);},[showPlatform]);
  useEffect(()=>{input.current?.refresh();},[brush]);
  useEffect(()=>{
    const close=(e:PointerEvent)=>{
      const target=e.target as HTMLElement;
      if(!target.closest('[data-menu]')) setMenu(null);
      if(!target.closest('.place-reference')) setPlacing(false);
    };
    document.addEventListener('pointerdown',close);
    return ()=>document.removeEventListener('pointerdown',close);
  },[]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(galleryOpen) return;
      if(showTurntable) {
        if(e.key==='Escape') {e.preventDefault();exitTurntable();}
        if((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='s') {e.preventDefault();save();}
        return;
      }
      if(e.key==='Escape') {setMenu(null);setPlacing(false);return;}
      if((e.target as HTMLElement).matches('input,textarea,select')) return;
      const k=e.key.toLowerCase(), cmd=e.metaKey || e.ctrlKey;
      if(cmd && k==='z') {e.preventDefault();history(e.shiftKey);return;}
      if(cmd && k==='s') {e.preventDefault();save();return;}
      if(cmd && k==='o') {e.preventDefault();picker.current?.click();return;}
      if(cmd || e.altKey) return;
      const tool=tools.find(t=>t.key.toLowerCase()===k);
      if(tool) {setPlacing(false);setBrush(b=>({...b,tool:tool.id}));}
      if(k==='[' || k===']') setBrush(b=>({...b,radius:Math.max(2,Math.min(100,b.radius+(k===']'?2:-2)))}));
    };
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  });
  function setField<K extends keyof Brush>(key:K,value:Brush[K]) {setBrush(b=>({...b,[key]:value}));}
  function brushSlider(key:BrushSlider,inline?:string,accessibleName?:string) {
    return <Slider key={key} {...brushSliders[key]} value={brush[key]} set={v=>setField(key,v)} inline={inline} accessibleName={accessibleName}/>;
  }
  async function open(f?:File) {
    if(!f) return;
    importJob.current?.abort();
    const job=new AbortController();importJob.current=job;
    setOpening(true);setMenu(null);
    try {
      const {graph,settings}=await openPainting(f,job.signal);
      const reference=settings.reference && await loadPhoto(settings.reference);
      if(!job.signal.aborted && canReplace()) replace(graph,settings,reference);
    } catch(e) {if(!job.signal.aborted) setError(e instanceof Error?e.message:'Could not open this file.');}
    finally {if(importJob.current===job) {importJob.current=null;setOpening(false);}}
  }
  function togglePrint() {
    setMenu(null);setPreview(!preview);
    if(matchMedia('(max-width: 700px)').matches) setMobile(preview?'front':'print');
  }
  function enterTurntable() {
    input.current?.afterStroke(()=>{setMenu(null);setShowTurntable(true);});
  }
  function exitTurntable() {
    setShowTurntable(false);
    requestAnimationFrame(()=>space.current?.focus({preventScroll:true}));
  }
  function switchMobile(v:Surface) {setMobile(v); if(v==='print') setPreview(true);}
  const separator=(axis:'x'|'y')=>{
    const set=axis==='x'?setSplit:setVertical;
    const move=(e:React.PointerEvent)=>{
      if(!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const box=(axis==='x'?shell.current!:e.currentTarget.parentElement!).getBoundingClientRect();
      const value=axis==='x'?100*(e.clientX-box.left)/box.width:100*(e.clientY-box.top)/box.height;
      set(Math.max(25,Math.min(78,value)));
    };
    return <div role="separator" tabIndex={0} aria-label={axis==='x'?'Resize painting':'Resize print preview'} aria-orientation={axis==='x'?'vertical':'horizontal'} aria-valuemin={25} aria-valuemax={78} aria-valuenow={axis==='x'?split:vertical}
      className={'divider '+axis} onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);}}
      onPointerMove={move} onPointerUp={e=>e.currentTarget.releasePointerCapture(e.pointerId)}
      onKeyDown={e=>{if(['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(e.key)){e.preventDefault();set(v=>Math.max(25,Math.min(78,v+(['ArrowLeft','ArrowUp'].includes(e.key)?-2:2))));}}}/>;
  };
  const lassoTool=brush.tool==='lasso' || brush.tool==='shade';
  const hasSettings=brush.tool!=='pan' && brush.tool!=='shade';
  const g=graph.current, active=tools.find(t=>t.id===brush.tool)!;
  const layers=layerStore.current,ref=activePhoto();
  const strip=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    strip.current?.querySelector('[aria-pressed="true"]')?.parentElement?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[layers.active]);
  function backgroundControl(key:keyof Backgrounds) {
    const id=key==='front'?'front-color':'space-color',label=key==='front'?'Canvas background':'Spatial background';
    return <div className="menu-anchor" data-menu>
      <button className="background-button" type="button" title={label} aria-label={label} aria-expanded={menu===id}
        onClick={()=>setMenu(menu===id?null:id)}><i style={{background:backgrounds[key]}}/></button>
      {menu===id && <BackgroundPicker color={backgrounds[key]} original={defaultBackgrounds[key]} label={label} onChange={color=>{
        if(color===backgrounds[key]) return;
        const next={...backgrounds,[key]:color};renderer.current?.setBackgrounds(next);setBackgrounds(next);
        commit();
      }}/>}
    </div>;
  }
  const menuAction=(icon:string,title:string,action:()=>void,hint='')=><button onClick={action}><Icon name={icon}/><span>{title}</span><kbd>{hint}</kbd></button>;
  return <div className={'studio'+(showTurntable || galleryOpen?' showing-turntable':'')}
    style={{'--split':split+'%','--space-backdrop':backgrounds.space,'--glass-surface':bedSurfaceColor} as React.CSSProperties}>
    <GlassToolbar as="header" className="topbar">
      <div className="document-bar">
        <div className="menu-anchor" data-menu><button className="file-button" aria-expanded={menu==='file'} onClick={()=>setMenu(menu==='file'?null:'file')}>File <Icon name="chevron" size={12}/></button>
          {menu==='file' && <div className="popup file-menu">
            {menuAction('file','New painting',()=>{if(canReplace()) replace(new Graph());})}
            {menuAction('open','Open painting…',()=>{setMenu(null);picker.current?.click();},'⌘/Ctrl O')}
            {menuAction('save','Save painting…',save,'⌘/Ctrl S')}
            {menuAction('paper','Place reference image…',choosePhoto)}
            <hr/>{menuAction('depth','Open knot study',()=>{if(canReplace()) replace(knotStudy());})}
          </div>}
        </div>
        <button ref={galleryButton} type="button" title="Gallery" aria-label="Gallery"
          onClick={()=>input.current?.afterStroke(()=>{setMenu(null);setGalleryOpen(true);})}><Icon name="gallery"/><span>Gallery</span></button>
        <i className="line"/><Button icon="undo" label="Undo" disabled={!layers.canUndo && !finishing} onClick={()=>history(false)}/><Button icon="redo" label="Redo" disabled={!layers.canRedo} onClick={()=>history(true)}/>
        <input className="doc-name" aria-label="Painting name" maxLength={100} value={name} onChange={e=>{setName(e.target.value);}}
          onBlur={()=>{const n=name.trim()||'Untitled';setName(n);if(g.name!==n){g.name=n;commit();}}}
          onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur();}}/>
        <div className="file-actions">
          <Button icon="printer" label="Toggle print preview" text="Print preview" pressed={preview} onClick={togglePrint}/><i className="line"/>
          <Button icon="save" label="Save painting" text="Save" onClick={save}/>
        </div>
        <input hidden ref={picker} type="file" accept=".chacad,.json,application/json" onChange={e=>{void open(e.target.files?.[0]);e.target.value='';}}/>
        <input hidden ref={photoPicker} aria-label="Reference image file" type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" onChange={e=>{void placePhoto(e.target.files?.[0]);e.target.value='';}}/>
      </div>
      <div className={'view-actions mobile-'+mobile}>
        <div className="toolbar-group paint-controls" role="group" aria-label="Painting controls">
          <div className="menu-anchor brush-menu" data-menu><button title="Brush settings" aria-label="Brush settings" disabled={!hasSettings} aria-expanded={menu==='brush'} onClick={()=>setMenu(menu==='brush'?null:'brush')}><Icon name={brush.tool}/>{active.name}{hasSettings && <Icon name="chevron" size={12}/>}</button>
          {menu==='brush' && hasSettings && <div className="popup settings">
            {(brush.tool==='spray' || brush.tool==='lasso') && brushSlider('value')}
            {brush.tool!=='lasso' && brushSlider('radius')}
            {brush.tool==='spray' && <>
              <small>Option / Alt-drag to replace</small>
              {brushSlider('rate')}{brushSlider('particle')}{brushSlider('depthSpread')}
            </>}
            {brush.tool==='connect' && <>
              <div className="connect-modes" role="group" aria-label="Connection mode">
                <button aria-pressed={brush.linkMode==='draw'} onClick={()=>setField('linkMode','draw')}>Add links</button>
                <SettingInfo label="Add links" help="Brush across nearby particles to join them at the selected edge width."/>
                <button aria-pressed={brush.linkMode==='resize'} onClick={()=>setField('linkMode','resize')}>Resize links</button>
                <SettingInfo label="Resize links" help="Brush across existing connections to set their thickness."/>
              </div>
              {brushSlider('edgeWidth')}
              {brush.linkMode==='draw' && brushSlider('depthReach')}
            </>}
            {brush.tool==='smooth' && <>
              {brushSlider('strength')}{brushSlider('smoothReach')}
            </>}
          </div>}</div>
          {lassoTool && <div className="lasso-shape">
            <select className="lasso-mode" aria-label="Lasso shape" value={brush.lassoMode} onChange={e=>setField('lassoMode',e.target.value==='polygon'?'polygon':'freehand')}><option value="freehand">Freehand</option><option value="polygon">Polygon</option></select>
            <SettingInfo label="Lasso shape" help="Drag to outline a freehand selection, or choose Polygon and click each corner."/>
          </div>}
          {(brush.tool==='spray' || brush.tool==='lasso') && brushSlider('value','','Paint value')}
          {brush.tool==='smooth' && brushSlider('strength','Strength','Smooth strength')}
          {brush.tool==='connect' && brushSlider('edgeWidth',brush.linkMode==='resize'?'Resize':'Width','Connection width')}
          <span className="grow"/>{backgroundControl('front')}
          <div className="menu-anchor" data-menu><Button icon="paper" disabled={!layers.active.visible} label={ref?'Reference image settings':'Place reference image'} pressed={menu==='reference'} onClick={()=>ref?setMenu(menu==='reference'?null:'reference'):choosePhoto()}/>
            {ref && menu==='reference' && <div className="popup reference-settings">
              <Slider label="Opacity" help="Controls how strongly the reference photo shows through the canvas." min={0} max={100} step={0.1} value={ref.opacity*100} unit="%" set={v=>editPhoto({...ref,opacity:v/100})}/>
              <Slider label="Size" help="Scales the reference photo proportionally. 100% fits its original proportions to the canvas." min={minPhotoScale*100} max={maxPhotoScale*100} step={0.1} value={ref.scale*100} unit="%" set={v=>editPhoto({...ref,scale:v/100})}/>
              <div className="mode-buttons"><button onClick={adjustReference}>Transform</button>
                <button onClick={()=>editPhoto({...ref,x:layers.active.graph.width/2,y:layers.active.graph.height/2,scale:1})}>Fit</button>
                <button onClick={()=>{editPhoto();setMenu(null);}}>Remove</button></div>
            </div>}
          </div>
          <span className="zoom">{zoom}%</span><Button icon="fit" label="Fit painting" onClick={()=>{const v=renderer.current;if(v){v.zoom=1;v.panX=0;v.panY=0;v.request();setZoom(100);input.current?.refresh();}}}/>
        </div>
        <div className="toolbar-group space-controls" role="group" aria-label="Spatial view controls">{backgroundControl('space')}
          <Button icon="play" label="Turntable preview" text="Preview" onClick={enterTurntable}/>
          <Button icon="platform" label="Show build platform" pressed={showPlatform} onClick={()=>{
            setShowPlatform(!showPlatform);
            try {localStorage.setItem(platformKey,String(!showPlatform));} catch { /* The toggle still works for this session. */ }
          }}/>
          <Button icon="reset" label="Reset to painting view" text="Front" onClick={()=>renderer.current?.matchPainting()}/><Button icon="cube" label="3D overview" onClick={()=>renderer.current?.resetOrbit()}/></div>
      </div>
    </GlassToolbar>
    <GlassToolbar className="mobile-tabs">{(['front','space','print'] as Surface[]).map((v,i)=><button key={v} aria-pressed={mobile===v} onClick={()=>switchMobile(v)}>{['Painting','Spatial','Print'][i]}</button>)}</GlassToolbar>
    <main ref={shell} className={'workspace mobile-'+mobile+(preview?' with-print':'')} style={{'--vertical':vertical+'%'} as React.CSSProperties}>
      <canvas className="engine" ref={canvas} aria-hidden="true"/>
      <section className="editor paint-editor">
        <div className="paint-body">
          <LiquidToolRail className="rail" label="Painting tools" activeIndex={tools.findIndex(t=>t.id===brush.tool)}>{tools.map(t=><Button key={t.id} icon={t.id} label={t.name+' ('+t.key+')'} pressed={brush.tool===t.id} onClick={()=>setBrush(b=>({...b,tool:t.id}))}/>)}</LiquidToolRail>
          <div className="paint-surface" onDragOver={e=>{if(e.dataTransfer.types.includes('Files')) e.preventDefault();}}
            onDrop={e=>{e.preventDefault();if(renderer.current) void placePhoto(e.dataTransfer.files[0],canvasPoint(e.clientX,e.clientY));}}>
          <div ref={front} className="viewport front" tabIndex={0} aria-label="Painting canvas">
            <svg ref={lassoOverlay} className="lasso-overlay" aria-hidden="true"><path fillRule="evenodd"/><circle r="0"/></svg>
            <div className="cursor" ref={cursor} hidden/>
            {brush.tool==='lasso' && <span className="view-hint lasso-help">{brush.lassoMode==='polygon'?'Click corners · close at start or press Enter · Esc cancels':'Drag a loop · release to set depth'}</span>}
          </div>
          {shadeSelection && brush.tool==='shade' && input.current && <ShadePalette selection={shadeSelection} input={input.current} scale={()=>renderer.current?.scale()??1}/>}
          {ref && placing && renderer.current && <ReferenceTransform photo={ref} store={photo} view={renderer.current} commit={editPhoto} done={()=>setPlacing(false)}/>}
          </div>
        </div>
        <nav ref={strip} className="layer-strip" aria-label="Painting layers" onMouseLeave={()=>renderer.current?.hoverLayer()}
          onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) renderer.current?.hoverLayer();}}>
          {layers.items.map((l,i)=><div key={l.graph.id} className="layer-entry" onMouseEnter={()=>renderer.current?.hoverLayer(l)}
            onFocus={()=>renderer.current?.hoverLayer(l)}>
            <button aria-label={'Select Layer '+(i+1)} aria-pressed={layers.active===l}
              onClick={()=>{if(l!==layers.active) changeLayers(stack=>stack.select(l));}}>Layer {i+1}</button>
            <Button icon={l.visible?'eye':'eyeOff'} label={(l.visible?'Hide':'Show')+' Layer '+(i+1)}
              onClick={()=>changeLayers(stack=>stack.toggle(l))}/>
          </div>)}
        </nav>
      </section>
      {separator('x')}
      <div className="secondary">
        <section className="editor space-editor">
          <div className="spatial-body">
            <div ref={space} tabIndex={0} className={'viewport space '+spatialTool} aria-label="Orbit spatial view">
              <svg className="capture-guide" aria-hidden="true" viewBox={`0 0 ${layers.root.width} ${layers.root.height}`} preserveAspectRatio="xMidYMid meet">
                <rect width={layers.root.width} height={layers.root.height} vectorEffect="non-scaling-stroke"/>
              </svg>
              <div ref={spatialCursor} className="cursor spatial-cursor" hidden/>
              <span className="view-hint">{spatialTool==='sculpt'?'Drag to push · Option / Alt to pull · Space to orbit':spatialTool==='hand'?'Drag to pan':'Drag to orbit'}</span>
            </div>
            <LiquidToolRail className="spatial-tools" label="Spatial tools" activeIndex={spatialTool==='orbit'?0:spatialTool==='hand'?1:2}>
              {([['orbit','orbit','Orbit'],['hand','pan','Pan spatial view'],['sculpt','sculpt','Depth brush']] as const).map(([tool,icon,label])=>
                <Button key={tool} icon={icon} label={label} pressed={spatialTool===tool} onClick={()=>{setSpatialTool(tool);setMenu(null);space.current?.focus({preventScroll:true});}}/>)}
              {spatialTool==='sculpt' && <div className="menu-anchor" data-menu>
                <Button icon="settings" label="Depth brush settings" pressed={menu==='sculpt'} onClick={()=>setMenu(menu==='sculpt'?null:'sculpt')}/>
                {menu==='sculpt' && <div className="popup sculpt-settings">
                  <Slider label="Radius" help="Sets the depth brush radius in screen pixels." value={spatialRadius} min={6} max={160} step={0.1} unit="px" set={setSpatialRadius}/>
                  <Slider label="Strength" help="Sets how far a pass pushes particles in depth. Hold Option or Alt to pull them forward." value={spatialStrength} min={1} max={100} step={0.1} unit="%" set={setSpatialStrength}/>
                </div>}
              </div>}
              <Button className="capture-layer" icon="capture" label="New layer from spatial view" onClick={captureLayer}/>
            </LiquidToolRail>
          </div></section>
        {preview && separator('y')}
        <section className="editor print-editor"><GlassToolbar className="editor-bar"><span className="editor-title"><Icon name="printer"/>Print preview</span><span className="grow"/><span className="estimate" ref={previewStatus}>Live estimate</span>
          <div className="menu-anchor profile" data-menu><Button icon="settings" label="Printer profile" pressed={menu==='profile'} onClick={()=>setMenu(menu==='profile'?null:'profile')}/>
          {menu==='profile' && <div className="popup profile-form"><strong>{printerDefaults.printer}</strong>
            {([['nozzleDiameterMm','Nozzle (mm)'],['filament','Filament'],['slicerPreset','Slicer preset'],['supports','Supports'],['infill','Infill'],['brim','Brim'],['jobTransfer','Job transfer']] as const).map(([key,label])=><label key={key}>{label}<input value={profile[key]} placeholder="Unconfirmed" onChange={e=>{
              const next={...profile,[key]:e.target.value};setProfile(next);try {localStorage.setItem(profileKey,JSON.stringify(next));} catch {setError('Printer settings are available for this session only.');}
            }}/></label>)}<small>Profile notes · coverage estimate only</small></div>}</div>
          <Button icon="close" label="Close print preview" onClick={togglePrint}/></GlassToolbar>
          <div ref={print} className="viewport print" aria-label="Projected black material coverage"/></section>
      </div>
      {showTurntable && renderer.current && <TurntablePanel view={renderer.current} onExit={exitTurntable}/>}
      {galleryOpen && renderer.current && <Gallery view={renderer.current} background={galleryBackground} onBackgroundChange={color=>{
        setGalleryBackground(color);
        try {localStorage.setItem(galleryBackgroundKey,color);} catch { /* Keep the session preference when storage is unavailable. */ }
      }} onExit={()=>{
        setGalleryOpen(false);requestAnimationFrame(()=>galleryButton.current?.focus({preventScroll:true}));
      }}/>}
    </main>
    <footer><span className="status-tool"><Icon name={brush.tool} size={14}/>{layers.active.visible?active.name:'Layer '+(layers.items.indexOf(layers.active)+1)+' hidden'}</span><i className="line"/><span>{integer.format(layers.items.reduce((n,l)=>n+l.graph.dots.count,0))} nodes</span><span>{integer.format(layers.items.reduce((n,l)=>n+l.graph.links.size,0))} edges</span><span className="grow"/><span className="save-state">{opening?'Opening painting…':exporting?'Saving file…':finishing?'Finishing stroke…':saveState}</span></footer>
    {error && <div className="alert" role="alert">{error}<Button icon="close" label="Dismiss error" onClick={()=>setError('')}/></div>}
  </div>;
}
async function start() {
  let initialFile:StudySettings|undefined, g:Graph|undefined, reference:LoadedPhoto|undefined, message:string|undefined;
  try {
    const saved=await recover();
    if(saved) {
      const loaded=await openPainting(saved);
      reference=loaded.settings.reference && await loadPhoto(loaded.settings.reference);
      g=loaded.graph;initialFile=loaded.settings;
    }
  }
  catch {initialFile=undefined;message='Could not recover a local study. You can open a saved painting from File.';}
  createRoot(document.getElementById('root')!).render(<App graph={{current:g??new Graph()}} photo={{current:reference}} initialFile={initialFile} initialError={message}/>);
}
void start();
