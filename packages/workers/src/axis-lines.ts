// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Axis lines: integer x or y coordinates that carry long axis-aligned mesh edges (map edges, graticule-aligned borders).
// The globe post-processing keeps edges on these lines straight and splits them at every integer point so both sides
// of a shared border stay watertight once projected onto the sphere. crates/atlas-mesh has the same `axis_lines`.
import type {MeshData} from './mesh.ts';

export interface AxisLines {horizontal:ReadonlySet<number>;vertical:ReadonlySet<number>}
export const NO_AXIS_LINES:AxisLines=Object.freeze({horizontal:new Set<number>(),vertical:new Set<number>()});

/** Lines holding axis-aligned edges longer than `minEdge` world units. */
export function deriveAxisLines(mesh:MeshData,minEdge=256):AxisLines{
 const horizontal=new Set<number>(),vertical=new Set<number>(),p=mesh.positions,ix=mesh.indices;
 const line=(v:number)=>Number.isInteger(v)&&v>=0&&v<=0xffff_ffff;
 for(let i=0;i<ix.length;i+=3)for(let e=0;e<3;e++){
  const a=ix[i+e]*2,b=ix[i+(e+1)%3]*2,ax=p[a],ay=p[a+1],bx=p[b],by=p[b+1];
  if(ay===by&&Math.abs(ax-bx)>minEdge){if(line(ay))horizontal.add(ay);}
  else if(ax===bx&&Math.abs(ay-by)>minEdge){if(line(ax))vertical.add(ax);}
 }
 return {horizontal:new Set([...horizontal].sort((a,b)=>a-b)),vertical:new Set([...vertical].sort((a,b)=>a-b))};
}
/** Encodes axis lines for the WASM globe build: u32le horizontal count, sorted horizontal values, sorted vertical values. */
export function encodeAxisLines(lines:AxisLines):Uint8Array|null{
 const horizontal=[...lines.horizontal].sort((a,b)=>a-b),vertical=[...lines.vertical].sort((a,b)=>a-b);
 const byteLength=4+(horizontal.length+vertical.length)*4;
 const bytes=new Uint8Array(byteLength),view=new DataView(bytes.buffer);
 view.setUint32(0,horizontal.length,true);
 let offset=4;
 for(const values of [horizontal,vertical]){
  let previous=-1;
  for(const value of values){
   if(!Number.isInteger(value)||value<0||value>0xffff_ffff||value<=previous)return null;
   view.setUint32(offset,value,true);offset+=4;previous=value;
  }
 }
 return bytes;
}
