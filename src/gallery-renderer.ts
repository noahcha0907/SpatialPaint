import { Color, CustomBlending, InstancedInterleavedBuffer, NormalBlending, OneFactor, OrthographicCamera, Scene, Vector2, Vector3, Vector4, type IUniform, type WebGLRenderer } from 'three';
import type { GalleryEntry } from './gallery-collection.ts';
import { particleDepthRange, readLook, type Backdrop, type GalleryLook, type GalleryScene } from './gallery-look.ts';
import { GalleryGlass } from './gallery-glass.ts';
import { GalleryPatterns, effectSource, labFragment } from './gallery-shaders.ts';
import { solidMesh } from './solids.ts';
import { Turntable, TurntableFraming, radiansPerSecond } from './turntable.ts';
import type { StudioRenderer } from './renderer.ts';

class GalleryArtwork {
  readonly scene=new Scene();
  readonly framing:TurntableFraming;
  private meshes:ReturnType<typeof solidMesh>[]=[];
  private uniforms:Record<string,IUniform>;
  private sources:string[]=[];
  private opaque=true;
  private translucent=false;
  constructor(item:GalleryEntry) {
    this.framing=new TurntableFraming(item.bounds);
    const b=item.bounds;
    const depth=particleDepthRange(item);
    this.uniforms={artCenter:{value:this.framing.pivot},
      artScale:{value:1/Math.max(1,b.maxX-b.minX+.15*(b.maxZ-b.minZ),b.maxY-b.minY+.1*(b.maxZ-b.minZ))},
      depthRange:{value:new Vector2(depth.near,depth.inverseSpan)},materialPass:{value:0},illumination:{value:[]},surface:{value:[]},
      tints:{value:[]},mapped:{value:[]},localSpace:{value:[]}};
    this.setLook(readLook(item.id,item.lab?.look));
    const count=item.batches.reduce((total,b)=>total+b.data.length/b.stride,0);
    for(const {kind,data,stride,frame} of item.batches) {
      const buffer=new InstancedInterleavedBuffer(data,stride);
      const mesh=solidMesh(kind,buffer,this.uniforms,count>=10000,labFragment);
      if(frame) {mesh.matrix.fromArray(frame);mesh.matrixAutoUpdate=false;}
      mesh.geometry.instanceCount=data.length/stride;
      this.meshes.push(mesh);this.scene.add(mesh);
    }
  }
  setLook(look:GalleryLook) {
    this.sources=look.map(effectSource);
    this.uniforms.tints.value=look.map(b=>b.color?new Vector3().fromArray(new Color(b.color).convertLinearToSRGB().toArray()):new Vector3(-1,-1,-1));
    this.uniforms.localSpace.value=look.map(b=>Number(b.space==='particle'));
    this.uniforms.mapped.value=this.sources.map(source=>Number(!!source));
    this.uniforms.illumination.value=look.map(b=>new Vector4(b.ambient/100,b.diffuse/100,b.specular/100,2+1.2*b.gloss));
    this.uniforms.surface.value=look.map(b=>new Vector4(b.finish==='glass'?2:Number(b.finish==='metal'),b.opacity/100,b.farColor/100,Number(b.lighting)));
    this.opaque=look.some(b=>b.opacity>=100);
    this.translucent=look.some(b=>b.opacity>0 && b.opacity<100);
    this.sources.forEach((_,i)=>{this.uniforms['map'+i]={value:null};});
  }
  updateTextures(patterns:GalleryPatterns,renderer:WebGLRenderer,time:number,mouse:Vector2) {
    this.sources.forEach((source,i)=>{if(source) this.uniforms['map'+i].value=patterns.texture(renderer,source,time,mouse);});
  }
  get hasPattern() {return this.sources.some(Boolean);}
  draw(renderer:WebGLRenderer,camera:OrthographicCamera,glass:GalleryGlass|null) {
    const pass=(mode:0|1|2,depthOnly=false)=>{
      this.uniforms.materialPass.value=mode;
      for(const {material} of this.meshes) {
        material.colorWrite=!depthOnly;
        material.depthWrite=mode===0;
        material.transparent=mode!==0;
        material.blending=mode===2?CustomBlending:NormalBlending;
        material.blendSrc=OneFactor;material.blendDst=OneFactor;
      }
      renderer.render(this.scene,camera);
    };
    if(this.opaque) pass(0);
    if(!this.translucent) return;
    if(glass) glass.draw(renderer,()=>{
      if(this.opaque) pass(0,true);
      pass(2);
    });
    else pass(1);
  }
  dispose() {
    for(const mesh of this.meshes) {mesh.geometry.dispose();mesh.material.dispose();}
    this.scene.clear();
  }
}

