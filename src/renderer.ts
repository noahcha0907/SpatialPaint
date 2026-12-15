import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Graph, PackedRecords, shapes } from './graph.ts';
import { solidMesh } from './solids.ts';
import { PaintingLayers, capturedLayer, fitCapture, layerBounds, type Layer } from './layers.ts';
import { buildPlate, placePlate } from './bed.ts';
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
export type ViewState = { zoom:number; panX:number; panY:number; eye:number[]; target:number[]; up?:number[]; orbitZoom:number; backgrounds?:Backgrounds };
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
  geo.setAttribute(link?'physicalDepth':'sculptOffset',new T.InterleavedBufferAttribute(data,link?2:1,link?9:7));
  if(link) {
    geo.setAttribute('finish',new T.InterleavedBufferAttribute(data,3,3));
    geo.setAttribute('endInk',new T.InterleavedBufferAttribute(data,1,8));
  }
  const material=new T.ShaderMaterial({uniforms,fragmentShader:fragment,vertexShader:`
    attribute vec3 start;
    attribute float radius,ink;
    ${link?'attribute vec3 finish; attribute float endInk;':''}
    attribute ${link?'vec2 physicalDepth':'float sculptOffset'};
    uniform bool readSpatialDepth;
    varying vec2 tones;
    varying vec2 local;
    varying float width;
    varying float halfLength;
    void main() {
      float da=readSpatialDepth ? ${link?'physicalDepth.x':'start.z+sculptOffset'} : start.z;
      vec3 a=(modelViewMatrix*vec4(start.xy,-da,1.)).xyz;
      vec3 e=${link?'finish':'start'};
      float db=readSpatialDepth ? ${link?'physicalDepth.y':'da'} : e.z;
      vec3 b=(modelViewMatrix*vec4(e.xy,-db,1.)).xyz;
      vec2 delta=b.xy-a.xy;
      float len=length(delta);
      vec2 dir=len>0.00001 ? delta/len : vec2(1.,0.);
      width=radius;
      halfLength=len*0.5;
      float t=step(0.,position.x);
      float cap=${link?'sign(position.x)*max(abs(position.x)-1.,0.)':'position.x'};
      local=vec2(t*len+cap*width,position.y*width);
      if(len<0.00001) t=a.z>=b.z ? 0. : 1.;
      vec3 p=vec3(a.xy+dir*local.x+vec2(-dir.y,dir.x)*local.y,mix(a.z,b.z,t));
      tones=vec2(ink,${link?'endInk':'ink'});
      if(len<0.00001) tones=vec2(mix(tones.x,tones.y,t));
      gl_Position=projectionMatrix*vec4(p,1.);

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
  layers:PaintingLayers;
  get graph() {return this.layers.active.graph;}
  editors:Editors; renderer:T.WebGLRenderer;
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
  private uniforms={mode:{value:0}};
  private framing=new T.Group();
  private hovered?:Layer;
  private hoverSheet=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({color:0xacddff,side:T.DoubleSide,transparent:true,opacity:.19,depthWrite:false,depthTest:false}));
  private hoverEdges=new T.LineSegments(new T.EdgesGeometry(this.hoverSheet.geometry),new T.LineBasicMaterial({color:0xdcf5ff,depthTest:false,depthWrite:false}));
  private hoverNormal=new T.ArrowHelper(new T.Vector3(0,0,1),new T.Vector3(),1,0xdcf5ff);
  private batches=new Map<Layer,Batch[]>();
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
  constructor(canvas:HTMLCanvasElement,editors:Editors,graph:Graph,layers=new PaintingLayers(graph)) {
    this.canvas=canvas; this.layers=layers; this.editors=editors;
    this.renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'high-performance'});
    this.renderer.autoClear=false;
    this.controls=this.createOrbitControls();
    this.print.layers.enable(fullLayer);this.orbit.layers.enable(fullLayer);
    this.paper=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({color:0x3379a8,depthWrite:false}));
    this.paper.renderOrder=-2;
    this.referencePlane.renderOrder=-1;this.referencePlane.visible=false;
    this.scene.add(this.paper,this.referencePlane);
    this.solidScene.add(this.bed,this.framing);
    this.framing.add(this.hoverSheet,this.hoverEdges,this.hoverNormal);
    this.hoverSheet.renderOrder=4;this.hoverEdges.renderOrder=5;
    this.framing.visible=false;
    this.activateLayer();this.resetOrbit();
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
  private onRestored=()=>{this.lost=false;this.clearBatches();this.firstPrint=true;this.changed();};
  private createOrbitControls() {
    const controls=new OrbitControls(this.orbit,this.editors.space);
    controls.enableDamping=false;controls.minZoom=0.25;controls.maxZoom=12;
    controls.addEventListener('change',this.orbitChanged);
    controls.addEventListener('start',this.orbitStart);controls.addEventListener('end',this.orbitEnd);
    return controls;
  }
  private alignOrbit(up:T.Vector3,target:T.Vector3) {
    // OrbitControls builds its spherical coordinate system from camera.up at construction.
    if(this.orbit.up.distanceToSquared(up)>1e-20) {
      const previous=this.controls,eye=this.orbit.position.clone();
      previous.dispose();this.orbiting=false;
      this.orbit.up.copy(up);
      this.controls=this.createOrbitControls();
      this.controls.mouseButtons.LEFT=previous.mouseButtons.LEFT;
      this.controls.touches.ONE=previous.touches.ONE;
      this.orbit.position.copy(eye);
    }
    this.controls.target.copy(target);
    this.controls.update();this.request();
  }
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
    const g=this.layers.root,{front,back}=this.spatialDepthRange();
    const bounds=layerBounds(this.layers.items),multi=this.layers.items.length>1 && !bounds.isEmpty();
    const center=multi?bounds.getCenter(new T.Vector3()):new T.Vector3(g.width/2,g.height*0.37,-(front+back)/2);
    const size=multi?Math.max(1,...bounds.getSize(new T.Vector3()).toArray()):Math.max(g.width,g.height,back-front);
    const frame=this.layers.active.frame,rotation=new T.Quaternion().setFromRotationMatrix(frame);
    this.orbit.position.copy(center).add(new T.Vector3(0.90,0.47,1.38).applyQuaternion(rotation).multiplyScalar(size));
    this.orbit.zoom=Math.min(1,Math.max(g.width,g.height)/size);
    this.alignOrbit(new T.Vector3().setFromMatrixColumn(frame,1).normalize(),center);
  }
  private orbitScale(w:number,h:number) {
    return Math.min(w/Math.max(this.layers.root.width,bedWidth*unitsPerMm*1.4),h/Math.max(this.layers.root.height*1.22,1));
  }
  matchPainting() {
    const g=this.graph,r=this.editors.space.getBoundingClientRect(),front=this.editors.front.getBoundingClientRect();
    if(!r.width || !r.height) return;
    const reference=front.width && front.height ? front : this.lastFrontSize??r;
    const l=this.layers.active;
    const center=new T.Vector3(g.width/2+this.panX,g.height/2+this.panY,-g.depthSpan/2).applyMatrix4(l.frame);
    const direction=new T.Vector3(0,0,1).transformDirection(l.frame);
    this.orbit.position.copy(center).addScaledVector(direction,Math.max(1000,this.artDistance(center)));
    const scale=l===this.layers.items[0]?this.scale(reference):Math.min(r.width/g.width,r.height/g.height)*this.zoom;
    this.orbit.zoom=scale/this.orbitScale(r.width,r.height);
    this.alignOrbit(new T.Vector3().setFromMatrixColumn(l.frame,1).normalize(),center);
  }
  captureLayer() {
    const r=this.editors.space.getBoundingClientRect();
    if(!r.width || !r.height) return;
    this.orbit.updateMatrixWorld();
    const scale=this.orbitScale(r.width,r.height)*this.orbit.zoom;
    const crop=fitCapture(this.layers.root,r.width/scale,r.height/scale);
    const layer=capturedLayer(this.controls.target,this.orbit.quaternion,crop.width,crop.height,this.graph.depthSpan);
    this.layers.capture(layer);
    this.alignOrbit(new T.Vector3().setFromMatrixColumn(layer.frame,1).normalize(),this.controls.target);
  }
  activateLayer() {
    const l=this.layers.active;
    this.zoom=l.zoom;this.panX=l.panX;this.panY=l.panY;
    this.firstPrint=true;this.changed();
  }
  rememberFraming() {
    Object.assign(this.layers.active,{zoom:this.zoom,panX:this.panX,panY:this.panY});
  }
  hoverLayer(l?:Layer) {this.hovered=l;this.request();}
  private artDistance(target:T.Vector3) {
    const b=layerBounds(this.layers.items);
    return b.isEmpty()?this.graph.width:b.getSize(new T.Vector3()).length()+target.distanceTo(b.getCenter(new T.Vector3()));
  }
  state():ViewState {
    return {zoom:this.zoom,panX:this.panX,panY:this.panY,eye:this.orbit.position.toArray(),target:this.controls.target.toArray(),up:this.orbit.up.toArray(),orbitZoom:this.orbit.zoom,backgrounds:{...this.backgrounds}};
  }
  restore(v?:ViewState) {
    this.setBackgrounds(readBackgrounds(v?.backgrounds));
    if(!v || ![v.zoom,v.panX,v.panY,v.orbitZoom].every(Number.isFinite) ||
       ![v.eye,v.target].every(a=>Array.isArray(a) && a.length===3 && a.every(Number.isFinite))) return;
    this.zoom=T.MathUtils.clamp(v.zoom,0.25,10); this.panX=v.panX; this.panY=v.panY;
    const target=new T.Vector3().fromArray(v.target),up=new T.Vector3(0,1,0);
    this.orbit.position.fromArray(v.eye);
    if(Array.isArray(v.up) && v.up.length===3 && v.up.every(Number.isFinite) && Math.abs(Math.hypot(...v.up)-1)<1e-4) {
      up.fromArray(v.up).normalize();
    } else if(this.layers.active!==this.layers.items[0]) {
      // Older studies stored a world-upright camera. Recover its displayed vertical.
      const basis=new T.Matrix4().lookAt(this.orbit.position,target,up);
      up.setFromMatrixColumn(basis,1);
    }
    this.orbit.zoom=v.orbitZoom>0 ? v.orbitZoom : 1;
    this.alignOrbit(up,target);
  }
  private clearBatches() {
    for(const group of this.batches.values()) for(const b of group) this.disposeBatch(b);
    this.batches.clear();
  }
  private disposeBatch(b:Batch) {
    for(const mesh of b.meshes) {mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();}
  }
  setGraph(g:Graph,layers=new PaintingLayers(g)) {
    clearTimeout(this.refineTimer);this.draftUntil=0;
    this.clearBatches(); this.layers=layers;this.hovered=undefined;
    this.activateLayer();this.resetOrbit();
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
    this.turntable=surface ? new Turntable(new TurntableFraming(this.worldBounds()),surface,this.request) : undefined;
    this.request();
  }
  private worldBounds() {
    if(this.layers.items.length===1) return artworkBounds(this.graph);
    const box=layerBounds(this.layers.items);
    if(box.isEmpty()) return artworkBounds(this.layers.root);
    return {minX:box.min.x,minY:box.min.y,minZ:box.min.z,maxX:box.max.x,maxY:box.max.y,maxZ:box.max.z};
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
    return {matrix:this.orbit.matrixWorldInverse.clone().multiply(this.layers.active.frame).toArray(),centerX:r.left+r.width/2,centerY:r.top+r.height/2,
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
  private syncLayer(l:Layer,batches:Batch[],draft:boolean,inverse:T.Matrix4) {
    const g=l.graph,active=l===this.layers.active;
    const inkFrame=new T.Matrix4().multiplyMatrices(inverse,l.frame);
    g.prepareInkOrder();
    const records:PackedRecords[]=[g.dots,g.segments,...g.solids];
    for(const [i,rec] of records.entries()) {
      let b=batches[i];
      if(!b || b.data.array!==rec.data) {
        if(b) this.disposeBatch(b);
        const data=new T.InstancedInterleavedBuffer(rec.data,rec.stride,1).setUsage(T.DynamicDrawUsage);
        b={data,meshes:[],solids:[],boundsRevision:-1};
        if(i<=1) {
          const mesh=inkMesh(i===1,data,{...this.uniforms,readSpatialDepth:{value:!active}}); b.meshes.push(mesh);this.scene.add(mesh);
        }
        if(i>=1) {
          const mesh=solidMesh(i===1?'link':shapes[i-2],data,this.uniforms);
          if(i===1 || i===2) mesh.layers.set(fullLayer);
          b.meshes.push(mesh);b.solids.push(mesh);this.solidScene.add(mesh);
        }
        batches[i]=b;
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
      for(const m of b.meshes) {
        const ink=m.material.uniforms.readSpatialDepth;
        if(ink) ink.value=!active;
        m.visible=l.visible;m.matrixAutoUpdate=false;m.matrix.copy(ink?inkFrame:l.frame);m.matrixWorldNeedsUpdate=true;
        m.geometry.instanceCount=rec.count;
      }
    }
  }
  private sync(draft:boolean) {
    const {items,active}=this.layers,g=this.graph,inverse=active.frame.clone().invert();
    for(const [l,batches] of this.batches) if(!items.includes(l)) {
      for(const b of batches) this.disposeBatch(b);
      this.batches.delete(l);
    }
    for(const l of items) {
      let batches=this.batches.get(l);
      if(!batches) {batches=[];this.batches.set(l,batches);}
      this.syncLayer(l,batches,draft,inverse);
    }
    this.paper.position.set(g.width/2,g.height/2,-g.depthSpan/2);
    this.paper.scale.set(g.width,g.height,1);
    const h=this.hovered;
    if(h && items.includes(h)) {
      const {width,height,depthSpan}=h.graph;
      this.framing.position.set(width/2,height/2,-depthSpan/2).applyMatrix4(h.frame);
      this.framing.quaternion.setFromRotationMatrix(h.frame);
      this.hoverEdges.scale.set(width,height,1);this.hoverSheet.scale.copy(this.hoverEdges.scale);
      this.hoverNormal.setLength(Math.min(width,height)*.18);
    }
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
  private largeArtwork() {
    return this.layers.items.reduce((n,l)=>n+(l.visible?l.graph.dots.count+l.graph.links.size:0),0)>=10000;
  }
  private interaction=()=>{
    if(this.largeArtwork()) {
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
    const draft=this.draftUntil>time || (!!turntable && this.largeArtwork());
    const spatialCamera=turntable?.camera??this.orbit;
    spatialCamera.layers.set(0);spatialCamera.layers.enable(draft?draftLayer:fullLayer);
    this.sync(draft);
    const g=this.graph,active=this.layers.active;
    const boxLocal=layerBounds(this.layers.items,false,active.frame.clone().invert());
    const eyeZ=Math.max(1,g.frontDepth*-1,boxLocal.isEmpty()?0:boxLocal.max.z)+100;
    const far=eyeZ+Math.max(g.depthExtent,boxLocal.isEmpty()?0:-boxLocal.min.z)+100;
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
          this.setupCamera(this.print,w,h,w/g.width);
          this.print.position.set(g.width/2,g.height/2,eyeZ).applyMatrix4(active.frame);
          this.print.quaternion.setFromRotationMatrix(active.frame);this.print.far=far;this.print.updateProjectionMatrix();
          this.bed.visible=false;this.framing.visible=false;this.uniforms.mode.value=2;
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
      this.framing.visible=!!this.hovered && this.layers.items.includes(this.hovered) && spatial && !turntable;
      this.bed.visible=spatial && !turntable && this.platformVisible;this.uniforms.mode.value=spatial ? 1 : 0;
      if(spatial && turntable) turntable.framing.fit(cam,r.width,r.height);
      else if(spatial) {
        this.setupCamera(cam,r.width,r.height,this.orbitScale(r.width,r.height));
        if(this.bed.visible) placePlate(this.bed,this.layers,cam,r.height);
      }
      else {
        this.lastFrontSize={width:r.width,height:r.height};
        this.setupCamera(cam,r.width,r.height,this.scale(r));
        cam.position.set(g.width/2+this.panX,g.height/2+this.panY,eyeZ);cam.far=far;cam.updateProjectionMatrix();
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
    this.hoverSheet.geometry.dispose();this.hoverSheet.material.dispose();this.hoverEdges.geometry.dispose();this.hoverEdges.material.dispose();this.hoverNormal.dispose();
    this.bed.traverse(object=>{
      if(object instanceof T.Mesh || object instanceof T.LineSegments) {
        object.geometry.dispose();
        for(const m of Array.isArray(object.material)?object.material:[object.material]) m.dispose();
      }
    });
    this.previewTarget.dispose();this.previewPlane.geometry.dispose();this.previewPlane.material.dispose();this.renderer.dispose();
  }
}
