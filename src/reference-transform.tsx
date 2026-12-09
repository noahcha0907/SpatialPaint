import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { StudioRenderer } from './renderer.ts';
import { fittedPhotoSize, resizeFromCorner, type LoadedPhoto } from './reference-photo.ts';

const corners=[{x:-1,y:1},{x:1,y:1},{x:1,y:-1},{x:-1,y:-1}];
type Gesture={id:number;x:number;y:number;start:LoadedPhoto;corner?:{x:number;y:number}};

export function ReferenceTransform({photo,store,view,commit,done}:{
  photo:LoadedPhoto;store:{current?:LoadedPhoto};view:StudioRenderer;commit:(p:LoadedPhoto)=>void;done:()=>void
}) {
  const overlay=useRef<HTMLDivElement>(null),frame=useRef<HTMLDivElement>(null);
  const gesture=useRef<Gesture|null>(null);
  const [draft,setDraft]=useState<LoadedPhoto|null>(null),[zoom,setZoom]=useState(()=>view.scale());
  useLayoutEffect(()=>{
    const observer=new ResizeObserver(()=>setZoom(view.scale()));
    observer.observe(overlay.current!);
    frame.current?.focus({preventScroll:true});
    function cancelDrag() {
      const drag=gesture.current;
      if(!drag) return;
      gesture.current=null;
      if(frame.current?.hasPointerCapture(drag.id)) frame.current.releasePointerCapture(drag.id);
      view.setReference(store.current);setDraft(null);
    }
    window.addEventListener('blur',cancelDrag);
    return ()=>{
      observer.disconnect();window.removeEventListener('blur',cancelDrag);
      if(gesture.current) view.setReference(store.current);
    };
  },[store,view]);
  const shown=draft??photo,g=view.graph,size=fittedPhotoSize(photo.image,g);
  const width=size.width*shown.scale*zoom,height=size.height*shown.scale*zoom;
  const left=(shown.x-g.width/2-view.panX)*zoom-width/2,top=(g.height/2+view.panY-shown.y)*zoom-height/2;
  function start(e:PointerEvent<HTMLDivElement>) {
    if(e.button!==0 || gesture.current) return;
    e.preventDefault();
    const index=(e.target as HTMLElement).closest<HTMLElement>('[data-corner]')?.dataset.corner;
    const p=view.point(e.clientX,e.clientY);
    gesture.current={id:e.pointerId,...p,start:photo,corner:index===undefined?undefined:corners[Number(index)]};
    e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);
  }
  function position(e:PointerEvent<HTMLDivElement>,drag:Gesture) {
    const p=view.point(e.clientX,e.clientY),dx=p.x-drag.x,dy=p.y-drag.y;
    const placement=drag.corner ? resizeFromCorner(drag.start,size,drag.corner,dx,dy) : {x:drag.start.x+dx,y:drag.start.y+dy};
    return {...drag.start,...placement};
  }
  function move(e:PointerEvent<HTMLDivElement>) {
    const drag=gesture.current;
    if(!drag || e.pointerId!==drag.id) return;
    const next=position(e,drag);view.setReference(next);setDraft(next);
  }
  function end(e:PointerEvent<HTMLDivElement>,cancel=false) {
    const drag=gesture.current;
    if(!drag || e.pointerId!==drag.id) return;
    gesture.current=null;setDraft(null);
    const next=cancel?drag.start:position(e,drag);
    if(next.x!==drag.start.x || next.y!==drag.start.y || next.scale!==drag.start.scale) commit(next);
    else view.setReference(store.current);
  }
  return <div ref={overlay} className="place-reference" onPointerDown={e=>{if(e.target===e.currentTarget && e.button===0) done();}}>
    <div ref={frame} className="reference-frame" role="group" tabIndex={0} aria-label="Move or resize reference image"
      style={{width,height,left:'calc(50% + '+left+'px)',top:'calc(50% + '+top+'px)'}}
      onPointerDown={start} onPointerMove={move} onPointerUp={e=>end(e)} onPointerCancel={e=>end(e,true)} onLostPointerCapture={e=>end(e,true)}
      onKeyDown={e=>{
        if(e.key==='Enter' || e.key==='Escape') {e.preventDefault();e.stopPropagation();done();return;}
        if(gesture.current) return;
        const step=e.shiftKey?10:1;
        const dx=e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0,dy=e.key==='ArrowUp'?step:e.key==='ArrowDown'?-step:0;
        if(dx || dy) {e.preventDefault();commit({...photo,x:photo.x+dx,y:photo.y+dy});}
      }}>
      {corners.map((corner,i)=><i key={i} data-corner={i} className="reference-corner" aria-hidden="true"
        style={{left:corner.x<0?'0%':'100%',top:corner.y>0?'0%':'100%',cursor:corner.x===corner.y?'nesw-resize':'nwse-resize'}}/>)}
    </div>
    <div className="reference-actions"><span>Drag to move · Corners resize</span><button type="button" onClick={done}>Done</button></div>
  </div>;
}
