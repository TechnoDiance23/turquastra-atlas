// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// A deterministic synthetic "world" for tests and benchmarks: irregular regions with lakes, islands inside lakes,
// enclaves, fractional coordinates, near-duplicate points and shared straight borders. No real map data is needed.
import type {AtlasGeometry,AtlasShape} from '@turquastra/atlas-workers';

/** Small deterministic PRNG (mulberry32). */
export function rng(seed:number):()=>number{
 let a=seed>>>0;
 return ()=>{a=(a+0x6d2b79f5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
}
/** Delta path of a closed ring given absolute points. */
export function ringPath(points:readonly (readonly [number,number])[]):string{
 let [x,y]=points[0];let d=`M${x} ${y}l`;
 const parts:string[]=[];
 for(const [nx,ny] of points.slice(1)){parts.push(`${+(nx-x).toFixed(3)} ${+(ny-y).toFixed(3)}`);x=nx;y=ny;}
 return d+parts.join(' ')+'z';
}
function blob(r:()=>number,cx:number,cy:number,radius:number,n:number,fractional:boolean,clockwise=false):[number,number][]{
 const pts:[number,number][]=[];
 for(let i=0;i<n;i++){
  const k=clockwise?n-i:i,a=k/n*Math.PI*2,rr=radius*(0.65+0.35*r());
  let x=cx+rr*Math.cos(a),y=cy+rr*Math.sin(a);
  if(fractional){x=Math.round(x*4)/4;y=Math.round(y*4)/4;}else{x=Math.round(x);y=Math.round(y);}
  pts.push([x,y]);
 }
 return pts;
}
/** `cols × rows` regions on a world of side `width`; region (i, j) is a blob in its cell, some with lakes and islands. */
export function syntheticWorld(cols=24,rows=12,width=65536,seed=7):AtlasGeometry{
 const r=rng(seed),cell=width/cols,height=cell*rows,shapes:AtlasShape[]=[];
 for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
  const cx=(i+.5)*cell,cy=(j+.5)*cell,kind=(i*7+j*3)%5;
  let d:string;
  if(kind===4){
   // A straight-sided block that shares its edges with the cell grid (exercises axis lines on the globe).
   const x0=i*cell,y0=j*cell;d=ringPath([[x0,y0],[x0+cell,y0],[x0+cell,y0+cell],[x0,y0+cell]]);
  }else{
   d=ringPath(blob(r,cx,cy,cell*.45,12+Math.floor(r()*60),kind===1));
   if(kind===2||kind===3){
    d+=ringPath(blob(r,cx,cy,cell*.18,10,false,true));
    if(kind===3)d+=ringPath(blob(r,cx,cy,cell*.07,8,true));
   }
   if((i+j)%6===0)d+=ringPath(blob(r,cx+cell*.38,cy-cell*.38,cell*.05,6,false));
  }
  shapes.push([`r-${i}-${j}`,d,cx,cy]);
 }
 return {version:1,width,height,top:0,shapes};
}
