import * as T from 'three';
import type { MarkShape } from './graph.ts';

// A closed five-point star with a raised center, a rim and a faceted back.
function star() {
  const ring=Array.from({length:10},(_,i)=>{
    const angle=Math.PI/2+i*Math.PI/5,r=i%2 ? 0.48 : 1;
    return [r*Math.cos(angle),r*Math.sin(angle)];
  });
  const vertices:number[]=[];
  for(let i=0;i<10;i++) {
    const a=ring[i],b=ring[(i+1)%10];
    vertices.push(0,0,0.5,...a,0.18,...b,0.18, 0,0,-0.5,...b,-0.18,...a,-0.18);
    vertices.push(...a,-0.18,...b,-0.18,...b,0.18, ...a,-0.18,...b,0.18,...a,0.18);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geometry.computeVertexNormals();
  return geometry;
}

function primitive(kind:MarkShape|'link',draft:boolean):T.BufferGeometry {
  switch(kind) {
    case 'sphere': return new T.SphereGeometry(1,draft?6:12,draft?4:8);
    case 'cube': return new T.BoxGeometry(Math.SQRT2,Math.SQRT2,Math.SQRT2);
    case 'prism': return new T.CylinderGeometry(1,1,1.2,3).rotateX(Math.PI/2);
    case 'star': return star();
    case 'link': return new T.CylinderGeometry(1,1,1,draft?5:10);
  }
}

export function solidGeometry(kind:MarkShape|'link',draft=false) {
  const geometry=primitive(kind,draft);
  // Trigonometric seams and sphere poles have repeated vertices at the same
  // physical point. Give them identical coordinates for triangle-soup import.
  const positions=geometry.getAttribute('position').array;
  for(let i=0;i<positions.length;i++) if(Math.abs(positions[i])<1e-12) positions[i]=0;
  return geometry;
}

export function solidMesh(kind:MarkShape|'link',data:T.InstancedInterleavedBuffer,uniforms:Record<string,T.IUniform>,draft=false,surfaceFragment?:string) {
  const base=solidGeometry(kind,draft),g=new T.InstancedBufferGeometry();
  g.setAttribute('position',base.getAttribute('position'));
  g.setAttribute('normal',base.getAttribute('normal'));
  g.setIndex(base.index);
  const attr=(name:string,size:number,offset:number)=>g.setAttribute(name,new T.InterleavedBufferAttribute(data,size,offset));
  const link=kind==='link';
  attr('start',3,0); attr('radius',1,link?6:3); attr('ink',1,link?7:4);
  if(link) {attr('finish',3,3);attr('endInk',1,8);attr('spatialDepth',2,9);} else attr('angle',1,5);
  const transform=link ? `
    vec3 delta=vec3(finish.xy,-spatialDepth.y)-center;
    float length3=length(delta);
    vec3 axis=length3>0.00001 ? delta/length3 : vec3(0.,1.,0.);
    vec3 side=normalize(cross(axis,abs(axis.z)<0.9 ? vec3(0.,0.,1.) : vec3(1.,0.,0.)));
    vec3 other=cross(side,axis);
    mat3 basis=mat3(side,axis,other);
    vec3 p=center+axis*(position.y+0.5)*length3+(side*position.x+other*position.z)*radius;
    facing=normalMatrix*basis*normal;
    shade=mix(ink,endInk,position.y+0.5);` : `
    float c=cos(angle),s=sin(angle);
    mat3 spin=mat3(c,s,0.,-s,c,0.,0.,0.,1.);
    vec3 p=center+spin*position*radius;
    facing=normalMatrix*spin*normal;
    shade=ink;`;
  const material=new T.ShaderMaterial({uniforms,vertexShader:`
    attribute vec3 start;
    attribute float radius,ink;
    ${link?'attribute vec3 finish; attribute float endInk; attribute vec2 spatialDepth;':'attribute float angle;'}
    varying vec3 facing; varying float shade;
    ${surfaceFragment?'varying vec2 particleUV,paintingUV; varying float artDepth; uniform vec2 depthRange; uniform vec3 artCenter; uniform float artScale;':''}
    void main(){
      vec3 center=vec3(start.xy,-${link?'spatialDepth.x':'start.z'});
      ${transform}
      ${surfaceFragment?`
        vec3 spine=${link?'center+delta*(position.y+.5)':'center'};
        float depth=-(modelMatrix*vec4(spine,1.)).z;
        artDepth=depthRange.y>0.?clamp((depth-depthRange.x)*depthRange.y,0.,1.):1.;
        vec3 rest=(modelMatrix*vec4(p,1.)).xyz-artCenter;
        paintingUV=.5+vec2(rest.x+.15*rest.z,rest.y+.1*rest.z)*artScale;
        particleUV=.5+vec2(position.x+.15*position.z,position.y+.1*position.z)*${link?'.85':'.43'};
      `:''}
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
    }`,fragmentShader:surfaceFragment??`
    uniform int mode;
    varying vec3 facing; varying float shade;
    void main(){
      vec3 n=normalize(facing);
      float diffuse=max(0.,dot(n,normalize(vec3(-0.45,0.65,0.8))));
      float highlight=pow(max(0.,dot(n,normalize(vec3(-0.3,0.45,1.0)))),14.);
      float color=(0.13+0.81*shade)*(0.57+0.43*diffuse)+0.08*highlight;
      gl_FragColor=vec4(vec3(mode==2 ? 0. : color),1.);
    }`});
  const mesh=new T.Mesh(g,material); mesh.frustumCulled=false;
  return mesh;
}
