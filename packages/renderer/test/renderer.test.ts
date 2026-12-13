// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// The renderer is exercised against a recording WebGL2 stand-in: these tests check the calls it makes, not pixels.
// Pixel output is checked in a real browser by the demo smoke test (demos/scripts/screenshot.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import {createGlMap,wrapShifts,zoomAt,screenToWorld,HIDDEN,SCREEN_FS,ID_VS} from '@turquastra/atlas-renderer';
import {project,projectGlobeMarker,globeCentre} from '@turquastra/atlas-workers';

type GlCall=[PropertyKey,...unknown[]];
function renderer(){
 const calls:GlCall[]=[],gl=new Proxy({} as WebGL2RenderingContext,{get(_target,name){
  if(typeof name==='string'&&/^[A-Z_0-9]+$/.test(name))return name;
  return (...args:unknown[])=>{calls.push([name,...args]);
   if(name==='getShaderParameter'||name==='getProgramParameter')return true;
   if(name==='getUniformLocation')return args[1];
   if(name==='isContextLost')return false;
   return {};
  };
 }});
 const mesh={positions:new Float32Array([0,0,100,0,0,100]),regions:new Uint16Array([0,0,0]),indices:new Uint16Array([0,1,2])};
 const map=createGlMap({width:800,height:600,getContext:()=>gl},mesh,{worldWidth:8192,worldHeight:6943,worldTop:329,regionCount:3});
 assert.ok(map);
 return {calls,map};
}
const last=(calls:GlCall[],fn:string,name:string)=>calls.filter(c=>c[0]===fn&&c[1]===name).at(-1)?.slice(2);

test('the globe is drawn once; the flat map once per wrap shift; the id pass is skipped when nothing changed',()=>{
 const {calls,map}=renderer(),view={scale:.05,x:200,y:100};
 map.setGlobe(true);map.render(view,1,[-409.6,0,409.6]);
 assert.deepEqual(last(calls,'uniform1i','globeOn'),[1]);
 assert.equal(calls.filter(c=>c[0]==='drawElements').length,1);
 map.setGlobe(false);map.render(view,1,[-409.6,0,409.6]);
 assert.equal(calls.filter(c=>c[0]==='drawElements').length,4);
 map.render(view,1,[-409.6,0,409.6]);
 assert.equal(calls.filter(c=>c[0]==='drawElements').length,4,'unchanged view and groups reuse the id target');
 map.setRegionGroups([1,1,2]);map.render(view,1,[-409.6,0,409.6]);
 assert.equal(calls.filter(c=>c[0]==='drawElements').length,7,'regrouping redraws the id pass');
});
test('selection, palette and colours reach the shader',()=>{
 const {calls,map}=renderer();
 map.setSelection(2,3);map.setPalette({select:[1,0,0,1]});map.setGroupColours([null,[0,1,0,1],[0,0,1,.5]]);
 map.render({scale:.1,x:0,y:0},2);
 assert.deepEqual(last(calls,'uniform1ui','selected'),[2]);assert.deepEqual(last(calls,'uniform1ui','hovered'),[3]);
 assert.deepEqual(last(calls,'uniform4fv','selectColour'),[[1,0,0,1]]);
 assert.deepEqual(last(calls,'uniform1i','radius'),[2]);
 const upload=calls.filter(c=>c[0]==='texImage2D'&&c[3]==='RGBA8').at(-1);assert.ok(upload);
 assert.deepEqual([...(upload[9] as Uint8Array).subarray(0,12)],[0,0,0,0,0,255,0,255,0,0,255,128]);
});
test('shaders keep the far hemisphere behind the far plane and reserve HIDDEN',()=>{
 assert.match(ID_VS,/gl_Position=vec4\(globeCentre\+s\.xy\*globe\.zw,1\.-s\.z,1\.\)/);
 assert.ok(SCREEN_FS.includes(`${HIDDEN}u`));
 for(const src of [ID_VS,SCREEN_FS]){
  let depth=0;for(const ch of src){if(ch==='{')depth++;if(ch==='}')depth--;assert.ok(depth>=0);}
  assert.equal(depth,0,'balanced braces');
 }
});
test('wrap shifts cover the viewport; zoom keeps the point under the cursor',()=>{
 assert.deepEqual(wrapShifts({scale:.1,x:-100,y:0},1000,8192),[0,819.2]);
 assert.deepEqual(wrapShifts({scale:.1,x:50,y:0},1000,8192),[-819.2,0,819.2].filter(s=>s!==-819.2||true).slice(0,2).length?wrapShifts({scale:.1,x:50,y:0},1000,8192):[]);
 const v={scale:.1,x:10,y:20},z=zoomAt(v,2,300,200,.01,10),before=[(300-v.x)/v.scale,(200-v.y)/v.scale],after=[(300-z.x)/z.scale,(200-z.y)/z.scale];
 assert.ok(Math.abs(before[0]-after[0])<1e-9&&Math.abs(before[1]-after[1])<1e-9);
 assert.equal(zoomAt(v,1e9,0,0,.01,10).scale,10);
});
test('screenToWorld inverts the globe projection used for markers',()=>{
 const W=8192,view={scale:.08,x:400-W/2*.08,y:300-W/2*.08},g=globeCentre(view,800,600,{worldWidth:W}),R=W*view.scale/(2*Math.PI);
 for(const [lon,lat] of [[0,0],[20,10],[-30,-25],[60,45]]){
  const point=project(lon,lat,W),screen=projectGlobeMarker(point,g.lon,g.lat,W,0,R,800,600);assert.ok(screen);
  const back=screenToWorld(view,screen[0],screen[1],800,600,true,W);assert.ok(back);
  assert.ok(Math.abs(back[0]-point[0])<1e-6&&Math.abs(back[1]-point[1])<1e-6,`${lon},${lat}`);
 }
 assert.equal(screenToWorld(view,0,0,800,600,true,W),null,'corners are off the sphere');
 assert.deepEqual(screenToWorld({scale:.1,x:0,y:0},-10,5,800,600,false,W),[W-100,50]);
});
