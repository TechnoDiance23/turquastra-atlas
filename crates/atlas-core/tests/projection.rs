// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Projection accuracy against independent Web Mercator formulas.

use atlas_core::{project_mercator, unproject_mercator};

const W: f64 = 65_536.0;

/// Independent formula: y = W/2 - W/(2π) · asinh(tan φ).
fn reference_y(lat: f64) -> f64 {
    W / 2.0 - W / (2.0 * std::f64::consts::PI) * lat.to_radians().tan().asinh()
}

#[test]
fn known_points_project_exactly() {
    assert_eq!(project_mercator(-180.0, 0.0, W, 0.0), [0.0, W / 2.0]);
    assert_eq!(project_mercator(180.0, 0.0, W, 0.0), [W, W / 2.0]);
    let [x, y] = project_mercator(0.0, 0.0, W, 0.0);
    assert_eq!(x, W / 2.0);
    assert!((y - W / 2.0).abs() < 1e-9);
}

#[test]
fn latitudes_match_the_asinh_tan_form() {
    let mut lat = -80.0;
    while lat <= 84.0 {
        let [_, y] = project_mercator(12.5, lat, W, 0.0);
        let err = (y - reference_y(lat)).abs();
        assert!(err < 1e-6, "lat {lat}: |Δy| = {err}");
        lat += 0.25;
    }
}

#[test]
fn latitude_is_clamped_to_the_map_extent() {
    assert_eq!(
        project_mercator(0.0, 89.9, W, 0.0),
        project_mercator(0.0, 84.0, W, 0.0)
    );
    assert_eq!(
        project_mercator(0.0, -89.9, W, 0.0),
        project_mercator(0.0, -80.0, W, 0.0)
    );
}

#[test]
fn top_offset_shifts_y_only() {
    let a = project_mercator(30.0, 40.0, W, 0.0);
    let b = project_mercator(30.0, 40.0, W, 1234.0);
    assert_eq!(a[0], b[0]);
    assert!((a[1] - b[1] - 1234.0).abs() < 1e-9);
}

#[test]
fn unproject_round_trips_within_a_nanodegree() {
    for lon in [-179.5, -90.0, -0.25, 0.0, 33.3, 120.0, 179.9] {
        for lat in [-79.9, -45.0, -1.0, 0.0, 10.0, 41.0, 66.5, 83.9] {
            let [x, y] = project_mercator(lon, lat, W, 512.0);
            let [lon2, lat2] = unproject_mercator(x, y, W, 512.0);
            assert!((lon - lon2).abs() < 1e-9, "lon {lon} -> {lon2}");
            assert!((lat - lat2).abs() < 1e-9, "lat {lat} -> {lat2}");
        }
    }
}
