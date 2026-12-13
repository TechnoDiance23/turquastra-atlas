// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Procedural storm tracks for map visual effects.
//!
//! This crate generates *synthetic* storm systems from a deterministic integer hash: tropical
//! cyclones between 8 and 22 degrees of latitude that form over the sea, drift west and recurve,
//! and mid-latitude lows between 40 and 62 degrees that move east. It does not use or predict real
//! weather. The same hour always yields the same storms, so every client draws the same sky.
//!
//! The TypeScript reference is `stormsAt` in `packages/workers/src/storms.ts`; this crate can also be
//! compiled to `wasm32-unknown-unknown` with a plain C ABI (`weather_*` exports).
//!
//! Parity contract: everything here uses only integer hashing, `+ - * /`, `floor` and `%`, in the same order as the
//! TypeScript, so results are bit-identical to V8. Transcendental parts (the season's cosine, `0.8 ** landHours`,
//! wind from intensity) stay in TypeScript: the caller passes the two season factors in and finishes each record.

// Parity with V8 comes first: `.min(1.0).max(0.0)` maps NaN to 1.0 whereas `clamp` keeps NaN, and the `&raw`
// pointer reads of the WASM-exported static buffers avoid `static_mut_refs`. `chunks_exact(2)` keeps the
// TypeScript loop shape.
#![allow(unknown_lints)]
#![allow(
    clippy::manual_clamp,
    clippy::deref_addrof,
    clippy::chunks_exact_to_as_chunks
)]

pub const MASK_ROWS: usize = 184; // floor(lat) in [-92, 91]
pub const MASK_COLS: usize = 360;
pub const MASK_LAT_OFFSET: i64 = 92;
/// f64 fields per storm record written by [`storms_at`].
pub const RECORD: usize = 13;
pub const LON_CELLS: u32 = 24;
pub const MAX_STORMS: usize = 2 * 2 * LON_CELLS as usize;

/// FNV-1a with an avalanche step, identical to the TypeScript `hash` over 32-bit integers.
pub fn hash(xs: &[i32]) -> u32 {
    let mut h: u32 = 2_166_136_261;
    for &x in xs {
        h = (h ^ x as u32).wrapping_mul(16_777_619);
        h ^= h >> 13;
        h = h.wrapping_mul(0x5bd1_e995);
        h ^= h >> 15;
    }
    h
}
pub fn unit(xs: &[i32]) -> f64 {
    hash(xs) as f64 / 4_294_967_296.0
}
fn smooth(a: f64, b: f64, x: f64) -> f64 {
    let t = ((x - a) / (b - a)).min(1.0).max(0.0);
    t * t * (3.0 - 2.0 * t)
}
/// JS `((lon+180)%360+360)%360-180`; Rust `%` on f64 is fmod like JS.
pub fn wrap_lon(lon: f64) -> f64 {
    ((lon + 180.0) % 360.0 + 360.0) % 360.0 - 180.0
}
/// Great-circle distance (not bit-exact with V8: uses the platform libm).
pub fn distance_km(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    const RAD: f64 = std::f64::consts::PI / 180.0;
    let a = ((lat2 - lat1) * RAD / 2.0).sin().powi(2)
        + (lat1 * RAD).cos() * (lat2 * RAD).cos() * ((lon2 - lon1) * RAD / 2.0).sin().powi(2);
    2.0 * 6371.0 * a.sqrt().min(1.0).asin()
}

/// 1° land mask: row = floor(lat) + 92, column = (floor(lon) + 540) mod 360, non-zero = land.
pub struct LandMask<'a>(pub Option<&'a [u8]>);
impl LandMask<'_> {
    pub fn is_land(&self, lat: f64, lon: f64) -> bool {
        let Some(m) = self.0 else { return false };
        let row = lat.floor() as i64 + MASK_LAT_OFFSET;
        if row < 0 || row >= MASK_ROWS as i64 {
            return false;
        }
        let col = (lon.floor() as i64 + 540).rem_euclid(360) as usize;
        m[row as usize * MASK_COLS + col] != 0
    }
}

struct Settings {
    life_h: f64,
    chance: f64,
    lat_min: f64,
    lat_max: f64,
}
const TROPICAL: Settings = Settings {
    life_h: 36.0,
    chance: 0.45,
    lat_min: 8.0,
    lat_max: 22.0,
};
const EXTRA: Settings = Settings {
    life_h: 12.0,
    chance: 0.48,
    lat_min: 40.0,
    lat_max: 62.0,
};

