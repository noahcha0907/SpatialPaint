// Water surface shader adapted from Nimbus UI · Waterline by Guglielmo Giannattasio.
const VERT = `attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}`
const FRAG = `precision highp float;
uniform vec2 uRes;uniform float uDpr;uniform float uTime;uniform float uRailRadius;
uniform vec4 uBlob[2];uniform vec4 uRip[6];uniform vec3 uMouse;
float sdRB(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
float sdCap(vec2 p,vec4 B){p-=B.xy;p.x=max(abs(p.x)-B.z,0.);return length(p)-B.w;}
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
float dropD(vec2 p){return smin(sdCap(p,uBlob[0]),sdCap(p,uBlob[1]),13.);}
float pillD(vec2 p){vec2 h=uRes*.5;return sdRB(p-h,h,uRailRadius);}
float lens(float d,float w){float t=clamp(-d/w,0.,1.);return sqrt(1.-(1.-t)*(1.-t));}
float waves(vec2 p){float w=0.;
 for(int i=0;i<6;i++){vec4 R=uRip[i];if(R.w>0.){float x=length(p-R.xy)-R.z*240.;w+=R.w*exp(-R.z*1.7)*sin(x*.3)*exp(-x*x/700.);}}
 vec2 m=p-uMouse.xy;return w+uMouse.z*3.6*exp(-dot(m,m)/1000.);}
float H(vec2 p){float dp=pillD(p);return lens(dp,uRailRadius*.72)*2.4+lens(dropD(p),11.)*7.5+waves(p)*smoothstep(0.,7.,-dp);}
float caus(vec2 p,float t){vec2 q=p;float c=0.;for(int i=0;i<3;i++){q+=vec2(sin(q.y*1.1+t),cos(q.x*1.3-t*.7))*.6;c+=1./(1.+16.*abs(sin(q.x)*sin(q.y)));}return c/3.;}
void main(){
 vec2 p=vec2(gl_FragCoord.x,uRes.y*uDpr-gl_FragCoord.y)/uDpr;
 float dp=pillD(p);float dd=dropD(p);
 float h0=H(p);vec3 n=normalize(vec3(h0-H(p+vec2(1.,0.)),h0-H(p+vec2(0.,1.)),1.));
 vec3 V=vec3(0.,0.,1.);
 float spec=pow(max(dot(reflect(-normalize(vec3(-.45,-.8,.85)),n),V),0.),70.);
 float spec2=pow(max(dot(reflect(-normalize(vec3(.6,.75,.7)),n),V),0.),22.)*.3;
 float fres=clamp((1.-n.z)*4.,0.,1.);
 float pm=(1.-smoothstep(-1.,1.,dp));float dm=(1.-smoothstep(-1.,1.,dd))*(1.-smoothstep(-2.,1.,dp));
 float shadow=(1.-smoothstep(-9.,9.,dropD(p-vec2(0.,5.))))*(1.-dm)*pm*.18;
 float railLight=clamp(pm*(fres*.22+spec*.55+spec2),0.,1.);
 float th=lens(dd,11.);
 float cs=caus((p+n.xy*th*18.)*.085,uTime*.9);
 float rim=dm*(1.-smoothstep(0.,8.,-dd));
 float cres=dm*smoothstep(.12,.55,dot(n.xy,normalize(vec2(.55,.85))))*smoothstep(0.,3.,-dd);
 float body=.5+.5*clamp(-n.y*3.,-1.,1.);
 // Composite white reflections over a neutral contact shadow in premultiplied alpha.
 float dropLight=dm*(.09+.08*body+.25*spec+.15*spec2+.27*cres)+rim*.12;
 dropLight+=smoothstep(.6,1.,cs)*.12*th*dm;
 float light=mix(railLight,1.,clamp(dropLight,0.,1.));
 gl_FragColor=vec4(vec3(light),light+shadow*(1.-light));
}`

type SurfaceFrame = {
  width:number; height:number; railRadius:number; dpr:number; vertical:boolean; time:number;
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
  const resolution=uniform('uRes'), dpr=uniform('uDpr'), time=uniform('uTime'), railRadius=uniform('uRailRadius');
  const blob=uniform('uBlob[0]'), ripple=uniform('uRip[0]'), pointer=uniform('uMouse');
  return (output:CanvasRenderingContext2D, frame:SurfaceFrame) => {
    if (gl.isContextLost()) return false;
    const canvas=output.canvas, w=canvas.width, h=canvas.height;
    if (surface.width < w) surface.width=w;
    if (surface.height < h) surface.height=h;
    gl.viewport(0, 0, w, h);
    gl.uniform2f(resolution,frame.width,frame.height);
    gl.uniform1f(dpr,frame.dpr);
    gl.uniform1f(time,frame.time);
    gl.uniform1f(railRadius,frame.railRadius);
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
  const frame:SurfaceFrame={width:0,height:0,railRadius:0,dpr:1,vertical:true,time:0,
    blobs:new Float32Array(8),ripples:new Float32Array(24),pointer:new Float32Array(3)};
  const head={position:0,velocity:0}, tail={position:0,velocity:0};
  let target=0, cross=0, radius=0, lastTime=0, request=0, rippleStart=-Infinity;
  let lagUntil=0;
  let halfStraight=0;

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
      frame.blobs[index+2]=halfStraight*scale;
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
    const style=getComputedStyle(rail);
    const vertical=style.flexDirection==='column';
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
    halfStraight=Math.max(0,(bounds.width-bounds.height)/2);
    frame.railRadius=parseFloat(style.borderTopLeftRadius);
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
