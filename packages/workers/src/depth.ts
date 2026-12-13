// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Distance-to-land mask for shading water: a wrapped chamfer (3-4) distance transform of a rasterised land mask. The
// Rust kernel `feather_depth_rgba_into` in crates/atlas-core gives identical bytes.
import {featherDepthWasm,type MapWasmExports} from './wasm-bridge.ts';
import type {AtlasGeometry} from './geometry.ts';

export interface MapDepth {width:number;height:number;data:Uint8Array<ArrayBuffer>}

/** One byte per pixel: round(distance / 3 * 4) to the nearest land pixel (alpha > 127), saturated at 255. */
export function featherDepthTs(rgba:Uint8Array|Uint8ClampedArray,width:number,height:number):Uint8Array<ArrayBuffer>{
 const pixelCount=width*height,rgbaLen=pixelCount*4;
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||!Number.isSafeInteger(pixelCount)||!Number.isSafeInteger(rgbaLen)||rgba.byteLength<rgbaLen)throw new RangeError('invalid depth mask dimensions');
 const distance=new Float32Array(pixelCount);
 for(let i=0;i<distance.length;i++)distance[i]=rgba[i*4+3]>127?0:1e6;
 for(let pass=0;pass<2;pass++){
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const i=y*width+x;if(!distance[i])continue;const left=x?x-1:width-1,right=x<width-1?x+1:0;
   let value=Math.min(distance[i]!,distance[y*width+left]!+3);if(y){const row=(y-1)*width;value=Math.min(value,distance[row+x]!+3,distance[row+left]!+4,distance[row+right]!+4);}distance[i]=value;
  }
  for(let y=height-1;y>=0;y--)for(let x=width-1;x>=0;x--){
   const i=y*width+x;if(!distance[i])continue;const left=x?x-1:width-1,right=x<width-1?x+1:0;
   let value=Math.min(distance[i]!,distance[y*width+right]!+3);if(y<height-1){const row=(y+1)*width;value=Math.min(value,distance[row+x]!+3,distance[row+left]!+4,distance[row+right]!+4);}distance[i]=value;
  }
 }
 const data=new Uint8Array(pixelCount);for(let i=0;i<data.length;i++)data[i]=Math.min(255,Math.round(distance[i]!/3*4));
 return data;
}

/** Rasterises the geometry with an OffscreenCanvas and builds its depth mask; null where OffscreenCanvas is missing. */
export function depthOf(geometry:AtlasGeometry,wasm:MapWasmExports|null=null,width=1024):MapDepth|null{
 if(typeof OffscreenCanvas==='undefined'||typeof Path2D==='undefined')return null;
 const height=Math.max(64,Math.round(width*geometry.height/geometry.width));
 const canvas=new OffscreenCanvas(width,height),context=canvas.getContext('2d',{willReadFrequently:true});
 if(!context)return null;
 context.setTransform(width/geometry.width,0,0,height/geometry.height,0,0);context.fillStyle='#fff';
 const land=new Path2D();for(const [,d] of geometry.shapes)land.addPath(new Path2D(d));
 context.fill(land,'evenodd');
 const pixels=context.getImageData(0,0,width,height).data;
 const data=featherDepthWasm(pixels,width,height,wasm)??featherDepthTs(pixels,width,height);
 return {width,height,data};
}
