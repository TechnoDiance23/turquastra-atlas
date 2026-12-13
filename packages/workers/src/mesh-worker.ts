// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Mesh worker entry point. Protocol: the page posts {type:'chunk',shapes,done,wasmUrl?,axis?} messages (each is
// acknowledged with {type:'ack'}); after the chunk with done=true the worker builds the globe-ready mesh and answers
// {type:'mesh',mesh} with the buffers transferred, or mesh=null if every build path failed.
import type {MapShape,MeshData} from './mesh.ts';
import {buildWorkerMesh} from './mesh-build.ts';
import {initMapWasm} from './wasm-bridge.ts';
import type {AxisLines} from './axis-lines.ts';

export type MeshRequest={type:'chunk';shapes:MapShape[];done:boolean;wasmUrl?:string|null;wasmSha256?:string;axis?:{horizontal:number[];vertical:number[]}};
export type MeshResponse={type:'ack'}|{type:'mesh';mesh:MeshData|null};
interface WorkerScope {onmessage:((event:MessageEvent<MeshRequest>)=>void)|null;postMessage(message:MeshResponse,transfer?:Transferable[]):void}

const WorkerScopeType=(globalThis as {WorkerGlobalScope?:abstract new()=>unknown}).WorkerGlobalScope;
if(WorkerScopeType&&globalThis instanceof WorkerScopeType){
 const scope=globalThis as unknown as WorkerScope;
 const shapes:MapShape[]=[];
 const send=(mesh:MeshData)=>scope.postMessage({type:'mesh',mesh},[mesh.positions.buffer as ArrayBuffer,mesh.regions.buffer as ArrayBuffer,mesh.indices.buffer as ArrayBuffer]);
 scope.onmessage=async({data})=>{
  if(data.type!=='chunk')return;
  shapes.push(...data.shapes);
  scope.postMessage({type:'ack'});
  if(!data.done)return;
  const axis:AxisLines|undefined=data.axis?{horizontal:new Set(data.axis.horizontal),vertical:new Set(data.axis.vertical)}:undefined;
  try{
   const wasm=data.wasmUrl?await initMapWasm(data.wasmUrl,data.wasmSha256):null;
   send(await buildWorkerMesh(shapes,wasm,axis));
  }catch{
   try{send(await buildWorkerMesh(shapes,null,axis));}
   catch{scope.postMessage({type:'mesh',mesh:null});}
  }
 };
}
