import { useState, type PointerEvent, type ReactNode } from 'react';
import { Slider } from './slider.tsx';

type HSV={h:number;s:number;v:number};

function fromHex(hex:string):HSV {
  const [r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);
  const v=Math.max(r,g,b),diff=v-Math.min(r,g,b);
  const sector=diff===0?0:v===r?(g-b)/diff:v===g?2+(b-r)/diff:4+(r-g)/diff;
  return {h:(sector*60+360)%360,s:v?diff/v:0,v};
}
function toHex({h,s,v}:HSV) {
  const channel=(offset:number)=>{
    const k=(offset+h/60)%6;
    return Math.round(255*v*(1-s*Math.max(0,Math.min(k,4-k,1)))).toString(16).padStart(2,'0');
  };
  return '#'+channel(5)+channel(3)+channel(1);
}
export function BackgroundPicker({color,original,label,onChange,children}:{
  color:string;original:string;label:string;onChange:(hex:string)=>void;children?:ReactNode
}) {
  const [hsv,setHSV]=useState(()=>fromHex(color));
  function change(next:HSV) {setHSV(next);onChange(toHex(next));}
  function pick(e:PointerEvent<HTMLDivElement>) {
    const box=e.currentTarget.getBoundingClientRect();
    const x=2*(e.clientX-box.left)/box.width-1,y=2*(e.clientY-box.top)/box.height-1;
    change({...hsv,h:(Math.atan2(x,-y)*180/Math.PI+360)%360,s:Math.min(1,Math.hypot(x,y))});
  }
  const a=hsv.h*Math.PI/180;
  return <div className="popup background-picker" role="group" aria-label={label+' color wheel'}>
    <div className="color-wheel" role="slider" tabIndex={0} aria-label={label+' hue and saturation'}
      aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv.h)} aria-valuetext={color}
      title="Left/right adjusts hue · Up/down adjusts saturation"
      onPointerDown={e=>{if(e.button!==0 || !e.isPrimary) return;e.preventDefault();e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);pick(e);}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) pick(e);}}
      onKeyDown={e=>{
        const hue=e.key==='ArrowRight'?5:e.key==='ArrowLeft'?-5:0,sat=e.key==='ArrowUp' ? 0.05 : e.key==='ArrowDown' ? -0.05 : 0;
        if(hue || sat) {e.preventDefault();change({...hsv,h:(hsv.h+hue+360)%360,s:Math.max(0,Math.min(1,hsv.s+sat))});}
      }}>
      <i className="wheel-value" style={{opacity:1-hsv.v}}/>
      <i className="wheel-handle" style={{left:(50+50*hsv.s*Math.sin(a))+'%',top:(50-50*hsv.s*Math.cos(a))+'%',background:color}}/>
    </div>
    <Slider label="Brightness" accessibleName={label+' brightness'} help="Brightens or darkens the selected hue."
      min={0} max={100} step={0.1} unit="%" value={hsv.v*100} set={v=>change({...hsv,v:v/100})}/>
    {children}
    <button type="button" onClick={()=>change(fromHex(original))}>Reset color</button>
  </div>;
}
