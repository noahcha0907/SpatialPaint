import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Graph, PackedRecords } from './graph.ts';

export type ViewState = { zoom:number; panX:number; panY:number; eye:number[]; target:number[]; orbitZoom:number };
export type Editors = { front: HTMLElement; space: HTMLElement; print: HTMLElement };
const fragment = `
  uniform int mode;
  varying vec2 tones;
  varying vec2 local;
  varying float halfLength;
  varying float width;
  void main() {
    vec2 q = vec2(local.x - clamp(local.x, 0., 2.*halfLength), local.y);
    if (dot(q,q) > width*width) discard;
    float t = halfLength > 0.00001 ? clamp(local.x/(2.*halfLength),0.,1.) : 0.;
    float v = mode == 2 ? 0.0 : mix(tones.x,tones.y,t);
    gl_FragColor = vec4(vec3(v),1.);
  }`;

function makeBatch(link:boolean, records:PackedRecords, uniforms:Record<string,T.IUniform>) {
  const geo=new T.InstancedBufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
  geo.setIndex([0,1,2,0,2,3]);
  const data=new T.InstancedInterleavedBuffer(records.data,records.stride,1);
  data.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('start',new T.InterleavedBufferAttribute(data,3,0));
  geo.setAttribute('radius',new T.InterleavedBufferAttribute(data,1,records.stride-1));
  if(link) geo.setAttribute('finish',new T.InterleavedBufferAttribute(data,3,3));
  geo.instanceCount=records.count;
  const material=new T.ShaderMaterial({uniforms,fragmentShader:fragment,vertexShader:`
    attribute vec3 start;
    attribute float radius;
    ${link?'attribute vec3 finish;':''}
    uniform float depthSpan;
    uniform int mode;
    varying vec2 tones;
    varying vec2 local;
    varying float width;
    varying float halfLength;
    void main() {
      vec3 a=(modelViewMatrix*vec4(start.xy,-start.z,1.)).xyz;
      vec3 e=${link?'finish':'start'};
      vec3 b=(modelViewMatrix*vec4(e.xy,-e.z,1.)).xyz;
      vec2 delta=b.xy-a.xy;
      float len=length(delta);
      vec2 dir=len>0.00001 ? delta/len : vec2(1.,0.);
      width=radius;
      halfLength=len*0.5;
      local=vec2((position.x+1.)*halfLength + position.x*width,position.y*width);
      float t=(position.x+1.)*0.5;
      if(len<0.00001) t=a.z>=b.z ? 0. : 1.;
      vec3 p=vec3(a.xy+dir*local.x+vec2(-dir.y,dir.x)*local.y,mix(a.z,b.z,t));
      tones=clamp(vec2(start.z,e.z)/depthSpan,0.,1.);
      if(len<0.00001) tones=vec2(mix(tones.x,tones.y,t));
      gl_Position=projectionMatrix*vec4(p,1.);
    }`});
  const mesh=new T.Mesh(geo,material);
  mesh.frustumCulled=false;
  return {mesh,data,records};
}
type Batch = ReturnType<typeof makeBatch>;
export class StudioRenderer {
  graph:Graph; editors:Editors; renderer:T.WebGLRenderer;
  private canvas:HTMLCanvasElement;
  private front=new T.OrthographicCamera();
  private orbit=new T.OrthographicCamera();
  private print=new T.OrthographicCamera();
  private scene=new T.Scene();
  private paper:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
  private grid:T.GridHelper;
  private controls:OrbitControls;
  private uniforms={mode:{value:0},depthSpan:{value:220}};
  private batches:Batch[]=[];
  private observer:ResizeObserver;
  private raf=0;
  private lastPrint=0;
  private printDue=true;
  private lost=false;
  private firstPrint=true;
  zoom=1; panX=0; panY=0;
  frameHook?: (time:number)=>boolean;
  previewStatus?: (pending:boolean)=>void;
  constructor(canvas:HTMLCanvasElement,editors:Editors,graph:Graph) {
    this.canvas=canvas; this.graph=graph; this.editors=editors;
    this.renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
    this.renderer.autoClear=false;
    this.controls=new OrbitControls(this.orbit,editors.space);
    this.controls.enableDamping=false; this.controls.minZoom=0.25; this.controls.maxZoom=12;
    this.controls.addEventListener('change',this.request);
    this.paper=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({color:0x3379a8}));
    this.grid=new T.GridHelper(1800,36,0x659ab2,0x3883a5);
    this.scene.add(this.paper,this.grid);
    this.resetOrbit();
    // Retain the preview as a texture so orbiting never erases an unchanged estimate.
    this.previewPlane=new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:this.previewTarget.texture,depthTest:false}));
    this.previewScene.add(this.previewPlane);
    this.observer=new ResizeObserver(()=>{this.firstPrint=true;this.request();});
    for(const el of [canvas,...Object.values(editors)]) this.observer.observe(el);
    canvas.addEventListener('webglcontextlost',this.onLost);
    canvas.addEventListener('webglcontextrestored',this.onRestored);
    this.request();
  }
  private previewTarget=new T.WebGLRenderTarget(512,512,{samples:4});
  private previewScene=new T.Scene();
  private previewPlane:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
  private screenCamera=new T.OrthographicCamera(-1,1,1,-1,0,2);
  private onLost=(e:Event)=>{e.preventDefault();this.lost=true;};
  private onRestored=()=>{this.lost=false;this.setGraph(this.graph);};
  resetOrbit() {
    const g=this.graph, center=new T.Vector3(g.width/2,g.height/2,-g.depthSpan/2), size=Math.max(g.width,g.height);
    this.controls.target.copy(center);
    this.orbit.position.copy(center).add(new T.Vector3(0.90,0.47,1.38).multiplyScalar(size));
    this.orbit.zoom=1; this.controls.update(); this.request();
  }
  state():ViewState {
    return {zoom:this.zoom,panX:this.panX,panY:this.panY,eye:this.orbit.position.toArray(),target:this.controls.target.toArray(),orbitZoom:this.orbit.zoom};
  }
  restore(v?:ViewState) {
    if(!v || ![v.zoom,v.panX,v.panY,v.orbitZoom].every(Number.isFinite) ||
       ![v.eye,v.target].every(a=>Array.isArray(a) && a.length===3 && a.every(Number.isFinite))) return;
    this.zoom=T.MathUtils.clamp(v.zoom,0.25,10); this.panX=v.panX; this.panY=v.panY;
    this.orbit.position.fromArray(v.eye); this.controls.target.fromArray(v.target);
    this.orbit.zoom=T.MathUtils.clamp(v.orbitZoom,0.25,12); this.controls.update(); this.request();
  }
  private clearBatches() {
    for(const b of this.batches) {this.scene.remove(b.mesh);b.mesh.geometry.dispose();b.mesh.material.dispose();}
    this.batches=[];
  }
  setGraph(g:Graph) {
    this.clearBatches(); this.graph=g; this.zoom=1;this.panX=0;this.panY=0;
    this.resetOrbit(); this.changed(); this.firstPrint=true;
  }
  private sync() {
    const g=this.graph;
    for(const [i,rec] of [g.dots,g.segments].entries()) {
      let b=this.batches[i];
      if(!b || b.data.array!==rec.data) {
        if(b) {this.scene.remove(b.mesh);b.mesh.geometry.dispose();b.mesh.material.dispose();}
        b=makeBatch(i===1,rec,this.uniforms);
        this.batches[i]=b; this.scene.add(b.mesh);
      } else if(rec.dirtyStart<rec.dirtyEnd) {
        b.data.addUpdateRange(rec.dirtyStart*rec.stride,(rec.dirtyEnd-rec.dirtyStart)*rec.stride);
        b.data.needsUpdate=true;
      }
      rec.dirtyStart=Infinity;rec.dirtyEnd=0; b.mesh.geometry.instanceCount=rec.count;
    }
    this.uniforms.depthSpan.value=g.depthSpan;
    this.paper.position.set(g.width/2,g.height/2,-g.depthSpan-2);
    this.paper.scale.set(g.width,g.height,1);
    this.grid.position.set(g.width/2,-16,-g.depthSpan/2);
  }
  scale(rect=this.editors.front.getBoundingClientRect()) {
    return Math.max(0.000001,Math.min((rect.width-32)/this.graph.width,(rect.height-32)/this.graph.height)*this.zoom);
  }
  point(x:number,y:number) {
    const r=this.editors.front.getBoundingClientRect(), s=this.scale(r);
    return {x:this.graph.width/2+this.panX+(x-r.left-r.width/2)/s, y:this.graph.height/2+this.panY-(y-r.top-r.height/2)/s};
  }
  request=()=>{if(!this.raf && !this.lost) this.raf=requestAnimationFrame(this.frame);};
  changed=()=>{this.printDue=true;this.request();};
  private setupCamera(camera:T.OrthographicCamera,w:number,h:number,scale:number) {
    camera.left=-w/(2*scale);camera.right=-camera.left;camera.top=h/(2*scale);camera.bottom=-camera.top;
    camera.near=0.1; camera.far=Math.max(6000,8*Math.max(this.graph.width,this.graph.height,this.graph.depthSpan));
    camera.updateProjectionMatrix();
  }
  private frame=(time:number)=>{
    this.raf=0;
    if(this.lost) return;
    const keep=this.frameHook?.(time);
    const renderer=this.renderer, box=this.canvas.getBoundingClientRect();
    const dpr=Math.min(devicePixelRatio,2);
    if(this.canvas.width!==Math.floor(box.width*dpr) || this.canvas.height!==Math.floor(box.height*dpr) || renderer.getPixelRatio()!==dpr) {
      renderer.setPixelRatio(dpr);renderer.setSize(box.width,box.height,false);
    }
    this.sync();
    const g=this.graph;
    for(const [kind,el] of Object.entries(this.editors)) {
      const r=el.getBoundingClientRect();
      if(r.width<2 || r.height<2) continue;
      const viewport=()=>{
        renderer.setScissorTest(true);
        const x=r.left-box.left, y=box.bottom-r.bottom;
        renderer.setViewport(x,y,r.width,r.height); renderer.setScissor(x,y,r.width,r.height);
      };
      viewport();
      if(kind==='print') {
        if(this.firstPrint || (this.printDue && time-this.lastPrint>=125)) {
          const ratio=g.width/g.height;
          const w=Math.max(1,Math.round(512*Math.min(1,ratio))), h=Math.max(1,Math.round(512/Math.max(1,ratio)));
          if(this.previewTarget.width!==w || this.previewTarget.height!==h) this.previewTarget.setSize(w,h);
          renderer.setRenderTarget(this.previewTarget);renderer.setScissorTest(false);renderer.setClearColor(0xffffff);renderer.clear();
          this.setupCamera(this.print,w,h,w/g.width);this.print.position.set(g.width/2,g.height/2,1000);
          this.grid.visible=false;this.paper.visible=false;this.uniforms.mode.value=2;
          renderer.render(this.scene,this.print);renderer.setRenderTarget(null);
          this.printDue=false;this.firstPrint=false;this.lastPrint=time;viewport();
        }
        this.previewStatus?.(this.printDue);
        renderer.setClearColor(0xe5e6e5);renderer.clear();
        const s=Math.min((r.width-20)/g.width,(r.height-20)/g.height);
        this.previewPlane.scale.set(g.width*s/r.width,g.height*s/r.height,1);
        this.screenCamera.position.z=1;renderer.render(this.previewScene,this.screenCamera);
        if(this.printDue) this.request();
        continue;
      }
      const spatial=kind==='space', cam=spatial ? this.orbit : this.front;
      this.grid.visible=spatial;this.paper.visible=!spatial;this.uniforms.mode.value=spatial ? 1 : 0;
      if(spatial) this.setupCamera(cam,r.width,r.height,Math.min(r.width/g.width,r.height/g.height)*0.95);
      else {
        this.setupCamera(cam,r.width,r.height,this.scale(r));
        cam.position.set(g.width/2+this.panX,g.height/2+this.panY,1000);
      }
      renderer.setClearColor(spatial ? 0x2c779c : 0x203f57);renderer.clear();
      if(!spatial) {
        const s=this.scale(r), left=r.left-box.left, bottom=box.bottom-r.bottom;
        const x=left+r.width/2-(g.width/2+this.panX)*s;
        const y=bottom+r.height/2-(g.height/2+this.panY)*s;
        const x0=Math.max(left,x), y0=Math.max(bottom,y);
        renderer.setScissor(x0,y0,Math.max(0,Math.min(left+r.width,x+g.width*s)-x0),
          Math.max(0,Math.min(bottom+r.height,y+g.height*s)-y0));
      }
      renderer.render(this.scene,cam);
    }
    if(keep) this.request();
  };
  dispose() {
    cancelAnimationFrame(this.raf);this.observer.disconnect();this.controls.dispose();
    this.canvas.removeEventListener('webglcontextlost',this.onLost);
    this.canvas.removeEventListener('webglcontextrestored',this.onRestored);
    this.clearBatches(); this.paper.geometry.dispose();this.paper.material.dispose();
    this.grid.geometry.dispose();this.grid.material.dispose();
    this.previewTarget.dispose();this.previewPlane.geometry.dispose();this.previewPlane.material.dispose();this.renderer.dispose();
  }
}
