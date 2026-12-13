// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

use std::collections::HashMap;

const MAX_EDGE: f64 = 256.0;
const PASSES: usize = 5;

/// Refines long globe mesh edges while keeping shared edges and axis boundaries aligned.
///
/// Coordinates stay as `f64` for all refinement passes, matching JavaScript number
/// arithmetic in `packages/workers/src/globe-mesh.ts`; only the returned positions are rounded to `f32`.
pub(super) fn refine_globe_mesh(
    mesh: crate::BuiltMesh,
    horizontal: &[u32],
    vertical: &[u32],
) -> crate::BuiltMesh {
    let has_long_edge = mesh.indices.as_chunks::<3>().0.iter().any(|triangle| {
        (0..3).any(|edge| {
            let a = triangle[edge] as usize * 2;
            let b = triangle[(edge + 1) % 3] as usize * 2;
            max_delta(
                mesh.positions[a] as f64,
                mesh.positions[a + 1] as f64,
                mesh.positions[b] as f64,
                mesh.positions[b + 1] as f64,
            ) > MAX_EDGE
        })
    });
    if !has_long_edge {
        return mesh;
    }

    let mut positions: Vec<f64> = mesh.positions.iter().map(|&value| value as f64).collect();
    let mut regions = mesh.regions;
    let mut indices = mesh.indices;
    let mut refined = false;

    for _ in 0..PASSES {
        let mut midpoints = HashMap::<u64, u32>::new();
        let mut next_indices = Vec::with_capacity(indices.len());
        let mut changed = false;

        for triangle in indices.as_chunks::<3>().0 {
            let a = triangle[0];
            let b = triangle[1];
            let c = triangle[2];
            let ab = midpoint(
                a,
                b,
                &mut positions,
                &mut regions,
                &mut midpoints,
                horizontal,
                vertical,
            );
            let bc = midpoint(
                b,
                c,
                &mut positions,
                &mut regions,
                &mut midpoints,
                horizontal,
                vertical,
            );
            let ca = midpoint(
                c,
                a,
                &mut positions,
                &mut regions,
                &mut midpoints,
                horizontal,
                vertical,
            );

            match (ab, bc, ca) {
                (None, None, None) => next_indices.extend_from_slice(&[a, b, c]),
                (Some(ab), Some(bc), Some(ca)) => {
                    changed = true;
                    next_indices.extend_from_slice(&[a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca]);
                }
                (Some(ab), Some(bc), None) => {
                    changed = true;
                    next_indices.extend_from_slice(&[ab, b, bc, a, ab, c, ab, bc, c]);
                }
                (None, Some(bc), Some(ca)) => {
                    changed = true;
                    next_indices.extend_from_slice(&[bc, c, ca, b, bc, a, bc, ca, a]);
                }
                (Some(ab), None, Some(ca)) => {
                    changed = true;
                    next_indices.extend_from_slice(&[ca, a, ab, c, ca, b, ca, ab, b]);
                }
                (Some(ab), None, None) => {
                    changed = true;
                    next_indices.extend_from_slice(&[a, ab, c, ab, b, c]);
                }
                (None, Some(bc), None) => {
                    changed = true;
                    next_indices.extend_from_slice(&[b, bc, a, bc, c, a]);
                }
                (None, None, Some(ca)) => {
                    changed = true;
                    next_indices.extend_from_slice(&[c, ca, b, ca, a, b]);
                }
            }
        }

        if !changed {
            break;
        }
        refined = true;
        indices = next_indices;
    }

    if !refined {
        return crate::BuiltMesh {
            positions: mesh.positions,
            regions,
            indices,
            vertices: mesh.vertices,
        };
    }

    let vertices = regions.len() as u32;
    crate::BuiltMesh {
        positions: positions.into_iter().map(|value| value as f32).collect(),
        regions,
        indices,
        vertices,
    }
}

fn midpoint(
    a: u32,
    b: u32,
    positions: &mut Vec<f64>,
    regions: &mut Vec<u16>,
    midpoints: &mut HashMap<u64, u32>,
    horizontal: &[u32],
    vertical: &[u32],
) -> Option<u32> {
    let a_pos = a as usize * 2;
    let b_pos = b as usize * 2;
    let ax = positions[a_pos];
    let ay = positions[a_pos + 1];
    let bx = positions[b_pos];
    let by = positions[b_pos + 1];

    if (ay == by && axis_contains(horizontal, ay))
        || (ax == bx && axis_contains(vertical, ax))
        || max_delta(ax, ay, bx, by) <= MAX_EDGE
    {
        return None;
    }

    let low = a.min(b);
    let high = a.max(b);
    let key = (u64::from(low) << 32) | u64::from(high);
    if let Some(&existing) = midpoints.get(&key) {
        return Some(existing);
    }

    let id = regions.len() as u32;
    positions.push((ax + bx) / 2.0);
    positions.push((ay + by) / 2.0);
    let region = regions[a as usize];
    regions.push(region);
    midpoints.insert(key, id);
    Some(id)
}

fn axis_contains(axis: &[u32], coordinate: f64) -> bool {
    if coordinate < 0.0 || coordinate > u32::MAX as f64 || coordinate.fract() != 0.0 {
        return false;
    }
    axis.binary_search(&(coordinate as u32)).is_ok()
}

fn max_delta(ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    (ax - bx).abs().max((ay - by).abs())
}

#[cfg(test)]
mod tests {
    use super::refine_globe_mesh;
    use crate::BuiltMesh;

    #[test]
    fn splits_each_long_triangle_edge_once_and_keeps_region_ids() {
        let mesh = BuiltMesh {
            positions: vec![0.0, 0.0, 512.0, 0.0, 512.0, 512.0],
            regions: vec![7, 7, 7],
            indices: vec![0, 1, 2],
            vertices: 3,
        };

        let refined = refine_globe_mesh(mesh, &[], &[]);

        assert_eq!(
            refined.positions,
            vec![0.0, 0.0, 512.0, 0.0, 512.0, 512.0, 256.0, 0.0, 512.0, 256.0, 256.0, 256.0]
        );
        assert_eq!(refined.regions, vec![7; 6]);
        assert_eq!(refined.indices, vec![0, 3, 5, 3, 1, 4, 5, 4, 2, 3, 4, 5]);
        assert_eq!(refined.vertices, 6);
    }
}
