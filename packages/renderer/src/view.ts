// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// View arithmetic for the flat map and the globe: wrapping, zooming about a point and screen -> world conversion.
import {globeCentre,type MapView} from '@turquastra/atlas-workers';

/** Horizontal offsets (CSS pixels) at which to repeat the flat map so a wrapped world fills the viewport. */
export function wrapShifts(view:MapView,cssWidth:number,worldWidth:number):number[]{
 const span=worldWidth*view.scale;if(!(span>0))return [0];
 const first=Math.floor(-view.x/span),last=Math.floor((cssWidth-view.x)/span),out:number[]=[];
 for(let k=first;k<=last;k++)out.push(k*span);
 return out;
}
/** Zooms by `factor` keeping the world point under (cssX, cssY) fixed; scale is clamped to [minScale, maxScale]. */
export function zoomAt(view:MapView,factor:number,cssX:number,cssY:number,minScale:number,maxScale:number):MapView{
 const scale=Math.max(minScale,Math.min(maxScale,view.scale*factor)),k=scale/view.scale;
 return {scale,x:cssX-(cssX-view.x)*k,y:cssY-(cssY-view.y)*k};
}
/**
 * World point under a CSS pixel, for the flat map (`globe` false, x wrapped into [0, worldWidth)) or the globe (null
 * off the sphere). Uses the same projection as the renderer's colour pass.
 */
export function screenToWorld(view:MapView,cssX:number,cssY:number,cssW:number,cssH:number,globe:boolean,worldWidth:number,worldTop=0):[number,number]|null{
 if(!globe){
  const x=(cssX-view.x)/view.scale,y=(cssY-view.y)/view.scale;
  return [x-worldWidth*Math.floor(x/worldWidth),y];
 }
 const g=globeCentre(view,cssW,cssH,{worldWidth,worldTop}),R=worldWidth*view.scale/(2*Math.PI);
 const qx=(cssX-cssW/2)/R,qy=(cssH/2-cssY)/R,rr=qx*qx+qy*qy;
 if(rr>=1)return null;
 const z=Math.sqrt(1-rr),c0=Math.cos(g.lat),s0=Math.sin(g.lat);
 const lat=Math.max(-1.562,Math.min(1.562,Math.asin(Math.max(-1,Math.min(1,qy*c0+z*s0))))),lon=g.lon+Math.atan2(qx,z*c0-qy*s0);
 const fx=lon/(2*Math.PI)+.5;
 return [(fx-Math.floor(fx))*worldWidth,(1-Math.log(Math.tan(Math.PI/4+lat/2))/Math.PI)*worldWidth/2-worldTop];
}
