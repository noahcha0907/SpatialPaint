export type PhotoPlacement={x:number;y:number;scale:number;opacity:number};
export type ReferencePhoto=PhotoPlacement & {source:Blob};
export type LoadedPhoto=ReferencePhoto & {image:HTMLImageElement};
export const minPhotoScale=0.1,maxPhotoScale=3;

export function fittedPhotoSize(image:{naturalWidth:number;naturalHeight:number},canvas:{width:number;height:number}) {
  const fit=Math.min(canvas.width/image.naturalWidth,canvas.height/image.naturalHeight);
  return {width:image.naturalWidth*fit,height:image.naturalHeight*fit};
}

export function resizeFromCorner(start:PhotoPlacement,size:{width:number;height:number},corner:{x:number;y:number},dx:number,dy:number) {
  // Project the drag onto the photo diagonal in document units (+Y is up).
  const w=size.width*corner.x,h=size.height*corner.y;
  const scale=Math.max(minPhotoScale,Math.min(maxPhotoScale,start.scale+(dx*w+dy*h)/(w*w+h*h)));
  return {scale,x:start.x+(scale-start.scale)*w/2,y:start.y+(scale-start.scale)*h/2};
}

export async function photoSource(blob:Blob):Promise<Blob> {
  const header=new Uint8Array(await blob.slice(0,24).arrayBuffer());
  const png=[137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82];
  let type:string;
  if(header.length>=24 && png.every((b,i)=>header[i]===b)) {
    const view=new DataView(header.buffer);
    if(!view.getUint32(16) || !view.getUint32(20)) throw Error('The PNG has invalid dimensions.');
    type='image/png';
  } else if(header[0]===0xff && header[1]===0xd8 && header[2]===0xff) {
    type='image/jpeg';
  } else throw Error('Choose a PNG or JPEG image for the reference.');
  return blob.type===type ? blob : blob.slice(0,blob.size,type);
}

export async function loadPhoto(photo:ReferencePhoto):Promise<LoadedPhoto> {
  const source=await photoSource(photo.source);
  const url=URL.createObjectURL(source),image=new Image();
  try {
    image.src=url;await image.decode();
    return {...photo,source,image};
  } catch {throw Error('Could not read the reference image.');}
  finally {URL.revokeObjectURL(url);}
}
