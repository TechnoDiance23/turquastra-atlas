// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
// The storm generator in crates/atlas-weather (compiled to WebAssembly) against the TypeScript reference.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initWeatherWasm,stormsAt,stormsAtMask,maskLookup,landMaskCell,hash,distanceKm,MASK_ROWS,MASK_COLS} from '@turquastra/atlas-workers';

const bytes=readFileSync(new URL('../../build/wasm/atlas_weather.wasm',import.meta.url));
// A deterministic land bitmap: blobs of 1° cells around pseudo-random points.
function sampleMask(seed:number):Uint8Array{
 const m=new Uint8Array(MASK_ROWS*MASK_COLS);
 for(let t=0;t<400;t++){
  const lat=Math.floor(hash(seed,t,1)%140)-70,lon=Math.floor(hash(seed,t,2)%360)-180;
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){const i=landMaskCell(lat+dy,lon+dx);if(i>=0)m[i]=1;}
 }
 return m;
}
test('WASM storms are identical to the TypeScript generator across hours, seasons and land masks',async()=>{
 const w=await initWeatherWasm(bytes);assert.ok(w);
 const masks=[null,sampleMask(1),sampleMask(7),new Uint8Array(MASK_ROWS*MASK_COLS).fill(1)];
 let compared=0;
 for(const mask of masks){
  const isLand=maskLookup(mask);
  for(let i=0;i<300;i++){
   const ms=Date.UTC(2020,0,1)+hash(i,99)%(8*365*24)*3_600_000+hash(i,98)%3_600_000;
   for(const day of [undefined,hash(i,97)%365,45,258]){
    assert.deepEqual(stormsAtMask(ms,mask,w,day),stormsAt(ms,isLand,day),`ms=${ms} day=${day}`);
    compared+=stormsAt(ms,isLand,day).length;
   }
  }
 }
 assert.ok(compared>10_000,`compared ${compared} storms`);
});
test('Rust hash and distance agree with TypeScript',async()=>{
 const w=await initWeatherWasm(bytes);assert.ok(w);
 for(let i=0;i<2000;i++){
  const xs=[hash(i,1)%7,hash(i,2)%2,hash(i,3)%24,(hash(i,4)|0),hash(i,5)%10] as const;
  assert.equal(w.weather_hash5(...xs)>>>0,hash(...xs));
  const a=[hash(i,6)%180-90,hash(i,7)%360-180,hash(i,8)%180-90,hash(i,9)%360-180] as const;
  assert.ok(Math.abs(w.weather_distance_km(...a)-distanceKm(...a))<1e-6);
 }
 assert.equal(await initWeatherWasm(bytes,'0'.repeat(64)),null,'a wrong expected SHA-256 is refused');
});
