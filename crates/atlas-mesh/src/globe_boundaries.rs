// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

use crate::BuiltMesh;
use std::collections::HashMap;

/// Aligns the shared integer points on long globe-axis boundary edges.
///
/// This follows `alignGlobeBoundaries` in `packages/workers/src/globe-boundaries.ts`:
/// eligible edges are counted by vertex pair, then boundary-only points are
/// inserted in triangle and edge order before affected triangles are fanned.
pub(super) fn align_globe_boundaries(
    mesh: BuiltMesh,
    horizontal: &[u32],
    vertical: &[u32],
) -> BuiltMesh {
    let mut counts = HashMap::<u64, usize>::new();
    let mut unique_edges = 0usize;
    let mut i = 0usize;
    while i < mesh.indices.len() {
        for j in 0..3 {
            let a = mesh.indices[i + j];
            let b = mesh.indices[i + (j + 1) % 3];
            if eligible(&mesh.positions, a, b, horizontal, vertical) {
                let count = counts.entry(edge_key(a, b)).or_insert(0);
                if *count == 0 {
                    unique_edges += 1;
                } else if *count == 1 {
                    unique_edges -= 1;
                }
                *count += 1;
            }
        }
        i += 3;
    }

    if unique_edges == 0 {
        return mesh;
    }

    let mut positions = mesh.positions;
    let mut regions = mesh.regions;
    let source_indices = mesh.indices;
    let mut indices = Vec::with_capacity(source_indices.len());
    i = 0;
    while i < source_indices.len() {
        let a = source_indices[i];
        let b = source_indices[i + 1];
        let c = source_indices[i + 2];

        let ab_start = regions.len();
        append_intermediate(&mut positions, &mut regions, &counts, a, b);
        let ab_end = regions.len();
        let bc_start = regions.len();
        append_intermediate(&mut positions, &mut regions, &counts, b, c);
        let bc_end = regions.len();
        let ca_start = regions.len();
        append_intermediate(&mut positions, &mut regions, &counts, c, a);
        let ca_end = regions.len();

        if ab_start == ab_end && bc_start == bc_end && ca_start == ca_end {
            indices.extend_from_slice(&[a, b, c]);
            i += 3;
            continue;
        }

        // The JS source computes the centroid from f64 Number values and only
        // rounds when the positions are converted back to Float32Array.
        let center_x = (f64::from(positions[a as usize * 2])
            + f64::from(positions[b as usize * 2])
            + f64::from(positions[c as usize * 2]))
            / 3.0;
        let center_y = (f64::from(positions[a as usize * 2 + 1])
            + f64::from(positions[b as usize * 2 + 1])
            + f64::from(positions[c as usize * 2 + 1]))
            / 3.0;
        let center = regions.len() as u32;
        positions.push(center_x as f32);
        positions.push(center_y as f32);
        let region = regions[a as usize];
        regions.push(region);

        append_fan_edge(&mut indices, center, a, ab_start, ab_end, b);
        append_fan_edge(&mut indices, center, b, bc_start, bc_end, c);
        append_fan_edge(&mut indices, center, c, ca_start, ca_end, a);
        i += 3;
    }

    let vertices = regions.len() as u32;
    BuiltMesh {
        positions,
        regions,
        indices,
        vertices,
    }
}

fn edge_key(a: u32, b: u32) -> u64 {
    let (low, high) = if a < b { (a, b) } else { (b, a) };
    (u64::from(low) << 32) | u64::from(high)
}

fn axis_contains(axis: &[u32], coordinate: f32) -> bool {
    let coordinate = f64::from(coordinate);
    if !coordinate.is_finite() {
        return false;
    }
    axis.binary_search_by(|line| {
        let line = f64::from(*line);
        if line < coordinate {
            std::cmp::Ordering::Less
        } else if line > coordinate {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    })
    .is_ok()
}

fn eligible(positions: &[f32], a: u32, b: u32, horizontal: &[u32], vertical: &[u32]) -> bool {
    let a = a as usize * 2;
    let b = b as usize * 2;
    let (x1, y1) = (positions[a], positions[a + 1]);
    let (x2, y2) = (positions[b], positions[b + 1]);
    (y1 == y2 && axis_contains(horizontal, y1) && x1 != x2)
        || (x1 == x2 && axis_contains(vertical, x1) && y1 != y2)
}

fn append_intermediate(
    positions: &mut Vec<f32>,
    regions: &mut Vec<u16>,
    counts: &HashMap<u64, usize>,
    a: u32,
    b: u32,
) {
    if counts.get(&edge_key(a, b)) != Some(&1) {
        return;
    }

    let a_pos = a as usize * 2;
    let b_pos = b as usize * 2;
    let (ax, ay) = (f64::from(positions[a_pos]), f64::from(positions[a_pos + 1]));
    let (bx, by) = (f64::from(positions[b_pos]), f64::from(positions[b_pos + 1]));
    let is_horizontal = ay == by;
    let (start, end) = if is_horizontal { (ax, bx) } else { (ay, by) };
    let direction = if end > start { 1.0 } else { -1.0 };
    let mut coordinate = if direction > 0.0 {
        start.floor() + 1.0
    } else {
        start.ceil() - 1.0
    };

    while if direction > 0.0 {
        coordinate < end
    } else {
        coordinate > end
    } {
        if is_horizontal {
            positions.push(coordinate as f32);
            positions.push(ay as f32);
        } else {
            positions.push(ax as f32);
            positions.push(coordinate as f32);
        }
        let region = regions[a as usize];
        regions.push(region);
        coordinate += direction;
    }
}

fn append_fan_edge(
    indices: &mut Vec<u32>,
    center: u32,
    start: u32,
    intermediate_start: usize,
    intermediate_end: usize,
    end: u32,
) {
    let mut previous = start;
    for point in intermediate_start..intermediate_end {
        let point = point as u32;
        indices.extend_from_slice(&[center, previous, point]);
        previous = point;
    }
    indices.extend_from_slice(&[center, previous, end]);
}

#[cfg(test)]
mod tests {
    use super::align_globe_boundaries;
    use crate::BuiltMesh;

    #[test]
    fn aligns_a_horizontal_boundary_with_js_order_and_rounding() {
        let mesh = BuiltMesh {
            positions: vec![0.0, 0.0, 3.0, 0.0, 0.0, 2.0],
            regions: vec![7, 7, 7],
            indices: vec![0, 1, 2],
            vertices: 3,
        };

        let aligned = align_globe_boundaries(mesh, &[0], &[]);

        assert_eq!(
            aligned.positions,
            vec![
                0.0,
                0.0,
                3.0,
                0.0,
                0.0,
                2.0,
                1.0,
                0.0,
                2.0,
                0.0,
                1.0,
                (2.0_f64 / 3.0) as f32,
            ]
        );
        assert_eq!(aligned.regions, vec![7, 7, 7, 7, 7, 7]);
        assert_eq!(
            aligned.indices,
            vec![5, 0, 3, 5, 3, 4, 5, 4, 1, 5, 1, 2, 5, 2, 0]
        );
        assert_eq!(aligned.vertices, 6);
    }
}
