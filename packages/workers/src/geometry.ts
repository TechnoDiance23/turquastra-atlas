// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Path utilities shared by the page and its workers: bounding boxes, level-of-detail simplification and the Atlas
// geometry document format. crates/atlas-core implements boundsOfPath and simplifyPath with identical output.

/** [minX, minY, maxX, maxY] */
export type Bbox=[number,number,number,number];
/** One region: [id, path, labelX, labelY]. */
export type AtlasShape=[string,string,number,number];
/**
 * The Atlas geometry document: region outlines as delta paths in projected Web Mercator world units. `width` is the
 * world's side (the full 360° of longitude), `top` the y offset of the cropped map inside that square world, and
 * `height` the cropped map's height. `bounds` optionally carries four numbers per shape.
 */
export interface AtlasGeometry {version:number;width:number;height:number;top:number;shapes:AtlasShape[];bounds?:number[];attribution?:string}

/** Bounding box of an "M x y l dx dy … z" path. */
export function boundsOfPath(path:string):Bbox{
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
 for(const ring of path.split('M')){
  if(!ring)continue;
  const n=ring.replace(/[lzLZ]/g,' ').trim().split(/\s+/).map(Number);
  let x=n[0],y=n[1];
  for(let i=2;;i+=2){if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y;if(i+1>=n.length)break;x+=n[i];y+=n[i+1];}
 }
 return [minX,minY,maxX,maxY];
}
/** Four numbers per shape, in shape order. */
export function boundsOf(geometry:Pick<AtlasGeometry,'shapes'>):Float64Array{
 const out=new Float64Array(geometry.shapes.length*4);
 geometry.shapes.forEach(([,d],i)=>out.set(boundsOfPath(d),i*4));
 return out;
}
/**
 * Accepts precomputed bounds from the document only when every box is finite, ordered and within one 1/32-world grid
 * cell of the map; otherwise returns null so the caller recomputes them.
 */
export function boundsFromMetadata(geometry:AtlasGeometry):Float64Array|null{
 const source=geometry.bounds,length=geometry.shapes.length*4;
 if(!Array.isArray(source)||!Number.isSafeInteger(length)||source.length!==length)return null;
 const {width,height,top}=geometry;
 if(!Number.isFinite(width)||width<=0||!Number.isFinite(height)||height<=0||height>width||!Number.isFinite(top)||top<0||top+height>width)return null;
 const cell=width/32;if(!Number.isFinite(cell)||cell<=0)return null;
 const lastXCell=Math.floor(width/cell),lastYCell=Math.floor(height/cell);
 const out=new Float64Array(length);
 for(let i=0;i<length;i+=4){
  const minX=source[i]!,minY=source[i+1]!,maxX=source[i+2]!,maxY=source[i+3]!;
  if(!Number.isFinite(minX)||!Number.isFinite(minY)||!Number.isFinite(maxX)||!Number.isFinite(maxY)||minX>maxX||minY>maxY)return null;
  if(Math.floor(minX/cell)<-1||Math.floor(minY/cell)<-1||Math.floor(maxX/cell)>lastXCell+1||Math.floor(maxY/cell)>lastYCell+1)return null;
  out[i]=minX;out[i+1]=minY;out[i+2]=maxX;out[i+3]=maxY;
 }
 return out;
}
/**
 * Radial-distance simplification: drops every vertex closer than `tol` to the last kept one. Rings left with fewer than
 * three points disappear. Output uses absolute "M x y L x y … Z" commands.
 */
export function simplifyPath(d:string,tol:number):string{
 const tokens=d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g)??[],t2=tol*tol;
 let out='',ring:number[][]=[],x=0,y=0,lx=0,ly=0;
 const flush=()=>{if(ring.length>=3)out+='M'+ring.map(p=>p[0]+' '+p[1]).join('L')+'Z';ring=[];};
 for(let i=0;i<tokens.length;){
  const tk=tokens[i]!;
  if(tk==='M'){flush();x=+tokens[i+1]!;y=+tokens[i+2]!;lx=x;ly=y;ring=[[x,y]];i+=3;continue;}
  if(tk==='l'||tk==='L'){i++;continue;}
  if(tk==='z'||tk==='Z'){flush();i++;continue;}
  x+=+tk;y+=+tokens[i+1]!;i+=2;
  const dx=x-lx,dy=y-ly;
  if(dx*dx+dy*dy>=t2){ring.push([x,y]);lx=x;ly=y;}
 }
 flush();
 return out;
}
/** Structural validation of an Atlas geometry document; throws a TypeError naming the first problem. */
export function validateGeometry(value:unknown):AtlasGeometry{
 const g=value as Partial<AtlasGeometry>|null;
 if(!g||typeof g!=='object')throw new TypeError('Atlas geometry must be an object');
 for(const key of ['version','width','height','top'] as const)if(typeof g[key]!=='number'||!Number.isFinite(g[key]))throw new TypeError(`Atlas geometry ${key} must be a finite number`);
 if(!(g.width!>0)||!(g.height!>0))throw new TypeError('Atlas geometry width and height must be positive');
 if(!Array.isArray(g.shapes))throw new TypeError('Atlas geometry shapes must be an array');
 g.shapes.forEach((s,i)=>{
  if(!Array.isArray(s)||typeof s[0]!=='string'||typeof s[1]!=='string'||typeof s[2]!=='number'||typeof s[3]!=='number')throw new TypeError(`Atlas geometry shape ${i} must be [id, path, labelX, labelY]`);
 });
 if(g.shapes.length>65535)throw new RangeError('Atlas geometry supports at most 65535 shapes (16-bit region index)');
 return g as AtlasGeometry;
}
