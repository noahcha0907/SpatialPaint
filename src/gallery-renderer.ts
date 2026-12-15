import { Color, InstancedInterleavedBuffer, OrthographicCamera, Scene, type WebGLRenderer } from 'three';
import type { GalleryEntry } from './gallery-collection.ts';
import { solidMesh } from './solids.ts';
import { Turntable, TurntableFraming, radiansPerSecond } from './turntable.ts';
import type { StudioRenderer } from './renderer.ts';

class GalleryArtwork {
  readonly scene=new Scene();
  readonly framing:TurntableFraming;
  private meshes:ReturnType<typeof solidMesh>[]=[];
  constructor(item:GalleryEntry) {
    this.framing=new TurntableFraming(item.bounds);
    const count=item.batches.reduce((total,b)=>total+b.data.length/b.stride,0);
    for(const {kind,data,stride,frame} of item.batches) {
      const buffer=new InstancedInterleavedBuffer(data,stride);
      const mesh=solidMesh(kind,buffer,{mode:{value:1}},count>=10000);
      if(frame) {mesh.matrix.fromArray(frame);mesh.matrixAutoUpdate=false;}
      mesh.geometry.instanceCount=data.length/stride;
      this.meshes.push(mesh);this.scene.add(mesh);
    }
  }
  dispose() {
    for(const mesh of this.meshes) {mesh.geometry.dispose();mesh.material.dispose();}
    this.scene.clear();
  }
}

type Tile={art:GalleryArtwork;surface:HTMLElement};
export class GalleryRenderer {
  private studio:StudioRenderer;
  private artwork=new Map<GalleryEntry['id'],GalleryArtwork>();
  private tiles:Tile[]=[];
  private camera=new OrthographicCamera();
  private background=new Color();
  private detail?:Turntable;
  private selected:GalleryEntry['id']|null=null;
  private angle=0;
  private lastFrame?:number;
  constructor(studio:StudioRenderer) {
    this.studio=studio;
    studio.galleryFrame=this.draw;
    document.addEventListener('visibilitychange',this.wake);
  }
  setViews(items:GalleryEntry[],surfaces:Map<string,HTMLElement>,selected:GalleryEntry['id']|null) {
    const ids=new Set(items.map(item=>item.id));
    for(const [id,art] of this.artwork) if(!ids.has(id)) {art.dispose();this.artwork.delete(id);}
    this.tiles=[];
    for(const item of items) {
      const surface=surfaces.get(String(item.id));
      if(!surface) continue;
      let art=this.artwork.get(item.id);
      if(!art) {art=new GalleryArtwork(item);this.artwork.set(item.id,art);}
      this.tiles.push({art,surface});
    }
    const tile=selected!==null?this.tiles[0]:undefined;
    if(this.selected!==selected || this.detail?.surface!==tile?.surface) {
      this.detail?.dispose();
      this.detail=tile ? new Turntable(tile.art.framing,tile.surface,this.studio.request) : undefined;
      this.selected=selected;
    }
    this.wake();
  }
  setHand(hand:boolean) {this.detail?.setHand(hand);}
  setBackground(color:string) {this.background.set(color);this.studio.request();}
  private wake=()=>{this.lastFrame=undefined;this.studio.request();};
  private draw=(renderer:WebGLRenderer,canvas:DOMRect,time:number)=>{
    if(document.hidden) return false;
    const playing=this.detail ? this.detail.advance(time) : this.tiles.length>0;
    if(!this.detail) this.angle=(this.angle+radiansPerSecond*(time-(this.lastFrame??time))/1000)%(2*Math.PI);
    this.lastFrame=time;
    renderer.setScissorTest(false);renderer.setClearColor(this.background);renderer.clear();
    renderer.setScissorTest(true);
    for(const {art,surface} of this.tiles) {
      const r=surface.getBoundingClientRect();
      if(r.width<1 || r.height<1) continue;
      const camera=this.detail?.camera??this.camera;
      if(!this.detail) art.framing.face(camera,this.angle);
      art.framing.fit(camera,r.width,r.height);
      const x=r.left-canvas.left,y=canvas.bottom-r.bottom;
      renderer.setViewport(x,y,r.width,r.height);renderer.setScissor(x,y,r.width,r.height);
      renderer.render(art.scene,camera);
    }
    return playing;
  };
  dispose() {
    this.detail?.dispose();
    for(const art of this.artwork.values()) art.dispose();
    this.artwork.clear();this.studio.galleryFrame=undefined;
    document.removeEventListener('visibilitychange',this.wake);
    this.studio.request();
  }
}