/// Writes one record per live storm into `out` and returns the count. Record layout:
/// `[k, north, cell, slot, lat, lon, vlat, vlon, peak, envelope, landHours, radiusUnit, born]`
/// where `born` is in hours and `radiusUnit` is `unit(k,north,cell,slot,7)`.
pub fn storms_at(
    hour: f64,
    season_north: f64,
    season_south: f64,
    mask: &LandMask,
    out: &mut Vec<f64>,
) -> usize {
    out.clear();
    let mut n = 0;
    for (k, s) in [(1i32, &TROPICAL), (2i32, &EXTRA)] {
        let tropical = k == 1;
        for north in [1i32, 0] {
            for cell in 0..LON_CELLS as i32 {
                let phase = unit(&[k, north, cell, 1]) * s.life_h;
                let slot_f = ((hour - phase) / s.life_h).floor();
                let slot = slot_f as i32; // TypeScript `Number(x)|0`; slots are far inside i32
                let born = slot_f * s.life_h + phase;
                let age = (hour - born) / s.life_h;
                let chance = s.chance
                    * if tropical {
                        if north == 1 {
                            season_north
                        } else {
                            season_south
                        }
                    } else {
                        1.0
                    };
                if unit(&[k, north, cell, slot, 2]) >= chance {
                    continue;
                }
                let sign = if north == 1 { 1.0 } else { -1.0 };
                let lat0 =
                    sign * (s.lat_min + unit(&[k, north, cell, slot, 3]) * (s.lat_max - s.lat_min));
                let lon0 = -180.0 + cell as f64 * 15.0 + unit(&[k, north, cell, slot, 4]) * 15.0;
                if tropical && mask.is_land(lat0, lon0) {
                    continue;
                }
                let steer = unit(&[k, north, cell, slot, 5]);
                let peak = if tropical {
                    0.55 + 0.45 * unit(&[k, north, cell, slot, 6])
                } else {
                    0.6 + 0.4 * unit(&[k, north, cell, slot, 6])
                };
                let velocity = |u: f64| -> (f64, f64) {
                    if tropical {
                        (
                            sign * (0.06 + 0.22 * smooth(0.4, 0.9, u)),
                            -0.22 - 0.05 * steer + (0.52 + 0.1 * steer) * smooth(0.45, 0.9, u),
                        )
                    } else {
                        (sign * (0.05 + 0.05 * steer), 0.45 + 0.25 * steer)
                    }
                };
                let (mut lat, mut lon, mut land_hours) = (lat0, lon0, 0u32);
                let hours = (age * s.life_h).floor();
                let mut h = 0.0;
                while h < hours {
                    let (vlat, vlon) = velocity(h / s.life_h);
                    lat += vlat;
                    lon += vlon;
                    if tropical && mask.is_land(lat, wrap_lon(lon)) {
                        land_hours += 1;
                    }
                    h += 1.0;
                }
                let frac = age * s.life_h - hours;
                let (vlat, vlon) = velocity(age);
                lat += vlat * frac;
                lon = wrap_lon(lon + vlon * frac);
                let envelope = smooth(0.0, 0.3, age) * (1.0 - smooth(0.7, 1.0, age));
                let radius_unit = unit(&[k, north, cell, slot, 7]);
                out.extend_from_slice(&[
                    k as f64,
                    north as f64,
                    cell as f64,
                    slot as f64,
                    lat,
                    lon,
                    vlat,
                    vlon,
                    peak,
                    envelope,
                    land_hours as f64,
                    radius_unit,
                    born,
                ]);
                n += 1;
            }
        }
    }
    n
}

// ---- C ABI for wasm32-unknown-unknown ----

static mut MASK: [u8; MASK_ROWS * MASK_COLS] = [0; MASK_ROWS * MASK_COLS];
static mut HAS_MASK: bool = false;
static mut OUT: Vec<f64> = Vec::new();

