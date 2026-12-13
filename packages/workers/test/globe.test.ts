// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {refineGlobeMesh,alignGlobeBoundaries,deriveAxisLines,encodeAxisLines,buildMesh,splitShapes,mergeMeshes,meshWorkerCount,buildWorkerMesh,type MeshData,type MapShape} from '@turquastra/atlas-workers';
import {syntheticWorld} from '../../../tests/fixtures/synthetic-world.ts';

const tri=(positions:number[]):MeshData=>({positions:new Float32Array(positions),regions:new Uint16Array(positions.length/2).fill(7),indices:new Uint16Array([0,1,2]),vertices:positions.length/2});
test('refinement splits each long edge once and keeps region ids (same numbers as the Rust unit test)',()=>{
 const refined=refineGlobeMesh(tri([0,0,512,0,512,512]));
 assert.deepEqual([...refined.positions],[0,0,512,0,512,512,256,0,512,256,256,256]);
 assert.deepEqual([...refined.regions],[7,7,7,7,7,7]);
 assert.deepEqual([...refined.indices],[0,3,5,3,1,4,5,4,2,3,4,5]);
});
test('boundary alignment inserts integer points along an axis line (same numbers as the Rust unit test)',()=>{
 const aligned=alignGlobeBoundaries(tri([0,0,3,0,0,2]),{horizontal:new Set([0]),vertical:new Set()});
 assert.deepEqual([...aligned.positions],[0,0,3,0,0,2,1,0,2,0,1,Math.fround(2/3)]);
 assert.deepEqual([...aligned.indices],[5,0,3,5,3,4,5,4,1,5,1,2,5,2,0]);
});
test('axis lines are derived from long straight edges and encoded for WASM',async()=>{
 const mesh=await buildMesh([{d:'M0 0l512 0 0 10 -512 0z',index:0}],{yieldTo:async()=>{}});
 const axis=deriveAxisLines(mesh,256);
 assert.deepEqual([...axis.horizontal],[0,10]);assert.deepEqual([...axis.vertical],[]);
 const bytes=encodeAxisLines(axis);assert.ok(bytes);
 assert.deepEqual([...new Uint32Array(bytes.buffer)],[2,0,10]);
 assert.equal(encodeAxisLines({horizontal:new Set([1.5]),vertical:new Set()}),null);
});
test('shards: every shape once, in order; merged runs equal a single build',async()=>{
 const shapes:MapShape[]=syntheticWorld(16,8).shapes.map(([,d],index)=>({d,index}));
 for(const n of [1,2,3,4,7]){
  const parts=splitShapes(shapes,n);
  assert.equal(parts.length,Math.min(n,shapes.length));assert.ok(parts.every(p=>p.length>0));
  assert.deepEqual(parts.flat().map(s=>s.index),shapes.map(s=>s.index));
 }
 assert.deepEqual(splitShapes(shapes.slice(0,2),4).map(p=>p.length),[1,1]);
 assert.equal(meshWorkerCount(1,16),1);assert.equal(meshWorkerCount(4,16),2);assert.equal(meshWorkerCount(16,4),1);assert.equal(meshWorkerCount(16,undefined),1);
 const yieldTo=async()=>{},whole=await buildMesh(shapes,{yieldTo});
 for(const n of [2,3,4]){
  const merged=mergeMeshes(await Promise.all(splitShapes(shapes,n).map(p=>buildMesh(p,{yieldTo}))));
  assert.deepEqual(merged.positions,whole.positions);assert.deepEqual(merged.regions,whole.regions);assert.deepEqual(merged.indices,whole.indices);
 }
});
test('the globe-ready TypeScript build is watertight along shared straight borders',async()=>{
 const geometry=syntheticWorld(8,4,8192);
 const shapes=geometry.shapes.map(([,d],index)=>({d,index}));
 const planar=await buildMesh(shapes,{yieldTo:async()=>{}}),axis=deriveAxisLines(planar,256);
 const mesh=await buildWorkerMesh(shapes,null,axis);
 assert.ok(mesh.vertices>planar.vertices);
 const key=(i:number)=>`${mesh.positions[i*2]},${mesh.positions[i*2+1]}`,count=new Map<string,number>();
 for(let i=0;i<mesh.indices.length;i+=3)for(let e=0;e<3;e++){
  const a=key(mesh.indices[i+e]),b=key(mesh.indices[i+(e+1)%3]),k=a<b?`${a}|${b}`:`${b}|${a}`;count.set(k,(count.get(k)??0)+1);
 }
 // Straight-sided blocks share their borders with each other: every such border edge must be used twice or lie on
 // the outline of the union, never split differently on the two sides.
 const blockCell=8192/8;let open=0;
 for(const [k,n] of count){
  if(n!==1)continue;
  const [[ax,ay],[bx,by]]=k.split('|').map(p=>p.split(',').map(Number));
  const onGrid=(ay===by&&ay%blockCell===0)||(ax===bx&&ax%blockCell===0);
  if(onGrid&&ax>0&&bx>0&&ax<8192&&bx<8192&&ay>0&&by>0&&ay<4096&&by<4096){
   // An interior grid edge used once is fine only when the neighbouring cell is not a block (a blob or water).
   const mx=(ax+bx)/2,my=(ay+by)/2,cells=ay===by?[[mx,my-1],[mx,my+1]]:[[mx-1,my],[mx+1,my]];
   const isBlock=(x:number,y:number)=>{const i=Math.floor(x/blockCell),j=Math.floor(y/blockCell);return (i*7+j*3)%5===4;};
   if(cells.every(([x,y])=>isBlock(x,y)))open++;
  }
 }
 assert.equal(open,0,'no cracks between adjacent straight-sided regions');
});
