// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// TypeScript versus WebAssembly timings for the main kernels on the synthetic test world and, when present, on the
// demo's Natural Earth geometry (demos/dist/data/world.json). Prints a Markdown table; numbers depend on the machine.
//   npm run build:wasm && node --conditions=atlas-source benchmarks/kernels.bench.ts
import {existsSync,readFileSync} from 'node:fs';
import {cpus} from 'node:os';
import {buildMesh,buildMeshWasm,buildGlobeMeshWasm,deriveAxisLines,refineGlobeMesh,alignGlobeBoundaries,initMapWasm,initSpatialIndexWasm,pickRegionIndexWasm,shadeTerrarium,shadeTerrariumWasm,featherDepthTs,featherDepthWasm,validateGeometry,type AtlasGeometry} from '@turquastra/atlas-workers';
import {RegionIndex} from '@turquastra/atlas-sdk';
import {syntheticWorld} from '../tests/fixtures/synthetic-world.ts';

const wasm=await initMapWasm(readFileSync(new URL('../build/wasm/atlas_wasm.wasm',import.meta.url)));
if(!wasm)throw new Error('build the WASM module first: npm run build:wasm');
const median=(fn:()=>unknown,runs=7)=>{const t:number[]=[];for(let i=0;i<runs;i++){const s=performance.now();fn();t.push(performance.now()-s);}t.sort((a,b)=>a-b);return t[runs>>1];};
const medianAsync=async(fn:()=>Promise<unknown>,runs=7)=>{const t:number[]=[];for(let i=0;i<runs;i++){const s=performance.now();await fn();t.push(performance.now()-s);}t.sort((a,b)=>a-b);return t[runs>>1];};
const rows:string[]=[];
const row=(name:string,ts:number,rs:number)=>rows.push(`| ${name} | ${ts.toFixed(2)} | ${rs.toFixed(2)} | ${(ts/rs).toFixed(1)}× |`);
const yieldTo=async()=>{};
async function geometryBench(label:string,g:AtlasGeometry){
 const shapes=g.shapes.map(([,d],index)=>({d,index}));
 row(`${label}: planar mesh`,await medianAsync(()=>buildMesh(shapes,{slice:1e9,yieldTo})),median(()=>buildMeshWasm(shapes,wasm)));
 const planar=await buildMesh(shapes,{yieldTo}),axis=deriveAxisLines(planar,256);
 row(`${label}: globe mesh`,await medianAsync(async()=>alignGlobeBoundaries(refineGlobeMesh(await buildMesh(shapes,{yieldTo}),axis),axis),3),median(()=>buildGlobeMeshWasm(shapes,wasm,axis),3));
 const index=new RegionIndex(g),pts:[number,number][]=[];for(let i=0;i<20000;i++)pts.push([(i*7919)%g.width,(i*104729)%g.height]);
 initSpatialIndexWasm(g.width,g.height,g.top,g.shapes,wasm);
 row(`${label}: 20,000 point picks`,median(()=>{for(const [x,y] of pts)index.pick(x,y);}),median(()=>{for(const [x,y] of pts)pickRegionIndexWasm(x,y,wasm);}));
}
await geometryBench('synthetic 24×12',syntheticWorld(24,12,65536));
const demo=new URL('../demos/dist/data/world.json',import.meta.url);
if(existsSync(demo))await geometryBench('Natural Earth 110m (177 regions)',validateGeometry(JSON.parse(readFileSync(demo,'utf8'))));
const W=512,H=512,px=new Uint8ClampedArray(W*H*4);
for(let i=0;i<W*H;i++){const e=32768+Math.round(800+600*Math.sin(i%W*.07)*Math.cos(Math.floor(i/W)*.05));px[i*4]=e>>8;px[i*4+1]=e&255;px[i*4+3]=255;}
row('Terrarium hillshade 512×512',median(()=>shadeTerrarium(px,W,H,10,32)),median(()=>shadeTerrariumWasm(px,W,H,10,32,wasm)));
const mask=new Uint8Array(1024*512*4);for(let i=0;i<1024*512;i++)mask[i*4+3]=(i%1024)<512+200*Math.sin(Math.floor(i/1024)/40)?255:0;
row('depth mask 1024×512',median(()=>featherDepthTs(mask,1024,512)),median(()=>featherDepthWasm(mask,1024,512,wasm)));
console.log(`Node ${process.version}, ${cpus()[0]?.model??'unknown CPU'} (${cpus().length} logical CPUs), median of 7 runs (3 for globe meshes)\n`);
console.log('| Kernel | TypeScript ms | WebAssembly ms | Ratio |\n|---|---|---|---|\n'+rows.join('\n'));
