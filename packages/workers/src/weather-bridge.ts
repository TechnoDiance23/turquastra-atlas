// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Bridge for the procedural storm generator compiled from crates/atlas-weather (`atlas_weather.wasm`). Plain C ABI,
// whole buffers in linear memory; every helper returns null when the module is unavailable so callers can use
// `stormsAt` from storms.ts, which gives the same storms.
import {MASK_COLS,MASK_ROWS,STORM_RECORD,dayOfYear,season,stormsAt,stormsFromRecords,maskLookup,type StormEvent} from './storms.ts';
import {sha256Hex} from './sha256.ts';

export interface WeatherWasmExports {
 memory:WebAssembly.Memory;
 weather_mask_ptr():number;
 weather_mask_len():number;
 weather_set_mask(enabled:number):void;
 weather_storms_at(hour:number,seasonNorth:number,seasonSouth:number):number;
 weather_out_ptr():number;
 weather_hash5(a:number,b:number,c:number,d:number,e:number):number;
 weather_distance_km(lat1:number,lon1:number,lat2:number,lon2:number):number;
 weather_places_alloc(n:number):number;
 weather_near(lat:number,lon:number,km:number):number;
 weather_near_ptr():number;
}

/** Compiles the module from bytes; with `expectedSha256` any other binary is refused. Null on failure. */
export async function initWeatherWasm(bytes:Uint8Array,expectedSha256?:string):Promise<WeatherWasmExports|null>{
 try{
  if(expectedSha256&&await sha256Hex(bytes)!==expectedSha256.toLowerCase())return null;
  const {instance}=await WebAssembly.instantiate(bytes as Uint8Array<ArrayBuffer>,{});
  const e=instance.exports as unknown as WeatherWasmExports;
  return typeof e.weather_storms_at==='function'&&e.weather_mask_len()===MASK_ROWS*MASK_COLS?e:null;
 }catch{return null;}
}

const loadedMask=new WeakMap<WeatherWasmExports,Uint8Array|null>();
/** Raw records from WASM for one hour; null when the mask has the wrong size. */
export function stormRecordsWasm(w:WeatherWasmExports,hour:number,seasonNorth:number,seasonSouth:number,mask:Uint8Array|null):Float64Array|null{
 if(loadedMask.get(w)!==mask){
  if(mask){if(mask.length!==MASK_ROWS*MASK_COLS)return null;new Uint8Array(w.memory.buffer,w.weather_mask_ptr(),mask.length).set(mask);}
  w.weather_set_mask(mask?1:0);loadedMask.set(w,mask);
 }
 const n=w.weather_storms_at(hour,seasonNorth,seasonSouth)>>>0;
 return new Float64Array(w.memory.buffer,w.weather_out_ptr(),n*STORM_RECORD).slice();
}
/** `stormsAt` over a 1° land bitmap, in WASM when `w` is given, otherwise in TypeScript. */
export function stormsAtMask(ms:number,mask:Uint8Array|null,w:WeatherWasmExports|null,day=dayOfYear(ms)):StormEvent[]{
 const rec=w?stormRecordsWasm(w,ms/3_600_000,season(day,true),season(day,false),mask):null;
 return rec?stormsFromRecords(rec):stormsAt(ms,maskLookup(mask),day);
}
