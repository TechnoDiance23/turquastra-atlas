// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

// Procedural storm tracks for visual effects. These are synthetic systems generated from an integer hash, not
// observations or forecasts: tropical cyclones between 8° and 22° that form over the sea in their season, drift west
// with the trade winds and recurve poleward, and mid-latitude lows between 40° and 62° carried east all year. Each
// grows, peaks and fills over its life; a tropical cyclone loses a fifth of its strength for every hour over land.
// crates/atlas-weather runs the same generator (hashing and hour-by-hour tracks) and is tested against this file.

export type StormKind='tropical'|'extratropical';
export type WindCategory=0|1|2|3|4|5;
export interface StormSettings {lifeH:number;chance:number;latMin:number;latMax:number;radiusKm:readonly [number,number]}
export interface StormEvent {
 id:string;kind:StormKind;lat:number;lon:number;vlat:number;vlon:number;radiusKm:number;intensity:number;
 windKmh:number;category:WindCategory;seed:number;bornAt:number;endsAt:number;
}
export const STORMS=Object.freeze({
 hourMs:3_600_000,
 lonCells:24,
 tropical:Object.freeze({lifeH:36,chance:.45,latMin:8,latMax:22,radiusKm:[500,900] as const}),
 extratropical:Object.freeze({lifeH:12,chance:.48,latMin:40,latMax:62,radiusKm:[900,1500] as const}),
});
const EARTH_KM=6371,RAD=Math.PI/180;
/** Land mask geometry: row = floor(lat) + 92, column = (floor(lon) + 540) mod 360, one byte per 1° cell. */
export const MASK_ROWS=184,MASK_COLS=360,MASK_LAT_OFFSET=92;
/** f64 fields per storm record from the WASM generator. */
export const STORM_RECORD=13;

/** FNV-1a over 32-bit integers with an avalanche step. */
export function hash(...xs:number[]):number{let h=2166136261;for(const x of xs){h=Math.imul(h^(Number(x)|0),16777619)>>>0;h^=h>>>13;h=Math.imul(h,0x5bd1e995)>>>0;h^=h>>>15;}return h>>>0;}
export const unit=(...xs:number[]):number=>hash(...xs)/4294967296;
const smooth=(a:number,b:number,x:number):number=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
const wrapLon=(lon:number):number=>((lon+180)%360+360)%360-180;
/** Great-circle distance in kilometres (haversine, spherical Earth of radius 6371 km). */
export function distanceKm(lat1:number,lon1:number,lat2:number,lon2:number):number{
 const a=Math.sin((lat2-lat1)*RAD/2)**2+Math.cos(lat1*RAD)*Math.cos(lat2*RAD)*Math.sin((lon2-lon1)*RAD/2)**2;
 return 2*EARTH_KM*Math.asin(Math.min(1,Math.sqrt(a)));
}
/** Day of the year (fractional) for a UTC timestamp. */
export const dayOfYear=(ms:number):number=>(ms-Date.UTC(new Date(ms).getUTCFullYear(),0,1))/86_400_000;
/** Tropical season factor: 1 at the peak (day 258 north, day 45 south), 0.25 at the trough. */
export function season(day:number,north:boolean):number{
 return .25+.75*Math.max(0,Math.cos((day-(north?258:45))/365*2*Math.PI));
}
/** Saffir–Simpson category for a sustained wind speed. */
export function category(windKmh:number):WindCategory{return windKmh>=252?5:windKmh>=209?4:windKmh>=178?3:windKmh>=154?2:windKmh>=119?1:0;}
export function landMaskCell(lat:number,lon:number):number{const row=Math.floor(lat)+MASK_LAT_OFFSET;return row<0||row>=MASK_ROWS?-1:row*MASK_COLS+((Math.floor(lon)+540)%360);}
export function maskLookup(mask:Uint8Array|null):(lat:number,lon:number)=>boolean{return mask?(lat,lon)=>{const i=landMaskCell(lat,lon);return i>=0&&mask[i]===1;}:()=>false;}

