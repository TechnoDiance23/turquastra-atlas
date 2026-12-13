#!/usr/bin/env node
// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// atlas-cartographer: reproducible geometry pipeline steps. Every command takes explicit input and output paths and
// prints a JSON summary (including SHA-256 checksums) so a pipeline run can be recorded and repeated.
//
//   convert <in.geojson> --out <geometry.json> --id <property> [--width 65536] [--properties A,B,C] [--attribution T]
//   bounds  <geometry.json> [--out <file>]                 add per-shape bounds to a geometry document
//   mesh    <geometry.json> --out-dir <dir> [--wasm <atlas_wasm.wasm>] [--globe]
//   verify  <file> --sha256 <hex>                          exit 1 unless the file has this SHA-256
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {boundsOf,buildMesh,buildWorkerMesh,deriveAxisLines,encodeMapMeshBinary,initMapWasm,mapMeshAssetName,validateGeometry,type MapShape} from '@turquastra/atlas-workers';
import {convertGeoJson} from './geojson.ts';

const sha256=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
function flags(args:string[]):{positional:string[];opts:Map<string,string|true>}{
 const positional:string[]=[],opts=new Map<string,string|true>();
 for(let i=0;i<args.length;i++){
  const a=args[i];
  if(a.startsWith('--')){const next=args[i+1];if(next!==undefined&&!next.startsWith('--')){opts.set(a.slice(2),next);i++;}else opts.set(a.slice(2),true);}
  else positional.push(a);
 }
 return {positional,opts};
}
const need=(opts:Map<string,string|true>,name:string):string=>{const v=opts.get(name);if(typeof v!=='string')throw new Error(`--${name} is required`);return v;};

export async function main(argv:string[]):Promise<number>{
 const [command,...rest]=argv,{positional,opts}=flags(rest);
 if(command==='convert'){
  const input=positional[0];if(!input)throw new Error('convert needs an input GeoJSON file');
  const raw=readFileSync(input),out=need(opts,'out');
  const width=opts.has('width')?Number(need(opts,'width')):undefined;
  const properties=typeof opts.get('properties')==='string'?(opts.get('properties') as string).split(',').filter(Boolean):[];
  const result=convertGeoJson(JSON.parse(raw.toString('utf8')),{idProperty:need(opts,'id'),width,properties,attribution:typeof opts.get('attribution')==='string'?opts.get('attribution') as string:undefined});
  const json=JSON.stringify(result.geometry);writeFileSync(out,json);
  let propertiesFile:string|null=null;
  if(properties.length){propertiesFile=out.replace(/\.json$/,'')+'.properties.json';writeFileSync(propertiesFile,JSON.stringify(result.properties));}
  console.log(JSON.stringify({command,input:basename(input),inputSha256:sha256(raw),output:basename(out),outputSha256:sha256(json),propertiesFile:propertiesFile&&basename(propertiesFile),...result.stats}));
  return 0;
 }
 if(command==='bounds'){
  const input=positional[0];if(!input)throw new Error('bounds needs a geometry file');
  const geometry=validateGeometry(JSON.parse(readFileSync(input,'utf8')));
  geometry.bounds=Array.from(boundsOf(geometry));
  const out=typeof opts.get('out')==='string'?opts.get('out') as string:input,json=JSON.stringify(geometry);
  writeFileSync(out,json);console.log(JSON.stringify({command,output:basename(out),outputSha256:sha256(json),shapes:geometry.shapes.length}));
  return 0;
 }
 if(command==='mesh'){
  const input=positional[0];if(!input)throw new Error('mesh needs a geometry file');
  const raw=readFileSync(input),geometry=validateGeometry(JSON.parse(raw.toString('utf8')));
  const shapes:MapShape[]=geometry.shapes.map(([,d],index)=>({d,index}));
  const wasmPath=opts.get('wasm'),wasm=typeof wasmPath==='string'?await initMapWasm(readFileSync(wasmPath)):null;
  if(typeof wasmPath==='string'&&!wasm)throw new Error(`could not load ${wasmPath}`);
  const yieldTo=async()=>{};
  const mesh=opts.has('globe')?await buildWorkerMesh(shapes,wasm,deriveAxisLines(await buildMesh(shapes,{yieldTo}),256)):await buildMesh(shapes,{yieldTo});
  const shapeKey=createHash('sha256').update(raw).digest('base64url'),bytes=encodeMapMeshBinary(mesh,shapeKey);
  const dir=need(opts,'out-dir');mkdirSync(dir,{recursive:true});
  const name=mapMeshAssetName(shapeKey)!;writeFileSync(join(dir,name),bytes);
  console.log(JSON.stringify({command,output:name,shapeKey,outputSha256:sha256(bytes),bytes:bytes.byteLength,vertices:mesh.vertices,triangles:mesh.indices.length/3,globe:opts.has('globe'),backend:wasm?'wasm':'typescript'}));
  return 0;
 }
 if(command==='verify'){
  const input=positional[0];if(!input)throw new Error('verify needs a file');
  const actual=sha256(readFileSync(input)),expected=need(opts,'sha256').toLowerCase();
  console.log(JSON.stringify({command,file:basename(input),expected,actual,ok:actual===expected}));
  return actual===expected?0:1;
 }
 console.error('usage: atlas-cartographer <convert|bounds|mesh|verify> … (see tools/cartographer/README.md)');
 return 2;
}

if(import.meta.url===`file://${process.argv[1]}`||process.argv[1]?.endsWith('/cli.ts')){
 main(process.argv.slice(2)).then(code=>{process.exitCode=code;},error=>{console.error(error instanceof Error?error.message:error);process.exitCode=1;});
}
