import { useLayoutEffect, useRef, type CSSProperties, type HTMLAttributes, type PointerEvent, type ReactNode } from 'react';
import { mountWaterline } from './waterline.ts';
import './liquid-glass.css';

export function GlassToolbar({as:Surface='div',className,children,...props}:
  HTMLAttributes<HTMLElement> & {as?:'nav'|'header'|'div'}) {
  const sheen=useRef<HTMLSpanElement>(null),ripple=useRef<HTMLElement>(null);
  function reflect(e:PointerEvent<HTMLElement>) {
    if(e.pointerType==='touch' && e.type==='pointermove') return;
    const bounds=e.currentTarget.getBoundingClientRect();
    sheen.current?.style.setProperty('--shine-x',(e.clientX-bounds.left)+'px');
    sheen.current?.style.setProperty('--shine-y',(e.clientY-bounds.top)+'px');
  }
  function tap(e:PointerEvent<HTMLElement>) {
    if(e.button!==0 || (e.target as Element).closest('.popup') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    reflect(e);
    const ring=ripple.current;
    if(!ring) return;
    ring.style.left=sheen.current!.style.getPropertyValue('--shine-x');
    ring.style.top=sheen.current!.style.getPropertyValue('--shine-y');
    ring.getAnimations().forEach(animation=>animation.cancel());
    ring.animate([{transform:'translate(-50%,-50%) scale(.1)',opacity:.55},{transform:'translate(-50%,-50%) scale(1)',opacity:0}],
      {duration:480,easing:'ease-out'});
  }
  return <Surface {...props} className={'glass-shell '+className} onPointerMove={reflect} onPointerDown={tap}>
    <span ref={sheen} className="liquid-sheen" aria-hidden="true"><i ref={ripple}/></span>
    {children}
  </Surface>;
}

// The Waterline selection lens follows the editor's existing tool state.
// The rail's buttons keep their own focus, pointer and shortcut handling.
export function LiquidToolRail({className,label,activeIndex,children}:{
  className:string;label:string;activeIndex:number;children:ReactNode
}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const water=useRef<ReturnType<typeof mountWaterline> | null>(null);
  useLayoutEffect(()=>{
    water.current=mountWaterline(canvas.current!);
    return ()=>{water.current?.dispose();water.current=null;};
  },[]);
  useLayoutEffect(()=>{water.current?.measure();},[activeIndex]);
  return <GlassToolbar as="nav" className={className+' liquid-rail'} aria-label={label}
    style={{'--active-slot':activeIndex} as CSSProperties}>
    <canvas ref={canvas} className="waterline-surface" aria-hidden="true"/>
    <span className="liquid-lens" aria-hidden="true"/>
    {children}
  </GlassToolbar>;
}
