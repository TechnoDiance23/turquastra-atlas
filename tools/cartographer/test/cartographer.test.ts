// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {convertGeoJson} from '../src/geojson.ts';
import {main} from '../src/cli.ts';
import {parseRings,polygonsOf,project,decodeMapMeshBinary} from '@turquastra/atlas-workers';

const square=(lon:number,lat:number,s:number)=>[[lon,lat],[lon+s,lat],[lon+s,lat+s],[lon,lat+s],[lon,lat]];
const collection={type:'FeatureCollection',features:[
 {type:'Feature',properties:{id:'A',name:'Alpha',pop:10},geometry:{type:'Polygon',coordinates:[square(0,0,10),square(3,3,2).reverse()]}},
 {type:'Feature',properties:{id:'B',name:'Beta',pop:20},geometry:{type:'MultiPolygon',coordinates:[[square(20,0,5)],[square(30,0,1)]]}},
]};
test('GeoJSON polygons, holes and multipolygons become Atlas paths',()=>{
 const {geometry,properties,stats}=convertGeoJson(collection,{idProperty:'id',width:65536,properties:['name','pop']});
 assert.equal(stats.regions,2);assert.equal(stats.rings,4);
 assert.equal(geometry.shapes[0][0],'A');
 const polys=polygonsOf(parseRings(geometry.shapes[0][1]));
 assert.equal(polys.length,1);assert.equal(polys[0].holes.length,1,'the inner ring is a hole');
 assert.equal(polygonsOf(parseRings(geometry.shapes[1][1])).length,2);
 const [x,y]=project(0,0,65536,geometry.top);
 assert.deepEqual(parseRings(geometry.shapes[0][1])[0].slice(0,2),[Math.round(x),Math.round(y+geometry.top)-geometry.top]);
 assert.deepEqual(properties.B,{name:'Beta',pop:20});
 assert.equal(geometry.top+geometry.height,Math.round(project(0,-80,65536)[1]));
 assert.deepEqual(convertGeoJson(collection,{idProperty:'id'}),convertGeoJson(collection,{idProperty:'id'}),'deterministic');
});
test('invalid input is rejected with a clear message',()=>{
 assert.throws(()=>convertGeoJson({type:'Feature'},{idProperty:'id'}),/FeatureCollection/);
 assert.throws(()=>convertGeoJson({type:'FeatureCollection',features:[collection.features[0],collection.features[0]]},{idProperty:'id'}),/Duplicate id/);
 assert.throws(()=>convertGeoJson({type:'FeatureCollection',features:[{properties:{id:'x'},geometry:{type:'Point',coordinates:[0,0]}}]},{idProperty:'id'}),/Unsupported geometry/);
});
test('the CLI converts, adds bounds, builds a mesh and verifies checksums',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'cartographer-')),src=join(dir,'in.geojson'),out=join(dir,'world.json');
 writeFileSync(src,JSON.stringify(collection));
 const log=console.log;const lines:string[]=[];console.log=(s:string)=>lines.push(s);
 try{
  assert.equal(await main(['convert',src,'--out',out,'--id','id','--properties','name,pop']),0);
  assert.equal(await main(['bounds',out]),0);
  assert.equal(await main(['mesh',out,'--out-dir',dir,'--globe']),0);
  const summary=JSON.parse(lines[0]) as {outputSha256:string};
  assert.equal(await main(['verify',src,'--sha256',(JSON.parse(lines[0]) as {inputSha256:string}).inputSha256]),0);
  assert.equal(await main(['verify',src,'--sha256','0'.repeat(64)]),1);
  assert.ok(summary.outputSha256);
 }finally{console.log=log;}
 const geometry=JSON.parse(readFileSync(out,'utf8')) as {bounds:number[];shapes:unknown[]};
 assert.equal(geometry.bounds.length,geometry.shapes.length*4);
 const meshInfo=JSON.parse(lines[2]) as {output:string;shapeKey:string;vertices:number};
 assert.ok(readdirSync(dir).includes(meshInfo.output));
 assert.equal(decodeMapMeshBinary(readFileSync(join(dir,meshInfo.output)),meshInfo.shapeKey)?.vertices,meshInfo.vertices);
});