type Tile={item:GalleryEntry;surface:HTMLElement;color:Color;backdrop:Backdrop};
export class GalleryRenderer {
  private studio:StudioRenderer;
  private artwork=new Map<GalleryEntry['id'],GalleryArtwork>();
  private patterns=new GalleryPatterns();
  private glass:GalleryGlass|null;
  private tiles:Tile[]=[];
  private camera=new OrthographicCamera();
  private background=new Color();
  private backdrop:Backdrop='solid';
  private detail?:Turntable;
  private selected:GalleryEntry['id']|null=null;
  private angle=0;
  private lastFrame?:number;
  private mouse=new Vector2(.5,.5);
  constructor(studio:StudioRenderer) {
    this.studio=studio;studio.galleryFrame=this.draw;
    const extensions=studio.renderer.extensions;
    this.glass=extensions.has('EXT_color_buffer_float')||extensions.has('EXT_color_buffer_half_float')?new GalleryGlass():null;
    document.addEventListener('visibilitychange',this.wake);
  }
  setViews(items:GalleryEntry[],surfaces:Map<string,HTMLElement>,selected:GalleryEntry['id']|null,scenes:Map<GalleryEntry['id'],GalleryScene>) {
    this.tiles=items.flatMap<Tile>(item=>{
      const surface=surfaces.get(String(item.id)),scene=scenes.get(item.id);
      return surface?[{item,surface,color:new Color(scene?.color??item.background),backdrop:scene?.backdrop??'solid'}]:[];
    });
    const tile=selected!==null?this.tiles[0]:undefined;
    if(this.selected!==selected || this.detail?.surface!==tile?.surface) {
      this.detail?.dispose();
      this.detail=tile ? new Turntable(new TurntableFraming(tile.item.bounds),tile.surface,this.studio.request) : undefined;
      if(tile?.item.lab) this.detail?.restore(tile.item.lab.view);
      this.selected=selected;this.mouse.set(.5,.5);
    }
    this.wake();
  }
  setLook(id:GalleryEntry['id'],look:GalleryLook) {this.artwork.get(id)?.setLook(look);this.studio.request();}
  setMouse(x:number,y:number) {this.mouse.set(x,y);}
  setHand(hand:boolean) {this.detail?.setHand(hand);}
  setPaused(paused:boolean) {this.detail?.setPaused(paused);}
  snapshot() {return this.detail?.snapshot();}
  setBackground(color:string,style:Backdrop) {this.background.set(color);this.backdrop=style;this.studio.request();}
  private wake=()=>{this.lastFrame=undefined;this.studio.request();};
  private draw=(renderer:WebGLRenderer,canvas:DOMRect,time:number)=>{
    if(document.hidden) return false;
    const rotating=this.detail?.advance(time)??true;
    let animated=false;
    if(!this.detail) this.angle=(this.angle+radiansPerSecond*(time-(this.lastFrame??time))/1000)%(2*Math.PI);
    this.lastFrame=time;
    renderer.setViewport(0,0,canvas.width,canvas.height);
    renderer.setScissorTest(false);renderer.setClearColor(this.background);renderer.clear();
    this.patterns.drawBackdrop(renderer,this.backdrop,this.background);
    renderer.setScissorTest(true);
    const visible=new Set<GalleryEntry['id']>();
    const clip=this.detail?canvas:this.tiles[0]?.surface.closest('.gallery-grid')?.getBoundingClientRect()??canvas;
    for(const {item,surface,color,backdrop} of this.tiles) {
      const r=surface.getBoundingClientRect();
      const left=Math.max(r.left,clip.left,canvas.left),right=Math.min(r.right,clip.right,canvas.right);
      const top=Math.max(r.top,clip.top,canvas.top),bottom=Math.min(r.bottom,clip.bottom,canvas.bottom);
      if(right-left<1 || bottom-top<1) continue;
      visible.add(item.id);
      let art=this.artwork.get(item.id);
      if(!art) {art=new GalleryArtwork(item);this.artwork.set(item.id,art);}
      art.updateTextures(this.patterns,renderer,time,this.mouse);
      animated ||= art.hasPattern;
      const camera=this.detail?.camera??this.camera;
      if(!this.detail) art.framing.face(camera,this.angle);
      art.framing.fit(camera,r.width,r.height);
      renderer.setViewport(r.left-canvas.left,canvas.bottom-r.bottom,r.width,r.height);
      renderer.setScissor(left-canvas.left,canvas.bottom-bottom,right-left,bottom-top);
      if(!this.detail) {
        renderer.setClearColor(color);renderer.clear();
        this.patterns.drawBackdrop(renderer,backdrop,color);
      }
      art.draw(renderer,camera,this.glass);
    }
    for(const [id,art] of this.artwork) if(!visible.has(id)) {art.dispose();this.artwork.delete(id);}
    this.patterns.releaseUnused(time);
    return visible.size>0 && (rotating || animated);
  };
  dispose() {
    this.detail?.dispose();this.patterns.dispose();this.glass?.dispose();
    for(const art of this.artwork.values()) art.dispose();
    this.artwork.clear();this.studio.galleryFrame=undefined;
    document.removeEventListener('visibilitychange',this.wake);
    this.studio.request();
  }
}
