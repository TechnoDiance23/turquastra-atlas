// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Spatial index queries compared with a brute-force even-odd test over every shape.

use atlas_core::{bounds_of_path, inside_ring, parse_rings, SpatialMapIndex};

fn square(x: f64, y: f64, s: f64) -> String {
    format!("M{x} {y}l{s} 0 0 {s} {} 0z", -s)
}

fn brute_force(shapes: &[(String, String)], x: f64, y: f64) -> Option<usize> {
    shapes.iter().enumerate().rev().find_map(|(i, (_, d))| {
        let hits = parse_rings(d)
            .iter()
            .filter(|r| inside_ring(r, x, y))
            .count();
        (hits % 2 == 1).then_some(i)
    })
}

fn build(shapes: &[(String, String)], width: f64) -> SpatialMapIndex {
    SpatialMapIndex::build(
        width,
        width,
        0.0,
        shapes
            .iter()
            .map(|(id, d)| (id.clone(), d.clone(), 0.0, 0.0)),
    )
}

#[test]
fn grid_of_regions_matches_brute_force_everywhere() {
    let width = 1024.0;
    let mut shapes = Vec::new();
    for row in 0..8 {
        for col in 0..8 {
            // Squares of 100 units on a 128-unit pitch leave 28-unit gaps of open water.
            let id = format!("r{row}-{col}");
            let mut d = square(col as f64 * 128.0, row as f64 * 128.0, 100.0);
            if (row + col) % 3 == 0 {
                // A lake in some regions.
                d.push_str(&square(
                    col as f64 * 128.0 + 30.0,
                    row as f64 * 128.0 + 30.0,
                    40.0,
                ));
            }
            shapes.push((id, d));
        }
    }
    let index = build(&shapes, width);
    let mut checked = 0;
    let mut y = 0.5;
    while y < width {
        let mut x = 0.5;
        while x < width {
            let expected = brute_force(&shapes, x, y);
            let actual = index.pick(x, y).map(|(i, _)| i);
            assert_eq!(actual, expected, "at ({x}, {y})");
            checked += 1;
            x += 7.0;
        }
        y += 7.0;
    }
    assert!(checked > 20_000);
}

#[test]
fn pick_wraps_east_west_and_rejects_outside_rows() {
    let shapes = vec![("a".to_string(), square(0.0, 0.0, 50.0))];
    let index = build(&shapes, 1000.0);
    assert_eq!(index.pick(10.0, 10.0), Some((0, "a")));
    assert_eq!(index.pick(1010.0, 10.0), Some((0, "a")));
    assert_eq!(index.pick(-990.0, 10.0), Some((0, "a")));
    assert_eq!(index.pick(10.0, -10.0), None);
    assert_eq!(index.pick(10.0, 5000.0), None);
}

#[test]
fn later_shapes_win_where_they_overlap() {
    let shapes = vec![
        ("below".to_string(), square(0.0, 0.0, 100.0)),
        ("above".to_string(), square(25.0, 25.0, 50.0)),
    ];
    let index = build(&shapes, 1000.0);
    assert_eq!(index.pick(50.0, 50.0), Some((1, "above")));
    assert_eq!(index.pick(10.0, 10.0), Some((0, "below")));
}

#[test]
fn stored_bounds_equal_path_bounds() {
    let shapes = vec![
        ("a".to_string(), "M10 20l30 0 0 40 -30 0z".to_string()),
        ("b".to_string(), "M100 100l-50 25 50 25z".to_string()),
    ];
    let index = build(&shapes, 1000.0);
    for (shape, (_, d)) in index.shapes.iter().zip(&shapes) {
        assert_eq!(shape.bbox, bounds_of_path(d));
    }
}
