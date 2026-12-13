// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Point-in-region lookup. `RegionIndex` is the TypeScript form of the uniform-grid index in crates/atlas-core
// (`SpatialMapIndex`): 32×32 world cells, even-odd ring test, east-west wrapping, later shapes win. When the WASM module
// is loaded, `createRegionIndex` uses it instead; both return the same answers (see tests/parity).
import {boundsOfPath,inside,parseRings,initSpatialIndexWasm,pickRegionIndexWasm,type AtlasGeometry,type Bbox,type MapWasmExports} from '@turquastra/atlas-workers';

export interface RegionPicker {
 /** Index of the region at world point (x, y), or -1 for none. */
 pick(x:number,y:number):number;
 readonly backend:'wasm'|'typescript';
}

export class RegionIndex implements RegionPicker {
 readonly backend='typescript' as const;
 readonly width:number;
 readonly cell:number;
 readonly bounds:Bbox[];
 private readonly rings:number[][][];
 private readonly grid=new Map<string,number[]>();
 constructor(geometry:Pick<AtlasGeometry,'width'|'shapes'>){
  this.width=geometry.width;this.cell=Math.max(1,geometry.width/32);
  this.rings=geometry.shapes.map(([,d])=>parseRings(d));
  this.bounds=geometry.shapes.map(([,d])=>boundsOfPath(d));
  this.bounds.forEach((b,i)=>{
   if(!Number.isFinite(b[0])||!Number.isFinite(b[2]))return;
   for(let cx=Math.floor(b[0]/this.cell);cx<=Math.floor(b[2]/this.cell);cx++)for(let cy=Math.floor(b[1]/this.cell);cy<=Math.floor(b[3]/this.cell);cy++){
    const key=`${cx},${cy}`,list=this.grid.get(key);if(list)list.push(i);else this.grid.set(key,[i]);
   }
  });
 }
 pick(rawX:number,y:number):number{
  if(!(this.width>0))return -1;
  const x=rawX-this.width*Math.floor(rawX/this.width);
  const candidates=this.grid.get(`${Math.floor(x/this.cell)},${Math.floor(y/this.cell)}`);
  if(!candidates)return -1;
  for(let k=candidates.length-1;k>=0;k--){
   const i=candidates[k],b=this.bounds[i];
   if(x<b[0]||x>b[2]||y<b[1]||y>b[3])continue;
   let hits=0;for(const ring of this.rings[i])if(inside(ring,x,y))hits++;
   if(hits%2===1)return i;
  }
  return -1;
 }
}

/** A WASM-backed picker when `wasm` is given and accepts the geometry, otherwise a TypeScript `RegionIndex`. */
export function createRegionIndex(geometry:AtlasGeometry,wasm:MapWasmExports|null=null):RegionPicker{
 if(wasm){
  const count=initSpatialIndexWasm(geometry.width,geometry.height,geometry.top,geometry.shapes,wasm);
  if(count===geometry.shapes.length)return {backend:'wasm',pick:(x,y)=>pickRegionIndexWasm(x,y,wasm)??-1};
 }
 return new RegionIndex(geometry);
}
