// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! Core geometry for Turquastra Atlas.
//!
//! Region outlines are stored as compact SVG-like delta paths (`"M x y l dx dy ... z"`) in projected
//! Web Mercator world units. This crate parses them into rings, groups rings into polygons with
//! even-odd nesting, projects longitude/latitude, simplifies paths for lower levels of detail, and
//! answers point-in-region queries through a uniform-grid spatial index.
//!
//! Every function here has a TypeScript counterpart in `packages/workers` and the two are tested for
//! identical output (see `tests/parity`).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub mod depth;

pub type Bbox = [f64; 4];

/// Polygon with one outer ring (`[x0, y0, x1, y1, ...]`) and zero or more hole rings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MeshPolygon {
    pub outer: Vec<f64>,
    pub holes: Vec<Vec<f64>>,
}

#[derive(Debug, Clone, PartialEq)]
enum PathToken {
    Cmd(char),
    Num(f64),
}

/// Tokenizes an SVG-like delta path string (`"M x y l dx dy ... z"`) identically to
/// `d.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g)` in TypeScript.
fn tokenize_path(d: &str) -> Vec<PathToken> {
    let bytes = d.as_bytes();
    let len = bytes.len();
    let mut out = Vec::with_capacity(len / 3);
    let mut i = 0;

    while i < len {
        let b = bytes[i];
        if b.is_ascii_alphabetic() {
            out.push(PathToken::Cmd(b as char));
            i += 1;
            continue;
        }
        if b == b'-' || b.is_ascii_digit() {
            let start = i;
            if b == b'-' {
                i += 1;
                if i >= len || !bytes[i].is_ascii_digit() {
                    continue;
                }
            }
            while i < len && bytes[i].is_ascii_digit() {
                i += 1;
            }
            if i + 1 < len && bytes[i] == b'.' && bytes[i + 1].is_ascii_digit() {
                i += 1;
                while i < len && bytes[i].is_ascii_digit() {
                    i += 1;
                }
            }
            if let Ok(val) = d[start..i].parse::<f64>() {
                out.push(PathToken::Num(val));
            }
            continue;
        }
        i += 1;
    }
    out
}

/// Parses `"M x y l dx dy ... z"` outlines into rings `[x0, y0, x1, y1, ...]`,
/// matching `parseRings(d)` in `packages/workers/src/mesh.ts` exactly.
pub fn parse_rings(d: &str) -> Vec<Vec<f64>> {
    let tokens = tokenize_path(d);
    let mut rings: Vec<Vec<f64>> = Vec::new();
    let mut ring: Option<Vec<f64>> = None;
    let mut x = 0.0_f64;
    let mut y = 0.0_f64;
    let mut i = 0;

    while i < tokens.len() {
        match tokens[i] {
            PathToken::Cmd('M') => {
                if let Some(r) = ring.take() {
                    if r.len() >= 6 {
                        rings.push(r);
                    }
                }
                let Some(PathToken::Num(nx)) = tokens.get(i + 1) else {
                    break;
                };
                let Some(PathToken::Num(ny)) = tokens.get(i + 2) else {
                    break;
                };
                x = *nx;
                y = *ny;
                ring = Some(vec![x, y]);
                i += 3;
            }
            PathToken::Cmd('l' | 'L') => {
                i += 1;
            }
            PathToken::Cmd('z' | 'Z') => {
                if let Some(r) = ring.take() {
                    if r.len() >= 6 {
                        rings.push(r);
                    }
                }
                i += 1;
            }
            PathToken::Cmd(_) => {
                i += 1;
            }
            PathToken::Num(dx) => {
                let Some(PathToken::Num(dy)) = tokens.get(i + 1) else {
                    break;
                };
                x += dx;
                y += *dy;
                i += 2;
                if let Some(ref mut r) = ring {
                    let n = r.len();
                    if n < 2 || x != r[n - 2] || y != r[n - 1] {
                        r.push(x);
                        r.push(y);
                    }
                }
            }
        }
    }
    if let Some(r) = ring {
        if r.len() >= 6 {
            rings.push(r);
        }
    }
    rings
}

