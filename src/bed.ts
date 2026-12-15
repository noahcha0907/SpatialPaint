import * as T from 'three';

import { bedWidth, bedDepth, bedSurfaceColor, unitsPerMm } from './plate.ts';

export function buildPlate() {
  const bed=new T.Group();
  const outline=new T.Shape();
  const corners=[[-123,-111],[123,-111],[128,-106],[128,103],[125,110],[105,110],
    [105,114],[97,114],[94,110],[-82,110],[-86,114],[-95,114],[-98,110],
    [-105,110],[-105,118],[-123,118],[-123,110],[-128,105],[-128,-106]];
  corners.forEach(([x,y],i)=>i ? outline.lineTo(x,y) : outline.moveTo(x,y));
  outline.closePath();
  const sheet=new T.ExtrudeGeometry(outline,{depth:2.2,bevelEnabled:false});
  sheet.translate(0,0,-2.2); sheet.rotateX(-Math.PI/2);
  bed.add(new T.Mesh(sheet,[new T.MeshBasicMaterial({color:bedSurfaceColor}),new T.MeshBasicMaterial({color:0x25292c})]));
  const fine:number[]=[], major:number[]=[], boundary:number[]=[];
  function line(buf:number[],x:number,y:number,x2:number,y2:number) {
    buf.push(x,0.08,-y,x2,0.08,-y2);
  }
  const left=-bedWidth/2, bottom=-bedDepth/2;
  for(let x=10;x<bedWidth;x+=10) line(x%50===0?major:fine,left+x,bottom,left+x,-bottom);
  for(let y=10;y<bedDepth;y+=10) line(y%50===0?major:fine,left,bottom+y,-left,bottom+y);
  line(boundary,left,bottom,-left,bottom); line(boundary,-left,bottom,-left,-bottom);
  line(boundary,-left,-bottom,left,-bottom); line(boundary,left,-bottom,left,bottom);
  for(const [vertices,color] of [[fine,0x565e64],[major,0x939b9d],[boundary,0xd5d9d4]] as const) {
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    bed.add(new T.LineSegments(geometry,new T.LineBasicMaterial({color})));
  }
  bed.scale.setScalar(unitsPerMm);
  return bed;
}
