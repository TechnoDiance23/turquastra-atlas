// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {project,unproject,projectGlobeMarker,globeCentre,overview,reserveLabel,reserveLabelAtOffsets,clusterMarkers} from '@turquastra/atlas-workers';

const W=65536;
test('Web Mercator matches the asinh(tan φ) form and inverts',()=>{
 for(let lat=-80;lat<=84;lat+=.5){
  const [,y]=project(10,lat,W),ref=W/2-W/(2*Math.PI)*Math.asinh(Math.tan(lat*Math.PI/180));
  assert.ok(Math.abs(y-ref)<1e-6,`lat ${lat}`);
 }
 assert.deepEqual(project(-180,0,W),[0,W/2]);
 for(const lon of [-179.5,-30,0,45.25,179.9])for(const lat of [-79.9,-12,0,38.5,83.9]){
  const [x,y]=project(lon,lat,W,512),[lon2,lat2]=unproject(x,y,W,512);
  assert.ok(Math.abs(lon-lon2)<1e-9&&Math.abs(lat-lat2)<1e-9);
 }
 assert.deepEqual(project(0,89,W),project(0,84,W),'latitude is clamped');
});
test('globe markers: the centre maps to the screen centre and the far side is hidden',()=>{
 const centre=project(30,20,W),lon=30*Math.PI/180,lat=20*Math.PI/180;
 const p=projectGlobeMarker(centre,lon,lat,W,0,300,800,600);
 assert.ok(p);assert.ok(Math.abs(p[0]-400)<1e-6&&Math.abs(p[1]-300)<1e-6);
 assert.equal(projectGlobeMarker(project(-150,-20,W),lon,lat,W,0,300,800,600),null);
 const east=projectGlobeMarker(project(40,20,W),lon,lat,W,0,300,800,600);assert.ok(east&&east[0]>400);
});
test('globe centre follows the middle of a 2D view',()=>{
 const view={scale:.01,x:400-W/2*.01,y:300-W/2*.01},g=globeCentre(view,800,600,{worldWidth:W});
 assert.ok(Math.abs(g.lon)<1e-9&&Math.abs(g.lat)<1e-9);
 const o=overview({width:W},1200,800);assert.ok(o.scale>0&&o.x>=0);
});
test('labels avoid each other and the viewport edge',()=>{
 const occupied:number[][]=[];
 assert.ok(reserveLabel([0,0,10,10],occupied));assert.ok(!reserveLabel([12,0,20,10],occupied),'padding keeps labels apart');
 const placed=reserveLabelAtOffsets(5,5,10,10,[{x:0,y:0},{x:30,y:0}],occupied,100,100);
 assert.deepEqual(placed&&[placed.x,placed.y],[35,5]);
 assert.equal(reserveLabelAtOffsets(5,5,10,10,[{x:0,y:0}],[],0,100),null);
});
test('markers cluster per group around stable anchors',()=>{
 const pts=[{key:'a',group:'g',x:0,y:0},{key:'b',group:'g',x:5,y:0},{key:'c',group:'g',x:100,y:0},{key:'d',group:'h',x:1,y:0}];
 const clusters=clusterMarkers(pts,10);
 assert.equal(clusters.length,3);
 assert.deepEqual(clusters.find(c=>c.anchor.key==='a')?.members.map(m=>m.key),['a','b']);
 assert.equal(clusterMarkers(pts,0).length,4);
});
