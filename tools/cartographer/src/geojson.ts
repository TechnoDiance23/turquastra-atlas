// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// GeoJSON (Polygon / MultiPolygon features, WGS 84 longitude/latitude) to the Atlas geometry document: Web Mercator,
// integer world units, delta-encoded "M x y l dx dy … z" paths. The conversion is deterministic: the same input and
// options always give byte-identical output.
import {project,type AtlasGeometry,type AtlasShape} from '@turquastra/atlas-workers';

type Position=[number,number];
type Ring=Position[];
type Polygon=Ring[];
export interface ConvertOptions {
 /** Feature property holding the region id (must be unique). */
 idProperty:string;
 /** World side in units; 65536 keeps coordinates in 16 bits per axis. */
 width?:number;
 /** Properties copied into the sidecar table, in this order. */
 properties?:readonly string[];
 /** Text stored as the document's attribution. */
 attribution?:string;
}
export interface ConvertResult {geometry:AtlasGeometry;properties:Record<string,Record<string,unknown>>;stats:{regions:number;rings:number;points:number;skippedRings:number}}

const isRecord=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v);
function position(v:unknown):Position{
 if(!Array.isArray(v)||typeof v[0]!=='number'||typeof v[1]!=='number'||!Number.isFinite(v[0])||!Number.isFinite(v[1]))throw new TypeError('Invalid GeoJSON position');
 return [v[0],v[1]];
}
const ring=(v:unknown):Ring=>{if(!Array.isArray(v))throw new TypeError('Invalid GeoJSON ring');return v.map(position);};
const polygon=(v:unknown):Polygon=>{if(!Array.isArray(v))throw new TypeError('Invalid GeoJSON polygon');return v.map(ring);};
function polygonsOfGeometry(g:unknown):Polygon[]{
 if(!isRecord(g))throw new TypeError('Feature without geometry');
 if(g.type==='Polygon')return [polygon(g.coordinates)];
 if(g.type==='MultiPolygon'){if(!Array.isArray(g.coordinates))throw new TypeError('Invalid MultiPolygon');return g.coordinates.map(polygon);}
 throw new TypeError(`Unsupported geometry type ${String(g.type)}; only Polygon and MultiPolygon are converted`);
}
/** Area-weighted centroid of a closed ring of world points (falls back to the first point for zero area). */
function centroid(points:readonly Position[]):Position{
 let a=0,cx=0,cy=0;
 for(let i=0,j=points.length-1;i<points.length;j=i++){
  const [x0,y0]=points[j],[x1,y1]=points[i],f=x0*y1-x1*y0;a+=f;cx+=(x0+x1)*f;cy+=(y0+y1)*f;
 }
 return a===0?points[0]:[cx/(3*a),cy/(3*a)];
}
const shoelace=(p:readonly Position[])=>{let s=0;for(let i=0,j=p.length-1;i<p.length;j=i++)s+=p[j][0]*p[i][1]-p[i][0]*p[j][1];return Math.abs(s/2);};

export function convertGeoJson(input:unknown,options:ConvertOptions):ConvertResult{
 if(!isRecord(input)||input.type!=='FeatureCollection'||!Array.isArray(input.features))throw new TypeError('Expected a GeoJSON FeatureCollection');
 const width=options.width??65536;
 if(!Number.isInteger(width)||width<=0)throw new RangeError('width must be a positive integer');
 const top=Math.round(project(0,84,width)[1]),bottom=Math.round(project(0,-80,width)[1]);
 const toWorld=([lon,lat]:Position):Position=>{const [x,y]=project(lon,lat,width,0);return [Math.round(x),Math.round(y)-top];};
 const shapes:AtlasShape[]=[],properties:Record<string,Record<string,unknown>>={},seen=new Set<string>();
 let rings=0,points=0,skippedRings=0;
 for(const [index,feature] of input.features.entries()){
  if(!isRecord(feature)||!isRecord(feature.properties))throw new TypeError(`Feature ${index} has no properties`);
  const id=feature.properties[options.idProperty];
  if(typeof id!=='string'&&typeof id!=='number')throw new TypeError(`Feature ${index} has no ${options.idProperty}`);
  const key=String(id);if(seen.has(key))throw new TypeError(`Duplicate id ${key}`);seen.add(key);
  let d='',largest:Position[]|null=null,largestArea=-1;
  for(const poly of polygonsOfGeometry(feature.geometry))for(const [ringIndex,r] of poly.entries()){
   // Project, round to whole units, drop consecutive duplicates and the closing point.
   const pts:Position[]=[];
   for(const p of r){const q=toWorld(p);const last=pts.at(-1);if(!last||last[0]!==q[0]||last[1]!==q[1])pts.push(q);}
   if(pts.length>1&&pts[0][0]===pts.at(-1)![0]&&pts[0][1]===pts.at(-1)![1])pts.pop();
   if(pts.length<3){skippedRings++;continue;}
   rings++;points+=pts.length;
   let [x,y]=pts[0];
   d+=`M${x} ${y}l`+pts.slice(1).map(([nx,ny])=>{const s=`${nx-x} ${ny-y}`;x=nx;y=ny;return s;}).join(' ')+'z';
   if(ringIndex===0){const area=shoelace(pts);if(area>largestArea){largestArea=area;largest=pts;}}
  }
  if(!d||!largest){skippedRings++;continue;}
  const [lx,ly]=centroid(largest);
  shapes.push([key,d,Math.round(lx),Math.round(ly)]);
  if(options.properties?.length){
   const row:Record<string,unknown>={};for(const p of options.properties)row[p]=feature.properties[p]??null;properties[key]=row;
  }
 }
 const geometry:AtlasGeometry={version:1,width,height:bottom-top,top,shapes};
 if(options.attribution)geometry.attribution=options.attribution;
 return {geometry,properties,stats:{regions:shapes.length,rings,points,skippedRings}};
}