/// Parses a path once and returns both its rings and its path bounds for spatial-index builds.
/// Bounds deliberately include every coordinate after the first move, including coordinates
/// after a closed ring, matching `bounds_of_path`.
fn parse_path_geometry(d: &str) -> (Vec<Vec<f64>>, Bbox) {
    let tokens = tokenize_path(d);
    let mut rings: Vec<Vec<f64>> = Vec::new();
    let mut ring: Option<Vec<f64>> = None;
    let mut bounds = [
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    ];
    let mut has_move = false;
    let mut x = 0.0_f64;
    let mut y = 0.0_f64;
    let mut i = 0;

    while i < tokens.len() {
        match tokens[i] {
            PathToken::Cmd('M') => {
                if let Some(r) = ring.take() {
                    if r.len() >= 6 {
                        rings.push(r);
                    }
                }
                let Some(PathToken::Num(nx)) = tokens.get(i + 1) else {
                    break;
                };
                let Some(PathToken::Num(ny)) = tokens.get(i + 2) else {
                    break;
                };
                x = *nx;
                y = *ny;
                has_move = true;
                include_point(&mut bounds, x, y);
                ring = Some(vec![x, y]);
                i += 3;
            }
            PathToken::Cmd('l' | 'L') => i += 1,
            PathToken::Cmd('z' | 'Z') => {
                if let Some(r) = ring.take() {
                    if r.len() >= 6 {
                        rings.push(r);
                    }
                }
                i += 1;
            }
            PathToken::Cmd(_) => i += 1,
            PathToken::Num(dx) => {
                let Some(PathToken::Num(dy)) = tokens.get(i + 1) else {
                    break;
                };
                x += dx;
                y += *dy;
                if has_move {
                    include_point(&mut bounds, x, y);
                }
                i += 2;
                if let Some(ref mut r) = ring {
                    let n = r.len();
                    if n < 2 || x != r[n - 2] || y != r[n - 1] {
                        r.push(x);
                        r.push(y);
                    }
                }
            }
        }
    }
    if let Some(r) = ring {
        if r.len() >= 6 {
            rings.push(r);
        }
    }
    (rings, bounds)
}

fn include_point(bounds: &mut Bbox, x: f64, y: f64) {
    bounds[0] = bounds[0].min(x);
    bounds[1] = bounds[1].min(y);
    bounds[2] = bounds[2].max(x);
    bounds[3] = bounds[3].max(y);
}

/// Computes the bounding box `[x0, y0, x1, y1]` of a ring `[x0, y0, x1, y1, ...]`.
pub fn box_of_ring(ring: &[f64]) -> Bbox {
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    let mut i = 0;
    while i + 1 < ring.len() {
        let x = ring[i];
        let y = ring[i + 1];
        if x < x0 {
            x0 = x;
        }
        if y < y0 {
            y0 = y;
        }
        if x > x1 {
            x1 = x;
        }
        if y > y1 {
            y1 = y;
        }
        i += 2;
    }
    [x0, y0, x1, y1]
}

/// Computes the bounding box `[minX, minY, maxX, maxY]` of a raw path `d`,
/// matching `boundsOfPath(path)` in `packages/workers/src/geometry.ts`.
pub fn bounds_of_path(path: &str) -> Bbox {
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;

    let tokens = tokenize_path(path);
    let mut x = 0.0_f64;
    let mut y = 0.0_f64;
    let mut in_ring = false;
    let mut i = 0;

    while i < tokens.len() {
        match tokens[i] {
            PathToken::Cmd('M') => {
                if let (Some(PathToken::Num(nx)), Some(PathToken::Num(ny))) =
                    (tokens.get(i + 1), tokens.get(i + 2))
                {
                    x = *nx;
                    y = *ny;
                    in_ring = true;
                    min_x = min_x.min(x);
                    max_x = max_x.max(x);
                    min_y = min_y.min(y);
                    max_y = max_y.max(y);
                    i += 3;
                } else {
                    break;
                }
            }
            PathToken::Cmd(_) => i += 1,
            PathToken::Num(dx) => {
                if let Some(PathToken::Num(dy)) = tokens.get(i + 1) {
                    if in_ring {
                        x += dx;
                        y += *dy;
                        min_x = min_x.min(x);
                        max_x = max_x.max(x);
                        min_y = min_y.min(y);
                        max_y = max_y.max(y);
                    }
                    i += 2;
                } else {
                    break;
                }
            }
        }
    }
    [min_x, min_y, max_x, max_y]
}

