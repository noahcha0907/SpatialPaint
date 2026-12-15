import { SpatialDepthStroke, type SpatialTool } from './spatial-depth.ts';
import { Stroke, type Brush, type Sample } from './brush.ts';
import { BrushWorkQueue } from './brush-work.ts';
import { StudioRenderer } from './renderer.ts';
import { collectShades, ShadeShift, type ShadeSelection, type ShadeGroup } from './shade-depth.ts';
import { setLassoDepth, type Point } from './lasso.ts';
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
  private queue=new BrushWorkQueue();
  private inFlight=new Set<Stroke|SpatialDepthStroke>();
  private spatialStroke?:SpatialDepthStroke;
  private spatialId:number|null=null;
  private spatialPoint={x:0,y:0};
  private spatialTool:SpatialTool='orbit';
  private spatialRadius=44;
  private spatialStrength=55;
  private spatialCursor:HTMLElement;
  private finishing=false;
  private pendingLayerActions=0;
  private pendingChanged:(pending:boolean)=>void;
  private pan?:{x:number;y:number;px:number;py:number};
  private pointer?:{x:number;y:number};
  private spaceHeld=false;
  private lasso:LassoGesture;
  private lassoTool?:Brush['tool'];
  private paletteChanged:(selection:ShadeSelection|null)=>void;
  private palette?:ShadeSelection;
  private selectionJob={};
  private shift?:ShadeShift;
  private shifts=new Set<ShadeShift>();
  constructor(el:HTMLElement,view:StudioRenderer,cursor:HTMLElement,spatialCursor:HTMLElement,overlay:SVGSVGElement,brush:()=>Brush,committed:()=>void,zoomed:()=>void,pendingChanged:(pending:boolean)=>void,paletteChanged:(selection:ShadeSelection|null)=>void) {
    this.spatialCursor=spatialCursor;this.paletteChanged=paletteChanged;
    this.pendingChanged=pendingChanged;
    this.el=el; this.view=view; this.cursor=cursor; this.brush=brush; this.committed=committed; this.zoomed=zoomed;
    this.lasso=new LassoGesture(overlay);
    const options={signal:this.abort.signal};
    const space=view.editors.space, capture={...options,capture:true};
    space.addEventListener('pointerdown',this.spatialDown,capture);
    space.addEventListener('pointermove',this.spatialMove,capture);
    space.addEventListener('pointerup',this.spatialUp,capture);
    space.addEventListener('pointercancel',e=>{if(e.pointerId===this.spatialId) this.cancelSpatial();},capture);
    space.addEventListener('lostpointercapture',e=>{if(e.pointerId===this.spatialId) this.cancelSpatial();},options);
    space.addEventListener('pointerleave',()=>{this.spatialCursor.hidden=true;},options);
    space.addEventListener('wheel',e=>{if(this.spatialId!==null){e.stopImmediatePropagation();e.preventDefault();}},{...capture,passive:false});
    el.addEventListener('pointerdown',this.down,options);
    el.addEventListener('pointermove',this.move,options);
    el.addEventListener('pointerup',this.up,options);
    el.addEventListener('pointercancel',e=>{if(e.pointerId===this.id) this.cancelPointer();},options);
    el.addEventListener('lostpointercapture',e=>{if(e.pointerId===this.id) this.cancelPointer();},options);
    el.addEventListener('dblclick',e=>{
      if(this.lasso.mode==='polygon') {e.preventDefault();this.finishLasso();}
    },options);
    el.addEventListener('pointerleave',()=>{this.pointer=undefined;this.cursor.hidden=true;},options);
    el.addEventListener('wheel',this.wheel,{...options,passive:false});
    window.addEventListener('blur',this.cancelPointer,options);
    document.addEventListener('visibilitychange',()=>{if(document.hidden) this.cancelPointer();},options);
    window.addEventListener('keydown',e=>{
      if(view.turntable || view.galleryFrame) return;
      if(e.key==='Escape') {this.cancel();return;}
      const target=e.target;
      if(target instanceof HTMLElement) {
        if(target.isContentEditable || target.matches('input:not([type=range]),select,textarea')) return;
        if(target.closest('button,input[type=range]') &&
          !(e.code==='Space' && this.spatialTool==='sculpt' && space.matches(':hover'))) return;
      }
      if(this.lasso.mode==='polygon' && (e.key==='Enter' || e.key==='Backspace')) {
        e.preventDefault();
        if(e.key==='Enter') this.finishLasso();
        else {this.lasso.removeCorner();this.view.request();}
        return;
      }
      if(e.code==='Space' && !e.metaKey && !e.ctrlKey) {e.preventDefault();this.setSpaceHeld(true);}
    },options);
    window.addEventListener('keyup',e=>{if(e.code==='Space') this.setSpaceHeld(false);},options);
    view.frameHook=time=>{
      this.lasso.draw(view,el);
      const stroke=this.stroke;
      const dwell=stroke && !stroke.replaceOnly && (stroke.brush.tool==='spray' || stroke.brush.tool==='smooth');
      // Spend the frame on the recorded path first. A stationary brush should
      // never queue new synthetic smooth dabs faster than they can be applied.
      if(dwell && !this.queue.pending) {
        const t=time-24;
        if(t>stroke.last.time) {
          if(stroke.brush.tool==='smooth' && t-stroke.nextTime>1000/24) stroke.nextTime=t;
          stroke.move({...stroke.last,time:t});view.changed();
        }
      }
      if(this.queue.pending) {
        this.queue.drain(5);this.reportPending();
        view.changed();
      }
      return !!dwell || this.queue.pending;
    };
  }
  private setSpaceHeld(held:boolean) {
    if(this.spaceHeld===held) return;
    this.spaceHeld=held;
    this.view.editors.space.toggleAttribute('data-space-held',held);
    if(held) this.finishSpatialStroke();
    this.refresh();
  }
  setSpatialTool(tool:SpatialTool,radius:number,strength:number) {
    if(tool!==this.spatialTool) this.cancelSpatial();
    this.spatialTool=tool;this.spatialRadius=radius;this.spatialStrength=strength;
    this.view.setSpatialTool(tool);
    this.spatialCursor.style.width=this.spatialCursor.style.height=radius*2+'px';
    if(tool!=='sculpt') this.spatialCursor.hidden=true;
  }
  private showSpatialCursor(e:PointerEvent) {
    const rect=this.view.editors.space.getBoundingClientRect(),cursor=this.spatialCursor;
    cursor.hidden=false;cursor.style.left=e.clientX-rect.left+'px';cursor.style.top=e.clientY-rect.top+'px';
    cursor.classList.toggle('pull',e.altKey);
  }
  private spatialDown=(e:PointerEvent)=>{
    if(this.spatialTool!=='sculpt' || (e.button!==0 && this.spatialId===null)) return;
    e.preventDefault();e.stopImmediatePropagation();
    if(this.spatialId!==null || this.id!==null || this.shift || !e.isPrimary) return;
    const el=this.view.editors.space;el.focus({preventScroll:true});
    this.spatialId=e.pointerId;el.setPointerCapture(e.pointerId);this.showSpatialCursor(e);
    this.spatialPoint.x=e.clientX;this.spatialPoint.y=e.clientY;
    if(this.spaceHeld || this.pendingLayerActions || !this.view.layers.active.visible) return;
    this.spatialStroke=new SpatialDepthStroke(this.view.graph,this.queue,this.view.spatialProjection(),
      this.spatialRadius,this.spatialStrength,e.clientX,e.clientY,e.altKey);
    this.inFlight.add(this.spatialStroke);this.view.changed();
  };
  private spatialMove=(e:PointerEvent)=>{
    if(this.spatialTool!=='sculpt' || (this.spatialId!==null && e.pointerId!==this.spatialId)) return;
    this.showSpatialCursor(e);
    if(this.spatialId===null) return;
    if(this.spatialStroke) {this.spatialStroke.move(e.clientX,e.clientY,e.altKey);this.view.request();}
    else if(this.spaceHeld) {
      this.view.orbitByDrag(e.clientX-this.spatialPoint.x,e.clientY-this.spatialPoint.y);
    }
    this.spatialPoint.x=e.clientX;this.spatialPoint.y=e.clientY;
  };
  private spatialUp=(e:PointerEvent)=>{
    if(e.pointerId!==this.spatialId) return;
    e.stopImmediatePropagation();this.spatialMove(e);this.finishSpatialStroke();
    this.releaseSpatial();
  };
  private finishSpatialStroke() {
    const stroke=this.spatialStroke;
    if(!stroke) return;
    this.spatialStroke=undefined;
    stroke.finish(changed=>{this.inFlight.delete(stroke);if(changed) this.committed();});
    this.reportPending();this.view.changed();
  }
  private releaseSpatial() {
    const id=this.spatialId,el=this.view.editors.space;
    this.spatialId=null;this.spatialStroke=undefined;
    if(id!==null && el.hasPointerCapture(id)) el.releasePointerCapture(id);
  }
  private cancelSpatial() {
    const stroke=this.spatialStroke;
    if(stroke) {stroke.cancel();this.inFlight.delete(stroke);}
    this.releaseSpatial();
    if(stroke) {this.reportPending();this.view.changed();}
  }
  refresh() {
    const tool=this.brush().tool;
    if(this.lassoTool && this.lassoTool!==tool) {
      this.dismissPalette();this.lasso.clear();this.lassoTool=undefined;
    }
    if(this.lasso.mode && this.brush().lassoMode!==this.lasso.mode) this.lasso.clear();
    const hand=this.spaceHeld || this.brush().tool==='pan';
    const lasso=tool==='lasso' || tool==='shade';
    const paused=!this.view.layers.active.visible;
    this.el.style.cursor=paused && !hand ? 'not-allowed' : hand ? (this.pan?'grabbing':'grab') : lasso?'crosshair':'none';
    this.cursor.hidden=paused || hand || lasso || !this.pointer;
    if(this.pointer && !this.cursor.hidden) {
      const r=this.el.getBoundingClientRect(), s=2*this.brush().radius*this.view.scale(r);
      Object.assign(this.cursor.style,{width:s+'px',height:s+'px',left:(this.pointer.x-r.left)+'px',top:(this.pointer.y-r.top)+'px'});
    }
  }
  private sample(e:PointerEvent):Sample {return {...this.view.point(e.clientX,e.clientY),time:e.timeStamp};}
  private down=(e:PointerEvent)=>{
    if(this.spatialId!==null || this.shift || this.id!==null || (e.button!==0 && e.button!==1)) return;
    this.el.focus({preventScroll:true});
    const p=this.sample(e), g=this.view.graph;
    if(this.spaceHeld || this.brush().tool==='pan' || e.button===1) {
      this.pan={x:e.clientX,y:e.clientY,px:this.view.panX,py:this.view.panY};
    } else if(this.pendingLayerActions || !this.view.layers.active.visible) {return;}
    else if(this.brush().tool==='lasso' || this.brush().tool==='shade') {
      e.preventDefault();
      if(!this.lasso.mode) this.dismissPalette();
      this.lassoTool=this.brush().tool;
      this.pointer={x:e.clientX,y:e.clientY};
      if(this.brush().lassoMode==='polygon') {
        if(this.lasso.corner(p,this.view.scale())) this.finishLasso();
        this.view.request();
        return;
      }
      this.lasso.beginFreehand(p);
    } else {
      if(p.x<0 || p.x>g.width || p.y<0 || p.y>g.height) return;
      this.stroke=new Stroke(g,this.brush(),p,crypto.getRandomValues(new Uint32Array(1))[0],e.altKey,this.queue);
      this.inFlight.add(this.stroke);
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
    if(this.stroke) {
      const completed=this.stroke;this.stroke=undefined;
      completed.finish(changed=>{this.inFlight.delete(completed);if(changed) this.committed();});
    }
    this.release();this.reportPending();this.view.changed();
  };
  private reportPending() {
    const pending=this.inFlight.size>(this.stroke || this.spatialStroke?1:0) || this.shifts.size>(this.shift?1:0);
    if(this.finishing!==pending) {this.finishing=pending;this.pendingChanged(pending);}
  }
  private release() {
    const id=this.id;this.id=null;this.pan=undefined;
    if(id!==null && this.el.hasPointerCapture(id)) this.el.releasePointerCapture(id);
    this.refresh();
  }
  private cancelPointer=()=>{
    this.cancelSpatial();
    this.dismissPalette();this.lasso.clear();
    if(this.stroke) {
      this.stroke.cancel();this.inFlight.delete(this.stroke);this.stroke=undefined;
    }
    this.setSpaceHeld(false);this.release();this.reportPending();this.view.changed();
  };
  cancel=()=>{
    this.queue.clear();this.pendingLayerActions=0;
    for(const stroke of this.inFlight) stroke.cancel();
    this.inFlight.clear();this.stroke=undefined;this.releaseSpatial();
    for(const shift of this.shifts) shift.cancel();
    this.shifts.clear();this.shift=undefined;
    this.cancelPointer();
  };
  changeLayer(action:()=>void) {
    if(this.stroke || this.spatialStroke || this.shift || this.id!==null) return;
    this.dismissPalette();this.lasso.clear();this.pendingLayerActions++;
    this.queue.submit(this,()=>{
      try {action();} finally {this.pendingLayerActions--;this.refresh();}
    });
    this.view.request();
  }
  afterStroke(action:()=>void) {
    if(!this.stroke && !this.shift && !this.spatialStroke) this.queue.submit(this,action);
  }
  private finishLasso() {
    const points=this.lasso.complete(),g=this.view.graph;
    if(!points || points.length<3) {this.view.request();return;}
    if(this.lassoTool==='shade') {
      const rect=this.el.getBoundingClientRect(), pointer=this.pointer;
      const x=pointer ? pointer.x-rect.left : rect.width/2, y=pointer ? pointer.y-rect.top : rect.height/2;
      this.queue.submit(this.selectionJob,this.openShadePalette(points,x,y));
    } else {
      const value=this.brush().value;
      this.afterStroke(()=>{if(setLassoDepth(g,points,value)) this.committed();this.view.changed();});
    }
    this.view.request();
  }
  private *openShadePalette(points:Point[],x:number,y:number) {
    const groups=yield* collectShades(this.view.graph,points);
    if(!groups.length) return;
    this.lasso.selection=points;
    this.palette={groups,x,y};
    this.paletteChanged(this.palette);
  }
  dismissPalette() {
    const wasDragging=!!this.shift;
    this.queue.discard(this.selectionJob);
    this.cancelShift();
    if(this.palette) {
      this.palette=undefined;this.paletteChanged(null);this.lasso.clear();this.view.request();
    }
    return wasDragging;
  }
  startShift(group:ShadeGroup) {
    if(!this.palette || this.shift || this.spatialId!==null || this.id!==null) return false;
    this.shift=new ShadeShift(this.view.graph,this.queue,group);
    this.shifts.add(this.shift);this.view.request();
    return true;
  }
  moveShift(offset:number) {
    const shift=this.shift;
    if(!shift) return;
    shift.move(offset);this.view.request();
  }
  finishShift() {
    const shift=this.shift;if(!shift) return;
    this.shift=undefined;
    shift.finish(changed=>{
      this.shifts.delete(shift);
      if(changed) this.committed();
    });
    this.reportPending();this.view.request();
  }
  cancelShift() {
    if(!this.shift) return;
    this.shift.cancel();this.shifts.delete(this.shift);this.shift=undefined;
    this.reportPending();this.view.changed();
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
