// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Turquastra Atlas demo: loads Natural Earth country outlines converted by the cartographer, triangulates them with the
// WebAssembly module in Web Workers, draws them with the WebGL2 renderer and wires up pan, zoom, globe, selection,
// thematic layers, procedural storms and a terrain-shading panel. Everything runs in the browser; there is no server.
import {createGlMap,wrapShifts,zoomAt,screenToWorld,type GlMap,type Rgba} from '@turquastra/atlas-renderer';
import {applyThematicLayer,createRegionIndex,buildMeshInWorkers,toHexColour,type MeshWorkerLike,type RegionPicker,type ThematicLayer} from '@turquastra/atlas-sdk';
import {
 validateGeometry,initMapWasm,initWeatherWasm,buildMeshWasm,buildMesh,deriveAxisLines,buildWorkerMesh,overview,
 projectGlobeMarker,globeCentre,stormsAtMask,MASK_ROWS,MASK_COLS,shadeTerrariumWasm,shadeTerrarium,encodeTerrarium,
 meshWorkerCount,project,type MapShape,type MapView,type MeshData,type StormEvent,
} from '@turquastra/atlas-workers';

type Properties=Record<string,{NAME:string;CONTINENT:string;POP_EST:number|null;POP_YEAR:number|null;GDP_MD:number|null;GDP_YEAR:number|null;INCOME_GRP:string|null}>;
const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const status=$('status'),canvas=$<HTMLCanvasElement>('map'),overlay=$<HTMLCanvasElement>('overlay');
const setStatus=(text:string)=>{status.textContent=text;};
const engine:Record<string,string>={};
const showEngine=()=>{$('engine').innerHTML=Object.entries(engine).map(([k,v])=>`<dt>${k}</dt><dd>${v}</dd>`).join('');};
const fmtInt=(n:number)=>n.toLocaleString('en-US');

async function loadJson<T>(url:string):Promise<T>{const r=await fetch(url);if(!r.ok)throw new Error(`${url}: HTTP ${r.status}`);return await r.json() as T;}

async function buildGlobeMesh(shapes:MapShape[],wasmUrl:string,wasmSha256:string,wasm:Awaited<ReturnType<typeof initMapWasm>>):Promise<{mesh:MeshData;how:string}>{
 const t0=performance.now();
 const planar=buildMeshWasm(shapes,wasm)??await buildMesh(shapes);
 const axis=deriveAxisLines(planar,256);
 if(typeof Worker!=='undefined'){
  try{
   const workers=Math.max(1,meshWorkerCount());
   const mesh=await buildMeshInWorkers(shapes,()=>new Worker('mesh-worker.js',{type:'module'}) as unknown as MeshWorkerLike,{workers,wasmUrl,wasmSha256,axis});
   return {mesh,how:`${workers} Web Worker${workers>1?'s':''}, ${(performance.now()-t0).toFixed(0)} ms`};
  }catch(error){console.warn('Worker mesh build failed; building on the main thread',error);}
 }
 const mesh=await buildWorkerMesh(shapes,wasm,axis);
 return {mesh,how:`main thread, ${(performance.now()-t0).toFixed(0)} ms`};
}

function syntheticTerrain(size:number):Uint8ClampedArray{
 const px=new Uint8ClampedArray(size*size*4);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const u=x/size-.5,v=y/size-.5,r=Math.hypot(u,v*1.2);
  const ridges=420*Math.sin(x*.09)*Math.cos(y*.07)+260*Math.sin((x+2*y)*.031)+140*Math.cos((3*x-y)*.05);
  const h=Math.max(-60,2200*(1-r*2.4)+ridges);
  const [R,G,B]=encodeTerrarium(Math.round(h));const i=(y*size+x)*4;px[i]=R;px[i+1]=G;px[i+2]=B;px[i+3]=255;
 }
 return px;
}