/// Ray-casting point-in-ring test matching `inside(ring, px, py)` in `packages/workers/src/mesh.ts`.
pub fn inside_ring(ring: &[f64], px: f64, py: f64) -> bool {
    if ring.len() < 6 {
        return false;
    }
    let mut hit = false;
    let mut i = 0;
    let mut j = ring.len() - 2;
    while i < ring.len() {
        let xi = ring[i];
        let yi = ring[i + 1];
        let xj = ring[j];
        let yj = ring[j + 1];
        if (yi > py) != (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi {
            hit = !hit;
        }
        j = i;
        i += 2;
    }
    hit
}

/// Organizes rings into outer polygons and their immediate holes following even-odd nesting,
/// matching `polygonsOf(rings)` in `packages/workers/src/mesh.ts` exactly.
pub fn polygons_of(rings: &[Vec<f64>]) -> Vec<MeshPolygon> {
    polygons_of_owned(rings.to_vec())
}

/// Same as [`polygons_of`] but takes the rings by value and moves them into the polygons instead of cloning.
pub fn polygons_of_owned(rings: Vec<Vec<f64>>) -> Vec<MeshPolygon> {
    let n = rings.len();
    if n == 0 {
        return Vec::new();
    }
    let boxes: Vec<Bbox> = rings.iter().map(|r| box_of_ring(r)).collect();
    let mut depth = vec![0usize; n];
    let mut parent = vec![None::<usize>; n];

    for i in 0..n {
        if rings[i].len() < 2 {
            continue;
        }
        let px = rings[i][0];
        let py = rings[i][1];
        let mut best: Option<usize> = None;
        let mut best_area = f64::INFINITY;
        for j in 0..n {
            if i == j {
                continue;
            }
            let b = boxes[j];
            if px < b[0] || px > b[2] || py < b[1] || py > b[3] || !inside_ring(&rings[j], px, py) {
                continue;
            }
            depth[i] += 1;
            let area = (b[2] - b[0]) * (b[3] - b[1]);
            if area < best_area {
                best_area = area;
                best = Some(j);
            }
        }
        parent[i] = best;
    }

    let mut outer_slot = vec![None::<usize>; n];
    let mut polys: Vec<MeshPolygon> = Vec::new();
    for i in 0..n {
        if depth[i].is_multiple_of(2) {
            outer_slot[i] = Some(polys.len());
            polys.push(MeshPolygon {
                outer: Vec::new(),
                holes: Vec::new(),
            });
        }
    }
    // Holes are attached in ring order, exactly as before; rings are moved, not cloned.
    for (i, r) in rings.into_iter().enumerate() {
        if let Some(slot) = outer_slot[i] {
            polys[slot].outer = r;
        } else if let Some(slot) = parent[i].and_then(|p| outer_slot[p]) {
            polys[slot].holes.push(r);
        }
    }
    polys
}

fn push_js_num(out: &mut String, v: f64) {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        out.push_str(&(v as i64).to_string());
    } else {
        out.push_str(&v.to_string());
    }
}

