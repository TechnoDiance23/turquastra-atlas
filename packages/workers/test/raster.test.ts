// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeTerrarium,encodeTerrarium,shadeTerrarium,featherDepthTs} from '@turquastra/atlas-workers';

const rgbaFromAlpha=(alpha:readonly number[])=>{const out=new Uint8Array(alpha.length*4);alpha.forEach((a,i)=>{out[i*4+3]=a;});return out;};
test('Terrarium decoding matches reference heights and round-trips',()=>{
 assert.equal(decodeTerrarium(128,0,0),0);assert.equal(decodeTerrarium(0,0,0),-32768);
 assert.equal(decodeTerrarium(162,144,0),8848);assert.equal(decodeTerrarium(85,14,0),-10994);
 for(const m of [-10994,-.5,0,1/256,1.5,1234.25,8848])assert.equal(decodeTerrarium(...encodeTerrarium(m)),m);
 assert.deepEqual(encodeTerrarium(-40000),[0,0,0]);assert.deepEqual(encodeTerrarium(40000),[255,255,255]);
});
test('flat sea shades to the neutral grey and slopes facing the light are brighter',()=>{
 assert.deepEqual([...shadeTerrarium([128,0,0,255],1,1,12,32)],[207,207,207,255]);
 const slope=(towardsSouthEast:boolean)=>{
  const px:number[]=[];for(let y=0;y<8;y++)for(let x=0;x<8;x++)px.push(...encodeTerrarium(500+120*(towardsSouthEast?x+y:14-x-y)),255);
  return shadeTerrarium(px,8,8,100,256)[(4*8+4)*4];
 };
 assert.ok(slope(true)>207);assert.ok(slope(false)<207);
});
test('the depth mask wraps east-west and rounds like the Rust kernel',()=>{
 assert.deepEqual([...featherDepthTs(rgbaFromAlpha([255,0,0,0]),4,1)],[0,4,8,4]);
 assert.deepEqual([...featherDepthTs(rgbaFromAlpha([127,128,127]),3,1)],[4,0,4]);
 assert.deepEqual([...featherDepthTs(rgbaFromAlpha(Array(6).fill(0)),3,2)],Array(6).fill(255));
 assert.throws(()=>featherDepthTs(new Uint8Array(4),2,1),RangeError);
});
