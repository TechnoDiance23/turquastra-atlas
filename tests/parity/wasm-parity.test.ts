// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// Rust (compiled to WebAssembly) versus TypeScript: every kernel exposed by crates/atlas-wasm must give the same output
// as its TypeScript counterpart. Run `npm run build:wasm` first; the test fails if build/wasm/atlas_wasm.wasm is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 buildMesh,buildMeshWasm,buildGlobeMeshWasm,buildWorkerMesh,deriveAxisLines,refineGlobeMesh,alignGlobeBoundaries,
 boundsOfPath,boundsOfPathWasm,simplifyPath,simplifyPathWasm,initMapWasm,initSpatialIndexWasm,pickRegionIndexWasm,
 spatialIndexBoundsWasm,shadeTerrarium,shadeTerrariumWasm,featherDepthTs,featherDepthWasm,setMapWasmEnabled,
 getMapWasmMetrics,resetMapWasm,sha256Hex,type MapShape,type MeshData,
} from '@turquastra/atlas-workers';
import {RegionIndex} from '@turquastra/atlas-sdk';
import {syntheticWorld} from '../fixtures/synthetic-world.ts';

const bytes=readFileSync(new URL('../../build/wasm/atlas_wasm.wasm',import.meta.url));
const sums=JSON.parse(readFileSync(new URL('../../build/wasm/SHA256SUMS.json',import.meta.url),'utf8')) as Record<string,string>;
const yieldTo=async()=>{};
const same=(a:MeshData,b:MeshData,what:string)=>{
 assert.equal(a.vertices,b.vertices,`${what}: vertices`);
 assert.deepEqual(a.positions,b.positions,`${what}: positions`);
 assert.deepEqual(a.regions,b.regions,`${what}: regions`);
 assert.deepEqual(Array.from(a.indices),Array.from(b.indices),`${what}: indices`);
};

test('integrity: a wrong expected SHA-256 is refused, the right one accepted',async()=>{
 resetMapWasm();
 assert.equal(await initMapWasm(bytes,'0'.repeat(64)),null);
 resetMapWasm();
 assert.equal(await sha256Hex(bytes),sums['atlas_wasm.wasm']);
 assert.ok(await initMapWasm(bytes,sums['atlas_wasm.wasm']));
});

test('mesh, bounds, simplification and spatial index match TypeScript',async()=>{
 resetMapWasm();
 const wasm=await initMapWasm(bytes);assert.ok(wasm);
 const nested:MapShape[]=[
  {d:'M0 0l100 0 0 100 -100 0zM20 20l60 0 0 60 -60 0zM40 40l20 0 0 20 -20 0z',index:0},
  {d:'M200 200l80 0 0 80 -80 0zM220 220l20 0 0 20 -20 0zM320 200l40 0 0 40 -40 0z',index:1},
  {d:'M0 0l5 5z',index:2},{d:'',index:3},
 ];
 same(buildMeshWasm(nested,wasm)!,await buildMesh(nested,{yieldTo}),'nested rings');

 const geometry=syntheticWorld(24,12,65536,11),shapes=geometry.shapes.map(([,d],index)=>({d,index}));
 const ts=await buildMesh(shapes,{yieldTo});
 assert.ok(ts.positions.some(x=>!Number.isInteger(x)),'the fixture has fractional vertices');
 same(buildMeshWasm(shapes,wasm)!,ts,'synthetic world (planar)');

 for(const [,d] of geometry.shapes){
  assert.deepEqual(boundsOfPathWasm(d,wasm),boundsOfPath(d));
  for(const tol of [256,64,16])assert.equal(simplifyPathWasm(d,tol,wasm),simplifyPath(d,tol));
 }
 const count=initSpatialIndexWasm(geometry.width,geometry.height,geometry.top,geometry.shapes,wasm);
 assert.equal(count,geometry.shapes.length);
 const cached=spatialIndexBoundsWasm(count!,wasm);assert.ok(cached);
 geometry.shapes.forEach(([,d],i)=>assert.deepEqual(Array.from(cached.subarray(i*4,i*4+4)),boundsOfPath(d)));
 const index=new RegionIndex(geometry);let hits=0;
 for(let y=3;y<geometry.height;y+=211)for(let x=-geometry.width/4;x<geometry.width*1.25;x+=197){
  const expected=index.pick(x,y);assert.equal(pickRegionIndexWasm(x,y,wasm),expected,`pick (${x}, ${y})`);if(expected>=0)hits++;
 }
 assert.ok(hits>500);
});

