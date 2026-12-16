// Barn owl pigment pass, adapted from CTC_VideoGame/app/test/owl/owl-surface.glsl.
// The source bird uses anatomy maps for relief. Here the painting supplies the surface.
void main() {
  vec2 uv=gl_FragCoord.xy/u_resolution;
  float clock=u_time*.045;
  vec2 p=uv*vec2(2.,1.3);
  vec2 flow=vec2(fbm(p+vec2(clock,-clock*.33)),fbm(p+vec2(-clock*.4,clock*.6)+9.2));
  float liquid=fbm(p*1.4+flow*2.3+vec2(-clock*.65,clock*.2));
  vec2 curved=uv+(flow-.5)*.34;
  curved.y=mix(curved.y,.5+(liquid-.5)*.34,.84)+sin(clock*.7)*.05;
  vec3 pigment=strandColor(curved,clock);
  vec3 detail=originalColor(vec2(curved.x,.50+(flow.y-.5)*.17),clock);
  float pool=smoothstep(.24,.61,liquid);
  vec3 absorption=(1.-pigment)*(.65+.35*pool)*4.455+(1.-detail)*pool*.9801;
  gl_FragColor=vec4(1.-clamp(absorption,0.,.7),1.);
}
