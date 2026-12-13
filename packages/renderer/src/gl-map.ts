// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// WebGL2 map renderer. The mesh (all regions as triangles) is uploaded once; every frame is two passes:
//  1. id pass: each region is drawn into an integer texture holding its group id (0 = water / nothing);
//  2. colour pass: a full-screen pass reads those ids, colours each pixel from a small per-group colour table and draws
//     a border wherever a nearby pixel belongs to another group or to the water.
// Recolouring, regrouping or selecting only rewrites a small texture; the mesh is never rebuilt. The id pass is skipped
// when neither the view nor the grouping changed since the last frame.
import {globeCentre,type MapView} from '@turquastra/atlas-workers';
import {HIDDEN,ID_FS,ID_VS,SCREEN_FS,SCREEN_VS} from './shaders.ts';

export {HIDDEN};
export type Rgba=[number,number,number,number];
export interface GlCanvas {width:number;height:number;getContext(contextId:'webgl2',options?:WebGLContextAttributes):WebGL2RenderingContext|null}
export interface GlMesh {positions:Float32Array;regions:Uint16Array;indices:Uint16Array|Uint32Array}
export interface GlMapOptions {worldWidth:number;worldHeight:number;worldTop?:number;regionCount:number}
export interface GlPalette {sea:Rgba;land:Rgba;hidden:Rgba;border:Rgba;coast:Rgba;select:Rgba;hover:Rgba;graticule:Rgba}
export const DEFAULT_PALETTE:Readonly<GlPalette>=Object.freeze<GlPalette>({
 sea:[.043,.122,.227,1],land:[.86,.88,.85,1],hidden:[.35,.38,.42,1],border:[.12,.15,.18,.9],
 coast:[.05,.1,.16,.45],select:[.949,.647,.255,1],hover:[1,1,1,1],graticule:[1,1,1,0],
});