/// Radial-distance LOD simplification matching `simplifyPath(d, tol)` in `packages/workers/src/geometry.ts` exactly.
pub fn simplify_path(d: &str, tol: f64) -> String {
    let tokens = tokenize_path(d);
    let t2 = tol * tol;
    let mut out = String::new();
    let mut ring: Vec<(f64, f64)> = Vec::new();
    let mut x = 0.0_f64;
    let mut y = 0.0_f64;
    let mut lx = 0.0_f64;
    let mut ly = 0.0_f64;

    let flush = |ring: &mut Vec<(f64, f64)>, out: &mut String| {
        if ring.len() >= 3 {
            out.push('M');
            for (idx, &(px, py)) in ring.iter().enumerate() {
                if idx > 0 {
                    out.push('L');
                }
                push_js_num(out, px);
                out.push(' ');
                push_js_num(out, py);
            }
            out.push('Z');
        }
        ring.clear();
    };

    let mut i = 0;
    while i < tokens.len() {
        match tokens[i] {
            PathToken::Cmd('M') => {
                flush(&mut ring, &mut out);
                let Some(PathToken::Num(nx)) = tokens.get(i + 1) else {
                    break;
                };
                let Some(PathToken::Num(ny)) = tokens.get(i + 2) else {
                    break;
                };
                x = *nx;
                y = *ny;
                lx = x;
                ly = y;
                ring.push((x, y));
                i += 3;
            }
            PathToken::Cmd('l' | 'L') => {
                i += 1;
            }
            PathToken::Cmd('z' | 'Z') => {
                flush(&mut ring, &mut out);
                i += 1;
            }
            PathToken::Cmd(_) => {
                i += 1;
            }
            PathToken::Num(dx) => {
                let Some(PathToken::Num(dy)) = tokens.get(i + 1) else {
                    break;
                };
                x += dx;
                y += *dy;
                i += 2;
                let ddx = x - lx;
                let ddy = y - ly;
                if ddx * ddx + ddy * ddy >= t2 {
                    ring.push((x, y));
                    lx = x;
                    ly = y;
                }
            }
        }
    }
    flush(&mut ring, &mut out);
    out
}

/// Web Mercator projection into a square world of side `width`, shifted up by `top`, matching
/// `project(lon, lat, width, top)` in `packages/workers/src/projection.ts`.
///
/// Latitude is clamped to `[-80, 84]` degrees so the world stays finite; the returned point is
/// `[x, y]` with `x` in `[0, width]` and `y` growing southwards.
pub fn project_mercator(lon: f64, lat: f64, width: f64, top: f64) -> [f64; 2] {
    let clamped_lat = lat.clamp(-80.0, 84.0);
    let y = (1.0
        - (std::f64::consts::FRAC_PI_4 + clamped_lat * std::f64::consts::PI / 360.0)
            .tan()
            .ln()
            / std::f64::consts::PI)
        / 2.0
        * width;
    [(lon + 180.0) / 360.0 * width, y - top]
}

/// Inverse of [`project_mercator`]: world point `[x, y]` back to `[lon, lat]` in degrees.
///
/// Points from clamped latitudes return the clamped latitude, not the original one.
pub fn unproject_mercator(x: f64, y: f64, width: f64, top: f64) -> [f64; 2] {
    let lon = x / width * 360.0 - 180.0;
    let t = std::f64::consts::PI * (1.0 - 2.0 * (y + top) / width);
    let lat = t.sinh().atan().to_degrees();
    [lon, lat]
}

/// One shape stored in a [`SpatialMapIndex`].
#[derive(Debug, Clone)]
pub struct IndexedShape {
    pub id: String,
    pub bbox: Bbox,
    pub label: [f64; 2],
    pub rings: Vec<Vec<f64>>,
}

/// Cached spatial index (`32x32` world cells) for fast CPU hit-testing and bounding-box queries
/// without re-parsing world geometry or calling DOM `CanvasRenderingContext2D.isPointInPath`.
pub struct SpatialMapIndex {
    pub width: f64,
    pub height: f64,
    pub top: f64,
    pub cell_size: f64,
    pub shapes: Vec<IndexedShape>,
    grid: HashMap<(i32, i32), Vec<usize>>,
}

