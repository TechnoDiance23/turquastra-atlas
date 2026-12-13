// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Terrarium elevation decoding and topographic shading.
//!
//! Terrarium tiles encode height in metres as `R * 256 + G + B / 256 - 32768`. Shading uses four
//! weighted light sources (north-west strongest) plus slope darkening, matching
//! `shadeTerrarium(px, W, H, Y0, n)` in `packages/workers/src/dem-shade.ts` to within one grey level
//! (the TypeScript version uses `Math.hypot`, this one a plain square root; see `tests/parity`).

const FLAT: f64 = 0.81 * 255.0;
const EXAG: f64 = 2.5;
const LIGHT_SOURCES: [(f64, f64); 4] = [(315.0, 0.7), (270.0, 0.12), (0.0, 0.12), (225.0, 0.06)];

#[inline]
fn clamp_u8_ties_even(g: f64) -> u8 {
    if !g.is_finite() || g <= 0.0 {
        0
    } else if g >= 255.0 {
        255
    } else {
        g.round_ties_even() as u8
    }
}

#[inline]
fn compute_lights() -> [(f64, f64, f64, f64); 4] {
    let alt = std::f64::consts::FRAC_PI_4;
    let cos_alt = alt.cos();
    let sin_alt = alt.sin();
    let mut out = [(0.0, 0.0, 0.0, 0.0); 4];
    for (idx, &(az, w)) in LIGHT_SOURCES.iter().enumerate() {
        let a = az * std::f64::consts::PI / 180.0;
        out[idx] = (a.sin() * cos_alt, -a.cos() * cos_alt, sin_alt, w);
    }
    out
}

/// Decodes one Terrarium pixel into metres above sea level: `R * 256 + G + B / 256 - 32768`.
#[inline]
pub fn decode_terrarium(r: u8, g: u8, b: u8) -> f64 {
    (r as f64) * 256.0 + (g as f64) + (b as f64) * (1.0 / 256.0) - 32768.0
}

/// Encodes a height in metres as a Terrarium pixel `[R, G, B]`, rounding to the nearest 1/256 m and
/// saturating outside the representable range (-32768 m to just under 32768 m).
pub fn encode_terrarium(metres: f64) -> [u8; 3] {
    let v = ((metres + 32768.0) * 256.0)
        .round()
        .clamp(0.0, 16_777_215.0) as u32;
    [(v >> 16) as u8, (v >> 8) as u8, v as u8]
}

/// Shades a Terrarium RGBA tile buffer (`px`) of size `w * h * 4` into `out_rgba`,
/// matching `shadeTerrarium(px, W, H, Y0, n)` in `packages/workers/src/dem-shade.ts` to within one grey level.
pub fn shade_terrarium_into(px: &[u8], w: usize, h: usize, y0: f64, n: f64, out_rgba: &mut [u8]) {
    let pixel_count = w.saturating_mul(h);
    if pixel_count == 0 || px.len() < pixel_count * 4 || out_rgba.len() < pixel_count * 4 {
        return;
    }

    let mut heights = vec![0.0_f32; pixel_count];
    for (i, h_slot) in heights.iter_mut().enumerate() {
        let p = i * 4;
        *h_slot = decode_terrarium(px[p], px[p + 1], px[p + 2]) as f32;
    }

    let lights = compute_lights();

    for y in 0..h {
        let lat = (std::f64::consts::PI * (1.0 - 2.0 * (y0 + (y as f64) / 256.0) / n))
            .sinh()
            .atan();
        let cell = 40_075_016.0 * lat.cos() / (256.0 * n);
        let k = EXAG / (2.0 * cell);
        let row_offset = y * w;

        for x in 0..w {
            let i = row_offset + x;
            let hi = heights[i] as f64;
            let l = heights[if x > 0 { i - 1 } else { i }] as f64;
            let r = heights[if x + 1 < w { i + 1 } else { i }] as f64;
            let u = heights[if y > 0 { i - w } else { i }] as f64;
            let d = heights[if y + 1 < h { i + w } else { i }] as f64;

            let mut g = FLAT;
            if hi > 0.0 || l > 0.0 || r > 0.0 || u > 0.0 || d > 0.0 {
                let dx = (r - l) * k;
                let dy = (d - u) * k;
                // A plain square root (a single WASM instruction) instead of a software hypot.
                let len = (dx * dx + dy * dy + 1.0).sqrt();
                let inv_len = 1.0 / len;
                let mut lit = 0.0;
                for &(lx, ly, lz, weight) in &lights {
                    let dot = (-dx * lx - dy * ly + lz) * inv_len;
                    if dot > 0.0 {
                        lit += weight * dot / lz;
                    }
                }
                g = FLAT * lit.powf(1.2) * (1.0 - 0.3 * (1.0 - inv_len));
            }

            let v = clamp_u8_ties_even(g);
            let p = i * 4;
            out_rgba[p] = v;
            out_rgba[p + 1] = v;
            out_rgba[p + 2] = v;
            out_rgba[p + 3] = 255;
        }
    }
}

/// Allocating variant of [`shade_terrarium_into`].
pub fn shade_terrarium(px: &[u8], w: usize, h: usize, y0: f64, n: f64) -> Vec<u8> {
    let mut out = vec![0u8; w.saturating_mul(h).saturating_mul(4)];
    shade_terrarium_into(px, w, h, y0, n, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flat_sea_and_sloped_ridge_match_dem_shade_ts() {
        let sea = [128u8, 0, 0, 255];
        let out_sea = shade_terrarium(&sea, 1, 1, 12.0, 32.0);
        assert_eq!(out_sea, vec![207, 207, 207, 255]);

        let mut ridge = vec![0u8; 4 * 4 * 4];
        for y in 0..4 {
            for x in 0..4 {
                let idx = (y * 4 + x) * 4;
                let elev = (x * 400 + y * 250) as u32;
                let enc = 32768 + elev;
                ridge[idx] = ((enc >> 8) & 0xff) as u8;
                ridge[idx + 1] = (enc & 0xff) as u8;
                ridge[idx + 2] = 0;
                ridge[idx + 3] = 255;
            }
        }
        let out_ridge = shade_terrarium(&ridge, 4, 4, 12.0, 32.0);
        assert_eq!(out_ridge.len(), 64);
        for chunk in out_ridge.as_chunks::<4>().0 {
            assert_eq!(chunk[0], chunk[1]);
            assert_eq!(chunk[1], chunk[2]);
            assert_eq!(chunk[3], 255);
        }
    }
}
