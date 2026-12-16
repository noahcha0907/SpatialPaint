import { Camera, HalfFloatType, Mesh, NearestFilter, PlaneGeometry, ShaderMaterial, Vector2, WebGLRenderTarget, type WebGLRenderer } from 'three';

// Intersecting particles and links arrive in shape batches, with no per-instance draw order.
// Accumulate translucent color and optical thickness, then composite the tile over the gallery.
export class GalleryGlass {
  private target=new WebGLRenderTarget(1,1,{type:HalfFloatType,minFilter:NearestFilter,magFilter:NearestFilter});
  private size=new Vector2();
  private camera=new Camera();
  private resolve=new Mesh(new PlaneGeometry(2,2),new ShaderMaterial({
    uniforms:{accum:{value:this.target.texture},size:{value:this.size}},
    transparent:true,depthTest:false,depthWrite:false,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`uniform sampler2D accum; uniform vec2 size;
      void main(){
        vec4 sum=texture2D(accum,gl_FragCoord.xy/size);
        gl_FragColor=vec4(sum.rgb/max(sum.a,.00001),1.-exp(-sum.a));
      }`
  }));
  constructor(){this.resolve.frustumCulled=false;}
  draw(renderer:WebGLRenderer,depthAndGlass:()=>void) {
    renderer.getDrawingBufferSize(this.size);
    this.target.setSize(this.size.x,this.size.y);
    const dpr=renderer.getPixelRatio();
    renderer.getViewport(this.target.viewport).multiplyScalar(dpr).floor();
    renderer.getScissor(this.target.scissor).multiplyScalar(dpr).floor();
    this.target.scissorTest=true;
    renderer.setRenderTarget(this.target);
    try {
      renderer.setClearColor(0,0);renderer.clear();
      depthAndGlass();
    } finally {renderer.setRenderTarget(null);}
    renderer.render(this.resolve,this.camera);
  }
  dispose(){this.resolve.geometry.dispose();this.resolve.material.dispose();this.target.dispose();}
}
