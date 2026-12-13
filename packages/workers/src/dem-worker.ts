// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Terrain worker entry point: shades blocks of Terrarium elevation pixels off the main thread. Request
// {id,px,W,H,Y0,n,wasmUrl?}; answer {id,out} with the shaded RGBA buffer transferred.
import {shadeTerrarium} from './dem-shade.ts';
import {initMapWasm,shadeTerrariumWasm} from './wasm-bridge.ts';

export interface ShadeRequest {id:string|number;px:Uint8Array|Uint8ClampedArray;W:number;H:number;Y0:number;n:number;wasmUrl?:string|null;wasmSha256?:string}
interface WorkerScope {onmessage:((event:MessageEvent<ShadeRequest>)=>void)|null;postMessage(message:unknown,transfer?:Transferable[]):void}

const WorkerScopeType=(globalThis as {WorkerGlobalScope?:abstract new()=>unknown}).WorkerGlobalScope;
if(WorkerScopeType&&globalThis instanceof WorkerScopeType){
 const scope=globalThis as unknown as WorkerScope;
 scope.onmessage=async({data})=>{
  const {id,px,W,H,Y0,n}=data;
  const src=new Uint8ClampedArray(px.buffer,px.byteOffset,px.byteLength);
  const wasm=data.wasmUrl?await initMapWasm(data.wasmUrl,data.wasmSha256):null;
  const out=shadeTerrariumWasm(src,W,H,Y0,n,wasm)??shadeTerrarium(src,W,H,Y0,n);
  scope.postMessage({id,out:out.buffer as ArrayBuffer},[out.buffer as ArrayBuffer]);
 };
}
