// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// A compact, versioned binary container for a prebuilt mesh, so a page can download the triangles instead of building
// them. Layout (little endian): 8-byte magic "ATMESH\r\n", u16 format version, u16 algorithm version, u8 index width
// (2 or 4), u8 reserved, u16 key length, u32 vertex count, u32 index count, u32 payload bytes, u32 CRC-32 of the
// payload, then the shape key (43 base64url characters: the SHA-256 of the source geometry) and the payload:
// f32 positions, u16 regions, u16/u32 indices.
import type {MeshData} from './mesh.ts';

export const MAP_MESH_FORMAT_VERSION=1;
/** Bump with any mesh algorithm change so cached and prebuilt meshes are not reused across algorithms. */
export const MAP_MESH_ALGORITHM_VERSION=1;
export const MAP_MESH_MAX_BYTES=128*1024*1024;
const MAX_VERTICES=8_000_000;
export const MAP_MESH_MAGIC=Object.freeze([0x41,0x54,0x4d,0x45,0x53,0x48,0x0d,0x0a] as const);
const HEADER_BYTES=32;
export const SHAPE_KEY=/^[A-Za-z0-9_-]{43}$/;
const textEncoder=new TextEncoder(),textDecoder=new TextDecoder();
const crcTable=(()=>{
 const table=new Uint32Array(256);
 for(let i=0;i<256;i++){let value=i;for(let bit=0;bit<8;bit++)value=(value&1)?(value>>>1)^0xedb88320:value>>>1;table[i]=value>>>0;}
 return table;
})();
/** CRC-32 (IEEE 802.3, reflected, polynomial 0xEDB88320). */
export function crc32(bytes:Uint8Array):number{
 let value=0xffffffff;
 for(const byte of bytes)value=(value>>>8)^crcTable[(value^byte)&0xff]!;
 return (value^0xffffffff)>>>0;
}
/** True when the buffers form a consistent, non-empty mesh within the size limits. */
export function isValidMapMesh(mesh:unknown):mesh is MeshData{
 if(!mesh||typeof mesh!=='object')return false;
 const value=mesh as Partial<MeshData>;
 if(!(value.positions instanceof Float32Array)||!(value.regions instanceof Uint16Array)||
  !(value.indices instanceof Uint16Array||value.indices instanceof Uint32Array)||!Number.isSafeInteger(value.vertices))return false;
 const vertices=value.vertices!;
 if(vertices<=0||vertices>MAX_VERTICES||value.positions.length!==vertices*2||value.regions.length!==vertices||value.indices.length===0||value.indices.length%3!==0)return false;
 const indexBytes=value.indices instanceof Uint32Array?4:2;
 return indexBytes===(vertices>65535?4:2)&&value.positions.byteLength+value.regions.byteLength+value.indices.byteLength<=MAP_MESH_MAX_BYTES;
}

export function encodeMapMeshBinary(mesh:MeshData,shapeKey:string):Uint8Array{
 if(!SHAPE_KEY.test(shapeKey))throw new TypeError('Invalid map mesh shape key');
 if(!isValidMapMesh(mesh))throw new TypeError('Invalid map mesh buffers');
 const key=textEncoder.encode(shapeKey),indicesBytes=mesh.indices instanceof Uint32Array?4:2;
 const payloadBytes=mesh.positions.byteLength+mesh.regions.byteLength+mesh.indices.length*indicesBytes;
 const totalBytes=HEADER_BYTES+key.byteLength+payloadBytes;
 if(!Number.isSafeInteger(totalBytes)||totalBytes>MAP_MESH_MAX_BYTES)throw new RangeError('Map mesh binary is too large');
 const out=new Uint8Array(totalBytes),view=new DataView(out.buffer);
 MAP_MESH_MAGIC.forEach((value,index)=>{out[index]=value;});
 view.setUint16(8,MAP_MESH_FORMAT_VERSION,true);view.setUint16(10,MAP_MESH_ALGORITHM_VERSION,true);
 view.setUint8(12,indicesBytes);view.setUint8(13,0);view.setUint16(14,key.byteLength,true);
 view.setUint32(16,mesh.vertices,true);view.setUint32(20,mesh.indices.length,true);view.setUint32(24,payloadBytes,true);
 out.set(key,HEADER_BYTES);
 const payloadOffset=HEADER_BYTES+key.byteLength,payload=out.subarray(payloadOffset),payloadView=new DataView(out.buffer,payloadOffset,payloadBytes);
 let offset=0;
 for(const value of mesh.positions){payloadView.setFloat32(offset,value,true);offset+=4;}
 for(const value of mesh.regions){payloadView.setUint16(offset,value,true);offset+=2;}
 if(indicesBytes===2){for(const value of mesh.indices){payloadView.setUint16(offset,value,true);offset+=2;}}
 else for(const value of mesh.indices){payloadView.setUint32(offset,value,true);offset+=4;}
 view.setUint32(28,crc32(payload),true);
 return out;
}

/** Decodes a mesh binary; returns undefined for any corruption, version mismatch or a different shape key. */
export function decodeMapMeshBinary(input:Uint8Array|ArrayBuffer,expectedShapeKey:string):MeshData|undefined{
 try{
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input);
  if(bytes.byteLength<HEADER_BYTES+43||bytes.byteLength>MAP_MESH_MAX_BYTES||!SHAPE_KEY.test(expectedShapeKey))return undefined;
  if(!MAP_MESH_MAGIC.every((value,index)=>bytes[index]===value))return undefined;
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(view.getUint16(8,true)!==MAP_MESH_FORMAT_VERSION||view.getUint16(10,true)!==MAP_MESH_ALGORITHM_VERSION)return undefined;
  const indexBytes=view.getUint8(12),keyLength=view.getUint16(14,true),vertices=view.getUint32(16,true),indexCount=view.getUint32(20,true),payloadBytes=view.getUint32(24,true);
  if(keyLength!==43||vertices===0||vertices>MAX_VERTICES||indexCount===0||indexCount%3!==0||indexBytes!==(vertices>65535?4:2))return undefined;
  const expectedPayload=vertices*10+indexCount*indexBytes;
  if(!Number.isSafeInteger(expectedPayload)||payloadBytes!==expectedPayload||bytes.byteLength!==HEADER_BYTES+keyLength+payloadBytes)return undefined;
  const key=textDecoder.decode(bytes.subarray(HEADER_BYTES,HEADER_BYTES+keyLength));
  if(key!==expectedShapeKey)return undefined;
  const payloadOffset=HEADER_BYTES+keyLength,payload=bytes.subarray(payloadOffset);
  if(crc32(payload)!==view.getUint32(28,true))return undefined;
  const payloadView=new DataView(bytes.buffer,bytes.byteOffset+payloadOffset,payloadBytes),positions=new Float32Array(vertices*2),regions=new Uint16Array(vertices);
  let offset=0;
  for(let i=0;i<positions.length;i++){const value=payloadView.getFloat32(offset,true);if(!Number.isFinite(value))return undefined;positions[i]=value;offset+=4;}
  for(let i=0;i<regions.length;i++){regions[i]=payloadView.getUint16(offset,true);offset+=2;}
  const indices=indexBytes===4?new Uint32Array(indexCount):new Uint16Array(indexCount);
  for(let i=0;i<indices.length;i++){const value=indexBytes===4?payloadView.getUint32(offset,true):payloadView.getUint16(offset,true);if(value>=vertices)return undefined;indices[i]=value;offset+=indexBytes;}
  return {positions,regions,indices,vertices};
 }catch{return undefined;}
}
