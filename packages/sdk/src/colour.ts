// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Colours as [r, g, b, a] with components in 0..1, the form the renderer uploads.
export type Rgba=[number,number,number,number];

/** Parses "#rgb", "#rrggbb" or "#rrggbbaa"; returns null for anything else. */
export function parseHexColour(value:string,alpha=1):Rgba|null{
 const m=/^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
 if(!m)return null;
 let hex=m[1];
 if(hex.length===3)hex=hex.split('').map(c=>c+c).join('');
 const n=(i:number)=>parseInt(hex.slice(i,i+2),16)/255;
 return [n(0),n(2),n(4),hex.length===8?n(6)*alpha:alpha];
}
export function toHexColour([r,g,b]:Rgba):string{
 const h=(v:number)=>Math.round(Math.max(0,Math.min(1,v))*255).toString(16).padStart(2,'0');
 return `#${h(r)}${h(g)}${h(b)}`;
}
/** Linear interpolation between two colours in sRGB space. */
export function mixColour(a:Rgba,b:Rgba,t:number):Rgba{
 const k=Math.max(0,Math.min(1,t));
 return [a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k,a[2]+(b[2]-a[2])*k,a[3]+(b[3]-a[3])*k];
}
/** Samples a ramp of evenly spaced stops at t in 0..1. */
export function sampleRamp(stops:readonly Rgba[],t:number):Rgba{
 if(stops.length===0)throw new RangeError('A colour ramp needs at least one stop');
 if(stops.length===1)return [...stops[0]] as Rgba;
 const x=Math.max(0,Math.min(1,t))*(stops.length-1),i=Math.min(stops.length-2,Math.floor(x));
 return mixColour(stops[i],stops[i+1],x-i);
}
