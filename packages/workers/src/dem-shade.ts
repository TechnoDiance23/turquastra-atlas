// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Topographic shading of Terrarium elevation tiles (height = R*256 + G + B/256 - 32768 m). Four lights (north-west
// strongest, as on printed maps) so every ridge has a lit and a dark side whatever its direction, then slope darkening
// so steep faces read as steep. Flat land and sea keep the neutral grey 0.81. px: RGBA of the stitched tiles, W×H
// pixels, Y0 the first tile row at zoom level n=2^z. crates/atlas-terrain matches this to within one grey level.
const FLAT=.81*255,EXAG=2.5;
const LIGHT_SOURCES:ReadonlyArray<readonly [number,number]>=[[315,.7],[270,.12],[0,.12],[225,.06]];
const LIGHTS:ReadonlyArray<readonly [number,number,number,number]>=LIGHT_SOURCES.map(([az,w])=>{const a=az*Math.PI/180,alt=Math.PI/4;return [Math.sin(a)*Math.cos(alt),-Math.cos(a)*Math.cos(alt),Math.sin(alt),w];});

/** Metres above sea level of one Terrarium pixel. */
export function decodeTerrarium(r:number,g:number,b:number):number{return r*256+g+b/256-32768;}
/** Terrarium [R,G,B] for a height in metres, rounded to 1/256 m and saturated to the representable range. */
export function encodeTerrarium(metres:number):[number,number,number]{
 const v=Math.max(0,Math.min(16_777_215,Math.round((metres+32768)*256)));
 return [(v>>>16)&255,(v>>>8)&255,v&255];
}
export function shadeTerrarium(px:ArrayLike<number>,W:number,H:number,Y0:number,n:number):Uint8ClampedArray<ArrayBuffer>{
 const h=new Float32Array(W*H);
 for(let i=0;i<W*H;i++)h[i]=decodeTerrarium(px[i*4],px[i*4+1],px[i*4+2]);
 const o=new Uint8ClampedArray(W*H*4);
 for(let y=0;y<H;y++){
  // Ground size of one pixel at this row's latitude (Web Mercator).
  const lat=Math.atan(Math.sinh(Math.PI*(1-2*(Y0+y/256)/n))),cell=40075016*Math.cos(lat)/(256*n),k=EXAG/(2*cell);
  for(let x=0;x<W;x++){
   const i=y*W+x,l=h[x>0?i-1:i],r=h[x<W-1?i+1:i],u=h[y>0?i-W:i],d=h[y<H-1?i+W:i];
   let g=FLAT;
   if(h[i]>0||l>0||r>0||u>0||d>0){
    const dx=(r-l)*k,dy=(d-u)*k,len=Math.hypot(dx,dy,1);let lit=0;
    for(const [lx,ly,lz,w] of LIGHTS)lit+=w*Math.max(0,(-dx*lx-dy*ly+lz)/len)/lz;
    g=FLAT*Math.pow(lit,1.2)*(1-.3*(1-1/len));
   }
   const v=g<0?0:g>255?255:g;o[i*4]=o[i*4+1]=o[i*4+2]=v;o[i*4+3]=255;
  }
 }
 return o;
}
