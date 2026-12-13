// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Triangulation correctness on generated simple polygons with and without holes.

use atlas_mesh::{build_mesh, deviation, earcut, postprocess_globe_mesh};

/// Star-shaped polygon (simple by construction) with `n` vertices around `(cx, cy)`.
fn star(n: usize, cx: f64, cy: f64, r_outer: f64, r_inner: f64, clockwise: bool) -> Vec<f64> {
    let mut out = Vec::with_capacity(n * 2);
    for i in 0..n {
        let k = if clockwise { n - i } else { i };
        let a = k as f64 / n as f64 * std::f64::consts::TAU;
        let r = if i % 2 == 0 { r_outer } else { r_inner };
        out.push((cx + r * a.cos()).round());
        out.push((cy + r * a.sin()).round());
    }
    out
}

fn shoelace(ring: &[f64]) -> f64 {
    let n = ring.len() / 2;
    let mut s = 0.0;
    for i in 0..n {
        let j = (i + 1) % n;
        s += ring[2 * i] * ring[2 * j + 1] - ring[2 * j] * ring[2 * i + 1];
    }
    s / 2.0
}

fn triangle_area_sum(data: &[f64], tri: &[usize]) -> f64 {
    tri.chunks(3)
        .map(|t| {
            let (a, b, c) = (t[0] * 2, t[1] * 2, t[2] * 2);
            ((data[b] - data[a]) * (data[c + 1] - data[a + 1])
                - (data[c] - data[a]) * (data[b + 1] - data[a + 1]))
                .abs()
                / 2.0
        })
        .sum()
}

#[test]
fn simple_polygons_get_n_minus_2_triangles_and_exact_area() {
    for n in [4usize, 6, 10, 32, 64, 200] {
        for clockwise in [false, true] {
            let data = star(n, 5000.0, 5000.0, 4000.0, 2500.0, clockwise);
            let tri = earcut(&data, &[], 2);
            assert_eq!(tri.len() / 3, n - 2, "n={n} cw={clockwise}");
            assert!(tri.iter().all(|&i| i < n));
            let area = shoelace(&data).abs();
            assert!((triangle_area_sum(&data, &tri) - area).abs() < 1e-6 * area);
            assert_eq!(deviation(&data, &[], 2, &tri), 0.0);
        }
    }
}

#[test]
fn polygons_with_holes_cover_outer_minus_holes() {
    // Large ring (hashed path, > 80 vertices) with three star holes.
    let mut data = star(120, 0.0, 0.0, 10_000.0, 9_000.0, false);
    let outer_area = shoelace(&data).abs();
    let mut holes = Vec::new();
    let mut hole_area = 0.0;
    for (cx, cy) in [(-3000.0, 0.0), (3000.0, 0.0), (0.0, 3500.0)] {
        holes.push(data.len() / 2);
        let h = star(12, cx, cy, 1500.0, 800.0, true);
        hole_area += shoelace(&h).abs();
        data.extend_from_slice(&h);
    }
    let vertices = data.len() / 2;
    let tri = earcut(&data, &holes, 2);
    // n + 2h - 2 triangles for a polygon with h holes.
    assert_eq!(tri.len() / 3, vertices + 2 * holes.len() - 2);
    let expected = outer_area - hole_area;
    let got = triangle_area_sum(&data, &tri);
    assert!(
        (got - expected).abs() < 1e-6 * expected,
        "{got} vs {expected}"
    );
    assert!(deviation(&data, &holes, 2, &tri) < 1e-12);
}

#[test]
fn degenerate_inputs_produce_no_triangles() {
    assert!(earcut(&[], &[], 2).is_empty());
    assert!(earcut(&[0.0, 0.0, 1.0, 0.0], &[], 2).is_empty());
    assert!(earcut(&[0.0, 0.0, 5.0, 0.0, 10.0, 0.0], &[], 2).is_empty());
    assert!(earcut(&[0.0, 0.0, 1.0, 1.0, 2.0, 2.0], &[], 0).is_empty());
}

#[test]
fn globe_postprocessing_preserves_area_and_regions() {
    let mesh = build_mesh([
        ("M0 0l2048 0 0 1024 -2048 0z", 1u16),
        ("M2048 0l1024 0 0 1024 -1024 0z", 2u16),
    ]);
    let area = |m: &atlas_mesh::BuiltMesh| -> f64 {
        m.indices
            .chunks(3)
            .map(|t| {
                let p = |i: u32| {
                    (
                        f64::from(m.positions[i as usize * 2]),
                        f64::from(m.positions[i as usize * 2 + 1]),
                    )
                };
                let (a, b, c) = (p(t[0]), p(t[1]), p(t[2]));
                ((b.0 - a.0) * (c.1 - a.1) - (c.0 - a.0) * (b.1 - a.1)).abs() / 2.0
            })
            .sum()
    };
    let before = area(&mesh);
    let refined = postprocess_globe_mesh(mesh.clone(), &[0, 1024], &[0, 2048, 3072]);
    assert!(refined.vertices > mesh.vertices);
    assert!((area(&refined) - before).abs() < 1e-3);
    assert!(refined.indices.iter().all(|&i| i < refined.vertices));
    assert!(refined.regions.iter().all(|&r| r == 1 || r == 2));
    // Watertight: region meshes do not share vertex indices, so compare edges by coordinates.
    // Every edge used by only one triangle must lie on the outer boundary of the union, which
    // means the shared border at x = 2048 was split identically on both sides.
    let key = |i: u32| {
        (
            refined.positions[i as usize * 2].to_bits(),
            refined.positions[i as usize * 2 + 1].to_bits(),
        )
    };
    let mut counts = std::collections::HashMap::<_, usize>::new();
    for t in refined.indices.chunks(3) {
        for e in 0..3 {
            let (a, b) = (key(t[e]), key(t[(e + 1) % 3]));
            *counts.entry((a.min(b), a.max(b))).or_default() += 1;
        }
    }
    for ((a, b), n) in counts {
        if n == 1 {
            let (ax, ay) = (f32::from_bits(a.0), f32::from_bits(a.1));
            let (bx, by) = (f32::from_bits(b.0), f32::from_bits(b.1));
            let on_outer = (ay == by && (ay == 0.0 || ay == 1024.0))
                || (ax == bx && (ax == 0.0 || ax == 3072.0));
            assert!(on_outer, "open edge ({ax},{ay})-({bx},{by})");
        }
    }
}
