// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// GLSL ES 3.00 sources for the two-pass renderer (see gl-map.ts).

/** Group id reserved for regions that are drawn with the palette's `hidden` colour and get no borders. */
export const HIDDEN=65535;

/** Id pass: every region writes its group id (looked up per region in an integer texture) into an R32UI target. */
export const ID_VS=`#version 300 es
in vec2 pos;in uint region;
uniform vec2 scale;uniform vec2 offset;uniform highp usampler2D regionIds;
// Globe view: globe = (centre longitude, centre latitude, radius in clip units x and y), globeCentre in clip units.
uniform int globeOn;uniform vec4 globe;uniform vec2 globeCentre;uniform float worldW,worldTopW;
flat out uint vId;
void main(){
 vId=texelFetch(regionIds,ivec2(int(region)%1024,int(region)/1024),0).r;
 if(globeOn==1){
  // Mercator back to latitude and longitude, then an orthographic view of the sphere turned so the centre faces us.
  // Both map edges represent the same meridian. Join only their duplicate endpoint so real near-seam coast vertices keep
  // their longitude and do not collapse into zero-area triangles.
  float x=pos.x==worldW?0.:pos.x;
  float lon=x/worldW*6.2831853-3.1415927,t=1.-2.*(pos.y+worldTopW)/worldW,lat=2.*atan(exp(3.1415927*t))-1.5707963;
  float dl=lon-globe.x,cl=cos(lat),c0=cos(globe.y),s0=sin(globe.y);
  vec3 s=vec3(cl*sin(dl),c0*sin(lat)-s0*cl*cos(dl),s0*sin(lat)+c0*cl*cos(dl));
  // The far side stays beyond the far clip plane. Leave depth margin at the centre because GPU trigonometry can put
  // s.z slightly above one and otherwise clip land facing the camera.
  gl_Position=vec4(globeCentre+s.xy*globe.zw,1.-s.z,1.);
  return;
 }
 gl_Position=vec4(pos*scale+offset,0.,1.);
}`;
export const ID_FS=`#version 300 es
precision highp float;flat in uint vId;out uint outId;
void main(){outId=vId;}`;

/** Full-screen triangle. */
export const SCREEN_VS=`#version 300 es
const vec2 p[3]=vec2[3](vec2(-1.,-1.),vec2(3.,-1.),vec2(-1.,3.));
void main(){gl_Position=vec4(p[gl_VertexID],0.,1.);}`;

/**
 * Colour pass: reads the id target, colours each pixel from the per-group colour table, and draws a border where a
 * nearby pixel (within two pixels, corners skipped) belongs to another group. Borders therefore keep the same pixel
 * width at every zoom and only appear between different groups. Coastlines are drawn as a soft darkening of the land.
 */
