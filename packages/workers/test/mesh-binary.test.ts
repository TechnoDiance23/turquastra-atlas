// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {decodeMapMeshBinary,encodeMapMeshBinary,MAP_MESH_MAX_BYTES,fetchMapMeshAsset,loadMapMesh,mapMeshAssetName,mapMeshShapeKey,buildMesh,crc32,type MeshData} from '@turquastra/atlas-workers';
import {syntheticWorld} from '../../../tests/fixtures/synthetic-world.ts';

const KEY='A'.repeat(43),OTHER_KEY='B'.repeat(43),BASE='https://example.invalid/assets/';
const fixture:MeshData={positions:new Float32Array([0,0,1,0,0,1]),regions:new Uint16Array([0,0,0]),indices:new Uint16Array([0,1,2]),vertices:3};

test('CRC-32 matches the standard check value',()=>{assert.equal(crc32(new TextEncoder().encode('123456789')),0xcbf43926);});
test('a real mesh round-trips exactly through the binary format',async()=>{
 const geometry=syntheticWorld();
 const mesh=await buildMesh(geometry.shapes.map(([,d],index)=>({d,index})),{yieldTo:async()=>{}});
 const key=createHash('sha256').update(JSON.stringify(geometry)).digest('base64url');
 const bytes=encodeMapMeshBinary(mesh,key);
 assert.deepEqual([...bytes.subarray(0,8)],[0x41,0x54,0x4d,0x45,0x53,0x48,0x0d,0x0a],'magic is "ATMESH\\r\\n"');
 const back=decodeMapMeshBinary(bytes,key);
 assert.ok(back);
 assert.deepEqual(back.positions,mesh.positions);assert.deepEqual(back.regions,mesh.regions);
 assert.deepEqual(back.indices,mesh.indices);assert.equal(back.vertices,mesh.vertices);
 assert.equal(back.indices.constructor,mesh.indices.constructor);
});
test('meshes above 65535 vertices use 32-bit indices and still round-trip',()=>{
 const vertices=70_000,positions=new Float32Array(vertices*2),regions=new Uint16Array(vertices),indices=new Uint32Array(3*(vertices-2));
 for(let i=0;i<vertices;i++){positions[i*2]=i;positions[i*2+1]=i%7;}
 for(let t=0;t<vertices-2;t++)indices.set([0,t+1,t+2],t*3);
 const mesh={positions,regions,indices,vertices},bytes=encodeMapMeshBinary(mesh,KEY);
 assert.equal(bytes[12],4);
 const back=decodeMapMeshBinary(bytes,KEY);assert.ok(back);assert.ok(back.indices instanceof Uint32Array);
 assert.deepEqual(back.indices,indices);
});
test('corruption, a wrong key or a wrong version is rejected',()=>{
 const bytes=encodeMapMeshBinary(fixture,KEY);
 assert.equal(decodeMapMeshBinary(bytes,OTHER_KEY),undefined);
 const flipped=bytes.slice();flipped[flipped.length-1]^=1;assert.equal(decodeMapMeshBinary(flipped,KEY),undefined,'payload CRC catches a flipped bit');
 const version=bytes.slice();new DataView(version.buffer).setUint16(8,99,true);assert.equal(decodeMapMeshBinary(version,KEY),undefined);
 const truncated=bytes.slice(0,bytes.length-2);assert.equal(decodeMapMeshBinary(truncated,KEY),undefined);
 assert.throws(()=>encodeMapMeshBinary(fixture,'short'),/shape key/);
});
test('missing or malformed prepared meshes fall back to the worker',async t=>{
 const unsupported=encodeMapMeshBinary(fixture,KEY);new DataView(unsupported.buffer).setUint16(8,99,true);
 const cases=[
  ['missing',new Response(null,{status:404})],
  ['corrupt',new Response(new Uint8Array([1,2,3]),{status:200})],
  ['unknown format version',new Response(unsupported as Uint8Array<ArrayBuffer>,{status:200})],
  ['declared size over the limit',new Response(new Uint8Array([1]),{status:200,headers:{'content-length':String(MAP_MESH_MAX_BYTES+1)}})],
 ] as const;
 for(const [name,response] of cases){
  await t.test(name,async()=>{
   let workerCalls=0;
   const result=await loadMapMesh(KEY,async()=>undefined,()=>fetchMapMeshAsset(KEY,BASE,async()=>response),async()=>{workerCalls++;return fixture;});
   assert.equal(result.source,'computed');assert.equal(result.mesh,fixture);assert.equal(workerCalls,1);
  });
 }
});
test('a valid cached mesh is used before the network; a valid prepared mesh before the worker',async()=>{
 let readyCalls=0,workerCalls=0;
 const cached=await loadMapMesh(KEY,async()=>fixture,async()=>{readyCalls++;return undefined;},async()=>{workerCalls++;return fixture;});
 assert.equal(cached.source,'cache');assert.equal(readyCalls,0);assert.equal(workerCalls,0);
 let requested='';
 const prepared=await loadMapMesh(KEY,async()=>undefined,()=>fetchMapMeshAsset(KEY,BASE,async input=>{requested=String(input);return new Response(encodeMapMeshBinary(fixture,KEY) as Uint8Array<ArrayBuffer>);}),async()=>{workerCalls++;return fixture;});
 assert.equal(prepared.source,'prepared');assert.equal(workerCalls,0);
 assert.equal(requested,BASE+mapMeshAssetName(KEY));
});
test('shape keys come from the geometry URL',()=>{
 assert.equal(mapMeshShapeKey(`/data/world.json?v=${KEY}`),KEY);
 assert.equal(mapMeshShapeKey('/data/world.json?v=short'),null);
 assert.equal(mapMeshAssetName('bad'),null);
});
