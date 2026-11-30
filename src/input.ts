import { Stroke, type Brush, type Sample } from './brush.ts';
import { StudioRenderer } from './renderer.ts';
import { LassoGesture } from './lasso-gesture.ts';

export class Input {
  private el:HTMLElement;
  private view:StudioRenderer;
  private cursor:HTMLElement;
  private brush:()=>Brush;
  private committed:()=>void;
  private zoomed:()=>void;
  private abort=new AbortController();
  private id:number|null=null;
  private stroke?:Stroke;
  private pan?:{x:number;y:number;px:number;py:number};
  private pointer?:{x:number;y:number};
  private spaceHeld=false;
  private lasso:LassoGesture;
  constructor(el:HTMLElement,view:StudioRenderer,cursor:HTMLElement,overlay:SVGSVGElement,brush:()=>Brush,committed:()=>void,zoomed:()=>void) {
    this.el=el; this.view=view; this.cursor=cursor; this.brush=brush; this.committed=committed; this.zoomed=zoomed;
    this.lasso=new LassoGesture(overlay);
    const options={signal:this.abort.signal};
    el.addEventListener('pointerdown',this.down,options);
    el.addEventListener('pointermove',this.move,options);
    el.addEventListener('pointerup',this.up,options);
    el.addEventListener('pointercancel',this.cancel,options);
    el.addEventListener('lostpointercapture',e=>{if(e.pointerId===this.id) this.cancel();},options);
    el.addEventListener('dblclick',e=>{
      if(this.lasso.mode==='polygon') {e.preventDefault();this.finishLasso();}
    },options);
    el.addEventListener('pointerleave',()=>{this.pointer=undefined;this.cursor.hidden=true;},options);
    el.addEventListener('wheel',this.wheel,{...options,passive:false});
    window.addEventListener('blur',this.cancel,options);
    document.addEventListener('visibilitychange',()=>{if(document.hidden) this.cancel();},options);
    window.addEventListener('keydown',e=>{
      if(e.key==='Escape') {this.cancel();return;}
      if((e.target as HTMLElement).matches('input,select,textarea,button')) return;
      if(this.lasso.mode==='polygon' && (e.key==='Enter' || e.key==='Backspace')) {
        e.preventDefault();
        if(e.key==='Enter') this.finishLasso();
        else {this.lasso.removeCorner();this.view.request();}
        return;
      }
      if(e.code==='Space') {e.preventDefault();this.spaceHeld=true;this.refresh();}
    },options);
    window.addEventListener('keyup',e=>{if(e.code==='Space') {this.spaceHeld=false;this.refresh();}},options);
    view.frameHook=time=>{
      this.lasso.draw(view,el);
      if(!this.stroke || !['spray','smooth'].includes(this.stroke.brush.tool)) return false;
      // Allow coalesced motion to arrive before treating the last position as dwell.
      const t=time-24;
      if(t>this.stroke.last.time) {
        this.stroke.move({...this.stroke.last,time:t}); view.changed();
      }
      return true;
    };
  }
  refresh() {
    if(this.lasso.mode && (this.brush().tool!=='lasso' || this.brush().lassoMode!==this.lasso.mode)) this.lasso.clear();
    const hand=this.spaceHeld || this.brush().tool==='pan';
    const lasso=this.brush().tool==='lasso';
    this.el.style.cursor=hand ? (this.pan?'grabbing':'grab') : lasso?'crosshair':'none';
    this.cursor.hidden=hand || lasso || !this.pointer;
    if(this.pointer && !this.cursor.hidden) {
      const r=this.el.getBoundingClientRect(), s=2*this.brush().radius*this.view.scale(r);
      Object.assign(this.cursor.style,{width:s+'px',height:s+'px',left:(this.pointer.x-r.left)+'px',top:(this.pointer.y-r.top)+'px'});
    }
  }
  private sample(e:PointerEvent):Sample {return {...this.view.point(e.clientX,e.clientY),time:e.timeStamp};}
  private down=(e:PointerEvent)=>{
    if(this.id!==null || (e.button!==0 && e.button!==1)) return;
    this.el.focus({preventScroll:true});
    const p=this.sample(e), g=this.view.graph;
    if(this.spaceHeld || this.brush().tool==='pan' || e.button===1) {
      this.pan={x:e.clientX,y:e.clientY,px:this.view.panX,py:this.view.panY};
    } else if(this.brush().tool==='lasso') {
      e.preventDefault();
      if(this.brush().lassoMode==='polygon') {
        if(this.lasso.corner(p,this.view.scale())) this.finishLasso();
        this.view.request();
        return;
      }
      this.lasso.beginFreehand(p);
    } else {
      if(p.x<0 || p.x>g.width || p.y<0 || p.y>g.height) return;
      this.stroke=new Stroke(g,this.brush(),p,crypto.getRandomValues(new Uint32Array(1))[0]);
    }
    e.preventDefault(); this.id=e.pointerId;this.el.setPointerCapture(e.pointerId);
    this.pointer={x:e.clientX,y:e.clientY};this.refresh();this.view.changed();
  };
  private move=(e:PointerEvent)=>{
    if(this.id!==null && e.pointerId!==this.id) return;
    this.pointer={x:e.clientX,y:e.clientY};this.refresh();
    if(this.pan) {
      const s=this.view.scale();
      this.view.panX=this.pan.px-(e.clientX-this.pan.x)/s;
      this.view.panY=this.pan.py+(e.clientY-this.pan.y)/s;
      this.view.request();
    } else if(this.lasso.mode) {
      const points=e.getCoalescedEvents?.() ?? [];
      for(const event of points.length?points:[e]) this.lasso.move(this.sample(event),this.view.scale());
      this.view.request();
    } else if(this.stroke) {
      const points=e.getCoalescedEvents?.() ?? [];
      for(const event of points.length ? points : [e]) {
        const p=this.sample(event);p.time=Math.max(this.stroke.last.time,p.time);this.stroke.move(p);
      }
      this.view.changed();
    }
  };
  private up=(e:PointerEvent)=>{
    if(e.pointerId!==this.id) return;
    this.move(e);
    if(this.lasso.mode==='freehand' && !this.pan) this.finishLasso();
    if(this.stroke) {const changed=this.stroke.graph.finish();this.stroke=undefined;if(changed) this.committed();}
    this.release();this.view.changed();
  };
  private release() {
    const id=this.id;this.id=null;this.pan=undefined;
    if(id!==null && this.el.hasPointerCapture(id)) this.el.releasePointerCapture(id);
    this.refresh();
  }
  cancel=()=>{
    this.lasso.clear();
    if(this.stroke) {this.stroke.graph.cancel();this.stroke=undefined;this.view.changed();}
    this.spaceHeld=false;this.release();
  };
  private finishLasso() {
    if(this.lasso.finish(this.view,this.brush().value)) {this.committed();this.view.changed();}
    else this.view.request();
  }
  private wheel=(e:WheelEvent)=>{
    e.preventDefault();
    if(this.stroke || this.lasso.mode==='freehand') return;
    const before=this.view.point(e.clientX,e.clientY);
    this.view.zoom=Math.max(0.25,Math.min(10,this.view.zoom*Math.exp(-e.deltaY*0.0017)));
    const after=this.view.point(e.clientX,e.clientY);
    this.view.panX+=before.x-after.x;this.view.panY+=before.y-after.y;
    this.refresh();this.zoomed();this.view.request();
  };
  dispose() {this.cancel();this.abort.abort();this.view.frameHook=undefined;}
}
