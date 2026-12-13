// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// A self-contained pipeline in Node.js: a small GeoJSON collection is converted to Atlas geometry, triangulated for the
// globe (WebAssembly if build/wasm exists, otherwise TypeScript), encoded as a mesh binary and decoded again.
//   node --conditions=atlas-source examples/node-pipeline.ts
import {createHash} from 'node:crypto';
import {existsSync,readFileSync} from 'node:fs';
import {buildMesh,buildWorkerMesh,deriveAxisLines,decodeMapMeshBinary,encodeMapMeshBinary,initMapWasm} from '@turquastra/atlas-workers';
import {convertGeoJson} from '../tools/cartographer/src/geojson.ts';

const square=(lon:number,lat:number,s:number)=>[[lon,lat],[lon+s,lat],[lon+s,lat+s],[lon,lat+s],[lon,lat]];
const collection={type:'FeatureCollection',features:[
 {type:'Feature',properties:{id:'west'},geometry:{type:'Polygon',coordinates:[square(-20,0,20)]}},
 {type:'Feature',properties:{id:'east'},geometry:{type:'Polygon',coordinates:[square(0,0,20),square(5,5,5).reverse()]}},
]};
const {geometry}=convertGeoJson(collection,{idProperty:'id'});
const wasmPath=new URL('../build/wasm/atlas_wasm.wasm',import.meta.url);
const wasm=existsSync(wasmPath)?await initMapWasm(readFileSync(wasmPath)):null;
const shapes=geometry.shapes.map(([,d],index)=>({d,index}));
const axis=deriveAxisLines(await buildMesh(shapes),256);
const mesh=await buildWorkerMesh(shapes,wasm,axis);
const key=createHash('sha256').update(JSON.stringify(geometry)).digest('base64url');
const bytes=encodeMapMeshBinary(mesh,key),back=decodeMapMeshBinary(bytes,key);
console.log(JSON.stringify({regions:shapes.length,backend:wasm?'wasm':'typescript',vertices:mesh.vertices,triangles:mesh.indices.length/3,binaryBytes:bytes.byteLength,roundTrip:back?.vertices===mesh.vertices}));
