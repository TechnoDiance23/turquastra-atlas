// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Web Mercator world coordinates, the globe view and screen-space label placement. A world is a square of side
// `width` covering 360° of longitude; `top` crops the polar rows away. crates/atlas-core has the same projection.
export type MapPoint=readonly [number,number];
export type LabelBox=number[];
export interface MapProjection {width:number;top?:number}
export interface MapOverview {scale:number;x:number;y:number}
/** A 2D view: world → CSS pixel is `world * scale + (x, y)`. */
export interface MapView {scale:number;x:number;y:number}

/** Longitude/latitude in degrees → world point. Latitude is clamped to [-80, 84]. */
export function project(lon:number,lat:number,width:number,top=0):MapPoint{
 const y=(1-Math.log(Math.tan(Math.PI/4+Math.max(-80,Math.min(84,lat))*Math.PI/360))/Math.PI)/2*width;
 return [(lon+180)/360*width,y-top];
}
/** World point → [longitude, latitude] in degrees (inverse of `project` inside the clamped range). */
export function unproject(x:number,y:number,width:number,top=0):MapPoint{
 const t=Math.PI*(1-2*(y+top)/width);
 return [x/width*360-180,Math.atan(Math.sinh(t))*180/Math.PI];
}
/** Centre of the globe for a 2D view: the longitude and latitude (radians) under the middle of the screen. */
export function globeCentre(view:MapView,cssW:number,cssH:number,{worldWidth:ww=8192,worldTop:top=0}:{worldWidth?:number;worldTop?:number}={}):{lon:number;lat:number}{
 const wx=(cssW/2-view.x)/view.scale,wy=(cssH/2-view.y)/view.scale,t=1-2*(wy+top)/ww;
 return {lon:wx/ww*2*Math.PI-Math.PI,lat:Math.max(-1.45,Math.min(1.45,2*Math.atan(Math.exp(Math.PI*t))-Math.PI/2))};
}
/**
 * Forward projection that mirrors the globe vertex shader in packages/renderer. Back-hemisphere points return null,
 * because the depth buffer hides them even though their flat-map coordinates may fall inside the view.
 */
export function projectGlobeMarker(point:MapPoint,centreLon:number,centreLat:number,worldWidth:number,worldTop:number,radius:number,screenWidth:number,screenHeight:number):MapPoint|null{
 if(!(worldWidth>0&&radius>0&&screenWidth>0&&screenHeight>0)||!Number.isFinite(centreLon)||!Number.isFinite(centreLat))return null;
 const x=point[0]===worldWidth?0:point[0],lon=x/worldWidth*2*Math.PI-Math.PI,t=1-2*(point[1]+worldTop)/worldWidth;
 const lat=Math.max(-1.562,Math.min(1.562,2*Math.atan(Math.exp(Math.PI*t))-Math.PI/2));
 const dl=lon-centreLon,cl=Math.cos(lat),sl=Math.sin(lat),c0=Math.cos(centreLat),s0=Math.sin(centreLat),cosDl=Math.cos(dl),sinDl=Math.sin(dl);
 const east=cl*sinDl,north=c0*sl-s0*cl*cosDl,depth=s0*sl+c0*cl*cosDl;
 if(depth<=0)return null;
 return [screenWidth/2+east*radius,screenHeight/2-north*radius];
}
/** A view that fits latitudes 80°N to 60°S into a w×h viewport, leaving 55 px above and 35 px below. */
export function overview(geo:MapProjection,w:number,h:number):MapOverview{
 const [,north]=project(0,80,geo.width,geo.top),[,south]=project(0,-60,geo.width,geo.top);
 const scale=Math.min(w/geo.width,(h-90)/(south-north));
 return {scale,x:(w-geo.width*scale)/2,y:55+(h-90-(south-north)*scale)/2-north*scale};
}
/** Reserves a label box unless it overlaps (with padding) a box already reserved. */
export function reserveLabel(box:LabelBox,occupied:LabelBox[],padding=5):boolean{
 if(occupied.some(b=>box[0]<b[2]+padding&&box[2]>b[0]-padding&&box[1]<b[3]+padding&&box[3]>b[1]-padding))return false;
 occupied.push(box);return true;
}
export interface LabelOffset {x:number;y:number}
export interface LabelPlacement extends LabelOffset {box:LabelBox}
/**
 * Tries a small deterministic set of nearby positions before suppressing a label that collides with another one. The
 * caller supplies the shared collision list and viewport in CSS pixels so the device pixel ratio does not matter.
 */
export function reserveLabelAtOffsets(x:number,y:number,width:number,height:number,offsets:readonly LabelOffset[],occupied:LabelBox[],viewportWidth:number,viewportHeight:number,padding=5):LabelPlacement|null{
 if(!(width>0&&height>0&&viewportWidth>0&&viewportHeight>0))return null;
 for(const offset of offsets){
  const px=x+offset.x,py=y+offset.y,box=[px-width/2,py-height/2,px+width/2,py+height/2];
  if(box[0]<0||box[1]<0||box[2]>viewportWidth||box[3]>viewportHeight)continue;
  if(reserveLabel(box,occupied,padding))return {x:px,y:py,box};
 }
 return null;
}
export interface MarkerPoint {key:string;group:string;x:number;y:number}
export interface MarkerCluster<T extends MarkerPoint> {group:string;anchor:T;members:T[]}
/**
 * Clusters screen-space markers of the same group within `radius` pixels of a cluster anchor. Comparing every point to
 * the anchor (rather than to the growing cluster's centroid) bounds the cluster diameter and prevents long chains of
 * distant markers from merging. Stable keys make the result independent of input order.
 */
export function clusterMarkers<T extends MarkerPoint>(points:readonly T[],radius:number):MarkerCluster<T>[]{
 const ordered=points.filter(p=>p.group&&Number.isFinite(p.x)&&Number.isFinite(p.y)).sort((a,b)=>a.group.localeCompare(b.group)||a.key.localeCompare(b.key)||a.y-b.y||a.x-b.x);
 if(!(radius>0&&Number.isFinite(radius)))return ordered.map(p=>({group:p.group,anchor:p,members:[p]}));
 const buckets=new Map<string,MarkerCluster<T>[]>(),clusters:MarkerCluster<T>[]=[];
 const cell=(group:string,x:number,y:number)=>`${group}\u0000${x}\u0000${y}`;
 const radius2=radius*radius;
 for(const point of ordered){
  const cx=Math.floor(point.x/radius),cy=Math.floor(point.y/radius);let closest:MarkerCluster<T>|undefined,best=radius2;
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const cluster of buckets.get(cell(point.group,cx+dx,cy+dy))??[]){
   const distance=(point.x-cluster.anchor.x)**2+(point.y-cluster.anchor.y)**2;
   if(distance<=best){
    if(distance<best||!closest||cluster.anchor.key.localeCompare(closest.anchor.key)<0){closest=cluster;best=distance;}
   }
  }
  if(closest){closest.members.push(point);continue;}
  const cluster={group:point.group,anchor:point,members:[point]};clusters.push(cluster);
  const key=cell(point.group,cx,cy),bucket=buckets.get(key);if(bucket)bucket.push(cluster);else buckets.set(key,[cluster]);
 }
 return clusters.sort((a,b)=>a.anchor.y-b.anchor.y||a.anchor.x-b.anchor.x||a.group.localeCompare(b.group)||a.anchor.key.localeCompare(b.anchor.key));
}
