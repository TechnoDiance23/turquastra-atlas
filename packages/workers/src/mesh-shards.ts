// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

import type {MapShape,MeshData} from './mesh.ts';
// A large mesh can be built by several workers at once. Each takes one contiguous run of shapes (split by path length,
// which tracks the triangulation work); the runs are joined in order with their indices shifted. For planar meshes this
// gives exactly the arrays a single worker would have built.
type MapNavigator=Navigator&{deviceMemory?:number};
/** How many mesh workers to start: one less than the cores, and two at most only on devices reporting 8 GiB or more. */
export function meshWorkerCount(cores:number=globalThis.navigator?.hardwareConcurrency??1,memoryGiB=(globalThis.navigator as MapNavigator|undefined)?.deviceMemory):number{
 // Each worker instantiates WASM, clones its paths, and builds a typed-array mesh. Unknown/low memory stays serial;
 // only browsers reporting at least 8 GiB can afford a second worker and the extra arrays needed to merge its result.
 const budget=Number.isFinite(memoryGiB)&&memoryGiB!>=8?2:1;
 return Math.max(1,Math.min(budget,Math.floor(cores||1)-1));
}
/** Splits shapes into at most `parts` contiguous runs of roughly equal path length. */
export function splitShapes(shapes:readonly MapShape[],parts:number):MapShape[][]{
 const n=Math.max(1,Math.min(Math.floor(parts)||1,shapes.length));
 if(n<=1)return [shapes.slice()];
 let total=0;for(const s of shapes)total+=s.d.length;
 const out:MapShape[][]=[];let run:MapShape[]=[],acc=0;
 for(let i=0;i<shapes.length;i++){
  const s=shapes[i];run.push(s);acc+=s.d.length;
  // Cut once this run reaches its share (or when only one shape per remaining run is left).
  const left=shapes.length-i-1,needed=n-1-out.length;
  if(needed>0&&left>=needed&&(acc>=total*(out.length+1)/n||left===needed)){out.push(run);run=[];}
 }
 if(run.length)out.push(run);
 return out;
}
/**
 * Joins meshes built from consecutive runs, shifting indices. For planar builds the result equals a single build
 * exactly; after globe post-processing the triangles are the same but vertex order can differ.
 */
export function mergeMeshes(meshes:readonly MeshData[]):MeshData{
 if(meshes.length===1)return meshes[0];
 let vertices=0,positions=0,indexCount=0;
 for(const m of meshes){vertices+=m.vertices;positions+=m.positions.length;indexCount+=m.indices.length;}
 const out:MeshData={positions:new Float32Array(positions),regions:new Uint16Array(vertices),indices:vertices>65535?new Uint32Array(indexCount):new Uint16Array(indexCount),vertices};
 let base=0,p=0,k=0;
 for(const m of meshes){
  out.positions.set(m.positions,p);out.regions.set(m.regions,base);p+=m.positions.length;
  const src=m.indices,dst=out.indices;
  for(let i=0;i<src.length;i++)dst[k+i]=src[i]+base;
  k+=src.length;base+=m.vertices;
 }
 return out;
}