function finish(kind:StormKind,k:number,north:number,cell:number,slot:number,lat:number,lon:number,vlat:number,vlon:number,peak:number,envelope:number,landHours:number,radiusUnit:number,born:number):StormEvent{
 const K=kind==='tropical'?STORMS.tropical:STORMS.extratropical;
 const intensity=peak*envelope*(kind==='tropical'?.8**landHours:1);
 const radiusKm=K.radiusKm[0]+(K.radiusKm[1]-K.radiusKm[0])*radiusUnit;
 // Wind grows with the square of the intensity: about half the tropical systems reach category 1, few the top.
 const wind=kind==='tropical'?Math.round(30+225*intensity**2):Math.round(50+70*intensity);
 return {id:`${kind}:${north}:${cell}:${slot}`,kind,lat:+lat.toFixed(3),lon:+lon.toFixed(3),
  vlat:+vlat.toFixed(4),vlon:+vlon.toFixed(4),radiusKm:Math.round(radiusKm),intensity:+intensity.toFixed(3),windKmh:wind,
  category:kind==='tropical'?category(wind):0,seed:hash(k,north,cell,slot,9)%1000/1000,bornAt:Math.round(born*STORMS.hourMs),endsAt:Math.round((born+K.lifeH)*STORMS.hourMs)};
}

/** Every synthetic storm alive at `ms`. `isLand` keeps tropical cyclones over the sea and weakens them over land. */
export function stormsAt(ms:number,isLand:(lat:number,lon:number)=>boolean=()=>false,day=dayOfYear(ms)):StormEvent[]{
 const hour=ms/STORMS.hourMs,out:StormEvent[]=[];
 const systems:readonly (readonly [StormKind,StormSettings])[]=[['tropical',STORMS.tropical],['extratropical',STORMS.extratropical]];
 for(const [kind,K] of systems)for(const north of [1,0] as const)for(let cell=0;cell<STORMS.lonCells;cell++){
  const k=kind==='tropical'?1:2,phase=unit(k,north,cell,1)*K.lifeH,slot=Math.floor((hour-phase)/K.lifeH),born=slot*K.lifeH+phase,age=(hour-born)/K.lifeH;
  const chance=K.chance*(kind==='tropical'?season(day,north===1):1);
  if(unit(k,north,cell,slot,2)>=chance)continue;
  const sign=north?1:-1,lat0=sign*(K.latMin+unit(k,north,cell,slot,3)*(K.latMax-K.latMin)),lon0=-180+cell*15+unit(k,north,cell,slot,4)*15;
  if(kind==='tropical'&&isLand(lat0,lon0))continue;
  const steer=unit(k,north,cell,slot,5),peak=kind==='tropical'?.55+.45*unit(k,north,cell,slot,6):.6+.4*unit(k,north,cell,slot,6);
  // The track, followed hour by hour from the system's birth: velocities in degrees an hour.
  const velocity=(u:number)=>kind==='tropical'
   ?[sign*(.06+.22*smooth(.4,.9,u)),-.22-.05*steer+(.52+.1*steer)*smooth(.45,.9,u)]
   :[sign*(.05+.05*steer),.45+.25*steer];
  let lat=lat0,lon=lon0,landHours=0;const hours=Math.floor(age*K.lifeH);
  for(let h=0;h<hours;h++){const [vlat,vlon]=velocity(h/K.lifeH);lat+=vlat;lon+=vlon;if(kind==='tropical'&&isLand(lat,wrapLon(lon)))landHours++;}
  const frac=age*K.lifeH-hours,[vlat,vlon]=velocity(age);lat+=vlat*frac;lon=wrapLon(lon+vlon*frac);
  const envelope=smooth(0,.3,age)*(1-smooth(.7,1,age));
  out.push(finish(kind,k,north,cell,slot,lat,lon,vlat,vlon,peak,envelope,landHours,unit(k,north,cell,slot,7),born));
 }
 return out;
}
/** Converts raw WASM storm records ([k,north,cell,slot,lat,lon,vlat,vlon,peak,envelope,landHours,radiusUnit,born]). */
export function stormsFromRecords(rec:Float64Array):StormEvent[]{
 const out:StormEvent[]=[];
 for(let i=0;i<rec.length;i+=STORM_RECORD){
  const kind:StormKind=rec[i]===1?'tropical':'extratropical';
  out.push(finish(kind,rec[i],rec[i+1],rec[i+2],rec[i+3],rec[i+4],rec[i+5],rec[i+6],rec[i+7],rec[i+8],rec[i+9],rec[i+10],rec[i+11],rec[i+12]));
 }
 return out;
}
