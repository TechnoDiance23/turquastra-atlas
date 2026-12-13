// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {earcut,deviation,parseRings,polygonsOf,buildMesh,boundsOfPath,simplifyPath,validateGeometry} from '@turquastra/atlas-workers';
import {syntheticWorld} from '../../../tests/fixtures/synthetic-world.ts';

const yieldTo=async()=>{};
test('ear clipping covers a polygon with a hole exactly',()=>{
 const data=[0,0,10,0,10,10,0,10,3,3,3,7,7,7,7,3],holes=[4],tri=earcut(data,holes,2);
 assert.equal(tri.length%3,0);assert.equal(deviation(data,holes,2,tri),0);
 assert.equal(tri.length/3,8,'a square with a square hole becomes eight triangles');
 assert.deepEqual(earcut([0,0,1,1,2,2],null,2),[],'a zero-area shape produces no triangles');
});
test('simple polygons give n-2 triangles; polygons with h holes give n+2h-2',()=>{
 for(const n of [3,5,17,90,300]){
  const data:number[]=[];for(let i=0;i<n;i++){const a=i/n*Math.PI*2,r=i%2?600:1000;data.push(Math.round(r*Math.cos(a)),Math.round(r*Math.sin(a)));}
  const tri=earcut(data);assert.equal(tri.length/3,n-2);assert.ok(deviation(data,null,2,tri)<1e-12);
 }
 const outer=[0,0,100,0,100,100,0,100],hole1=[10,10,10,30,30,30,30,10],hole2=[60,60,60,80,80,80,80,60];
 const data=[...outer,...hole1,...hole2],tri=earcut(data,[4,8]);
 assert.equal(tri.length/3,12+4-2);assert.equal(deviation(data,[4,8],2,tri),0);
});
test('rings nest even-odd: inside one other ring is a hole, inside two is an island again',()=>{
 const rings=parseRings('M0 0l100 0 0 100 -100 0zM20 20l60 0 0 60 -60 0zM40 40l20 0 0 20 -20 0z');
 assert.equal(rings.length,3);
 const polys=polygonsOf(rings);
 assert.equal(polys.length,2,'the outer ring and the island in the lake are separate polygons');
 const outer=polys.find(p=>p.outer[0]===0);assert.ok(outer);
 assert.equal(outer.holes.length,1);
});
test('a synthetic world triangulates with near-zero area deviation',async()=>{
 const geometry=validateGeometry(syntheticWorld());
 let polygons=0,off=0;
 for(const [,d] of geometry.shapes)for(const p of polygonsOf(parseRings(d))){
  polygons++;const data=p.outer.slice(),holes:number[]=[];for(const h of p.holes){holes.push(data.length/2);data.push(...h);}
  if(deviation(data,holes,2,earcut(data,holes,2))>1e-9)off++;
 }
 assert.equal(off,0,`${off}/${polygons} polygons deviate`);
 const mesh=await buildMesh(geometry.shapes.map(([,d],index)=>({d,index})),{yieldTo});
 assert.equal(mesh.positions.length,mesh.vertices*2);assert.equal(mesh.regions.length,mesh.vertices);
 assert.ok(mesh.indices.length>0&&mesh.indices.length%3===0);
 assert.ok(mesh.indices.every(i=>i<mesh.vertices));
 assert.equal(new Set(mesh.regions).size,geometry.shapes.length);
});
test('path bounds and simplification',()=>{
 assert.deepEqual(boundsOfPath('M10 20l30 0 0 40 -30 0zM100 5l1 1 -1 1z'),[10,5,101,60]);
 assert.equal(simplifyPath('M0 0l1 0 99 0 0 100 -100 0z',10),'M0 0L100 0L100 100L0 100Z');
 assert.equal(simplifyPath('M0 0l1 1z',10),'');
});
test('geometry validation names the problem',()=>{
 assert.throws(()=>validateGeometry({version:1,width:0,height:1,top:0,shapes:[]}),/positive/);
 assert.throws(()=>validateGeometry({version:1,width:1,height:1,top:0,shapes:[['a','M0 0']]}),/shape 0/);
});
