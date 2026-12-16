import * as T from 'three';
import pigment from './shaders/phantom-color.glsl?raw';
import owlSurface from './shaders/owl-pigment.glsl?raw';
import type { BandLook, Backdrop } from './gallery-look.ts';

const owl=`uniform vec2 u_resolution;
uniform float u_time;
`+pigment+'\n'+owlSurface;
const contours=`uniform vec2 u_resolution;
uniform float u_time;
void main(){
  vec2 p=gl_FragCoord.xy/u_resolution;
  float field=sin(8.*p.x+.32*u_time)+cos(6.*p.y-2.*p.x)+.45*sin(13.*p.y+p.x);
  float line=smoothstep(.33,.48,abs(fract(2.4*field)-.5));
  gl_FragColor=vec4(mix(vec3(.12,.22,.25),vec3(.86,.93,.73),line),1.);
}`;
export function effectSource(band:BandLook) {
  switch(band.effect) {
    case 'owl':return owl;
    case 'contours':return contours;
    case 'custom':return band.code;
    default:return '';
  }
}

function sources(code:string) {
  const modern=/^[ \t]*#version[ \t]+300[ \t]+es\b/m.test(code);
  const body=code.replace(/^[ \t]*#version[ \t]+(?:300[ \t]+es|100)[^\n]*/m,'');
  const precision=/\bprecision\s+(highp|mediump|lowp)\s+float\s*;/.test(body)?'':'precision highp float;\n';
  return {modern,fragment:precision+'#line 1\n'+body,
    vertex:'precision highp float;\n'+(modern?'in vec3 position; out':'attribute vec3 position; varying')+
      ' vec2 vUv; void main(){vUv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}'};
}
export function checkFragment(gl:WebGL2RenderingContext,code:string) {
  if(!code.trim()) return 'Paste a fragment shader first.';
  if(/^\s*#include/m.test(code)) return 'Paste a standalone fragment shader with its helper functions included.';
  const src=sources(code),version=src.modern?'#version 300 es\n':'';
  const shaders:WebGLShader[]=[],program=gl.createProgram();
  if(!program) return 'WebGL is unavailable.';
  try {
    for(const [type,source] of [[gl.VERTEX_SHADER,src.vertex],[gl.FRAGMENT_SHADER,src.fragment]] as const) {
      const shader=gl.createShader(type);
      if(!shader) return 'Could not create a shader.';
      shaders.push(shader);gl.shaderSource(shader,version+source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) return gl.getShaderInfoLog(shader)||'Shader compilation failed.';
      gl.attachShader(program,shader);
    }
    gl.linkProgram(program);
    return gl.getProgramParameter(program,gl.LINK_STATUS)?'':gl.getProgramInfoLog(program)||'Shader linking failed.';
  } finally {gl.deleteProgram(program);for(const shader of shaders) gl.deleteShader(shader);}
}

// One texture pass per distinct visible pattern per frame, shared by all shapes and shade bands.
type Pattern={target:T.WebGLRenderTarget;material:T.RawShaderMaterial;frame:number};
export class GalleryPatterns {
  private camera=new T.Camera();
  private patterns=new Map<string,Pattern>();
  private backdrop=new T.RawShaderMaterial({depthWrite:false,depthTest:false,
    vertexShader:sources('').vertex,uniforms:{tint:{value:new T.Color()},style:{value:0}},
    fragmentShader:`precision highp float; varying vec2 vUv; uniform vec3 tint; uniform int style;
      void main(){
        float light=1.12-.62*smoothstep(.04,.78,length(vUv-vec2(.5,.57)));
        float grain=fract(sin(dot(mod(gl_FragCoord.xy,512.),vec2(12.9898,78.233)))*43758.5453);
        vec3 col=style==1?tint*light+.025*light:tint+(grain-.5)*.085;
        gl_FragColor=vec4(col,1.);
      }`});
  private plane=new T.Mesh(new T.PlaneGeometry(2,2),this.backdrop);
  constructor() {this.plane.frustumCulled=false;}
  drawBackdrop(renderer:T.WebGLRenderer,style:Backdrop,color:T.Color) {
    if(style==='solid') return;
    this.backdrop.uniforms.style.value=style==='spotlight'?1:2;
    this.backdrop.uniforms.tint.value.copy(color).convertLinearToSRGB();
    this.plane.material=this.backdrop;renderer.render(this.plane,this.camera);
  }
  texture(renderer:T.WebGLRenderer,source:string,time:number,mouse:T.Vector2) {
    if(!source) return null;
    let pattern=this.patterns.get(source);
    if(!pattern) {
      const src=sources(source),width=384,height=source===owl?216:384;
      const target=new T.WebGLRenderTarget(width,height,{depthBuffer:false,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter});
      const material=new T.RawShaderMaterial({vertexShader:src.vertex,fragmentShader:src.fragment,glslVersion:src.modern?T.GLSL3:null,
        depthTest:false,depthWrite:false,uniforms:{u_time:{value:0},u_resolution:{value:new T.Vector2(width,height)},u_mouse:{value:new T.Vector2()}}});
      pattern={target,material,frame:-1};this.patterns.set(source,pattern);
    }
    if(pattern.frame!==time) {
      pattern.frame=time;
      const {material,target}=pattern;
      material.uniforms.u_time.value=time/1000;
      material.uniforms.u_mouse.value.copy(mouse).multiply(material.uniforms.u_resolution.value);
      this.plane.material=material;renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000,0);renderer.clear();renderer.render(this.plane,this.camera);renderer.setRenderTarget(null);
    }
    return pattern.target.texture;
  }
  releaseUnused(time:number) {
    for(const [key,p] of this.patterns) if(p.frame!==time) {p.target.dispose();p.material.dispose();this.patterns.delete(key);}
  }
  dispose() {this.releaseUnused(-2);this.plane.geometry.dispose();this.backdrop.dispose();}
}

export const labFragment=`
  varying vec2 particleUV,paintingUV;
  varying vec3 facing; varying float shade,artDepth;
  uniform vec3 tints[5]; uniform float mapped[5],localSpace[5];
  // ambient, diffuse, specular, highlight exponent
  uniform vec4 illumination[5];
  // finish (0 matte, 1 metal, 2 glass), opacity, far color, lighting enabled
  uniform vec4 surface[5];
  uniform int materialPass;
  uniform sampler2D map0,map1,map2,map3,map4;
  void main() {
    int band=int(clamp(floor(shade*5.),0.,4.));
    vec4 settings=surface[band];
    bool translucent=settings.y<1.,lit=settings.w>.5;
    if((materialPass==0 && translucent)||(materialPass!=0 && !translucent)||settings.y<=0.) discard;
    vec3 tint=tints[band];
    bool colored=tint.r>=0.;
    vec3 ink=vec3(lit?.13+.81*shade:shade);
    vec3 base=colored?tint:ink;
    if(mapped[band]>.5) {
      vec2 uv=mix(paintingUV,particleUV,localSpace[band]);
      vec4 texel;
      if(band==0) texel=texture2D(map0,uv);
      else if(band==1) texel=texture2D(map1,uv);
      else if(band==2) texel=texture2D(map2,uv);
      else if(band==3) texel=texture2D(map3,uv);
      else texel=texture2D(map4,uv);
      base=mix(base,texel.rgb*(colored?tint:vec3(1.)),texel.a);
    }
    base=mix(ink,base,mix(1.,smoothstep(0.,1.,artDepth),settings.z));
    float alpha=settings.y;
    if(lit) {
      vec3 n=normalize(facing);
      vec4 light=illumination[band];
      float diffuse=max(0.,dot(n,normalize(vec3(-.45,.65,.8))));
      float highlight=pow(max(0.,dot(n,normalize(vec3(-.3,.45,1.)))),light.w);
      float rim=pow(1.-clamp(n.z,0.,1.),3.);
      vec3 reflection=vec3(1.);
      if(settings.x==1.) {
        vec3 reflected=reflect(vec3(0.,0.,-1.),n);
        float strip=1.-smoothstep(.09,.34,abs(reflected.y-.48));
        highlight+=.50*strip+.22*rim;
        reflection=mix(vec3(.24),base,.76);
      } else if(settings.x==2.) {
        highlight+=.65*rim;
        alpha+=min(alpha,1.-alpha)*.85*rim;
      }
      base=base*(light.x+light.y*diffuse)+reflection*(light.z*highlight);
    }
    base=clamp(base,0.,1.);
    if(materialPass==2) {
      // Optical thickness adds in any instance order. Resolve the product of transmittances once.
      float thickness=-log(max(1.-alpha,.0001));
      gl_FragColor=vec4(base*thickness,thickness);
    } else gl_FragColor=vec4(base,alpha);
  }`;
