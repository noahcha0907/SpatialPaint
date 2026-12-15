// Positive painting depth runs from the front toward the back of the bed.
export const unitsPerMm=4;
export const bedWidth=250, bedDepth=210;
export const bedSurfaceColor='#383d42';

export function plateDepthLimits(depthSpan:number) {
  const center=depthSpan/2,half=bedDepth*unitsPerMm/2;
  return {front:center-half,back:center+half};
}
