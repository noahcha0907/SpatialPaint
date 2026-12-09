import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Graph, PackedRecords, shapes } from './graph.ts';
import { solidMesh } from './solids.ts';
import { buildPlate } from './bed.ts';
import { bedWidth, unitsPerMm } from './plate.ts';
import { fittedPhotoSize, type LoadedPhoto } from './reference-photo.ts';

import type { SpatialTool, SpatialProjection } from './spatial-depth.ts';
import { Turntable, TurntableFraming, artworkBounds } from './turntable.ts';

export const defaultBackgrounds={front:'#3379a8',space:'#2c779c'};
export type Backgrounds=typeof defaultBackgrounds;
export function readBackgrounds(raw?:Partial<Backgrounds>):Backgrounds {
  const valid=(value:unknown):value is string=>typeof value==='string' && /^#[a-f0-9]{6}$/i.test(value);
  return {front:valid(raw?.front)?raw.front:defaultBackgrounds.front,space:valid(raw?.space)?raw.space:defaultBackgrounds.space};
}
export type ViewState = { zoom:number; panX:number; panY:number; eye:number[]; target:number[]; orbitZoom:number; backgrounds?:Backgrounds };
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

function inkMesh(link:boolean, data:T.InstancedInterleavedBuffer, uniforms:Record<string,T.IUniform>) {
  const geo=new T.InstancedBufferGeometry();
  // Separate the two link caps from the shaft so depth is constant on each
  // cap and interpolates between the actual endpoints along the shaft.
  const columns=link ? [-2,-1,1,2] : [-1,1];
  geo.setAttribute('position',new T.Float32BufferAttribute(columns.flatMap(x=>[x,-1,0,x,1,0]),3));
  geo.setIndex(columns.slice(1).flatMap((_,i)=>[2*i,2*i+2,2*i+3,2*i,2*i+3,2*i+1]));
  geo.setAttribute('start',new T.InterleavedBufferAttribute(data,3,0));
  geo.setAttribute('radius',new T.InterleavedBufferAttribute(data,1,link?6:3));
  geo.setAttribute('ink',new T.InterleavedBufferAttribute(data,1,link?7:4));
  if(link) {
    geo.setAttribute('finish',new T.InterleavedBufferAttribute(data,3,3));
    geo.setAttribute('endInk',new T.InterleavedBufferAttribute(data,1,8));
  }
  const material=new T.ShaderMaterial({uniforms,fragmentShader:fragment,vertexShader:`
    attribute vec3 start;
    attribute float radius,ink;
    ${link?'attribute vec3 finish; attribute float endInk;':''}
    uniform float depthSpan,frontDepth;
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
      float t=step(0.,position.x);
      float cap=${link?'sign(position.x)*max(abs(position.x)-1.,0.)':'position.x'};
      local=vec2(t*len+cap*width,position.y*width);
      if(len<0.00001) t=start.z<=e.z ? 0. : 1.;
      vec3 p=vec3(a.xy+dir*local.x+vec2(-dir.y,dir.x)*local.y,mix(a.z,b.z,t));
      tones=vec2(ink,${link?'endInk':'ink'});
      if(len<0.00001) tones=vec2(mix(tones.x,tones.y,t));
      gl_Position=projectionMatrix*vec4(p,1.);
      float z=(mix(start.z,e.z,t)-frontDepth)/depthSpan;
      gl_Position.z=gl_Position.w*(z*1.98-0.99);
    }`});
  const mesh=new T.Mesh(geo,material);
  mesh.frustumCulled=false;
  mesh.renderOrder=link ? 0 : 1;
  return mesh;
}
type Mesh=ReturnType<typeof inkMesh>;
type Batch={data:T.InstancedInterleavedBuffer;meshes:Mesh[];solids:Mesh[];boundsRevision:number};
const fullLayer=1, draftLayer=2;
export class StudioRenderer {
  graph:Graph; editors:Editors; renderer:T.WebGLRenderer;
  private canvas:HTMLCanvasElement;
  private front=new T.OrthographicCamera();
  private orbit=new T.OrthographicCamera();
  private print=new T.OrthographicCamera();
  private scene=new T.Scene();
  private solidScene=new T.Scene();
  private paper:T.Mesh<T.PlaneGeometry,T.MeshBasicMaterial>;
  private referencePlane=new T.Mesh(new T.PlaneGeometry(1,1),new T.ShaderMaterial({
    uniforms:{photo:{value:null as T.Texture|null},paperColor:{value:new T.Color(0x3379a8)},opacity:{value:1}},
    vertexShader:`varying vec2 texCoord;
      void main(){texCoord=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform sampler2D photo;uniform vec3 paperColor;uniform float opacity;varying vec2 texCoord;
      void main(){
        vec4 pixel=texture2D(photo,texCoord);
        gl_FragColor=vec4(mix(paperColor,pixel.rgb,pixel.a*opacity),1.);
        #include <colorspace_fragment>
      }`,
    depthWrite:false,depthTest:false,
  }));
  private bed=buildPlate();
  private platformVisible=true;
  turntable?:Turntable;
  galleryFrame?: (renderer:T.WebGLRenderer,canvas:DOMRect,time:number)=>boolean;
  private controls:OrbitControls;
  private backgrounds={...defaultBackgrounds};
  private spaceColor=new T.Color(defaultBackgrounds.space);
  private uniforms={mode:{value:0},depthSpan:{value:220},frontDepth:{value:0}};
  private batches:Batch[]=[];
  private observer:ResizeObserver;
  private raf=0;
  private lastPrint=0;
  private printDue=true;
  private lost=false;
  private firstPrint=true;
  private orbiting=false;
  private orbitStart=()=>{this.orbiting=true;};
  private orbitEnd=()=>{this.orbiting=false;};
  private orbitChanged=()=>{if(this.orbiting) this.interaction();else this.request();};
  private draftUntil=0;
  private refineTimer=0;
  zoom=1; panX=0; panY=0;
  private lastFrontSize?:{width:number;height:number};
  frameHook?: (time:number)=>boolean;
  previewStatus?: (pending:boolean)=>void;
  constructor(canvas:HTMLCanvasElement,editors:Editors,graph:Graph) {
    this.canvas=canvas; this.graph=graph; this.editors=editors;
    this.renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
    this.renderer.autoClear=false;
    this.controls=new OrbitControls(this.orbit,editors.space);
    this.controls.enableDamping=false; this.controls.minZoom=0.25; this.controls.maxZoom=12;
    this.controls.addEventListener('change',this.orbitChanged);
    this.controls.addEventListener('start',this.orbitStart);this.controls.addEventListener('end',this.orbitEnd);
    this.print.layers.enable(fullLayer);this.orbit.layers.enable(fullLayer);
    this.paper=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({color:0x3379a8,depthWrite:false}));
    this.paper.renderOrder=-2;
    this.referencePlane.renderOrder=-1;this.referencePlane.visible=false;
    this.scene.add(this.paper,this.referencePlane);
    this.solidScene.add(this.bed);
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
  private spatialDepthRange() {
    const g=this.graph;
    let front=g.frontDepth,back=g.depthExtent;
    if(g.sculptedCount) {
      for(const shape of g.solids) for(let i=0;i<shape.count*shape.stride;i+=shape.stride) {
        const depth=shape.data[i+2],r=shape.data[i+3];
        front=Math.min(front,depth-r);back=Math.max(back,depth+r);
      }
    }
    return {front,back};
  }
  resetOrbit() {
    const g=this.graph,{front,back}=this.spatialDepthRange();
    const center=new T.Vector3(g.width/2,g.height*0.37,-(front+back)/2),size=Math.max(g.width,g.height,back-front);
    this.controls.target.copy(center);
    this.orbit.position.copy(center).add(new T.Vector3(0.90,0.47,1.38).multiplyScalar(size));
    this.orbit.zoom=Math.min(1,Math.max(g.width,g.height)/size); this.controls.update(); this.request();
  }
  private orbitScale(w:number,h:number) {
    return Math.min(w/Math.max(this.graph.width,bedWidth*unitsPerMm*1.4),h/Math.max(this.graph.height*1.22,1));
  }
  matchPainting() {
    const g=this.graph,r=this.editors.space.getBoundingClientRect(),front=this.editors.front.getBoundingClientRect();
    if(!r.width || !r.height) return;
    const reference=front.width && front.height ? front : this.lastFrontSize??r;
    const depth=this.spatialDepthRange();
    const center=this.controls.target.set(g.width/2+this.panX,g.height/2+this.panY,-(depth.front+depth.back)/2);
    this.orbit.position.copy(center);
    this.orbit.position.z+=Math.max(1000,depth.back-depth.front+g.width+g.height);
    this.orbit.up.set(0,1,0);
    this.orbit.zoom=this.scale(reference)/this.orbitScale(r.width,r.height);
    this.controls.update();this.request();
  }
  state():ViewState {
    return {zoom:this.zoom,panX:this.panX,panY:this.panY,eye:this.orbit.position.toArray(),target:this.controls.target.toArray(),orbitZoom:this.orbit.zoom,backgrounds:{...this.backgrounds}};
  }
  restore(v?:ViewState) {
    this.setBackgrounds(readBackgrounds(v?.backgrounds));
    if(!v || ![v.zoom,v.panX,v.panY,v.orbitZoom].every(Number.isFinite) ||
       ![v.eye,v.target].every(a=>Array.isArray(a) && a.length===3 && a.every(Number.isFinite))) return;
    this.zoom=T.MathUtils.clamp(v.zoom,0.25,10); this.panX=v.panX; this.panY=v.panY;
    this.orbit.position.fromArray(v.eye); this.controls.target.fromArray(v.target);
    this.orbit.zoom=v.orbitZoom>0 ? v.orbitZoom : 1; this.controls.update(); this.request();
  }
  private clearBatches() {
    for(const b of this.batches) this.disposeBatch(b);
    this.batches=[];
  }
  private disposeBatch(b:Batch) {
    for(const mesh of b.meshes) {mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();}
  }
  setGraph(g:Graph) {
    clearTimeout(this.refineTimer);this.draftUntil=0;
    this.clearBatches(); this.graph=g; this.zoom=1;this.panX=0;this.panY=0;
    this.resetOrbit(); this.changed(); this.firstPrint=true;
  }
  setBackgrounds(colors:Backgrounds) {
    this.backgrounds={...colors};
    this.paper.material.color.set(colors.front);
    this.referencePlane.material.uniforms.paperColor.value.copy(this.paper.material.color);
    this.spaceColor.set(colors.space);this.request();
  }
  setSpatialTool(tool:SpatialTool) {
    this.controls.mouseButtons.LEFT=tool==='hand'?T.MOUSE.PAN:T.MOUSE.ROTATE;
    this.controls.touches.ONE=tool==='hand'?T.TOUCH.PAN:T.TOUCH.ROTATE;
  }
  setPlatformVisible(visible:boolean) {
    this.platformVisible=visible;
    this.request();
  }
  setTurntable(surface?:HTMLElement) {
    this.turntable?.dispose();
    this.turntable=surface ? new Turntable(new TurntableFraming(artworkBounds(this.graph)),surface,this.request) : undefined;
    this.request();
  }
  orbitByDrag(dx:number,dy:number) {
    const radians=2*Math.PI*this.controls.rotateSpeed/Math.max(1,this.editors.space.clientHeight);
    if(dx) this.controls.rotateLeft(dx*radians);
    if(dy) this.controls.rotateUp(dy*radians);
    this.interaction();
  }
  spatialProjection():SpatialProjection {
    const r=this.editors.space.getBoundingClientRect();
    this.orbit.updateMatrixWorld();
    return {matrix:this.orbit.matrixWorldInverse.toArray(),centerX:r.left+r.width/2,centerY:r.top+r.height/2,
      scale:this.orbitScale(r.width,r.height)*this.orbit.zoom};
  }
  setReference(photo?:LoadedPhoto) {
    const plane=this.referencePlane,uniforms=plane.material.uniforms;
    const texture=uniforms.photo.value as T.Texture|null;
    if(texture?.image!==photo?.image) {
      texture?.dispose();
      if(photo) {
        const next=new T.Texture(photo.image);next.colorSpace=T.SRGBColorSpace;next.needsUpdate=true;
        uniforms.photo.value=next;
      } else uniforms.photo.value=null;
    }
    plane.visible=!!photo && photo.opacity>0;
    if(photo) {
      const size=fittedPhotoSize(photo.image,this.graph);
      plane.scale.set(size.width*photo.scale,size.height*photo.scale,1);plane.position.set(photo.x,photo.y,0);
      uniforms.opacity.value=photo.opacity;
    }
    this.request();
  }
  private sync(draft:boolean) {
    const g=this.graph;
    g.prepareInkOrder();
    const records:PackedRecords[]=[g.dots,g.segments,...g.solids];
    for(const [i,rec] of records.entries()) {
      let b=this.batches[i];
      if(!b || b.data.array!==rec.data) {
        if(b) this.disposeBatch(b);
        const data=new T.InstancedInterleavedBuffer(rec.data,rec.stride,1).setUsage(T.DynamicDrawUsage);
        b={data,meshes:[],solids:[],boundsRevision:-1};
        if(i<=1) {
          const mesh=inkMesh(i===1,data,this.uniforms); b.meshes.push(mesh);this.scene.add(mesh);
        }
        if(i>=1) {
          const mesh=solidMesh(i===1?'link':shapes[i-2],data,this.uniforms);
          if(i===1 || i===2) mesh.layers.set(fullLayer);
          b.meshes.push(mesh);b.solids.push(mesh);this.solidScene.add(mesh);
        }
        this.batches[i]=b;
      } else if(rec.dirtyStart<rec.dirtyEnd) {
        const pending=b.data.updateRanges[0];
        const start=Math.min(pending?.start??Infinity,rec.dirtyStart*rec.stride);
        const end=Math.max(pending ? pending.start+pending.count : 0,rec.dirtyEnd*rec.stride);
        b.data.clearUpdateRanges();
        b.data.addUpdateRange(start,end-start);
        b.data.needsUpdate=true;
      }
      if((i===1 || i===2) && b.solids.length===1 && draft) {
        const mesh=solidMesh(i===1?'link':'sphere',b.data,this.uniforms,true);
        mesh.layers.set(draftLayer);
        b.meshes.push(mesh);b.solids.push(mesh);this.solidScene.add(mesh);b.boundsRevision=-1;
      }
      const bounds=i===1 ? g.linkBounds : g.solidBounds[i-2];
      if(bounds && rec.count && bounds.revision!==b.boundsRevision) {
        const center=new T.Vector3((bounds.minX+bounds.maxX)/2,(bounds.minY+bounds.maxY)/2,(bounds.minZ+bounds.maxZ)/2);
        const radius=Math.hypot(bounds.maxX-bounds.minX,bounds.maxY-bounds.minY,bounds.maxZ-bounds.minZ)/2;
        for(const mesh of b.solids) {
          const sphere=mesh.geometry.boundingSphere??=new T.Sphere();
          sphere.set(center,radius);mesh.frustumCulled=true;
        }
        b.boundsRevision=bounds.revision;
      }
      rec.dirtyStart=Infinity;rec.dirtyEnd=0;
      for(const m of b.meshes) m.geometry.instanceCount=rec.count;
    }
    this.uniforms.frontDepth.value=g.frontDepth;
    this.uniforms.depthSpan.value=g.depthExtent-g.frontDepth;
    this.paper.position.set(g.width/2,g.height/2,-g.depthSpan-2);
    this.paper.scale.set(g.width,g.height,1);
    this.bed.position.set(g.width/2,0,-g.depthSpan/2);
  }
  scale(rect:{width:number;height:number}=this.editors.front.getBoundingClientRect()) {
    return Math.max(0.000001,Math.min((rect.width-32)/this.graph.width,(rect.height-32)/this.graph.height)*this.zoom);
  }
  point(x:number,y:number) {
    const r=this.editors.front.getBoundingClientRect(), s=this.scale(r);
    return {x:this.graph.width/2+this.panX+(x-r.left-r.width/2)/s, y:this.graph.height/2+this.panY-(y-r.top-r.height/2)/s};
  }
  request=()=>{if(!this.raf && !this.lost) this.raf=requestAnimationFrame(this.frame);};
  // Switch only the expensive round primitives. Layer zero (bed, stars, cubes,
  // prisms) is shared. The print camera always sees the full geometry.
  private interaction=()=>{
    if(this.graph.dots.count+this.graph.links.size>=10000) {
      this.draftUntil=performance.now()+150;
      clearTimeout(this.refineTimer);
      this.refineTimer=window.setTimeout(()=>{this.draftUntil=0;this.request();},150);
    }
    this.request();
  };
  changed=()=>{
    this.printDue=true;
    if(this.graph.drawing) this.interaction();else this.request();
  };
  private setupCamera(camera:T.OrthographicCamera,w:number,h:number,scale:number) {
    camera.left=-w/(2*scale);camera.right=-camera.left;camera.top=h/(2*scale);camera.bottom=-camera.top;
    camera.near=0.1; camera.far=Math.max(6000,8*Math.max(this.graph.width,this.graph.height,this.graph.depthExtent),camera.position.length()+2*this.graph.depthExtent);
    camera.updateProjectionMatrix();
  }
  private frame=(time:number)=>{
    this.raf=0;
    if(this.lost) return;
    const renderer=this.renderer, box=this.canvas.getBoundingClientRect();
    const dpr=Math.min(devicePixelRatio,2);
    if(this.canvas.width!==Math.floor(box.width*dpr) || this.canvas.height!==Math.floor(box.height*dpr) || renderer.getPixelRatio()!==dpr) {
      renderer.setPixelRatio(dpr);renderer.setSize(box.width,box.height,false);
    }
    if(this.galleryFrame) {
      if(this.galleryFrame(renderer,box,time)) this.request();
      return;
    }
    const keep=this.frameHook?.(time);
    const turntable=this.turntable,playing=turntable?.advance(time);
    const draft=this.draftUntil>time || (!!turntable && this.graph.dots.count+this.graph.links.size>=10000);
    const spatialCamera=turntable?.camera??this.orbit;
    spatialCamera.layers.set(0);spatialCamera.layers.enable(draft?draftLayer:fullLayer);
    this.sync(draft);
    const g=this.graph;
    for(const [kind,el] of Object.entries(turntable ? {space:turntable.surface} : this.editors)) {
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
          this.bed.visible=false;this.uniforms.mode.value=2;
          renderer.render(this.solidScene,this.print);renderer.setRenderTarget(null);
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
      const spatial=kind==='space', cam=spatial ? spatialCamera : this.front;
      this.bed.visible=spatial && !turntable && this.platformVisible;this.uniforms.mode.value=spatial ? 1 : 0;
      if(spatial && turntable) turntable.framing.fit(cam,r.width,r.height);
      else if(spatial) this.setupCamera(cam,r.width,r.height,this.orbitScale(r.width,r.height));
      else {
        this.lastFrontSize={width:r.width,height:r.height};
        this.setupCamera(cam,r.width,r.height,this.scale(r));
        cam.position.set(g.width/2+this.panX,g.height/2+this.panY,1000);
      }
      renderer.setClearColor(spatial ? this.spaceColor : 0x203f57);renderer.clear();
      if(!spatial) {
        const s=this.scale(r), left=r.left-box.left, bottom=box.bottom-r.bottom;
        const x=left+r.width/2-(g.width/2+this.panX)*s;
        const y=bottom+r.height/2-(g.height/2+this.panY)*s;
        const x0=Math.max(left,x), y0=Math.max(bottom,y);
        renderer.setScissor(x0,y0,Math.max(0,Math.min(left+r.width,x+g.width*s)-x0),
          Math.max(0,Math.min(bottom+r.height,y+g.height*s)-y0));
      }
      renderer.render(spatial?this.solidScene:this.scene,cam);
    }
    if(keep || playing) this.request();
  };
  dispose() {
    this.lost=true;this.turntable?.dispose();this.turntable=undefined;
    clearTimeout(this.refineTimer);cancelAnimationFrame(this.raf);this.observer.disconnect();
    this.controls.removeEventListener('change',this.orbitChanged);
    this.controls.removeEventListener('start',this.orbitStart);this.controls.removeEventListener('end',this.orbitEnd);this.controls.dispose();
    this.canvas.removeEventListener('webglcontextlost',this.onLost);
    this.canvas.removeEventListener('webglcontextrestored',this.onRestored);
    this.clearBatches(); this.paper.geometry.dispose();this.paper.material.dispose();
    this.referencePlane.material.uniforms.photo.value?.dispose();
    this.referencePlane.material.dispose();this.referencePlane.geometry.dispose();
    this.bed.traverse(object=>{
      if(object instanceof T.Mesh || object instanceof T.LineSegments) {
        object.geometry.dispose();
        for(const m of Array.isArray(object.material)?object.material:[object.material]) m.dispose();
      }
    });
    this.previewTarget.dispose();this.previewPlane.geometry.dispose();this.previewPlane.material.dispose();this.renderer.dispose();
  }
}