test('globe meshes: fused WASM, WASM + TypeScript post-processing and pure TypeScript agree',async()=>{
 resetMapWasm();
 const wasm=await initMapWasm(bytes);assert.ok(wasm);
 const geometry=syntheticWorld(8,4,8192,5),shapes=geometry.shapes.map(([,d],index)=>({d,index}));
 const planar=await buildMesh(shapes,{yieldTo}),axis=deriveAxisLines(planar,256);
 assert.ok(axis.horizontal.size>0&&axis.vertical.size>0,'the fixture has straight shared borders');
 const ts=alignGlobeBoundaries(refineGlobeMesh(planar,axis),axis);
 same(buildGlobeMeshWasm(shapes,wasm,axis)!,ts,'fused WASM globe mesh');
 same(await buildWorkerMesh(shapes,wasm,axis),ts,'buildWorkerMesh with WASM');
 same(await buildWorkerMesh(shapes,null,axis),ts,'buildWorkerMesh without WASM');
});

test('Terrarium shading agrees within one grey level; depth masks agree exactly',async()=>{
 resetMapWasm();
 const wasm=await initMapWasm(bytes);assert.ok(wasm);
 const W=512,H=512,px=new Uint8ClampedArray(W*H*4);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const i=(y*W+x)*4,sea=x<64&&y<64,elev=sea?0:Math.round(800+600*Math.sin(x*.07)*Math.cos(y*.05)+(x+y)*1.5),enc=32768+elev;
  px[i]=(enc>>8)&255;px[i+1]=enc&255;px[i+2]=(x*17+y*31)&255;px[i+3]=255;
 }
 const ts=shadeTerrarium(px,W,H,10,32),rs=shadeTerrariumWasm(px,W,H,10,32,wasm);assert.ok(rs);
 let exact=0,maxDiff=0;for(let i=0;i<ts.length;i++){const d=Math.abs(rs[i]-ts[i]);if(!d)exact++;maxDiff=Math.max(maxDiff,d);}
 assert.ok(maxDiff<=1,`max difference ${maxDiff}`);
 assert.ok(exact/ts.length>.999,`identical bytes ${(exact/ts.length*100).toFixed(3)}%`);

 const mask=new Uint8Array(1024*512*4);
 for(let y=0;y<512;y++)for(let x=0;x<1024;x++){
  const coast=512*(.47+.12*Math.sin(x/83)+.04*Math.sin(x/19)),island=((x-737)**2)/55**2+((y-358)**2)/24**2<1;
  mask[(y*1024+x)*4+3]=y<coast||island?255:0;
 }
 assert.deepEqual(featherDepthWasm(mask,1024,512,wasm),featherDepthTs(mask,1024,512));
 assert.equal(featherDepthWasm(new Uint8Array(4),0,1,wasm),null);
});

test('linear memory stays flat across repeated calls; disabling WASM makes helpers return null',async()=>{
 resetMapWasm();
 const wasm=await initMapWasm(bytes);assert.ok(wasm);
 const tiny=new Uint8ClampedArray(64*64*4),shapes=syntheticWorld(6,3,8192).shapes.map(([,d],index)=>({d,index}));
 shadeTerrariumWasm(tiny,64,64,8,16,wasm);buildMeshWasm(shapes,wasm);
 const before=wasm.memory.buffer.byteLength;
 for(let i=0;i<50;i++){assert.ok(shadeTerrariumWasm(tiny,64,64,8,16,wasm));assert.ok(buildMeshWasm(shapes,wasm));}
 assert.equal(wasm.memory.buffer.byteLength,before);
 setMapWasmEnabled(false);
 assert.equal(buildMeshWasm([{d:'M0 0l10 0 0 10 -10 0z',index:0}]),null);
 setMapWasmEnabled(true);
 assert.equal(getMapWasmMetrics().ready,true);
});
