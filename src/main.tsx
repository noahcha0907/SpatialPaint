import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Graph } from './graph.ts';
import { defaultBrush, type Brush, type Tool } from './brush.ts';
import { knotStudy } from './study.ts';
import { StudioRenderer } from './renderer.ts';
import { Input } from './input.ts';
import { download, recover, remember, type StudyFile } from './persistence.ts';
import { Icon } from './icons.tsx';
import printerDefaults from './profile.json';
import './style.css';

const tools: {id:Tool; name:string; key:string}[]=[
  {id:'spray',name:'Spray',key:'B'},{id:'connect',name:'Connect',key:'C'},{id:'smooth',name:'Smooth',key:'S'},
  {id:'lasso',name:'Depth lasso',key:'L'},
  {id:'erase',name:'Erase',key:'E'},{id:'pan',name:'Pan',key:'H'},
];
const integer=new Intl.NumberFormat();
function restoreBrush(raw?:Brush):Brush {
  const b={...defaultBrush};
  if(!raw) return b;
  if(tools.some(t=>t.id===raw.tool)) b.tool=raw.tool;
  if(raw.lassoMode==='polygon') b.lassoMode='polygon';
  if(raw.linkMode==='resize') b.linkMode='resize';
  for(const [key,min,max] of [['value',0,100],['radius',2,100],['rate',20,1600],['particle',0.4,5],
    ['edgeWidth',0.2,16],['strength',0,100],['depthReach',0,100],['smoothReach',2,50]] as const)
    if(Number.isFinite(raw[key])) b[key]=Math.min(max,Math.max(min,raw[key]));
  return b;
}
type Profile={nozzleDiameterMm:string;filament:string;slicerPreset:string;jobTransfer:string};
const profileKey='spatial-paint.printer.v1';
function readProfile():Profile {
  let saved:Partial<Profile>={};
  try {saved=JSON.parse(localStorage.getItem(profileKey) || '{}') || {};} catch { /* browser storage can be unavailable */ }
  const field=(key:keyof Profile)=>typeof saved[key]==='string' ? saved[key]! : printerDefaults[key] ?? '';
  return {nozzleDiameterMm:field('nozzleDiameterMm'),filament:field('filament'),slicerPreset:field('slicerPreset'),jobTransfer:field('jobTransfer')};
}
function Button({icon,label,onClick,pressed,disabled,text}:{
  icon:string;label:string;onClick:()=>void;pressed?:boolean;disabled?:boolean;text?:string
}) {
  return <button type="button" title={label} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon}/>{text && <span>{text}</span>}</button>;
}
function Slider({label,value,min,max,step=1,unit='',set,gray=false}:{label:string;value:number;min:number;max:number;step?:number;unit?:string;set:(v:number)=>void;gray?:boolean}) {
  return <label className={'slider '+(gray?'gray':'')}><span>{label}</span>
    <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={e=>set(Number(e.target.value))}/>
    <output>{value}{unit}</output></label>;
}
type Surface='front'|'space'|'print';
type Menu='file'|'brush'|'profile'|null;
function App({initial,initialFile,initialError}:{initial:Graph;initialFile?:StudyFile;initialError?:string}) {
  const graph=useRef(initial), renderer=useRef<StudioRenderer|null>(null), input=useRef<Input|null>(null);
  const canvas=useRef<HTMLCanvasElement>(null), front=useRef<HTMLDivElement>(null), space=useRef<HTMLDivElement>(null), print=useRef<HTMLDivElement>(null);
  const cursor=useRef<HTMLDivElement>(null), picker=useRef<HTMLInputElement>(null), shell=useRef<HTMLElement>(null);
  const previewStatus=useRef<HTMLSpanElement>(null);
  const lassoOverlay=useRef<SVGSVGElement>(null);
  const [brush,setBrush]=useState(()=>restoreBrush(initialFile?.brush)), currentBrush=useRef(brush);
  const [name,setName]=useState(initial.name), [menu,setMenu]=useState<Menu>(null), [split,setSplit]=useState(62),[vertical,setVertical]=useState(53);
  const [preview,setPreview]=useState(false), [mobile,setMobile]=useState<Surface>('front'),[error,setError]=useState(initialError||'');
  const [zoom,setZoom]=useState(100), [profile,setProfile]=useState(readProfile), [,update]=useState(0);
  const [saveState,setSaveState]=useState(initialFile?'Recovered locally':''), unsaved=useRef(false), saveTimer=useRef(0), generation=useRef(0);
  currentBrush.current=brush;
  function file():StudyFile {return {...graph.current.snapshot(),brush:{...currentBrush.current},view:renderer.current?.state()};}
  const saveLocal=()=>{
    const turn=++generation.current;
    clearTimeout(saveTimer.current);
    saveTimer.current=window.setTimeout(async()=>{
      if(graph.current.drawing) {saveLocal();return;}
      try {await remember(file());if(generation.current===turn) setSaveState('Saved locally');}
      catch {if(generation.current===turn) setSaveState('Local save unavailable');}
    },500);
  };
  const commit=()=>{unsaved.current=true;setSaveState('Saving…');update(n=>n+1);saveLocal();};
  function replace(g:Graph,f?:StudyFile) {
    clearTimeout(saveTimer.current);generation.current++;
    input.current?.cancel();graph.current=g;renderer.current?.setGraph(g);renderer.current?.restore(f?.view);
    setBrush(restoreBrush(f?.brush));setName(g.name);setZoom(Math.round((renderer.current?.zoom??1)*100));
    unsaved.current=false;setSaveState('');setMenu(null);setError('');update(n=>n+1);saveLocal();
  }
  function canReplace() {return !unsaved.current || window.confirm('Replace this study? Save a file first to keep a separate copy.');}
  function save() {
    if(graph.current.drawing) return;
    download(file());unsaved.current=false;setMenu(null);setSaveState('File saved');saveLocal();
  }
  function history(redo:boolean) {
    const g=graph.current;
    if(g.drawing || !(redo?g.canRedo:g.canUndo)) return;
    if(redo) g.redo(); else g.undo();
    renderer.current?.changed();commit();
  }
  useEffect(()=>{
    let view:StudioRenderer;
    try {
      view=new StudioRenderer(canvas.current!,{front:front.current!,space:space.current!,print:print.current!},graph.current);
    } catch {setError('WebGL 2 is unavailable. Enable hardware acceleration or open this study in another browser.');return;}
    renderer.current=view;view.restore(initialFile?.view);setZoom(Math.round(view.zoom*100));
    view.previewStatus=pending=>{
      const label=pending?'Updating':'Live estimate';
      if(previewStatus.current && previewStatus.current.textContent!==label) previewStatus.current.textContent=label;
    };
    input.current=new Input(front.current!,view,cursor.current!,lassoOverlay.current!,()=>currentBrush.current,commit,()=>setZoom(Math.round(view.zoom*100)));
    return ()=>{clearTimeout(saveTimer.current);input.current?.dispose();view.dispose();};
  },[]);
  useEffect(()=>{input.current?.refresh();},[brush]);
  useEffect(()=>{
    const close=(e:PointerEvent)=>{if(!(e.target as HTMLElement).closest('[data-menu]')) setMenu(null);};
    document.addEventListener('pointerdown',close);
    return ()=>document.removeEventListener('pointerdown',close);
  },[]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape') {setMenu(null);return;}
      if((e.target as HTMLElement).matches('input,textarea,select')) return;
      const k=e.key.toLowerCase(), cmd=e.metaKey || e.ctrlKey;
      if(cmd && k==='z') {e.preventDefault();history(e.shiftKey);return;}
      if(cmd && k==='s') {e.preventDefault();save();return;}
      if(cmd && k==='o') {e.preventDefault();picker.current?.click();return;}
      if(cmd || e.altKey) return;
      const tool=tools.find(t=>t.key.toLowerCase()===k);
      if(tool) setBrush(b=>({...b,tool:tool.id}));
      if(k==='[' || k===']') setBrush(b=>({...b,radius:Math.max(2,Math.min(100,b.radius+(k===']'?2:-2)))}));
    };
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  });
  function setField<K extends keyof Brush>(key:K,value:Brush[K]) {setBrush(b=>({...b,[key]:value}));}
  async function open(f?:File) {
    if(!f) return;
    try {
      if(f.size>64*1024*1024) throw Error('File exceeds the 64 MiB import limit.');
      const doc=JSON.parse(await f.text()) as StudyFile, g=Graph.load(doc);
      if(canReplace()) replace(g,doc);
    } catch(e) {setError(e instanceof Error?e.message:'Could not open this file.');}
  }
  function togglePrint() {
    setMenu(null);setPreview(!preview);
    if(matchMedia('(max-width: 700px)').matches) setMobile(preview?'front':'print');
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
  const g=graph.current, active=tools.find(t=>t.id===brush.tool)!;
  const menuAction=(icon:string,title:string,action:()=>void,hint='')=><button onClick={action}><Icon name={icon}/><span>{title}</span><kbd>{hint}</kbd></button>;
  return <div className="studio">
    <header className="topbar">
      <div className="menu-anchor" data-menu><button className="file-button" aria-expanded={menu==='file'} onClick={()=>setMenu(menu==='file'?null:'file')}>File <Icon name="chevron" size={12}/></button>
        {menu==='file' && <div className="popup file-menu">
          {menuAction('file','New painting',()=>{if(canReplace()) replace(new Graph());})}
          {menuAction('open','Open painting…',()=>{setMenu(null);picker.current?.click();},'⌘/Ctrl O')}
          {menuAction('save','Save painting…',save,'⌘/Ctrl S')}
          <hr/>{menuAction('depth','Open knot study',()=>{if(canReplace()) replace(knotStudy());})}
        </div>}
      </div>
      <i className="line"/><Button icon="undo" label="Undo" disabled={!g.canUndo} onClick={()=>history(false)}/><Button icon="redo" label="Redo" disabled={!g.canRedo} onClick={()=>history(true)}/>
      <input className="doc-name" aria-label="Painting name" maxLength={100} value={name} onChange={e=>{setName(e.target.value);}}
        onBlur={()=>{const n=name.trim()||'Untitled';setName(n);if(g.name!==n){g.name=n;g.revision=crypto.randomUUID();commit();}}}
        onKeyDown={e=>{if(e.key==='Enter') e.currentTarget.blur();}}/>
      <span className="grow"/><Button icon="printer" label="Toggle print preview" text="Print preview" pressed={preview} onClick={togglePrint}/><i className="line"/>
      <Button icon="save" label="Save painting" text="Save" onClick={save}/>
      <input hidden ref={picker} type="file" accept=".json,application/json" onChange={e=>{void open(e.target.files?.[0]);e.target.value='';}}/>
    </header>
    <div className="mobile-tabs">{(['front','space','print'] as Surface[]).map((v,i)=><button key={v} aria-pressed={mobile===v} onClick={()=>switchMobile(v)}>{['Painting','Spatial','Print'][i]}</button>)}</div>
    <main ref={shell} className={'workspace mobile-'+mobile+(preview?' with-print':'')} style={{'--split':split+'%','--vertical':vertical+'%'} as React.CSSProperties}>
      <canvas className="engine" ref={canvas} aria-hidden="true"/>
      <section className="editor paint-editor">
        <div className="editor-bar"><span className="editor-title"><Icon name="paper"/>Painting</span><i className="line"/>
          <div className="menu-anchor" data-menu><button title="Brush settings" aria-label="Brush settings" disabled={brush.tool==='pan'} aria-expanded={menu==='brush'} onClick={()=>setMenu(menu==='brush'?null:'brush')}><Icon name={brush.tool}/>{active.name}<Icon name="chevron" size={12}/></button>
          {menu==='brush' && brush.tool!=='pan' && <div className="popup settings">
            {(brush.tool==='spray' || brush.tool==='lasso') && <Slider label="Value" value={brush.value} min={0} max={100} unit="%" gray set={v=>setField('value',v)}/>}
            {brush.tool!=='lasso' && <Slider label="Radius" value={brush.radius} min={2} max={100} set={v=>setField('radius',v)}/>}
            {brush.tool==='spray' && <>
              <Slider label="Flow" value={brush.rate} min={20} max={1600} step={20} unit="/s" set={v=>setField('rate',v)}/>
              <Slider label="Particle" value={brush.particle} min={0.4} max={5} step={0.1} set={v=>setField('particle',v)}/>
            </>}
            {brush.tool==='connect' && <>
              <div className="mode-buttons" role="group" aria-label="Connection mode">
                <button aria-pressed={brush.linkMode==='draw'} onClick={()=>setField('linkMode','draw')}>Add links</button>
                <button aria-pressed={brush.linkMode==='resize'} onClick={()=>setField('linkMode','resize')}>Resize links</button>
              </div>
              <Slider label="Edge width" value={brush.edgeWidth} min={0.2} max={16} step={0.1} set={v=>setField('edgeWidth',v)}/>
              {brush.linkMode==='draw' && <Slider label="Depth reach" value={brush.depthReach} min={0} max={100} unit="%" set={v=>setField('depthReach',v)}/>}
            </>}
            {brush.tool==='smooth' && <>
              <Slider label="Strength" value={brush.strength} min={0} max={100} unit="%" set={v=>setField('strength',v)}/>
              <Slider label="Blend reach" value={brush.smoothReach} min={2} max={50} set={v=>setField('smoothReach',v)}/>
            </>}
          </div>}</div>
          {brush.tool==='lasso' && <select className="lasso-mode" aria-label="Lasso shape" value={brush.lassoMode} onChange={e=>setField('lassoMode',e.target.value==='polygon'?'polygon':'freehand')}><option value="freehand">Freehand</option><option value="polygon">Polygon</option></select>}
          {(brush.tool==='spray' || brush.tool==='lasso') && <label className="quick-value" title="Paint value"><span style={{backgroundColor:'hsl(0 0% '+brush.value+'%)'}}/><input aria-label="Paint value" type="range" min="0" max="100" value={brush.value} onChange={e=>setField('value',+e.target.value)}/><output>{brush.value}%</output></label>}
          {brush.tool==='smooth' && <label className="quick-setting">Strength<input aria-label="Smooth strength" type="range" min="0" max="100" value={brush.strength} onChange={e=>setField('strength',+e.target.value)}/><output>{brush.strength}%</output></label>}
          {brush.tool==='connect' && <label className="quick-setting">{brush.linkMode==='resize'?'Resize':'Width'}<input aria-label="Connection width" type="range" min="0.2" max="16" step="0.1" value={brush.edgeWidth} onChange={e=>setField('edgeWidth',+e.target.value)}/><output>{brush.edgeWidth}</output></label>}
          <span className="grow"/><span className="zoom">{zoom}%</span><Button icon="fit" label="Fit painting" onClick={()=>{const v=renderer.current;if(v){v.zoom=1;v.panX=0;v.panY=0;v.request();setZoom(100);input.current?.refresh();}}}/>
        </div>
        <div className="paint-body">
          <nav className="rail" aria-label="Painting tools">{tools.map(t=><Button key={t.id} icon={t.id} label={t.name+' ('+t.key+')'} pressed={brush.tool===t.id} onClick={()=>setBrush(b=>({...b,tool:t.id}))}/>)}</nav>
          <div ref={front} className="viewport front" tabIndex={0} aria-label="Painting canvas">
            <svg ref={lassoOverlay} className="lasso-overlay" aria-hidden="true"><path fillRule="evenodd"/><circle r="0"/></svg>
            <div className="cursor" ref={cursor} hidden/>
            {brush.tool==='lasso' && <span className="view-hint lasso-help">{brush.lassoMode==='polygon'?'Click corners · close at start or press Enter · Esc cancels':'Drag a loop · release to set depth'}</span>}
          </div>
        </div>
      </section>
      {separator('x')}
      <div className="secondary">
        <section className="editor space-editor"><div className="editor-bar"><span className="editor-title"><Icon name="cube"/>Spatial view</span><span className="grow"/><Button icon="reset" label="Reset orbit" onClick={()=>renderer.current?.resetOrbit()}/></div>
          <div ref={space} tabIndex={0} className="viewport space" aria-label="Orbit spatial view"><span className="view-hint">Drag to orbit</span></div></section>
        {preview && separator('y')}
        <section className="editor print-editor"><div className="editor-bar"><span className="editor-title"><Icon name="printer"/>Print preview</span><span className="grow"/><span className="estimate" ref={previewStatus}>Live estimate</span>
          <div className="menu-anchor profile" data-menu><Button icon="settings" label="Printer profile" pressed={menu==='profile'} onClick={()=>setMenu(menu==='profile'?null:'profile')}/>
          {menu==='profile' && <div className="popup profile-form"><strong>{printerDefaults.printer}</strong>
            {([['nozzleDiameterMm','Nozzle (mm)'],['filament','Filament'],['slicerPreset','Slicer preset'],['jobTransfer','Job transfer']] as const).map(([key,label])=><label key={key}>{label}<input value={profile[key]} placeholder="Unconfirmed" onChange={e=>{
              const next={...profile,[key]:e.target.value};setProfile(next);try {localStorage.setItem(profileKey,JSON.stringify(next));} catch {setError('Printer settings are available for this session only.');}
            }}/></label>)}<small>Profile notes · coverage estimate only</small></div>}</div>
          <Button icon="close" label="Close print preview" onClick={togglePrint}/></div>
          <div ref={print} className="viewport print" aria-label="Projected black material coverage"/></section>
      </div>
    </main>
    <footer><span className="status-tool"><Icon name={brush.tool} size={14}/>{active.name}</span><i className="line"/><span>{integer.format(g.dots.count)} nodes</span><span>{integer.format(g.links.size)} edges</span><span className="grow"/><span className="save-state">{saveState}</span></footer>
    {error && <div className="alert" role="alert">{error}<Button icon="close" label="Dismiss error" onClick={()=>setError('')}/></div>}
  </div>;
}
async function start() {
  let initialFile:StudyFile|undefined, g:Graph|undefined, message:string|undefined;
  try {initialFile=await recover();if(initialFile) g=Graph.load(initialFile);}
  catch {initialFile=undefined;message='Could not recover a local study. You can open a saved painting from File.';}
  createRoot(document.getElementById('root')!).render(<App initial={g??knotStudy()} initialFile={initialFile} initialError={message}/>);
}
void start();
