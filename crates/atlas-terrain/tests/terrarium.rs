// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Terrarium decoding and shading invariants.

use atlas_terrain::{decode_terrarium, encode_terrarium, shade_terrarium};

#[test]
fn decodes_reference_values() {
    assert_eq!(decode_terrarium(128, 0, 0), 0.0);
    assert_eq!(decode_terrarium(0, 0, 0), -32768.0);
    assert_eq!(decode_terrarium(128, 1, 128), 1.5);
    // 8848 m: 32768 + 8848 = 41616 = 162 * 256 + 144.
    assert_eq!(decode_terrarium(162, 144, 0), 8848.0);
    // -10994 m (deepest ocean point): 21774 = 85 * 256 + 14.
    assert_eq!(decode_terrarium(85, 14, 0), -10994.0);
}

#[test]
fn encode_then_decode_is_exact_on_the_1_256_grid() {
    for metres in [-10994.0, -0.5, 0.0, 0.00390625, 1.5, 1234.25, 8848.0] {
        let [r, g, b] = encode_terrarium(metres);
        assert_eq!(decode_terrarium(r, g, b), metres, "{metres}");
    }
    assert_eq!(encode_terrarium(-40_000.0), [0, 0, 0]);
    assert_eq!(encode_terrarium(40_000.0), [255, 255, 255]);
}

#[test]
fn flat_terrain_is_neutral_grey_and_slopes_vary() {
    let flat: Vec<u8> = (0..16).flat_map(|_| [128u8, 100, 0, 255]).collect();
    let out = shade_terrarium(&flat, 4, 4, 0.0, 1.0);
    assert!(out.chunks(4).all(|p| p == [207, 207, 207, 255]));

    // A slope rising towards the south-east faces the north-west light and is brighter than flat
    // ground; the mirrored slope faces away from it and is darker.
    let slope = |towards_south_east: bool| {
        let mut px = Vec::new();
        for y in 0..8u32 {
            for x in 0..8u32 {
                let step = if towards_south_east {
                    x + y
                } else {
                    14 - x - y
                };
                let [r, g, b] = encode_terrarium(500.0 + 120.0 * f64::from(step));
                px.extend_from_slice(&[r, g, b, 255]);
            }
        }
        shade_terrarium(&px, 8, 8, 100.0, 256.0)[(4 * 8 + 4) * 4]
    };
    let lit = slope(true);
    let shaded = slope(false);
    assert!(
        lit > 207,
        "sun-facing slope should be brighter than flat ({lit})"
    );
    assert!(
        shaded < 207,
        "lee slope should be darker than flat ({shaded})"
    );
}

#[test]
fn undersized_buffers_leave_output_black() {
    let out = shade_terrarium(&[1, 2, 3], 2, 2, 0.0, 1.0);
    assert_eq!(out, vec![0; 16]);
}
