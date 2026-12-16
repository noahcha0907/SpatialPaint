import { useMemo, useState } from 'react';
import { BackgroundPicker } from './background-picker.tsx';
import { Icon } from './icons.tsx';
import { availableBands, finishes, levelMax, plainBand, readLook, shaderTemplate, type BandLook, type GalleryLook, type MaterialLevel, type SurfaceEffect } from './gallery-look.ts';
import { Slider } from './slider.tsx';
import { checkFragment } from './gallery-shaders.ts';
import type { GalleryEntry } from './gallery-collection.ts';
import { bandCount, bandPercent } from './shade-depth.ts';

export function GalleryLab({item,gl,onChange}:{item:GalleryEntry;gl:WebGL2RenderingContext;onChange:(look:GalleryLook)=>void}) {
  const bands=useMemo(()=>availableBands(item),[item]);
  const [look,setLook]=useState(()=>readLook(item.id,item.lab?.look));
  const [targets,setTargets]=useState<number[]>(Array.from({length:bandCount},(_,i)=>i));
  const [open,setOpen]=useState(()=>window.innerWidth>640),[wheel,setWheel]=useState(false);
  const [editing,setEditing]=useState(false),[draft,setDraft]=useState(''),[error,setError]=useState('');
  const all=targets.length===bandCount,first=look[targets[0]];
  const same=(key:keyof BandLook)=>targets.every(i=>look[i][key]===first[key]);
  function update(patch:Partial<BandLook>) {
    const next=look.map((s,i)=>targets.includes(i)?{...s,...patch}:s);
    setLook(next);onChange(next);
  }
  function select(next:number[]) {setTargets(next);setEditing(false);setError('');setWheel(false);}
  function changeEffect(value:SurfaceEffect) {
    setError('');
    if(value==='custom') {setDraft(first.code||shaderTemplate);setEditing(true);}
    else {setEditing(false);update({effect:value});}
  }
  function applyShader() {
    const message=checkFragment(gl,draft);
    setError(message);
    if(!message) {update({effect:'custom',code:draft});setEditing(false);}
  }
  function level(key:MaterialLevel,label:string,help:string) {
    return <Slider label={label} help={help} value={first[key]} mixed={!same(key)} min={0} max={levelMax[key]} step={1} unit="%"
      set={value=>update({[key]:value})}/>;
  }
  const color=first.color??'#ffffff';
  return <aside className="gallery-lab" aria-label="Gallery effects controls">
    <button type="button" className="glass-shell lab-toggle" title="Painting effects" aria-label="Painting effects" aria-expanded={open}
      onClick={()=>setOpen(!open)}><Icon name="settings"/></button>
    {open && <div className="glass-shell lab-panel">
      <div className="lab-row"><span>Shades</span>
        <button type="button" aria-pressed={all} onClick={()=>select(Array.from({length:bandCount},(_,i)=>i))}>All</button></div>
      <div className="lab-swatches">{bands.map(i=>{
        const label=`${i*bandPercent}–${(i+1)*bandPercent}% shade`;
        return <button key={i} type="button" aria-label={label} title={label} aria-pressed={targets.includes(i)}
          style={{background:`hsl(0 0% ${(i+.5)*bandPercent}%)`}}
          onClick={()=>select(all?[i]:targets.includes(i)?(targets.length===1?[i]:targets.filter(n=>n!==i)):[...targets,i])}/>;
      })}</div>
      <div className="lab-row"><button type="button" className="lab-color" aria-label="Shade color" aria-expanded={wheel}
        onClick={()=>setWheel(!wheel)}><i style={{background:same('color')?(first.color??'linear-gradient(90deg,#111,#fff)'):'linear-gradient(90deg,#888,#ddd)'}}/>Color</button>
        <button type="button" title="Restore original shade color" onClick={()=>{update({color:null});setWheel(false);}}>Original</button></div>
      {wheel && <BackgroundPicker color={color} original="#ffffff" label="Shade" onChange={color=>update({color})}/>}
      <label className="lab-row">Surface<select aria-label="Surface effect" value={editing?'custom':same('effect')?first.effect:''}
        onChange={e=>changeEffect(e.target.value as SurfaceEffect)}>
        <option value="" disabled>Mixed</option><option value="plain">Plain</option><option value="owl">Phantom Owl</option>
        <option value="contours">Contour lines</option><option value="custom">Custom GLSL</option>
      </select></label>
      <label className="lab-row">Mapping<select aria-label="Effect mapping" value={same('space')?first.space:''}
        onChange={e=>update({space:e.target.value as BandLook['space']})}>
        <option value="" disabled>Mixed</option><option value="particle">Per particle</option><option value="painting">Whole painting</option>
      </select></label>
      {level('farColor','Depth color','At 100%, the nearest marks keep their original gray and the farthest get the full color or shader. Depth follows the original front view.')}
      {!editing && same('effect') && first.effect==='custom' && <button type="button" onClick={()=>changeEffect('custom')}>Edit GLSL</button>}
      {editing && <div className="lab-code"><label htmlFor="gallery-fragment">Fragment shader</label>
        <textarea id="gallery-fragment" spellCheck={false} value={draft} onChange={e=>setDraft(e.target.value)}/>
        <small>u_time · u_resolution · u_mouse</small>
        {error && <pre role="alert">{error}</pre>}
        <div className="lab-row"><button type="button" onClick={()=>{setEditing(false);setError('');}}>Cancel</button>
          <button type="button" onClick={applyShader}>Apply shader</button></div></div>}
      <details className="lab-material"><summary>Material</summary>
        <div className="lab-material-controls">
          <div className="lab-row">Lighting<button type="button" aria-label="Particle lighting"
            aria-pressed={same('lighting')?first.lighting:'mixed'} onClick={()=>update({lighting:!same('lighting')||!first.lighting})}>
            {same('lighting')?(first.lighting?'On':'Off'):'Mixed'}</button></div>
          <label className="lab-row">Finish<select aria-label="Material finish" value={same('finish')?first.finish:''} onChange={e=>{
            const finish=e.target.value as BandLook['finish'];update({finish,lighting:true,...finishes[finish]});
          }}><option value="" disabled>Mixed</option><option value="matte">Matte</option><option value="metal">Metal</option>
            <option value="glass">Glass</option></select></label>
          {targets.some(i=>look[i].lighting) && <>
            {level('ambient','Ambient','Sets the base light on every lit face, including faces turned away from the light.')}
            {level('diffuse','Diffuse','Sets how strongly faces brighten as they turn toward the light.')}
            {level('specular','Specular','Sets the brightness of reflections and highlights.')}
            {level('gloss','Gloss','Higher values concentrate the highlight into a smaller, sharper spot.')}
          </>}
          {level('opacity','Opacity','Lower values reveal particles and the background through this shade. At 0% it disappears.')}
        </div>
      </details>
      <button type="button" className="lab-reset" onClick={()=>{update(plainBand());setEditing(false);setWheel(false);setError('');}}>Reset selected shades</button>
    </div>}
  </aside>;
}
