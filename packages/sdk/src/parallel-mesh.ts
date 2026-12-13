// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Builds a large mesh in several Web Workers at once. Each worker takes one contiguous run of shapes (split by path
// length); the runs are joined in order with shifted indices. The result has the same triangles as a single build;
// because globe post-processing appends vertices per run, the vertex order can differ. The worker script is
// @turquastra/atlas-workers/mesh-worker; the caller creates the Worker objects (bundlers differ in how they do it).
import {mergeMeshes,splitShapes,type AxisLines,type MapShape,type MeshData} from '@turquastra/atlas-workers';

/** The part of the Worker interface this module uses, so tests can pass a stand-in. */
export interface MeshWorkerLike {
 postMessage(message:unknown):void;
 addEventListener(type:'message',listener:(event:{data:unknown})=>void):void;
 terminate():void;
}
export interface ParallelMeshOptions {workers:number;wasmUrl?:string|null;wasmSha256?:string;axis?:AxisLines;chunkSize?:number}

function runWorker(worker:MeshWorkerLike,shapes:readonly MapShape[],options:ParallelMeshOptions):Promise<MeshData>{
 return new Promise((resolve,reject)=>{
  worker.addEventListener('message',({data})=>{
   const message=data as {type?:string;mesh?:MeshData|null};
   if(message.type!=='mesh')return;
   if(message.mesh)resolve(message.mesh);else reject(new Error('A mesh worker could not build its shapes'));
  });
  const size=Math.max(1,options.chunkSize??256),axis=options.axis?{horizontal:[...options.axis.horizontal],vertical:[...options.axis.vertical]}:undefined;
  for(let start=0;start<shapes.length||start===0;start+=size){
   const done=start+size>=shapes.length;
   worker.postMessage({type:'chunk',shapes:shapes.slice(start,start+size),done,wasmUrl:options.wasmUrl??null,wasmSha256:options.wasmSha256,axis});
   if(done)break;
  }
 });
}
/** Builds the mesh with `options.workers` workers created by `createWorker`; all workers are terminated afterwards. */
export async function buildMeshInWorkers(shapes:readonly MapShape[],createWorker:()=>MeshWorkerLike,options:ParallelMeshOptions):Promise<MeshData>{
 const runs=splitShapes(shapes,Math.max(1,Math.floor(options.workers)));
 const workers=runs.map(()=>createWorker());
 try{return mergeMeshes(await Promise.all(runs.map((run,i)=>runWorker(workers[i],run,options))));}
 finally{for(const w of workers)w.terminate();}
}