impl SpatialMapIndex {
    /// Builds the index from `(id, path, label_x, label_y)` tuples in world coordinates.
    /// Shapes later in the input win when they overlap.
    pub fn build(
        width: f64,
        height: f64,
        top: f64,
        raw_shapes: impl IntoIterator<Item = (String, String, f64, f64)>,
    ) -> Self {
        let cell_size = (width / 32.0).max(1.0);
        let mut shapes = Vec::new();
        let mut grid: HashMap<(i32, i32), Vec<usize>> = HashMap::new();

        for (id, d, lx, ly) in raw_shapes {
            let (rings, bbox) = parse_path_geometry(&d);
            let idx = shapes.len();
            if bbox[0].is_finite() && bbox[2].is_finite() {
                let cx0 = (bbox[0] / cell_size).floor() as i32;
                let cx1 = (bbox[2] / cell_size).floor() as i32;
                let cy0 = (bbox[1] / cell_size).floor() as i32;
                let cy1 = (bbox[3] / cell_size).floor() as i32;
                for cx in cx0..=cx1 {
                    for cy in cy0..=cy1 {
                        grid.entry((cx, cy)).or_default().push(idx);
                    }
                }
            }
            shapes.push(IndexedShape {
                id,
                bbox,
                label: [lx, ly],
                rings,
            });
        }

        Self {
            width,
            height,
            top,
            cell_size,
            shapes,
            grid,
        }
    }

    /// Even-odd hit test at world coordinates `(raw_wx, wy)`, wrapping `raw_wx` into `[0, width)`.
    /// Returns the index and region ID of the topmost (last inserted) hit shape.
    pub fn pick(&self, raw_wx: f64, wy: f64) -> Option<(usize, &str)> {
        if self.width <= 0.0 {
            return None;
        }
        let wx = raw_wx - self.width * (raw_wx / self.width).floor();
        let cx = (wx / self.cell_size).floor() as i32;
        let cy = (wy / self.cell_size).floor() as i32;
        let candidates = self.grid.get(&(cx, cy))?;

        for &idx in candidates.iter().rev() {
            let s = &self.shapes[idx];
            let b = s.bbox;
            if wx >= b[0] && wx <= b[2] && wy >= b[1] && wy <= b[3] {
                let mut inside_count = 0usize;
                for ring in &s.rings {
                    if inside_ring(ring, wx, wy) {
                        inside_count += 1;
                    }
                }
                if !inside_count.is_multiple_of(2) {
                    return Some((idx, s.id.as_str()));
                }
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn even_odd_nesting_and_simplify_match_ts_behavior() {
        let path = "M0 0l100 0 0 100 -100 0zM20 20l60 0 0 60 -60 0zM40 40l20 0 0 20 -20 0z";
        let rings = parse_rings(path);
        assert_eq!(rings.len(), 3);
        let polys = polygons_of(&rings);
        assert_eq!(
            polys.len(),
            2,
            "Outer ring and island inside lake are 2 polygons"
        );
        let outer = polys.iter().find(|p| p.outer[0] == 0.0).unwrap();
        assert_eq!(outer.holes.len(), 1);

        let bbox = bounds_of_path(path);
        assert_eq!(bbox, [0.0, 0.0, 100.0, 100.0]);

        let index = SpatialMapIndex::build(
            1000.0,
            1000.0,
            0.0,
            vec![("r1".into(), path.into(), 50.0, 50.0)],
        );
        // Inside outer ring (10, 10) -> hit
        assert_eq!(index.pick(10.0, 10.0), Some((0, "r1")));
        // Inside lake hole (30, 30) -> miss (even number of rings = 2)
        assert_eq!(index.pick(30.0, 30.0), None);
        // Inside island in lake (50, 50) -> hit (odd number of rings = 3)
        assert_eq!(index.pick(50.0, 50.0), Some((0, "r1")));

        let simp = simplify_path("M0 0l1 0 99 0 0 100 -100 0z", 10.0);
        assert_eq!(simp, "M0 0L100 0L100 100L0 100Z");
    }

    #[test]
    fn malformed_and_degenerate_geometry_never_panics() {
        assert!(parse_rings("").is_empty());
        assert!(parse_rings("M10").is_empty());
        assert!(parse_rings("M0 0l5 5z").is_empty());
        assert_eq!(simplify_path("M0 0l1 1z", 10.0), "");
    }
}
