import type { Brush } from './brush.ts';
import type { Point } from './lasso.ts';
import type { StudioRenderer } from './renderer.ts';

export class LassoGesture {
  private points:Point[]=[];
  private hover?:Point;
  selection?:Point[];
  mode?:Brush['lassoMode'];
  private path:SVGPathElement;
  private start:SVGCircleElement;
  constructor(overlay:SVGSVGElement) {
    this.path=overlay.querySelector('path')!;
    this.start=overlay.querySelector('circle')!;
  }
  corner(point:Point,scale:number) {
    const first=this.points[0],last=this.points.at(-1);
    if(this.points.length>=3 && Math.hypot(point.x-first.x,point.y-first.y)*scale<=7) return true;
    if(!last || Math.hypot(point.x-last.x,point.y-last.y)*scale>=2) this.points.push(point);
    this.mode='polygon';this.hover=point;
    return false;
  }
  beginFreehand(point:Point) { this.points=[point];this.hover=undefined;this.mode='freehand'; }
  move(point:Point,scale:number) {
    if(this.mode==='polygon') this.hover=point;
    if(this.mode==='freehand') {
      const last=this.points[this.points.length-1];
      if(Math.hypot(point.x-last.x,point.y-last.y)*scale>=2) this.points.push(point);
    }
  }
  removeCorner() {
    this.points.pop();
    if(!this.points.length) this.clear();
  }
  complete() {
    const points=this.points,mode=this.mode;
    this.clear();
    if(mode) return points;
  }
  clear() {
    this.points=[];this.selection=undefined;this.mode=undefined;this.hover=undefined;
    this.path.removeAttribute('d');this.start.setAttribute('r','0');
  }
  draw(view:StudioRenderer,el:HTMLElement) {
    if(!this.mode && !this.selection) return;
    const bounds=el.getBoundingClientRect(), scale=view.scale(bounds),origin=view.point(bounds.left,bounds.top);
    const transform=(p:Point)=>[(p.x-origin.x)*scale,(origin.y-p.y)*scale];
    const points=this.selection ?? (this.hover ? [...this.points,this.hover] : this.points);
    this.path.setAttribute('d','M'+points.map(p=>transform(p).join(' ')).join(' L')+' Z');
    const [x,y]=transform(points[0]);
    this.start.setAttribute('cx',String(x));this.start.setAttribute('cy',String(y));
    this.start.setAttribute('r',this.mode==='polygon'?'4':'0');
  }
}