function shader(gl:WebGL2RenderingContext,type:number,src:string):WebGLShader{
 const s=gl.createShader(type);if(!s)throw new Error('WebGL shader could not be created');
 gl.shaderSource(s,src);gl.compileShader(s);
 if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(String(gl.getShaderInfoLog(s)));
 return s;
}
function program(gl:WebGL2RenderingContext,vs:string,fs:string):WebGLProgram{
 const p=gl.createProgram();gl.attachShader(p,shader(gl,gl.VERTEX_SHADER,vs));gl.attachShader(p,shader(gl,gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);
 if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw new Error(String(gl.getProgramInfoLog(p)));
 return p;
}
let glSupport:boolean|null=null;
/** True when this browser can create a WebGL2 context. */
export function supportsGl():boolean{
 if(glSupport!==null)return glSupport;
 try{glSupport=typeof document!=='undefined'&&!!document.createElement('canvas').getContext('webgl2');}catch{glSupport=false;}
 return glSupport;
}

/**
 * Creates the renderer, or returns null when WebGL2 is unavailable. `regionCount` is the number of region indices the
 * mesh uses; `worldWidth`/`worldHeight`/`worldTop` describe the Atlas geometry the mesh was built from.
 */
export function createGlMap(canvas:GlCanvas,mesh:GlMesh,{worldWidth,worldHeight,worldTop=0,regionCount}:GlMapOptions){
 const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,preserveDrawingBuffer:false});
 if(!gl)return null;
 const idProgram=program(gl,ID_VS,ID_FS),screenProgram=program(gl,SCREEN_VS,SCREEN_FS);
 const uCache=new Map<string,WebGLUniformLocation|null>();
 const u=(p:WebGLProgram,name:string)=>{
  const k=(p===idProgram?'i:':'s:')+name;let loc=uCache.get(k);
  if(loc===undefined){loc=gl.getUniformLocation(p,name);uCache.set(k,loc);}
  return loc;
 };
 const nearest=()=>{for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST);};
 const vao=gl.createVertexArray();gl.bindVertexArray(vao);
 const posBuf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,posBuf);gl.bufferData(gl.ARRAY_BUFFER,mesh.positions,gl.STATIC_DRAW);
 const posLoc=gl.getAttribLocation(idProgram,'pos');gl.enableVertexAttribArray(posLoc);gl.vertexAttribPointer(posLoc,2,gl.FLOAT,false,0,0);
 const regBuf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,regBuf);gl.bufferData(gl.ARRAY_BUFFER,mesh.regions,gl.STATIC_DRAW);
 const regLoc=gl.getAttribLocation(idProgram,'region');gl.enableVertexAttribArray(regLoc);gl.vertexAttribIPointer(regLoc,1,gl.UNSIGNED_SHORT,0,0);
 const idxBuf=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,idxBuf);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
 const indexType=mesh.indices instanceof Uint32Array?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT,indexCount=mesh.indices.length;
 gl.bindVertexArray(null);
 const rows=(n:number)=>Math.max(1,Math.ceil(n/1024));
 // Region index -> group id. By default every region is its own group (index + 1), so borders separate all regions.
 const regionTex=gl.createTexture(),regionData=new Uint32Array(1024*rows(regionCount));
 for(let i=0;i<regionCount;i++)regionData[i]=Math.min(HIDDEN-1,i+1);
 gl.bindTexture(gl.TEXTURE_2D,regionTex);gl.texImage2D(gl.TEXTURE_2D,0,gl.R32UI,1024,rows(regionCount),0,gl.RED_INTEGER,gl.UNSIGNED_INT,regionData);nearest();
 const colourTex=gl.createTexture();
 gl.bindTexture(gl.TEXTURE_2D,colourTex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1024,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4096));nearest();
 const idTex=gl.createTexture(),fbo=gl.createFramebuffer();let fboW=0,fboH=0;
 const ensureTarget=()=>{
  if(fboW===canvas.width&&fboH===canvas.height)return;
  fboW=canvas.width;fboH=canvas.height;
  gl.bindTexture(gl.TEXTURE_2D,idTex);gl.texImage2D(gl.TEXTURE_2D,0,gl.R32UI,fboW,fboH,0,gl.RED_INTEGER,gl.UNSIGNED_INT,null);nearest();
  gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,idTex,0);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
 };
 let palette:GlPalette={...DEFAULT_PALETTE},selected=0,hovered=0,globe=false,graticuleStep=15,lastKey='',idsDirty=true;
 const readback=new Uint32Array(4);
 return {
  /** Region index -> group id (1…65534; 0 draws the region as water, HIDDEN draws it with the hidden colour). */
  setRegionGroups(groups:ArrayLike<number>){
   idsDirty=true;regionData.fill(0);regionData.set(Array.from(groups).slice(0,regionData.length));
   gl.bindTexture(gl.TEXTURE_2D,regionTex);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,1024,rows(regionCount),gl.RED_INTEGER,gl.UNSIGNED_INT,regionData);
  },
  /** Fill colour per group id (index = group id). Null or fully transparent entries use the palette's land colour. */
  setGroupColours(colours:readonly (Rgba|null)[]){
   const colourRows=rows(colours.length),data=new Uint8Array(1024*colourRows*4);
   colours.forEach((c,i)=>{if(c)data.set(c.map(v=>Math.round(Math.max(0,Math.min(1,v))*255)),i*4);});
   gl.bindTexture(gl.TEXTURE_2D,colourTex);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1024,colourRows,0,gl.RGBA,gl.UNSIGNED_BYTE,data);
  },
  setPalette(p:Partial<GlPalette>){palette={...palette,...p};},
  /** Selected and hovered group ids (0 or null for none). */
  setSelection(sel:number|null|undefined,hov:number|null|undefined){selected=sel||0;hovered=hov||0;},
  setGlobe(on:boolean){globe=!!on;},
  /** Graticule spacing in degrees; the palette's graticule alpha switches it on. */
  setGraticule(stepDegrees:number){graticuleStep=Math.max(1,stepDegrees);},
  /**
   * Draws one frame. `view` maps world to CSS pixels; `shifts` are horizontal offsets in CSS pixels at which the flat
   * map is repeated (see `wrapShifts`). The globe ignores shifts.
   */
  render(view:MapView,dpr:number,shifts:readonly number[]=[0]){
   ensureTarget();
   const W=canvas.width,H=canvas.height,key=`${globe}|${view.scale}|${view.x}|${view.y}|${W}|${H}|${shifts.join(',')}`;
   const g=globeCentre(view,W/dpr,H/dpr,{worldWidth,worldTop}),R=worldWidth*view.scale*dpr/(2*Math.PI);
   if(key!==lastKey||idsDirty){
    lastKey=key;idsDirty=false;
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.viewport(0,0,W,H);
    gl.clearBufferuiv(gl.COLOR,0,new Uint32Array([0,0,0,0]));
    // No depth buffer is needed: the far hemisphere is pushed beyond the far clip plane by the vertex shader.
    gl.useProgram(idProgram);gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,regionTex);gl.uniform1i(u(idProgram,'regionIds'),0);
    gl.uniform2f(u(idProgram,'scale'),2*view.scale*dpr/W,-2*view.scale*dpr/H);
    gl.uniform1i(u(idProgram,'globeOn'),globe?1:0);gl.uniform1f(u(idProgram,'worldW'),worldWidth);gl.uniform1f(u(idProgram,'worldTopW'),worldTop);
    gl.uniform4f(u(idProgram,'globe'),g.lon,g.lat,2*R/W,2*R/H);gl.uniform2f(u(idProgram,'globeCentre'),0,0);
    for(const shift of globe?[0]:shifts){
     gl.uniform2f(u(idProgram,'offset'),2*(view.x+shift)*dpr/W-1,1-2*view.y*dpr/H);
     gl.drawElements(gl.TRIANGLES,indexCount,indexType,0);
    }
    gl.bindVertexArray(null);
   }
   gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.viewport(0,0,W,H);
   gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
   gl.useProgram(screenProgram);
   gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,idTex);gl.uniform1i(u(screenProgram,'ids'),0);
   gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,colourTex);gl.uniform1i(u(screenProgram,'colours'),1);
   gl.uniform4fv(u(screenProgram,'seaColour'),palette.sea);gl.uniform4fv(u(screenProgram,'landColour'),palette.land);
   gl.uniform4fv(u(screenProgram,'hiddenColour'),palette.hidden);gl.uniform4fv(u(screenProgram,'borderColour'),palette.border);
   gl.uniform4fv(u(screenProgram,'coastColour'),palette.coast);gl.uniform4fv(u(screenProgram,'selectColour'),palette.select);
   gl.uniform4fv(u(screenProgram,'hoverColour'),palette.hover);gl.uniform4fv(u(screenProgram,'graticuleColour'),palette.graticule);
   gl.uniform1i(u(screenProgram,'graticuleOn'),palette.graticule[3]>0?1:0);gl.uniform1f(u(screenProgram,'graticuleStep'),graticuleStep);
   gl.uniform1ui(u(screenProgram,'selected'),selected);gl.uniform1ui(u(screenProgram,'hovered'),hovered);
   gl.uniform1i(u(screenProgram,'radius'),Math.max(1,Math.min(2,Math.round(dpr))));
   gl.uniform2f(u(screenProgram,'pxScale'),view.scale*dpr,view.scale*dpr);gl.uniform2f(u(screenProgram,'pxOffset'),view.x*dpr,view.y*dpr);
   gl.uniform2f(u(screenProgram,'worldSize'),worldWidth,worldHeight);gl.uniform1f(u(screenProgram,'canvasHeight'),H);gl.uniform1f(u(screenProgram,'worldTop'),worldTop);
   gl.uniform1i(u(screenProgram,'globeOn'),globe?1:0);gl.uniform4f(u(screenProgram,'globeView'),g.lon,g.lat,W/2,H/2);gl.uniform1f(u(screenProgram,'globeR'),R);
   gl.drawArrays(gl.TRIANGLES,0,3);
  },
  /** Group id under a device pixel of the last rendered frame (0 for water or outside), read from the id target. */
  groupAt(deviceX:number,deviceY:number):number{
   if(!fboW||deviceX<0||deviceY<0||deviceX>=fboW||deviceY>=fboH)return 0;
   gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
   gl.readPixels(Math.floor(deviceX),fboH-1-Math.floor(deviceY),1,1,gl.RGBA_INTEGER,gl.UNSIGNED_INT,readback);
   gl.bindFramebuffer(gl.FRAMEBUFFER,null);
   return readback[0];
  },
  lost:()=>gl.isContextLost(),
  dispose(){
   for(const b of [posBuf,regBuf,idxBuf])gl.deleteBuffer(b);
   for(const t of [regionTex,colourTex,idTex])gl.deleteTexture(t);
   gl.deleteFramebuffer(fbo);gl.deleteVertexArray(vao);gl.deleteProgram(idProgram);gl.deleteProgram(screenProgram);
  },
 };
}
export type GlMap=NonNullable<ReturnType<typeof createGlMap>>;
