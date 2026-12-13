// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! The Rust example from docs/quick-start.md.  `cargo run -p turquastra-atlas-mesh --example quick_start`

use atlas_core::{project_mercator, SpatialMapIndex};
use atlas_mesh::build_mesh;

fn main() {
    // Two regions as delta paths in world units; the first has a lake.
    let shapes = [
        ("M0 0l100 0 0 100 -100 0zM20 20l60 0 0 60 -60 0z", 0u16),
        ("M200 0l50 0 0 50 -50 0z", 1u16),
    ];
    let mesh = build_mesh(shapes);
    assert_eq!(mesh.indices.len() % 3, 0);

    // Point-in-region lookup.
    let index = SpatialMapIndex::build(
        1000.0,
        1000.0,
        0.0,
        [("a".to_string(), shapes[0].0.to_string(), 50.0, 50.0)],
    );
    assert_eq!(index.pick(10.0, 10.0).map(|(_, id)| id), Some("a"));
    assert_eq!(index.pick(50.0, 50.0), None); // inside the lake

    let [x, y] = project_mercator(28.97, 41.01, 65536.0, 0.0);
    println!(
        "{} vertices, {} triangles; 41.01N 28.97E -> ({x:.1}, {y:.1})",
        mesh.vertices,
        mesh.indices.len() / 3
    );
}
