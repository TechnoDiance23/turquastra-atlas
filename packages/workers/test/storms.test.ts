// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {stormsAt,hash,distanceKm,maskLookup,MASK_ROWS,MASK_COLS,season} from '@turquastra/atlas-workers';

test('storms are deterministic and stay inside their latitude bands',()=>{
 const ms=Date.UTC(2026,8,15,12);
 assert.deepEqual(stormsAt(ms),stormsAt(ms));
 for(let h=0;h<200;h++)for(const s of stormsAt(ms+h*3_600_000)){
  assert.ok(Math.abs(s.lat)<90&&s.lon>=-180&&s.lon<180);
  assert.ok(s.intensity>=0&&s.intensity<=1);
  if(s.kind==='extratropical')assert.equal(s.category,0);
  assert.ok(s.bornAt<=ms+h*3_600_000&&s.endsAt>ms+h*3_600_000);
 }
});
test('an all-land mask leaves only extratropical systems',()=>{
 const land=maskLookup(new Uint8Array(MASK_ROWS*MASK_COLS).fill(1));
 for(let h=0;h<48;h++)assert.ok(stormsAt(Date.UTC(2026,8,1)+h*3_600_000,land).every(s=>s.kind==='extratropical'));
});
test('helpers: hash, distance and season',()=>{
 assert.equal(hash(),2166136261);assert.notEqual(hash(1,2,3),hash(3,2,1));
 assert.ok(Math.abs(distanceKm(0,0,0,1)-111.19)<.01);
 assert.equal(season(258,true),1);assert.equal(season(258+182.5,true),.25);
});
