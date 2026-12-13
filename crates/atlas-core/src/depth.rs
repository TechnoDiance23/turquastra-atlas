// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Wrapped chamfer (3-4) distance-to-land mask, used to shade water by its distance from the coast.

/// Build the map's wrapped chamfer-distance depth mask from an RGBA land mask.
///
/// Alpha values above 127 are land and start at zero; water starts at the same
/// finite sentinel as the browser implementation. Horizontal neighbors wrap
/// because the map repeats east-to-west, while the vertical axis is bounded.
/// The output uses the existing `round(distance / 3 * 4)` scale and saturates
/// to 255. Returns `false` for invalid dimensions or undersized buffers without
/// modifying `out`.
pub fn feather_depth_rgba_into(rgba: &[u8], width: usize, height: usize, out: &mut [u8]) -> bool {
    let Some(pixel_count) = width.checked_mul(height) else {
        return false;
    };
    let Some(rgba_len) = pixel_count.checked_mul(4) else {
        return false;
    };
    if width == 0 || height == 0 || rgba.len() < rgba_len || out.len() < pixel_count {
        return false;
    }

    let mut distance = vec![1_000_000u32; pixel_count];
    for (index, value) in distance.iter_mut().enumerate() {
        if rgba[index * 4 + 3] > 127 {
            *value = 0;
        }
    }

    for _ in 0..2 {
        for y in 0..height {
            for x in 0..width {
                let index = y * width + x;
                if distance[index] == 0 {
                    continue;
                }
                let left = if x > 0 { x - 1 } else { width - 1 };
                let right = if x + 1 < width { x + 1 } else { 0 };
                let mut value = distance[index].min(distance[y * width + left] + 3);
                if y > 0 {
                    let row = (y - 1) * width;
                    value = value
                        .min(distance[row + x] + 3)
                        .min(distance[row + left] + 4)
                        .min(distance[row + right] + 4);
                }
                distance[index] = value;
            }
        }

        for y in (0..height).rev() {
            for x in (0..width).rev() {
                let index = y * width + x;
                if distance[index] == 0 {
                    continue;
                }
                let left = if x > 0 { x - 1 } else { width - 1 };
                let right = if x + 1 < width { x + 1 } else { 0 };
                let mut value = distance[index].min(distance[y * width + right] + 3);
                if y + 1 < height {
                    let row = (y + 1) * width;
                    value = value
                        .min(distance[row + x] + 3)
                        .min(distance[row + left] + 4)
                        .min(distance[row + right] + 4);
                }
                distance[index] = value;
            }
        }
    }

    for (pixel, value) in out.iter_mut().zip(distance) {
        // Integer form of JS Math.round(distance / 3 * 4); the only fractions
        // are thirds, so adding one before division gives the same rounding.
        *pixel = ((value.saturating_mul(4) + 1) / 3).min(255) as u8;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rgba_from_alpha(alpha: &[u8]) -> Vec<u8> {
        alpha.iter().flat_map(|&a| [0, 0, 0, a]).collect()
    }

    #[test]
    fn horizontal_distance_wraps_around_the_map_seam() {
        let rgba = rgba_from_alpha(&[255, 0, 0, 0]);
        let mut out = [9; 4];
        assert!(feather_depth_rgba_into(&rgba, 4, 1, &mut out));
        assert_eq!(out, [0, 4, 8, 4]);
    }

    #[test]
    fn alpha_threshold_and_rounding_match_the_browser_kernel() {
        let rgba = rgba_from_alpha(&[127, 128, 127]);
        let mut out = [9; 3];
        assert!(feather_depth_rgba_into(&rgba, 3, 1, &mut out));
        assert_eq!(out, [4, 0, 4]);
    }

    #[test]
    fn all_water_saturates_and_all_land_stays_zero() {
        let water = rgba_from_alpha(&[0; 6]);
        let land = rgba_from_alpha(&[255; 6]);
        let mut out = [0; 6];
        assert!(feather_depth_rgba_into(&water, 3, 2, &mut out));
        assert_eq!(out, [255; 6]);
        assert!(feather_depth_rgba_into(&land, 3, 2, &mut out));
        assert_eq!(out, [0; 6]);
    }

    #[test]
    fn invalid_dimensions_and_short_buffers_leave_output_unchanged() {
        let rgba = rgba_from_alpha(&[255]);
        let mut out = [17; 2];
        assert!(!feather_depth_rgba_into(&rgba, 0, 1, &mut out));
        assert_eq!(out, [17; 2]);
        assert!(!feather_depth_rgba_into(&rgba, usize::MAX, 2, &mut out));
        assert_eq!(out, [17; 2]);
        assert!(!feather_depth_rgba_into(&rgba, 2, 1, &mut out));
        assert_eq!(out, [17; 2]);
        assert!(!feather_depth_rgba_into(&rgba, 1, 1, &mut out[..0]));
        assert_eq!(out, [17; 2]);
    }
}
