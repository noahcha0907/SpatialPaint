import * as T from 'three';

import { layerBounds, type PaintingLayers } from './layers.ts';
import { bedWidth, bedDepth, bedSurfaceColor, unitsPerMm } from './plate.ts';

const halfWidth=bedWidth/2+3,halfDepth=bedDepth/2+5,thickness=2.2,gridHeight=.08;

function outlineShape(corners:number[][]) {
  const outline=new T.Shape();
  corners.forEach(([x,y],i)=>i ? outline.lineTo(x,y) : outline.moveTo(x,y));
  outline.closePath();
  return outline;
}

function rimArrow(color:number,outline:number) {
  // Coordinates in screen pixels, with a three-pixel gap from the sheet.
  const shape=outlineShape([[-1.8,3],[1.8,3],[1.8,9],[5,9],[0,15],[-5,9],[-1.8,9]]);
  const material={transparent:true,depthTest:false,depthWrite:false};
  const arrow=new T.Mesh(new T.ShapeGeometry(shape),new T.MeshBasicMaterial({color,...material}));
  const border=new T.LineSegments(new T.EdgesGeometry(arrow.geometry),new T.LineBasicMaterial({color:outline,opacity:.8,...material}));
  arrow.renderOrder=2;border.renderOrder=3;arrow.add(border);
  return arrow;
}

export function buildPlate() {
  const corners=[[-halfWidth,-halfDepth],[halfWidth,-halfDepth],[halfWidth,halfDepth],[-halfWidth,halfDepth]];
  const geometry=new T.ExtrudeGeometry(outlineShape(corners),{depth:thickness,bevelEnabled:false});
  geometry.translate(0,0,-thickness);geometry.rotateX(-Math.PI/2);
  const sheet=new T.Mesh(geometry,[new T.MeshBasicMaterial({color:bedSurfaceColor}),new T.MeshBasicMaterial({color:0x25292c})]);
  const surfaceMaterials:(T.MeshBasicMaterial|T.LineBasicMaterial)[]=[...sheet.material];
  const backArrow=rimArrow(0xffffff,0x151515),frontArrow=rimArrow(0x000000,0xffffff);
  const bed=Object.assign(new T.Group(),{sheet,surfaceMaterials,backArrow,frontArrow});
  bed.add(sheet,backArrow,frontArrow);
  const fine:number[]=[], major:number[]=[], boundary:number[]=[];
  function line(buf:number[],x:number,y:number,x2:number,y2:number) {
    buf.push(x,gridHeight,-y,x2,gridHeight,-y2);
  }
  const left=-bedWidth/2, bottom=-bedDepth/2;
  for(let x=10;x<bedWidth;x+=10) line(x%50===0?major:fine,left+x,bottom,left+x,-bottom);
  for(let y=10;y<bedDepth;y+=10) line(y%50===0?major:fine,left,bottom+y,-left,bottom+y);
  line(boundary,left,bottom,-left,bottom); line(boundary,-left,bottom,-left,-bottom);
  line(boundary,-left,-bottom,left,-bottom); line(boundary,left,-bottom,left,bottom);
  for(const [vertices,color] of [[fine,0x565e64],[major,0x939b9d],[boundary,0xd5d9d4]] as const) {
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    const material=new T.LineBasicMaterial({color});
    const grid=new T.LineSegments(geometry,material);
    grid.renderOrder=1;bed.add(grid);surfaceMaterials.push(material);
  }
  bed.scale.setScalar(unitsPerMm);
  return bed;
}

function floorHeading(rotation:T.Matrix4) {
  const front=new T.Vector3().setFromMatrixColumn(rotation,2);
  if(Math.hypot(front.x,front.z)>=1e-4) return Math.atan2(front.x,front.z);
  const right=new T.Vector3().setFromMatrixColumn(rotation,0);
  return Math.atan2(-right.z,right.x);
}

const widthAxis=new T.Vector3(1,0,0);

export function placePlate(bed:ReturnType<typeof buildPlate>,layers:PaintingLayers,camera:T.OrthographicCamera,viewportHeight:number) {
  const {active,items,root}=layers;
  // The platform is a viewport guide. Its long edge follows screen X even when
  // the painting camera is rolled. Looking down still exposes more of the grid.
  camera.updateWorldMatrix(true,false);
  const back=new T.Vector3().setFromMatrixColumn(camera.matrixWorld,2);
  const elevation=Math.atan2(back.y,Math.hypot(back.x,back.z));
  bed.quaternion.setFromRotationMatrix(camera.matrixWorld);
  bed.rotateOnAxis(widthAxis,elevation);

  // Both markers switch rims on the same heading boundary. Counter-pitch them
  // toward the viewer so they are readable even when the sheet is edge-on.
  const quarter=Math.round((floorHeading(active.frame)-floorHeading(camera.matrixWorld))/(Math.PI/2));
  const yaw=quarter*Math.PI/2,dx=-Math.round(Math.sin(yaw)),dz=-Math.round(Math.cos(yaw));
  const underside=back.y<0;
  const pixelSize=(camera.top-camera.bottom)/(viewportHeight*camera.zoom*unitsPerMm);
  for(const arrow of [bed.backArrow,bed.frontArrow]) {
    const sign=arrow===bed.backArrow?1:-1;
    arrow.position.set(sign*dx*halfWidth,underside?-thickness:0,sign*dz*halfDepth);
    const screenY=sign*dz*(underside?1:-1);
    arrow.rotation.set(-elevation,0,Math.atan2(-sign*dx,screenY),'XYZ');
    arrow.scale.setScalar(pixelSize);
  }
  const opacity=1-.8*T.MathUtils.smoothstep(-back.y,0,.08);
  for(const material of bed.surfaceMaterials) {
    const transparent=opacity<1;
    if(material.transparent!==transparent) {
      material.transparent=transparent;material.depthWrite=!transparent;material.needsUpdate=true;
    }
    material.opacity=opacity;
  }
  bed.position.set(root.width/2,0,-root.depthSpan/2);
  if(items.length===1) return;
  const bounds=layerBounds(items,true);
  if(bounds.isEmpty()) return;
  bounds.getCenter(bed.position);
  const normal=new T.Vector3(0,1,0).applyQuaternion(bed.quaternion);
  const size=bounds.getSize(new T.Vector3());
  const halfHeight=(Math.abs(normal.x)*size.x+Math.abs(normal.y)*size.y+Math.abs(normal.z)*size.z)/2;
  bed.position.addScaledVector(normal,-(halfHeight+gridHeight*unitsPerMm+2));
}
