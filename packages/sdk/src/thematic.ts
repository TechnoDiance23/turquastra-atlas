// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Thematic layers: developer-supplied values per region, classified into colours for the renderer. Atlas ships no
// thematic data of its own; the caller decides what a layer means and where its values come from.
import {parseHexColour,sampleRamp,type Rgba} from './colour.ts';

export type NumericClassification='quantile'|'equal-interval';
export interface NumericLayer {kind:'numeric';values:ReadonlyMap<string,number>;classes?:number;method?:NumericClassification;ramp?:readonly string[]}
export interface CategoricalLayer {kind:'categorical';values:ReadonlyMap<string,string>;colours:Readonly<Record<string,string>>}
export type ThematicLayer=NumericLayer|CategoricalLayer;
export interface LegendEntry {label:string;colour:Rgba}
export interface ThematicResult {colours:(Rgba|null)[];legend:LegendEntry[];breaks:number[]}

/** A neutral sequential ramp (light to dark teal) used when a numeric layer names none. */
export const DEFAULT_RAMP=Object.freeze(['#e8f6f4','#a6dfd8','#5cc3b8','#1fb5a8','#14837a','#0b4f4a']);

/** Class breaks (upper bounds, ascending, length = classes) for finite values. */
export function classBreaks(values:readonly number[],classes:number,method:NumericClassification):number[]{
 const sorted=values.filter(Number.isFinite).slice().sort((a,b)=>a-b);
 const n=Math.max(1,Math.floor(classes));
 if(sorted.length===0)return [];
 if(method==='equal-interval'){
  const min=sorted[0],max=sorted[sorted.length-1],step=(max-min)/n;
  return Array.from({length:n},(_,i)=>i===n-1?max:min+step*(i+1));
 }
 // Quantile: the value at the upper edge of each equal-count bucket (nearest-rank).
 return Array.from({length:n},(_,i)=>sorted[Math.min(sorted.length-1,Math.ceil((i+1)*sorted.length/n)-1)]);
}
/** Index of the first break not below the value (the last class for anything above). */
export function classOf(value:number,breaks:readonly number[]):number{
 for(let i=0;i<breaks.length;i++)if(value<=breaks[i])return i;
 return breaks.length-1;
}
const fmt=(v:number)=>Math.abs(v)>=1e6?`${(v/1e6).toFixed(1)}M`:Math.abs(v)>=1e3?`${(v/1e3).toFixed(1)}k`:String(+v.toFixed(2));

/**
 * Colours for every region id in `regionIds` (null where the layer has no value, so the renderer uses its default
 * land colour), plus a legend and, for numeric layers, the class breaks.
 */
export function applyThematicLayer(regionIds:readonly string[],layer:ThematicLayer):ThematicResult{
 if(layer.kind==='categorical'){
  const palette=new Map<string,Rgba>();
  for(const [name,hex] of Object.entries(layer.colours)){const c=parseHexColour(hex);if(!c)throw new TypeError(`Invalid colour for category ${name}: ${hex}`);palette.set(name,c);}
  const colours=regionIds.map(id=>{const v=layer.values.get(id);return v===undefined?null:palette.get(v)??null;});
  return {colours,legend:[...palette].map(([label,colour])=>({label,colour})),breaks:[]};
 }
 const classes=Math.max(1,Math.min(12,Math.floor(layer.classes??5)));
 const stops=(layer.ramp??DEFAULT_RAMP).map(h=>{const c=parseHexColour(h);if(!c)throw new TypeError(`Invalid ramp colour: ${h}`);return c;});
 const breaks=classBreaks([...layer.values.values()],classes,layer.method??'quantile');
 const classColours=breaks.map((_,i)=>sampleRamp(stops,breaks.length===1?1:i/(breaks.length-1)));
 const colours=regionIds.map(id=>{const v=layer.values.get(id);return v===undefined||!Number.isFinite(v)||!breaks.length?null:classColours[classOf(v,breaks)];});
 let lower=Math.min(...[...layer.values.values()].filter(Number.isFinite));
 const legend=breaks.map((upper,i)=>{const entry={label:`${fmt(lower)} – ${fmt(upper)}`,colour:classColours[i]};lower=upper;return entry;});
 return {colours,legend,breaks};
}