async function main(){
 if(!canvas.getContext('webgl2')){setStatus('This browser does not provide WebGL2, which the Atlas renderer requires.');return;}
 setStatus('Loading geometry and WebAssembly…');
 const [geometryRaw,properties,sums]=await Promise.all([loadJson<unknown>('data/world.json'),loadJson<Properties>('data/world.properties.json'),loadJson<Record<string,string>>('wasm/SHA256SUMS.json')]);
 const geometry=validateGeometry(geometryRaw),ids=geometry.shapes.map(s=>s[0]);
 const wasmUrl=new URL('wasm/atlas_wasm.wasm',location.href).href;
 const wasm=await initMapWasm(wasmUrl,sums['atlas_wasm.wasm']);
 const weatherBytes=new Uint8Array(await (await fetch('wasm/atlas_weather.wasm')).arrayBuffer());
 const weather=await initWeatherWasm(weatherBytes,sums['atlas_weather.wasm']);
 engine['WebAssembly']=wasm?'loaded, SHA-256 verified':'unavailable (TypeScript fallback)';
 engine['Regions']=String(geometry.shapes.length);
 setStatus('Triangulating…');
 const shapes:MapShape[]=geometry.shapes.map(([,d],index)=>({d,index}));
 const {mesh,how}=await buildGlobeMesh(shapes,wasmUrl,sums['atlas_wasm.wasm'],wasm);
 engine['Mesh']=`${fmtInt(mesh.vertices)} vertices, ${fmtInt(mesh.indices.length/3)} triangles`;
 engine['Mesh build']=how;
 const picker:RegionPicker=createRegionIndex(geometry,wasm);
 engine['Hit testing']=picker.backend==='wasm'?'WebAssembly spatial index':'TypeScript spatial index';

 const map:GlMap|null=createGlMap(canvas,mesh,{worldWidth:geometry.width,worldHeight:geometry.height,worldTop:geometry.top,regionCount:shapes.length});
 if(!map){setStatus('Could not create a WebGL2 context.');return;}
 map.setPalette({sea:[.055,.165,.29,1],land:[.86,.89,.9,1],border:[.043,.122,.227,.85],coast:[.02,.07,.13,.5],select:[.949,.647,.255,1],graticule:[1,1,1,0]});

 let cssW=0,cssH=0,dpr=1,view:MapView={scale:1,x:0,y:0},globe=false,selected=0,hovered=0,dirty=true,showStorms=false,storms:StormEvent[]=[];
 const home=()=>{view=overview(geometry,cssW,cssH);};
 const resize=()=>{
  const rect=canvas.getBoundingClientRect();dpr=Math.min(2,window.devicePixelRatio||1);
  const first=!cssW;cssW=rect.width;cssH=rect.height;
  for(const c of [canvas,overlay]){c.width=Math.round(cssW*dpr);c.height=Math.round(cssH*dpr);}
  if(first)home();dirty=true;
 };
 new ResizeObserver(resize).observe(canvas);resize();
 const minScale=()=>overview(geometry,cssW,cssH).scale*.6,maxScale=.5;
 // Entering the globe zooms so the sphere fills most of the shorter side of the viewport.
 const setGlobe=(on:boolean)=>{
  globe=on;map.setGlobe(on);
  if(on){const target=.42*Math.min(cssW,cssH)*2*Math.PI/geometry.width;if(view.scale<target)view=zoomAt(view,target/view.scale,cssW/2,cssH/2,minScale(),maxScale);}
  dirty=true;
 };

 const ctx=overlay.getContext('2d')!;
 const drawOverlay=()=>{
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,cssW,cssH);
  if(!showStorms)return;
  const g=globeCentre(view,cssW,cssH,{worldWidth:geometry.width,worldTop:geometry.top}),R=geometry.width*view.scale/(2*Math.PI);
  for(const s of storms){
   const p=project(s.lon,s.lat,geometry.width,geometry.top);
   const radiusPx=globe?s.radiusKm/6371*R:s.radiusKm/40075*geometry.width/Math.cos(s.lat*Math.PI/180)*view.scale;
   const points=globe?[projectGlobeMarker(p,g.lon,g.lat,geometry.width,geometry.top,R,cssW,cssH)]:wrapShifts(view,cssW,geometry.width).map(sh=>[p[0]*view.scale+view.x+sh,p[1]*view.scale+view.y] as const);
   for(const q of points){
    if(!q)continue;
    const colour=s.kind==='tropical'?'242,165,65':'245,247,250';
    const grad=ctx.createRadialGradient(q[0],q[1],0,q[0],q[1],Math.max(2,radiusPx));
    grad.addColorStop(0,`rgba(${colour},${.25+.5*s.intensity})`);grad.addColorStop(1,`rgba(${colour},0)`);
    ctx.fillStyle=grad;ctx.beginPath();ctx.arc(q[0],q[1],Math.max(2,radiusPx),0,Math.PI*2);ctx.fill();
   }
  }
 };
 const frame=()=>{
  if(dirty){dirty=false;map.setSelection(selected,hovered);map.render(view,dpr,wrapShifts(view,cssW,geometry.width));drawOverlay();}
  requestAnimationFrame(frame);
 };
 requestAnimationFrame(frame);

 // Interaction: drag to pan, wheel to zoom, click to select, hover to highlight.
 let drag:{x:number;y:number;moved:number}|null=null;
 const regionAt=(x:number,y:number)=>{const w=screenToWorld(view,x,y,cssW,cssH,globe,geometry.width,geometry.top);return w?picker.pick(w[0],w[1]):-1;};
 const local=(e:PointerEvent|WheelEvent)=>{const r=canvas.getBoundingClientRect();return [e.clientX-r.left,e.clientY-r.top] as const;};
 canvas.addEventListener('pointerdown',e=>{const [x,y]=local(e);drag={x,y,moved:0};canvas.setPointerCapture(e.pointerId);canvas.classList.add('dragging');});
 canvas.addEventListener('pointermove',e=>{
  const [x,y]=local(e);
  if(drag){view={...view,x:view.x+x-drag.x,y:view.y+y-drag.y};drag.moved+=Math.abs(x-drag.x)+Math.abs(y-drag.y);drag.x=x;drag.y=y;dirty=true;return;}
  const h=regionAt(x,y)+1;if(h!==hovered){hovered=h;dirty=true;}
 });
 canvas.addEventListener('pointerup',e=>{
  const [x,y]=local(e),click=drag&&drag.moved<4;drag=null;canvas.classList.remove('dragging');
  if(!click)return;
  const index=regionAt(x,y);selected=index+1;dirty=true;describe(index);
 });
 canvas.addEventListener('wheel',e=>{
  e.preventDefault();const [x,y]=local(e),f=Math.exp(-e.deltaY*.0015);
  view=globe?zoomAt(view,f,cssW/2,cssH/2,minScale(),maxScale):zoomAt(view,f,x,y,minScale(),maxScale);dirty=true;
 },{passive:false});
 for(const input of document.querySelectorAll<HTMLInputElement>('input[name=view]'))input.addEventListener('change',()=>{setGlobe(input.value==='globe'&&input.checked);});
 $<HTMLInputElement>('graticule').addEventListener('change',e=>{map.setPalette({graticule:[1,1,1,(e.target as HTMLInputElement).checked?.28:0]});dirty=true;});
 $('reset').addEventListener('click',()=>{home();dirty=true;});

 // Thematic layers from Natural Earth attributes.
 const describe=(index:number)=>{
  const el=$('selection');
  if(index<0){el.textContent='Open water or no data.';return;}
  const id=ids[index],p=properties[id];
  el.innerHTML=`<strong>${p?.NAME??id}</strong> (${id})<br>Continent: ${p?.CONTINENT??'–'}<br>Population estimate: ${p?.POP_EST!=null?fmtInt(p.POP_EST):'–'}${p?.POP_YEAR?` (${p.POP_YEAR})`:''}<br>GDP: ${p?.GDP_MD!=null?`${fmtInt(p.GDP_MD)} million USD`:'–'}${p?.GDP_YEAR?` (${p.GDP_YEAR})`:''}`;
 };
 const layers:Record<string,()=>ThematicLayer|null>={
  none:()=>null,
  pop:()=>({kind:'numeric',classes:6,method:'quantile',values:new Map(ids.flatMap(id=>{const v=properties[id]?.POP_EST;return typeof v==='number'&&v>0?[[id,v] as [string,number]]:[];}))}),
  gdp:()=>({kind:'numeric',classes:6,method:'quantile',ramp:['#fdf1dc','#f7cf8a','#f2a541','#c9782a','#8a4d1a','#4f2a0d'],values:new Map(ids.flatMap(id=>{const v=properties[id]?.GDP_MD;return typeof v==='number'&&v>0?[[id,v] as [string,number]]:[];}))}),
  continent:()=>({kind:'categorical',values:new Map(ids.map(id=>[id,properties[id]?.CONTINENT??''])),colours:{'Africa':'#e3a857','Asia':'#d7735f','Europe':'#6f9bd1','North America':'#7cbf8e','South America':'#b4d36b','Oceania':'#1fb5a8','Antarctica':'#e8eef3','Seven seas (open ocean)':'#9aa7b4'}}),
  income:()=>({kind:'categorical',values:new Map(ids.map(id=>[id,properties[id]?.INCOME_GRP??''])),colours:{'1. High income: OECD':'#0b4f4a','2. High income: nonOECD':'#14837a','3. Upper middle income':'#1fb5a8','4. Lower middle income':'#a6dfd8','5. Low income':'#e8f6f4'}}),
 };
 const applyLayer=(name:string)=>{
  const layer=layers[name]?.()??null,legend=$('legend');
  if(!layer){map.setGroupColours([]);legend.innerHTML='';dirty=true;return;}
  const result=applyThematicLayer(ids,layer);
  map.setGroupColours([null,...result.colours]);
  legend.innerHTML=result.legend.map(e=>`<li><span class="swatch" style="background:${toHexColour(e.colour as Rgba)}"></span>${e.label}</li>`).join('');
  dirty=true;
 };
 $<HTMLSelectElement>('layer').addEventListener('change',e=>applyLayer((e.target as HTMLSelectElement).value));
 const initial=new URLSearchParams(location.search);
 if(initial.get('layer')&&layers[initial.get('layer')!]){$<HTMLSelectElement>('layer').value=initial.get('layer')!;applyLayer(initial.get('layer')!);}

 // Procedural storms over a 1° land mask sampled from the country outlines.
 const mask=new Uint8Array(MASK_ROWS*MASK_COLS);
 for(let row=0;row<MASK_ROWS;row++)for(let col=0;col<MASK_COLS;col++){
  const lat=row-92+.5,lon=col-180+.5;
  if(lat<-80){mask[row*MASK_COLS+col]=1;continue;}
  if(lat>84)continue;
  const [x,y]=project(lon,lat,geometry.width,geometry.top);if(picker.pick(x,y)>=0)mask[row*MASK_COLS+col]=1;
 }
 const updateStorms=()=>{storms=stormsAtMask(Date.now(),mask,weather);engine['Storms']=`${storms.length} synthetic systems (${weather?'WebAssembly':'TypeScript'})`;showEngine();dirty=true;};
 $<HTMLInputElement>('storms').addEventListener('change',e=>{showStorms=(e.target as HTMLInputElement).checked;updateStorms();});
 if(initial.get('storms')==='1'){$<HTMLInputElement>('storms').checked=true;showStorms=true;}
 updateStorms();setInterval(updateStorms,60_000);
 if(initial.get('view')==='globe'){setGlobe(true);document.querySelector<HTMLInputElement>('input[value=globe]')!.checked=true;}

 // Terrain shading panel.
 const size=256,dem=syntheticTerrain(size),tc=$<HTMLCanvasElement>('terrain').getContext('2d')!;
 const t0=performance.now(),viaWasm=shadeTerrariumWasm(dem,size,size,20,64,wasm),tWasm=performance.now()-t0;
 const t1=performance.now(),viaTs=shadeTerrarium(dem,size,size,20,64),tTs=performance.now()-t1;
 const shaded=viaWasm??viaTs;let maxDiff=0;if(viaWasm)for(let i=0;i<viaTs.length;i++)maxDiff=Math.max(maxDiff,Math.abs(viaWasm[i]-viaTs[i]));
 tc.putImageData(new ImageData(shaded,size,size),0,0);
 $('terrain-stats').textContent=viaWasm?`256×256 px: WebAssembly ${tWasm.toFixed(1)} ms, TypeScript ${tTs.toFixed(1)} ms in this browser; largest per-channel difference ${maxDiff}.`:`256×256 px shaded in TypeScript (${tTs.toFixed(1)} ms).`;
 showEngine();
 setStatus('Drag to pan, scroll to zoom, click a country to select it.');
 document.body.dataset.ready='true';
}
main().catch(error=>{console.error(error);setStatus(`Failed to start: ${error instanceof Error?error.message:String(error)}`);document.body.dataset.ready='error';});
