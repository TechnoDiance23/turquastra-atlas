// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHexColour,toHexColour,sampleRamp,classBreaks,classOf,applyThematicLayer,RegionIndex,createRegionIndex,buildMeshInWorkers,type MeshWorkerLike} from '@turquastra/atlas-sdk';
import {buildMesh,buildWorkerMesh,inside,parseRings,type MapShape,type MeshData} from '@turquastra/atlas-workers';
import {syntheticWorld} from '../../../tests/fixtures/synthetic-world.ts';

test('colours parse, format and interpolate',()=>{
 assert.deepEqual(parseHexColour('#1FB5A8'),[0x1f/255,0xb5/255,0xa8/255,1]);
 assert.deepEqual(parseHexColour('fff'),[1,1,1,1]);
 assert.equal(parseHexColour('teal'),null);
 assert.equal(toHexColour([0x0b/255,0x1f/255,0x3a/255,1]),'#0b1f3a');
 assert.deepEqual(sampleRamp([[0,0,0,1],[1,1,1,1]],.5),[.5,.5,.5,1]);
});
test('class breaks: quantile and equal interval',()=>{
 const values=[1,2,3,4,5,6,7,8,9,10];
 assert.deepEqual(classBreaks(values,5,'quantile'),[2,4,6,8,10]);
 assert.deepEqual(classBreaks(values,3,'equal-interval'),[4,7,10]);
 assert.equal(classOf(4.5,[2,4,6]),2);assert.equal(classOf(99,[2,4,6]),2);
 assert.deepEqual(classBreaks([NaN],3,'quantile'),[]);
});
test('thematic layers colour regions and leave missing values to the default',()=>{
 const ids=['a','b','c','d'];
 const numeric=applyThematicLayer(ids,{kind:'numeric',values:new Map([['a',1],['b',5],['c',10]]),classes:3,ramp:['#000000','#ffffff']});
 assert.equal(numeric.colours[3],null);
 assert.deepEqual(numeric.colours[0],[0,0,0,1]);assert.deepEqual(numeric.colours[2],[1,1,1,1]);
 assert.equal(numeric.legend.length,3);
 const categorical=applyThematicLayer(ids,{kind:'categorical',values:new Map([['a','x'],['b','y'],['c','z']]),colours:{x:'#ff0000',y:'#00ff00'}});
 assert.deepEqual(categorical.colours,[[1,0,0,1],[0,1,0,1],null,null]);
 assert.throws(()=>applyThematicLayer(ids,{kind:'categorical',values:new Map(),colours:{x:'nope'}}),/Invalid colour/);
});
test('the TypeScript region index agrees with a brute-force even-odd test',()=>{
 const geometry=syntheticWorld(12,6,8192),index=new RegionIndex(geometry),rings=geometry.shapes.map(([,d])=>parseRings(d));
 let hits=0;
 for(let y=1;y<geometry.height;y+=37)for(let x=1;x<geometry.width;x+=37){
  let expected=-1;
  for(let i=rings.length-1;i>=0;i--){if(rings[i].filter(r=>inside(r,x,y)).length%2===1){expected=i;break;}}
  assert.equal(index.pick(x,y),expected,`(${x}, ${y})`);if(expected>=0)hits++;
 }
 assert.ok(hits>1000);
 assert.equal(index.pick(geometry.width+100,100),index.pick(100,100),'x wraps around the world');
 assert.equal(createRegionIndex(geometry,null).backend,'typescript');
});
test('parallel mesh building through stand-in workers yields the same triangles as a single build',async()=>{
 const shapes:MapShape[]=syntheticWorld(10,5,8192).shapes.map(([,d],index)=>({d,index}));
 const createWorker=():MeshWorkerLike=>{
  const received:MapShape[]=[];let listener:((e:{data:unknown})=>void)|null=null;
  return {
   addEventListener:(_type,l)=>{listener=l;},
   postMessage:message=>{
    const m=message as {shapes:MapShape[];done:boolean};received.push(...m.shapes);
    if(m.done)void buildWorkerMesh(received,null).then(mesh=>listener?.({data:{type:'mesh',mesh}}));
   },
   terminate:()=>{},
  };
 };
 // Globe post-processing appends new vertices per run, so vertex order differs from a single build; the triangles
 // (coordinates and region of each corner) must be the same set.
 const triangles=(m:MeshData)=>{const out:string[]=[];for(let i=0;i<m.indices.length;i+=3){
  out.push([0,1,2].map(k=>{const v=m.indices[i+k];return `${m.positions[v*2]},${m.positions[v*2+1]},${m.regions[v]}`;}).join(' '));}
  return out.sort();};
 const whole:MeshData=await buildWorkerMesh(shapes,null);
 const merged=await buildMeshInWorkers(shapes,createWorker,{workers:3,chunkSize:7});
 assert.equal(merged.indices.length,whole.indices.length);
 assert.deepEqual(triangles(merged),triangles(whole));
 assert.ok((await buildMesh(shapes,{yieldTo:async()=>{}})).vertices<=whole.vertices);
});
