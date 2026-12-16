import { MOUSE, OrthographicCamera, TOUCH, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DrawBounds, type Graph } from './graph.ts';

const up=new Vector3(0,1,0);
export const radiansPerSecond=2*Math.PI/60;
export type TurntableView={eye:number[];target:number[];zoom:number;paused:boolean};
export type ArtworkBounds=Pick<DrawBounds,'minX'|'maxX'|'minY'|'maxY'|'minZ'|'maxZ'>;

// Frame today's geometry, including sculpted depths. The renderer's cached
// culling boxes can still include particles that have been moved or erased.
export function artworkBounds(g:Graph):ArtworkBounds {
  const box=new DrawBounds();
  for(const batch of g.solids) {
    const {data,stride,count}=batch;
    for(let i=0;i<count*stride;i+=stride) box.include(data[i],data[i+1],data[i+2],data[i+3]);
  }
  const {data,stride,count}=g.segments;
  for(let i=0;i<count*stride;i+=stride) {
    box.include(data[i],data[i+1],data[i+9],data[i+6]);
    box.include(data[i+3],data[i+4],data[i+10],data[i+6]);
  }
  if(!g.dots.count) {
    box.include(0,0,0,0);box.include(g.width,g.height,g.depthSpan,0);
  }
  return box;
}

export class TurntableFraming {
  readonly pivot:Vector3;
  readonly distance:number;
  private width:number;
  private height:number;
  constructor(box:ArtworkBounds) {
    const dx=box.maxX-box.minX,dy=box.maxY-box.minY,dz=box.maxZ-box.minZ;
    this.pivot=new Vector3((box.minX+box.maxX)/2,(box.minY+box.maxY)/2,(box.minZ+box.maxZ)/2);
    this.width=Math.max(1,Math.hypot(dx,dz))*1.12;
    this.height=Math.max(1,dy)*1.12;
    this.distance=Math.max(10,2*Math.hypot(dx,dy,dz));
  }
  scale(w:number,h:number) {return Math.min(w/this.width,h/this.height);}
  face(camera:OrthographicCamera,angle:number) {
    camera.position.set(Math.sin(angle)*this.distance,0,Math.cos(angle)*this.distance).add(this.pivot);
    camera.lookAt(this.pivot);
  }
  fit(camera:OrthographicCamera,w:number,h:number) {
    const scale=this.scale(w,h);
    camera.right=w/(2*scale);camera.left=-camera.right;camera.top=h/(2*scale);camera.bottom=-camera.top;
    camera.near=0.1;camera.far=camera.position.distanceTo(this.pivot)+this.distance+1;
    camera.updateProjectionMatrix();
  }
}

export class Turntable {
  readonly camera=new OrthographicCamera();
  readonly surface:HTMLElement;
  private controls:OrbitControls;
  private pivot:Vector3;
  readonly framing:TurntableFraming;
  private interacting=false;
  private paused=false;
  private lastFrame?:number;
  private wheelUntil=0;
  private request:()=>void;
  constructor(framing:TurntableFraming,surface:HTMLElement,request:()=>void) {
    this.surface=surface;this.request=request;
    this.framing=framing;this.pivot=framing.pivot;
    framing.face(this.camera,0);
    this.controls=new OrbitControls(this.camera,surface);
    this.controls.target.copy(this.pivot);this.controls.minZoom=0.1;this.controls.maxZoom=30;
    this.controls.update();
    this.controls.addEventListener('start',this.start);
    this.controls.addEventListener('end',this.end);
    this.controls.addEventListener('change',request);
    surface.addEventListener('wheel',this.wheel,{passive:true});
    document.addEventListener('visibilitychange',this.resetClock);
  }
  setHand(hand:boolean) {
    this.controls.mouseButtons.LEFT=hand?MOUSE.PAN:MOUSE.ROTATE;
    this.controls.touches.ONE=hand?TOUCH.PAN:TOUCH.ROTATE;
  }
  setPaused(paused:boolean) {this.paused=paused;this.resetClock();}
  snapshot():TurntableView {
    return {eye:this.camera.position.toArray(),target:this.controls.target.toArray(),zoom:this.camera.zoom,paused:this.paused};
  }
  restore(view:TurntableView) {
    this.camera.position.fromArray(view.eye);this.controls.target.fromArray(view.target);
    this.camera.zoom=view.zoom;this.camera.updateProjectionMatrix();this.controls.update();this.setPaused(view.paused);
  }
  private resetClock=()=>{this.lastFrame=undefined;this.request();};
  private start=()=>{this.interacting=true;this.resetClock();};
  private end=()=>{this.interacting=false;this.resetClock();};
  private wheel=()=>{this.wheelUntil=performance.now()+120;};
  advance(time:number) {
    if(this.paused || this.interacting || document.hidden) return false;
    const elapsed=Math.max(0,time-Math.max(this.lastFrame??time,this.wheelUntil));
    this.lastFrame=time;
    if(elapsed) {
      const angle=radiansPerSecond*elapsed/1000;
      // Orbit the eye AND the panned target about the sculpture. Its center
      // then holds its screen position even when framed off-center.
      this.camera.position.sub(this.pivot).applyAxisAngle(up,angle).add(this.pivot);
      this.controls.target.sub(this.pivot).applyAxisAngle(up,angle).add(this.pivot);
      this.controls.update();
    }
    return true;
  }
  dispose() {
    document.removeEventListener('visibilitychange',this.resetClock);
    this.surface.removeEventListener('wheel',this.wheel);
    this.controls.removeEventListener('start',this.start);
    this.controls.removeEventListener('end',this.end);
    this.controls.removeEventListener('change',this.request);
    this.controls.dispose();
  }
}
