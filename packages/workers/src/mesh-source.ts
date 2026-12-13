// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Where a page gets its mesh from, in order: a local cache (for example IndexedDB), a prebuilt mesh binary served next
// to the geometry, then a build in a worker. Each step that fails or returns invalid buffers falls through to the next.
import {MAP_MESH_ALGORITHM_VERSION,MAP_MESH_MAX_BYTES,SHAPE_KEY,decodeMapMeshBinary,isValidMapMesh} from './mesh-binary.ts';
import type {MeshData} from './mesh.ts';

export type MapMeshSource='cache'|'prepared'|'computed';
/** The shape key carried in a geometry URL's `v` query parameter (the base64url SHA-256 of the geometry), if any. */
export function mapMeshShapeKey(geometryUrl:string):string|null{
 try{const key=new URL(geometryUrl,'https://atlas.invalid').searchParams.get('v');return key&&SHAPE_KEY.test(key)?key:null;}catch{return null;}
}
export function mapMeshCacheKey(shapeKey:string):string{return `globe-v${MAP_MESH_ALGORITHM_VERSION}:${shapeKey}`;}
/** Relative file name of a prebuilt mesh for a shape key. */
export function mapMeshAssetName(shapeKey:string):string|null{
 return SHAPE_KEY.test(shapeKey)?`mesh-v${MAP_MESH_ALGORITHM_VERSION}-${shapeKey}.bin`:null;
}

async function readBoundedBody(response:Response):Promise<Uint8Array|undefined>{
 const reader=response.body?.getReader();
 if(!reader){const bytes=new Uint8Array(await response.arrayBuffer());return bytes.byteLength<=MAP_MESH_MAX_BYTES?bytes:undefined;}
 const chunks:Uint8Array[]=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();if(done)break;
   total+=value.byteLength;if(total>MAP_MESH_MAX_BYTES){await reader.cancel();return undefined;}
   chunks.push(value);
  }
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
 return bytes;
}
/** Fetches and decodes a prebuilt mesh from `baseUrl`; undefined when missing, oversized, corrupt or for another key. */
export async function fetchMapMeshAsset(shapeKey:string,baseUrl:string|URL,fetcher:typeof fetch=fetch):Promise<MeshData|undefined>{
 const name=mapMeshAssetName(shapeKey);if(!name)return undefined;
 try{
  const response=await fetcher(new URL(name,baseUrl));if(!response.ok)return undefined;
  const declared=Number(response.headers.get('content-length'));
  if(Number.isFinite(declared)&&declared>0&&declared>MAP_MESH_MAX_BYTES)return undefined;
  const bytes=await readBoundedBody(response);
  return bytes?decodeMapMeshBinary(bytes,shapeKey):undefined;
 }catch{return undefined;}
}
export async function loadMapMesh(shapeKey:string|null,cached:()=>Promise<MeshData|undefined>,ready:()=>Promise<MeshData|undefined>,worker:()=>Promise<MeshData|undefined>):Promise<{mesh:MeshData|undefined;source:MapMeshSource}>{
 try{const hit=await cached();if(isValidMapMesh(hit))return {mesh:hit,source:'cache'};}catch{/* Storage failures fall through to the next source. */}
 if(shapeKey){try{const prepared=await ready();if(isValidMapMesh(prepared))return {mesh:prepared,source:'prepared'};}catch{/* A missing or invalid prebuilt mesh falls back to the worker. */}}
 const mesh=await worker();return {mesh:isValidMapMesh(mesh)?mesh:undefined,source:'computed'};
}
