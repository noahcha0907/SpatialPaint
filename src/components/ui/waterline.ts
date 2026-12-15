// Water surface shader adapted from Nimbus UI · Waterline by Guglielmo Giannattasio.
const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`
const FRAG = `precision highp float;
uniform vec2 uRes;uniform float uDpr;uniform float uTime;uniform vec4 uPill;
uniform vec4 uBlob[6];uniform float uSy[6];uniform vec4 uRip[6];uniform vec3 uMouse;const float uDark=1.;uniform float uAmb;uniform float uVertical;
float sdRB(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
float sdCap(vec2 p,vec4 B,float sy){p-=B.xy;if(uVertical>.5)p=p.yx;p.y/=sy;p.x=max(abs(p.x)-B.z,0.);return(length(p)-B.w)*min(1.,sy);}
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
float dropD(vec2 p){float d=1e4;for(int i=0;i<6;i++){if(uBlob[i].w>.5){d=smin(d,sdCap(p,uBlob[i],uSy[i]),13.);}}return d;}
float pillD(vec2 p){vec2 h=uPill.zw*.5;return sdRB(p-uPill.xy-h,h,min(h.x,h.y));}
float lens(float d,float w){float t=clamp(-d/w,0.,1.);return sqrt(1.-(1.-t)*(1.-t));}
float waves(vec2 p){float w=0.;
 for(int i=0;i<6;i++){vec4 R=uRip[i];if(R.w>0.){float x=length(p-R.xy)-R.z*240.;w+=R.w*exp(-R.z*1.7)*sin(x*.3)*exp(-x*x/700.);}}
 vec2 m=p-uMouse.xy;w+=uMouse.z*3.6*exp(-dot(m,m)/1000.);
 w+=uAmb*(sin(p.x*.05+uTime*1.2)*.45+sin(p.x*.13-uTime*.85+p.y*.2)*.25);return w;}
float H(vec2 p){float dp=pillD(p);return lens(dp,min(uPill.z,uPill.w)*.36)*2.4+lens(dropD(p),11.)*7.5+waves(p)*smoothstep(0.,7.,-dp);}
float caus(vec2 p,float t){vec2 q=p;float c=0.;for(int i=0;i<3;i++){q+=vec2(sin(q.y*1.1+t),cos(q.x*1.3-t*.7))*.6;c+=1./(1.+16.*abs(sin(q.x)*sin(q.y)));}return c/3.;}
void main(){
 vec2 p=vec2(gl_FragCoord.x,uRes.y*uDpr-gl_FragCoord.y)/uDpr;
 float dp=pillD(p);float dd=dropD(p);
 float h0=H(p);vec3 n=normalize(vec3(h0-H(p+vec2(1.,0.)),h0-H(p+vec2(0.,1.)),1.));
 vec3 V=vec3(0.,0.,1.);
 float spec=pow(max(dot(reflect(-normalize(vec3(-.45,-.8,.85)),n),V),0.),70.);
 float spec2=pow(max(dot(reflect(-normalize(vec3(.6,.75,.7)),n),V),0.),22.)*.3;
 float fres=clamp((1.-n.z)*4.,0.,1.);
 vec3 irid=.5+.5*cos(6.2831*(vec3(0.,.33,.67)+fres*.85+p.x*.0028+uTime*.035));
 float pm=(1.-smoothstep(-1.,1.,dp));float dm=(1.-smoothstep(-1.,1.,dd))*(1.-smoothstep(-2.,1.,dp));
 float sh=(1.-smoothstep(-9.,9.,dropD(p-vec2(0.,5.))))*(1.-dm)*pm*(.11+.07*uDark);
 vec3 c=vec3(0.,.14,.36)*sh;float a=sh;
 float pa=clamp(pm*(fres*.5+spec*.9+spec2),0.,1.);
 c=mix(vec3(1.),irid,.5*fres)*pa+c*(1.-pa);a=pa+a*(1.-pa);
 float th=lens(dd,11.);
 float cs=caus((p+n.xy*th*18.)*.085,uTime*.9);
 vec3 tint=mix(vec3(.80,.95,1.),vec3(.55,.82,1.),uDark);
 float rim=dm*(1.-smoothstep(0.,8.,-dd));
 float cres=dm*smoothstep(.12,.55,dot(n.xy,normalize(vec2(.55,.85))))*smoothstep(0.,3.,-dd);
 float body=.5+.5*clamp(-n.y*3.,-1.,1.);
 float da=dm*(.26+.14*body)*(1.-.35*uDark);vec3 dc=mix(tint,vec3(1.),body*.6);
 float la=rim*.22;vec3 lc=mix(vec3(0.,.42,.78),vec3(.1,.55,.95),uDark);dc=lc*la+dc*da*(1.-la);da=la+da*(1.-la);
 la=clamp(cres*.7+smoothstep(.6,1.,cs)*.28*th*dm,0.,1.);dc=vec3(1.)*la+dc*(1.-la);da=la+da*(1.-la);
 la=clamp(dm*(spec*1.2+spec2*.5),0.,1.);dc=vec3(1.)*la+dc*(1.-la);da=la+da*(1.-la);
 la=dm*smoothstep(-2.,0.,dd)*.4;dc=mix(vec3(1.),irid,.35)*la+dc*(1.-la);da=la+da*(1.-la);
 c=dc+c*(1.-da);a=da+a*(1.-da);
 gl_FragColor=vec4(c,a);
}`

type SurfaceFrame = {
  width:number; height:number; dpr:number; vertical:boolean; time:number;
  blobs:Float32Array; ripples:Float32Array; pointer:Float32Array;
};

// All rails share one small offscreen surface. The painting renderer owns its own context.
function createWaterSurface() {
  const surface = document.createElement('canvas');
  const gl = surface.getContext('webgl', {antialias:false, depth:false, stencil:false});
  if (!gl) return null;
  const program = gl.createProgram()!;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  }
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
  const vertex = gl.getAttribLocation(program, 'a');
  gl.enableVertexAttribArray(vertex);
  gl.vertexAttribPointer(vertex, 2, gl.FLOAT, false, 0, 0);
  const uniform = (name:string) => gl.getUniformLocation(program, name);
  const resolution=uniform('uRes'), dpr=uniform('uDpr'), time=uniform('uTime'), pill=uniform('uPill');
  const blob=uniform('uBlob[0]'), ripple=uniform('uRip[0]'), pointer=uniform('uMouse'), vertical=uniform('uVertical');
  gl.uniform1fv(uniform('uSy[0]'), new Float32Array(6).fill(1));
  gl.uniform1f(uniform('uAmb'), 0);
  return (output:CanvasRenderingContext2D, frame:SurfaceFrame) => {
    if (gl.isContextLost()) return false;
    const canvas=output.canvas, w=canvas.width, h=canvas.height;
    if (surface.width < w) surface.width=w;
    if (surface.height < h) surface.height=h;
    gl.viewport(0, 0, w, h);
    gl.uniform2f(resolution,frame.width,frame.height);
    gl.uniform1f(dpr,frame.dpr);
    gl.uniform1f(time,frame.time);
    gl.uniform1f(vertical,Number(frame.vertical));
    gl.uniform4f(pill,0,0,frame.width,frame.height);
    gl.uniform4fv(blob,frame.blobs);
    gl.uniform4fv(ripple,frame.ripples);
    gl.uniform3fv(pointer,frame.pointer);
    gl.drawArrays(gl.TRIANGLES,0,3);
    output.globalCompositeOperation='copy';
    output.drawImage(surface,0,surface.height-h,w,h,0,0,w,h);
    return true;
  };
}

let drawWater:ReturnType<typeof createWaterSurface> | undefined;

export function mountWaterline(canvas:HTMLCanvasElement) {
  const rail=canvas.parentElement!;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const output=canvas.getContext('2d');
  const frame:SurfaceFrame={width:0,height:0,dpr:1,vertical:true,time:0,
    blobs:new Float32Array(24),ripples:new Float32Array(24),pointer:new Float32Array(3)};
  const head={position:0,velocity:0}, tail={position:0,velocity:0};
  let target=0, cross=0, radius=0, lastTime=0, request=0, rippleStart=-Infinity;
  let lagUntil=0;

  function wake() {
    if (!request && frame.width && !motion.matches && output && drawWater) {
      lastTime=performance.now();
      request=requestAnimationFrame(draw);
    }
  }

  function draw(now:number) {
    request=0;
    if (!output || !drawWater || !frame.width || motion.matches) return;
    const dt=Math.min(1/30,Math.max(0,(now-lastTime)/1000));
    lastTime=now;
    function advance(body:typeof head, spring:number, damping:number) {
      body.velocity+=(spring*(target-body.position)-damping*body.velocity)*dt;
      body.position+=body.velocity*dt;
      if (Math.abs(body.position-target)<.06 && Math.abs(body.velocity)<.4) {
        body.position=target;
        body.velocity=0;
      }
    }
    advance(head,210,25);
    if (now>=lagUntil) advance(tail,72,13);
    const stretch=Math.min(1,Math.abs(head.position-tail.position)/(radius*3));
    function setDrop(index:number, axis:number, scale:number) {
      frame.blobs[index]=frame.vertical?cross:axis;
      frame.blobs[index+1]=frame.vertical?axis:cross;
      frame.blobs[index+3]=radius*scale;
    }
    setDrop(0,head.position,1-.12*stretch);
    setDrop(4,tail.position,1-.5*stretch);
    const age=(now-rippleStart)/1000;
    frame.ripples[2]=age<1?age:0;
    frame.ripples[3]=age<1?1-age:0;
    frame.time=now/1000;
    if (!drawWater(output,frame)) {delete canvas.dataset.ready;return;}
    canvas.dataset.ready='';
    if (head.position!==target || tail.position!==target || age<1) request=requestAnimationFrame(draw);
  }

  function measure() {
    const box=rail.getBoundingClientRect();
    const button=rail.querySelector(':scope > button[aria-pressed="true"]');
    if (motion.matches || !box.width || !button) {
      frame.width=0;
      cancelAnimationFrame(request);
      request=0;
      delete canvas.dataset.ready;
      return;
    }
    if (drawWater===undefined) drawWater=createWaterSurface();
    const bounds=button.getBoundingClientRect();
    const vertical=getComputedStyle(rail).flexDirection==='column';
    const cx=bounds.left-box.left+bounds.width/2, cy=bounds.top-box.top+bounds.height/2;
    const next=vertical?cy:cx;
    if (!frame.width || vertical!==frame.vertical) {
      head.position=tail.position=next;
      head.velocity=tail.velocity=0;
    } else if (next!==target) lagUntil=performance.now()+65;
    target=next;
    cross=vertical?cx:cy;
    // Two merged drops expand the meniscus by the shader's smooth-union radius / 4.
    radius=Math.max(3,Math.min(bounds.width,bounds.height)/2-3.25);
    frame.vertical=vertical;
    frame.width=box.width;
    frame.height=box.height;
    frame.dpr=Math.min(window.devicePixelRatio||1,2);
    const w=Math.round(box.width*frame.dpr), h=Math.round(box.height*frame.dpr);
    if (canvas.width!==w) canvas.width=w;
    if (canvas.height!==h) canvas.height=h;
    wake();
  }

  function reflect(event:PointerEvent) {
    if (motion.matches || (event.target as Element).closest('.popup')) return;
    const box=rail.getBoundingClientRect();
    frame.pointer[0]=event.clientX-box.left;
    frame.pointer[1]=event.clientY-box.top;
    frame.pointer[2]=1;
    if (event.type==='pointerdown') {
      frame.ripples[0]=frame.pointer[0];
      frame.ripples[1]=frame.pointer[1];
      rippleStart=performance.now();
    }
    wake();
  }
  function leave() {frame.pointer[2]=0;wake();}
  const observer=new ResizeObserver(measure);
  observer.observe(rail);
  motion.addEventListener('change',measure);
  rail.addEventListener('pointermove',reflect);
  rail.addEventListener('pointerdown',reflect);
  rail.addEventListener('pointerleave',leave);
  return {measure, dispose() {
    cancelAnimationFrame(request);
    observer.disconnect();
    motion.removeEventListener('change',measure);
    rail.removeEventListener('pointermove',reflect);
    rail.removeEventListener('pointerdown',reflect);
    rail.removeEventListener('pointerleave',leave);
  }};
}