export const SCREEN_FS=`#version 300 es
precision highp float;precision highp usampler2D;
uniform usampler2D ids;uniform sampler2D colours;
uniform vec4 seaColour,landColour,hiddenColour,borderColour,coastColour,selectColour,hoverColour,graticuleColour;
uniform uint selected,hovered;uniform int radius,graticuleOn;uniform float graticuleStep;
// Screen pixel -> world unit: world = (pixel - offset) / scale, with y measured from the top.
uniform vec2 pxScale,pxOffset,worldSize;uniform float canvasHeight,worldTop;
// Globe view: globeView = (centre longitude, centre latitude, centre x, centre y in device pixels), globeR its radius.
uniform int globeOn;uniform vec4 globeView;uniform float globeR;
out vec4 outColour;
const float PI=3.14159265;
uint idAt(ivec2 p){ivec2 s=textureSize(ids,0);return texelFetch(ids,clamp(p,ivec2(0),s-ivec2(1)),0).r;}
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec4 groupColour(uint id){
 if(id==${HIDDEN}u)return hiddenColour;
 vec4 s=texelFetch(colours,ivec2(int(id)%1024,int(id)/1024),0);return s.a>0.?s:landColour;
}
// A soft falloff over about two screen pixels: the id raster steps in whole pixels and a hard cut reads as a staircase.
float borderCoverage(int distanceSq){return 1.-smoothstep(0.,1.25,(sqrt(float(distanceSq))-.5)/float(radius));}
// Space around the globe: a sparse star field and a thin blue limb.
vec3 space(float r){
 vec2 f=floor(gl_FragCoord.xy/2.);
 vec3 c=vec3(.004,.006,.014)+vec3(.86,.9,1.)*step(.9972,hash(f*.37+.11))*(.35+.65*hash(f+3.3));
 return c+vec3(.22,.48,1.)*exp(-(r-1.)*globeR/(globeR*.03+2.))*.6;
}
// The globe's edge turns away from the viewer and darkens towards a hazy blue.
vec3 limbLight(vec3 c,float z){return mix(c*mix(.6,1.,sqrt(z)),vec3(.3,.52,.92),pow(1.-z,2.5)*.55);}
float latitudeOf(float y){return degrees(2.*atan(exp(PI*(1.-2.*(y+worldTop)/worldSize.x)))-PI*.5);}
// Lines of longitude and latitude every graticuleStep degrees, about one device pixel wide.
float graticule(vec2 w){
 if(graticuleOn==0)return 0.;
 vec2 g=vec2(w.x/worldSize.x*360.-180.,latitudeOf(w.y))/graticuleStep;
 vec2 d=abs(fract(g-.5)-.5)/max(fwidth(g),vec2(1e-6));
 return 1.-smoothstep(.5,1.5,min(d.x,d.y));
}
void main(){
 ivec2 p=ivec2(gl_FragCoord.xy);uint id=idAt(p);
 vec2 w;float limb=1.;
 if(globeOn==1){
  vec2 q=(gl_FragCoord.xy-globeView.zw)/globeR;float rr=dot(q,q);
  if(rr>=1.){outColour=vec4(space(sqrt(rr)),1.);return;}
  // The inverse of the id pass's projection: this pixel's latitude and longitude, then its Mercator world point.
  float z=sqrt(1.-rr),c0=cos(globeView.y),s0=sin(globeView.y);
  float lat=clamp(asin(clamp(q.y*c0+z*s0,-1.,1.)),-1.562,1.562),lon=globeView.x+atan(q.x,z*c0-q.y*s0);
  w=vec2(fract(lon/6.2831853+.5)*worldSize.x,(1.-log(tan(.7853982+lat*.5))/PI)*worldSize.x*.5-worldTop);
  limb=z;
 }else{
  w=(vec2(gl_FragCoord.x,canvasHeight-gl_FragCoord.y)-pxOffset)/pxScale;
  w.x=mod(w.x,worldSize.x);
 }
 vec4 c;
 if(id==0u){
  c=seaColour;
 }else{
  bool edge=false,coast=true,selectEdge=false;
  int nearest=9,nearestSea=9;
  for(int dy=-2;dy<=2;dy++)for(int dx=-2;dx<=2;dx++){
   if((abs(dx)==2&&abs(dy)==2)||(dx==0&&dy==0))continue;
   uint q=idAt(p+ivec2(dx,dy));
   if(q!=id){
    edge=true;if(q!=0u)coast=false;if(selected!=0u&&(id==selected||q==selected))selectEdge=true;
    int distanceSq=dx*dx+dy*dy;
    if(q==0u)nearestSea=min(nearestSea,distanceSq);
    else if(distanceSq<nearest)nearest=distanceSq;
   }
  }
  c=groupColour(id);
  if(id==hovered&&id!=selected)c.rgb=mix(c.rgb,hoverColour.rgb,.22);
  if(edge&&id!=${HIDDEN}u){
   if(selectEdge)c=vec4(selectColour.rgb,max(c.a,selectColour.a));
   else if(coast)c.rgb=mix(c.rgb,coastColour.rgb,borderCoverage(nearestSea)*coastColour.a);
   else{float opacity=borderCoverage(nearest)*borderColour.a;c=vec4(mix(c.rgb,borderColour.rgb,opacity),max(c.a,opacity));}
  }
 }
 float line=graticule(w)*graticuleColour.a;
 c.rgb=mix(c.rgb,graticuleColour.rgb,line);
 if(globeOn==1){outColour=vec4(limbLight(mix(seaColour.rgb,c.rgb,c.a),limb),1.);return;}
 outColour=vec4(c.rgb*c.a,c.a);
}`;