/// Pointer to the land mask buffer (`MASK_ROWS * MASK_COLS` bytes, row = floor(lat)+92, col = (floor(lon)+540)%360).
#[no_mangle]
pub extern "C" fn weather_mask_ptr() -> *mut u8 {
    &raw mut MASK as *mut u8
}
#[no_mangle]
pub extern "C" fn weather_mask_len() -> u32 {
    (MASK_ROWS * MASK_COLS) as u32
}
/// Enable (1) or disable (0) the land mask after filling it.
#[no_mangle]
pub extern "C" fn weather_set_mask(enabled: u32) {
    unsafe { HAS_MASK = enabled != 0 }
}
#[no_mangle]
pub extern "C" fn weather_storms_at(hour: f64, season_north: f64, season_south: f64) -> u32 {
    unsafe {
        let mask_ref: &[u8] = &*(&raw const MASK);
        let mask = LandMask(if HAS_MASK { Some(mask_ref) } else { None });
        let out = &mut *(&raw mut OUT);
        if out.capacity() == 0 {
            out.reserve(MAX_STORMS * RECORD);
        }
        storms_at(hour, season_north, season_south, &mask, out) as u32
    }
}
#[no_mangle]
pub extern "C" fn weather_out_ptr() -> *const f64 {
    unsafe { (*(&raw const OUT)).as_ptr() }
}
#[no_mangle]
pub extern "C" fn weather_hash5(a: i32, b: i32, c: i32, d: i32, e: i32) -> u32 {
    hash(&[a, b, c, d, e])
}
#[no_mangle]
pub extern "C" fn weather_distance_km(lat1: f64, lon1: f64, lat2: f64, lon2: f64) -> f64 {
    distance_km(lat1, lon1, lat2, lon2)
}

/// Indices of the places (flat `[lat0, lon0, lat1, lon1, ...]`) whose distance is below `km`. Callers that need
/// V8-exact results pass a small margin and re-check the candidates in JS.
pub fn near_indices(places: &[f64], lat: f64, lon: f64, km: f64, out: &mut Vec<u32>) -> usize {
    out.clear();
    for (i, p) in places.chunks_exact(2).enumerate() {
        if distance_km(lat, lon, p[0], p[1]) < km {
            out.push(i as u32);
        }
    }
    out.len()
}

static mut PLACES: Vec<f64> = Vec::new();
static mut NEAR: Vec<u32> = Vec::new();

/// Resize the place buffer to `n` places and return its pointer (`2n` f64: lat, lon).
#[no_mangle]
pub extern "C" fn weather_places_alloc(n: u32) -> *mut f64 {
    unsafe {
        let p = &mut *(&raw mut PLACES);
        p.clear();
        p.resize(n as usize * 2, 0.0);
        let near = &mut *(&raw mut NEAR);
        near.clear();
        near.reserve(n as usize);
        p.as_mut_ptr()
    }
}
#[no_mangle]
pub extern "C" fn weather_near(lat: f64, lon: f64, km: f64) -> u32 {
    unsafe { near_indices(&*(&raw const PLACES), lat, lon, km, &mut *(&raw mut NEAR)) as u32 }
}
#[no_mangle]
pub extern "C" fn weather_near_ptr() -> *const u32 {
    unsafe { (*(&raw const NEAR)).as_ptr() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hash_matches_ts_vectors() {
        // The full Rust/TypeScript comparison runs in tests/parity/weather-wasm.test.ts.
        assert_eq!(hash(&[]), 2_166_136_261);
        assert_eq!(hash(&[0]), hash(&[0]));
        assert_ne!(hash(&[1, 2, 3]), hash(&[3, 2, 1]));
    }
    #[test]
    fn wrap_lon_range() {
        for x in [-540.0, -180.0, 0.0, 179.9, 180.0, 359.0, 725.5] {
            let w = wrap_lon(x);
            assert!((-180.0..180.0).contains(&w), "{x} -> {w}");
        }
    }
    #[test]
    fn storms_deterministic_and_bounded() {
        let mut a = Vec::new();
        let mut b = Vec::new();
        let n = storms_at(500_000.25, 1.0, 0.25, &LandMask(None), &mut a);
        assert_eq!(n, storms_at(500_000.25, 1.0, 0.25, &LandMask(None), &mut b));
        assert_eq!(a, b);
        assert!(n <= MAX_STORMS && a.len() == n * RECORD);
    }
    #[test]
    fn all_land_kills_tropical() {
        let mask = vec![1u8; MASK_ROWS * MASK_COLS];
        let mut out = Vec::new();
        let n = storms_at(123_456.0, 1.0, 1.0, &LandMask(Some(&mask)), &mut out);
        assert!((0..n).all(|i| out[i * RECORD] == 2.0));
    }
    #[test]
    fn near_filters() {
        let places = [0.0, 0.0, 0.0, 1.0, 10.0, 10.0];
        let mut out = Vec::new();
        assert_eq!(near_indices(&places, 0.0, 0.0, 200.0, &mut out), 2);
        assert_eq!(out, vec![0, 1]);
    }
    #[test]
    fn distance_sane() {
        assert!((distance_km(0.0, 0.0, 0.0, 1.0) - 111.19).abs() < 0.1);
    }
}
