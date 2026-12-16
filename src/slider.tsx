import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { Icon } from './icons.tsx';

export function SettingInfo({label,help}:{label:string;help:string}) {
  const [open,setOpen]=useState(false),id=useId();
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!open) return;
    // Let the next control receive its click before collapsing a row above it.
    const close=(e:MouseEvent)=>{if(!trigger.current?.contains(e.target as Node)) setOpen(false);};
    document.addEventListener('click',close);
    return ()=>document.removeEventListener('click',close);
  },[open]);
  return <>
    <button ref={trigger} type="button" className="setting-info" title={'About '+label} aria-label={'About '+label}
      aria-expanded={open} aria-controls={open?id:undefined} aria-describedby={open?id:undefined}
      onClick={e=>{e.currentTarget.focus({preventScroll:true});setOpen(!open);}} onKeyDown={e=>{
        if(e.key==='Tab') setOpen(false);
        if(open && e.key==='Escape') {e.stopPropagation();setOpen(false);}
      }}><Icon name="info" size={15}/></button>
    {open && <span id={id} className="setting-help">{help}</span>}
  </>;
}

export type SliderSpec={label:string;help:string;min:number;max:number;step:number;unit?:string;gray?:boolean};
export function Slider({label,help,value,min,max,step,unit='',gray=false,inline,accessibleName=label,set,mixed=false}:
  SliderSpec & {value:number;set:(value:number)=>void;inline?:string;accessibleName?:string;mixed?:boolean}) {
  const id=useId(),drag=useRef<{id:number;y:number;tick:number}|null>(null);
  const lastTick=Math.round((max-min)/step);
  const clampTick=(n:number)=>Math.max(0,Math.min(lastTick,n));
  const tick=clampTick(Math.round((value-min)/step));
  const digits=(String(step).split('.')[1]??'').length;
  const at=(n:number)=>Number((min+n*step).toFixed(digits));
  const shown=at(tick);
  const valueText=mixed?'Mixed':shown+unit;
  function keys(e:KeyboardEvent) {
    let next:number;
    switch(e.key) {
      case 'ArrowUp': case 'ArrowRight': next=tick+1;break;
      case 'ArrowDown': case 'ArrowLeft': next=tick-1;break;
      case 'Home': next=0;break;
      case 'End': next=lastTick;break;
      default:return;
    }
    e.preventDefault();e.stopPropagation();
    next=clampTick(next);
    if(next!==tick) set(at(next));
  }
  function scrub(e:PointerEvent<HTMLButtonElement>) {
    const g=drag.current;
    if(!g || g.id!==e.pointerId) return;
    const steps=Math.trunc((g.y-e.clientY)/4);
    if(!steps) return;
    g.y-=steps*4;
    const next=clampTick(g.tick+steps);
    if(next!==g.tick) {g.tick=next;set(at(next));}
  }
  return <div className={'slider'+(inline!==undefined?' slider-inline':'')+(gray?' gray':'')}
    style={{'--fill':(100*tick/lastTick)+'%'} as CSSProperties}>
    <label htmlFor={id} className="slider-label">{inline==='' && gray
      ? <i className="value-swatch" style={{backgroundColor:'hsl(0 0% '+shown+'%)'}} title={accessibleName}/>
      : inline??label}</label>
    <input id={id} className="slider-track" type="range" aria-label={accessibleName} aria-valuetext={valueText}
      min={min} max={max} step={step} value={shown} onKeyDown={keys} onChange={e=>set(e.target.valueAsNumber)}/>
    <button className="slider-number" type="button" role="spinbutton" aria-label={accessibleName+' number'}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={shown} aria-valuetext={valueText}
      title="Drag up or down, or use arrow keys" onKeyDown={keys}
      onPointerDown={e=>{
        if(!e.isPrimary || e.button!==0) return;
        e.preventDefault();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={id:e.pointerId,y:e.clientY,tick};
      }} onPointerMove={scrub} onPointerUp={scrub}
      onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId) drag.current=null;}}>{valueText}</button>
    <SettingInfo label={accessibleName} help={help}/>
  </div>;
}
