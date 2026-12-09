import { Graph, shapes } from './graph.ts';
import { randomStream } from './brush.ts';

// A drawn trefoil. Longitudinal lines and stipple share the same depth-to-tone contract.
export function knotStudy() {
  const g=new Graph(), rng=randomStream(2156), solidRng=randomStream(53);
  g.name='Knot study';
  const tau=2*Math.PI;
  function sample(t:number,s:number) {
    const a=tau*t, x=Math.sin(a)+2*Math.sin(2*a), y=Math.cos(a)-2*Math.cos(2*a);
    const dx=Math.cos(a)+4*Math.cos(2*a), dy=-Math.sin(a)+4*Math.sin(2*a);
    const length=Math.hypot(dx,dy);
    const nx=-dy/length, ny=dx/length, z=Math.sin(3*a);
    const width=33+6*Math.cos(3*a+0.5), roll=0.45*Math.sin(2*a+1);
    const normal=Math.sqrt(Math.max(0,1-s*s));
    const light=(s*(nx*-0.48+ny*0.64)+normal*0.62);
    const shade=Math.min(0.94,Math.max(0.045,0.18+0.51*light+0.17*z+roll*0.10));
    const px=84*x+s*width*nx, py=77*y+s*width*ny;
    const angle=-0.36;
    return {x:360+px*Math.cos(angle)-py*Math.sin(angle),y:350+px*Math.sin(angle)+py*Math.cos(angle),d:shade*g.depthSpan};
  }
  for(let i=0;i<17500;i++) {
    const p=sample(rng(),rng()*2-1);
    g.add(p.x,p.y,p.d,0.55+rng()*1.35,shapes[Math.floor(solidRng()*shapes.length)]);
  }
  for(let line=0;line<24;line++) {
    let first=0,prev=0;
    const s=-0.98+line*1.96/23;
    for(let i=0;i<210;i++) {
      const p=sample(i/210,s+0.012*Math.sin(i*0.15+line*0.3));
      const id=g.add(p.x,p.y,p.d,0.5);
      if(prev) g.connect(prev,id,0.45);
      else first=id;
      prev=id;
    }
    g.connect(prev,first,0.45);
  }
  return g;
}
