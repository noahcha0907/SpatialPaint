import { useRef, type PointerEvent } from 'react';
import { Icon } from './icons.tsx';
import type { Input } from './input.ts';
import { bandPercent, type ShadeGroup, type ShadeSelection } from './shade-depth.ts';
import { unitsPerMm } from './plate.ts';

function label(band:number) {
  return band*bandPercent+'–'+(band+1)*bandPercent+'%';
}

export function ShadePalette({selection,input,scale}:{selection:ShadeSelection;input:Input;scale:()=>number}) {
  const {groups,x,y}=selection;
  const drag=useRef<{pointer:number;startY:number;scale:number}|null>(null);
  const width=groups.length*27+32,panelHeight=36;
  const position=(anchor:number,extent:number)=>'clamp(3px, '+(anchor+6)+'px, calc(100% - '+(extent+3)+'px))';
  function down(e:PointerEvent<HTMLButtonElement>,group:ShadeGroup) {
    if(e.button!==0 || drag.current || !input.startShift(group)) return;
    e.preventDefault();e.currentTarget.focus({preventScroll:true});
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={pointer:e.pointerId,startY:e.clientY,scale:scale()};
  }
  function move(e:PointerEvent) {
    const d=drag.current;if(!d || d.pointer!==e.pointerId) return;
    input.moveShift((e.clientY-d.startY)/d.scale);
  }
  function up(e:PointerEvent) {
    if(drag.current?.pointer!==e.pointerId) return;
    move(e);drag.current=null;input.finishShift();
  }
  function cancel(e:PointerEvent) {
    if(drag.current?.pointer!==e.pointerId) return;
    drag.current=null;input.cancelShift();
  }
  return <div className="shade-palette" role="group" aria-label="Selected shades"
    style={{left:position(x,width),top:position(y,panelHeight),width}}>
    <div className="shade-grid">
      {groups.map(group=>{
        const range=label(group.band),midpoint=(group.band+0.5)*bandPercent;
        const name=range+', '+group.ids.length+' particle'+(group.ids.length===1?'':'s');
        return <button type="button" key={group.band} aria-label={name}
          style={{backgroundColor:'hsl(0 0% '+midpoint+'%)'}}
          onPointerDown={e=>down(e,group)} onPointerMove={move} onPointerUp={up}
          onPointerCancel={cancel} onLostPointerCapture={cancel} onKeyDown={e=>{
            if((e.key!=='ArrowUp' && e.key!=='ArrowDown') || drag.current) return;
            e.preventDefault();
            if(input.startShift(group)) {
              input.moveShift((e.key==='ArrowUp'?-1:1)*unitsPerMm*(e.shiftKey?10:1));input.finishShift();
            }
          }}/>;
      })}
    </div>
    <button type="button" className="shade-close" aria-label="Close shade palette" onClick={()=>input.dismissPalette()}><Icon name="close" size={12}/></button>
  </div>;
}
