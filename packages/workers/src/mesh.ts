// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Turns region outlines ("M x y l dx dy … z" paths in world units, filled even-odd) into GPU triangles. A ring nested
// inside an odd number of the region's other rings is a hole (a lake, an enclave); the rest are outer rings, each
// triangulated together with the holes directly inside it. crates/atlas-core and crates/atlas-mesh implement the same
// functions in Rust with identical output.
import {earcut} from './earcut.ts';

/** One region outline and the region index written into each of its vertices. */
export interface MapShape {d:string;index:number}
/** Indexed triangle mesh: x,y per vertex, a region index per vertex, and three vertex indices per triangle. */
export interface MeshData {positions:Float32Array;regions:Uint16Array;indices:Uint16Array|Uint32Array;vertices:number}
export interface MeshBuildOptions {slice?:number;yieldTo?:()=>Promise<void>}
export interface MeshPolygon {outer:number[];holes:number[][]}
const triangulate:(data:number[],holeIndices:number[],dimension:number)=>number[]=earcut;

/** Parses a delta path into absolute rings [x0,y0,x1,y1,…]; rings with fewer than three points are dropped. */
export function parseRings(d:string):number[][]{
 const tokens=d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g)??[],rings:number[][]=[];let ring:number[]|null=null,x=0,y=0;
 for(let i=0;i<tokens.length;){
  const tk=tokens[i];
  if(tk==='M'){if(ring&&ring.length>=6)rings.push(ring);x=+tokens[i+1];y=+tokens[i+2];ring=[x,y];i+=3;continue;}
  if(tk==='l'||tk==='L'){i++;continue;}
  if(tk==='z'||tk==='Z'){if(ring&&ring.length>=6)rings.push(ring);ring=null;i++;continue;}
  x+=+tk;y+=+tokens[i+1];i+=2;
  if(ring&&(x!==ring[ring.length-2]||y!==ring[ring.length-1]))ring.push(x,y);
 }
 if(ring&&ring.length>=6)rings.push(ring);
 return rings;
}
const boxOf=(r:readonly number[]):[number,number,number,number]=>{let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;for(let i=0;i<r.length;i+=2){const x=r[i],y=r[i+1];if(x<x0)x0=x;if(y<y0)y0=y;if(x>x1)x1=x;if(y>y1)y1=y;}return [x0,y0,x1,y1];};
/** Even-odd ray-casting test of a point against one ring. */
export function inside(ring:readonly number[],px:number,py:number):boolean{
 let hit=false;
 for(let i=0,j=ring.length-2;i<ring.length;j=i,i+=2){
  const xi=ring[i],yi=ring[i+1],xj=ring[j],yj=ring[j+1];
  if((yi>py)!==(yj>py)&&px<(xj-xi)*(py-yi)/(yj-yi)+xi)hit=!hit;
 }
 return hit;
}
/** Groups the rings of one region into polygons {outer, holes} following even-odd nesting. */
export function polygonsOf(rings:readonly number[][]):MeshPolygon[]{
 const boxes=rings.map(boxOf),depth=rings.map(()=>0),parent=rings.map(()=>-1);
 for(let i=0;i<rings.length;i++){
  const px=rings[i][0]!,py=rings[i][1]!;let best=-1,bestArea=Infinity;
  for(let j=0;j<rings.length;j++){
   if(i===j)continue;const b=boxes[j];
   if(px<b[0]||px>b[2]||py<b[1]||py>b[3]||!inside(rings[j],px,py))continue;
   depth[i]++;
   const area=(b[2]-b[0])*(b[3]-b[1]);if(area<bestArea){bestArea=area;best=j;}
  }
  parent[i]=best;
 }
 const polys=new Map<number,MeshPolygon>();
 rings.forEach((r,i)=>{if(depth[i]%2===0)polys.set(i,{outer:r,holes:[]});});
 rings.forEach((r,i)=>{const polygon=polys.get(parent[i]);if(depth[i]%2===1&&polygon)polygon.holes.push(r);});
 return [...polys.values()];
}
/**
 * Builds one mesh for all shapes. The work is split into slices (default 150 shapes) with an await between them so a
 * browser tab stays responsive; pass `yieldTo:async()=>{}` to run without yielding.
 */
export async function buildMesh(shapes:readonly MapShape[],{slice=150,yieldTo=()=>new Promise<void>(resolve=>setTimeout(resolve,0))}:MeshBuildOptions={}):Promise<MeshData>{
 const positions:number[]=[],regions:number[]=[],indices:number[]=[];let base=0;
 for(let s=0;s<shapes.length;s++){
  const {d,index}=shapes[s];
  for(const poly of polygonsOf(parseRings(d))){
   const data=poly.outer.slice(),holes:number[]=[];
   for(const h of poly.holes){holes.push(data.length/2);for(const v of h)data.push(v);}
   const tri=triangulate(data,holes,2);
   for(let i=0;i<data.length;i+=2){positions.push(data[i],data[i+1]);regions.push(index);}
   for(const t of tri)indices.push(base+t);
   base+=data.length/2;
  }
  if(s%slice===slice-1)await yieldTo();
 }
 return {positions:new Float32Array(positions),regions:new Uint16Array(regions),indices:base>65535?new Uint32Array(indices):new Uint16Array(indices),vertices:base};
}
