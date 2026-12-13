// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Measures tile rendering and PNG encoding on a generated geometry (no map data needed).
//!
//! `cargo run --release -p turquastra-atlas-tiles --example tile_bench`

use atlas_tiles::{MapGeometry, RegionFill, TileCache};
use std::fmt::Write as _;
use std::hint::black_box;
use std::time::Instant;

fn main() {
    // 24 x 12 irregular 48-gon regions on a 65536-unit world.
    let (cols, rows, width) = (24u32, 12u32, 65_536.0_f64);
    let cell = width / f64::from(cols);
    let mut shapes = String::new();
    let mut fills = Vec::new();
    for j in 0..rows {
        for i in 0..cols {
            let (cx, cy) = ((f64::from(i) + 0.5) * cell, (f64::from(j) + 0.5) * cell);
            let mut d = String::new();
            let (mut px, mut py) = (0.0, 0.0);
            for k in 0..48 {
                let a = f64::from(k) / 48.0 * std::f64::consts::TAU;
                let r = cell * (0.35 + 0.1 * (a * 5.0 + f64::from(i * 7 + j)).sin());
                let (x, y) = ((cx + r * a.cos()).round(), (cy + r * a.sin()).round());
                if k == 0 {
                    write!(d, "M{x} {y}l").unwrap();
                } else {
                    write!(d, "{} {} ", x - px, y - py).unwrap();
                }
                (px, py) = (x, y);
            }
            d.push('z');
            let id = format!("r{i}-{j}");
            if !shapes.is_empty() {
                shapes.push(',');
            }
            write!(shapes, r#"["{id}","{d}",{cx},{cy}]"#).unwrap();
            fills.push(RegionFill {
                id,
                color: Some(format!("#{:02x}{:02x}80", i * 10, j * 20)),
            });
        }
    }
    let json = format!(
        r#"{{"version":1,"width":{width},"height":{},"top":0,"shapes":[{shapes}]}}"#,
        cell * f64::from(rows)
    );
    let geometry = MapGeometry::from_json(&json).expect("generated geometry parses");
    let snapshot = geometry.snapshot(&fills);
    println!("zoom | tiles | mean render+PNG ms | max ms | mean PNG KiB");
    for z in 0..=4u8 {
        let coords = snapshot.tile_coords_for_zoom(z).unwrap();
        let (mut total, mut max, mut bytes) = (0.0_f64, 0.0_f64, 0usize);
        for &(x, y) in &coords {
            let start = Instant::now();
            let png = black_box(snapshot.render_png(z, x, y).unwrap());
            let ms = start.elapsed().as_secs_f64() * 1000.0;
            total += ms;
            max = max.max(ms);
            bytes += png.len();
        }
        let n = coords.len().max(1) as f64;
        println!(
            "{z} | {} | {:.2} | {:.2} | {:.1}",
            coords.len(),
            total / n,
            max,
            bytes as f64 / n / 1024.0
        );
    }
    let mut cache = TileCache::default();
    cache.get_or_render("bench", &snapshot, 2, 1, 1).unwrap();
    let start = Instant::now();
    for _ in 0..10_000 {
        black_box(cache.get_or_render("bench", &snapshot, 2, 1, 1).unwrap());
    }
    println!(
        "cache hit: {:.2} µs",
        start.elapsed().as_secs_f64() * 1e6 / 10_000.0
    );
}
