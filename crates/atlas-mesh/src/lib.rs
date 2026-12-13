// SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL
// SPDX-License-Identifier: AGPL-3.0-only

//! GPU mesh building for Turquastra Atlas.
//!
//! [`build_mesh`] turns region outlines into one indexed triangle mesh with a per-vertex region id;
//! [`postprocess_globe_mesh`] refines long edges and aligns shared boundaries so the mesh can be
//! drawn on an orthographic globe without cracks. Triangulation is done by [`earcut`], an ISC
//! licensed port of Mapbox's earcut algorithm (see the `earcut` module).

use atlas_core::{parse_rings, polygons_of_owned};
use serde::{Deserialize, Serialize};

mod earcut;
pub use earcut::{deviation, earcut};

/// GPU-ready mesh output matching `MeshData` in `packages/workers/src/mesh.ts`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BuiltMesh {
    pub positions: Vec<f32>,
    pub regions: Vec<u16>,
    pub indices: Vec<u32>,
    pub vertices: u32,
}

impl BuiltMesh {
    pub fn uses_u32_indices(&self) -> bool {
        self.vertices > 65535
    }

    pub fn indices_u16(&self) -> Option<Vec<u16>> {
        if self.uses_u32_indices() {
            None
        } else {
            Some(self.indices.iter().map(|&i| i as u16).collect())
        }
    }
}

/// Apply the globe-specific triangle refinement and shared-boundary alignment passes.
///
/// `horizontal_axis_lines` and `vertical_axis_lines` must be sorted and unique.
pub fn postprocess_globe_mesh(
    mesh: BuiltMesh,
    horizontal_axis_lines: &[u32],
    vertical_axis_lines: &[u32],
) -> BuiltMesh {
    let refined = globe_refine::refine_globe_mesh(mesh, horizontal_axis_lines, vertical_axis_lines);
    globe_boundaries::align_globe_boundaries(refined, horizontal_axis_lines, vertical_axis_lines)
}

mod globe_boundaries;
mod globe_refine;

/// Builds the complete world GPU mesh from `(path_d, region_index)` pairs,
/// matching `buildMesh` in `packages/workers/src/mesh.ts` exactly.
pub fn build_mesh<'a>(shapes: impl IntoIterator<Item = (&'a str, u16)>) -> BuiltMesh {
    let mut positions: Vec<f32> = Vec::new();
    let mut regions: Vec<u16> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();
    let mut base = 0u32;

    for (d, region_idx) in shapes {
        for poly in polygons_of_owned(parse_rings(d)) {
            let mut data = poly.outer;
            let mut holes = Vec::with_capacity(poly.holes.len());
            for h in poly.holes {
                holes.push(data.len() / 2);
                data.extend_from_slice(&h);
            }
            let tri = earcut(&data, &holes, 2);
            for &[x, y] in data.as_chunks::<2>().0 {
                positions.push(x as f32);
                positions.push(y as f32);
                regions.push(region_idx);
            }
            for t in tri {
                indices.push(base + t as u32);
            }
            base += (data.len() / 2) as u32;
        }
    }

    BuiltMesh {
        positions,
        regions,
        indices,
        vertices: base,
    }
}

/// Finds the integer coordinates of axis-aligned mesh edges longer than `min_edge` world units.
///
/// Returns `(horizontal, vertical)`: sorted, unique `y` values of long horizontal edges and `x`
/// values of long vertical edges. These are the lines that [`postprocess_globe_mesh`] keeps
/// straight and aligns, because long straight edges (such as graticule-aligned borders and map
/// edges) would otherwise crack once projected onto a sphere.
pub fn axis_lines(mesh: &BuiltMesh, min_edge: f32) -> (Vec<u32>, Vec<u32>) {
    let mut horizontal = std::collections::BTreeSet::new();
    let mut vertical = std::collections::BTreeSet::new();
    let as_line = |v: f32| -> Option<u32> {
        (v.is_finite() && v >= 0.0 && v.fract() == 0.0 && v <= u32::MAX as f32).then_some(v as u32)
    };
    for triangle in mesh.indices.as_chunks::<3>().0 {
        for edge in 0..3 {
            let a = triangle[edge] as usize * 2;
            let b = triangle[(edge + 1) % 3] as usize * 2;
            let (Some(&ax), Some(&ay), Some(&bx), Some(&by)) = (
                mesh.positions.get(a),
                mesh.positions.get(a + 1),
                mesh.positions.get(b),
                mesh.positions.get(b + 1),
            ) else {
                continue;
            };
            if ay == by && (ax - bx).abs() > min_edge {
                if let Some(line) = as_line(ay) {
                    horizontal.insert(line);
                }
            } else if ax == bx && (ay - by).abs() > min_edge {
                if let Some(line) = as_line(ax) {
                    vertical.insert(line);
                }
            }
        }
    }
    (
        horizontal.into_iter().collect(),
        vertical.into_iter().collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn earcut_hole_and_degenerate_parity() {
        let data = [
            0.0, 0.0, 10.0, 0.0, 10.0, 10.0, 0.0, 10.0, 3.0, 3.0, 3.0, 7.0, 7.0, 7.0, 7.0, 3.0,
        ];
        let holes = [4usize];
        let tri = earcut(&data, &holes, 2);
        assert!(tri.len().is_multiple_of(3));
        assert_eq!(deviation(&data, &holes, 2, &tri), 0.0);
        assert_eq!(tri.len() / 3, 8);
        assert!(earcut(&[0.0, 0.0, 1.0, 1.0, 2.0, 2.0], &[], 2).is_empty());
    }

    #[test]
    fn build_mesh_keeps_region_ids_and_index_ranges() {
        let shapes = [
            ("M0 0l100 0 0 100 -100 0zM20 20l60 0 0 60 -60 0z", 3u16),
            ("M200 0l50 0 0 50 -50 0z", 9u16),
        ];
        let mesh = build_mesh(shapes);
        assert_eq!(mesh.vertices, 12);
        assert_eq!(mesh.positions.len(), 24);
        assert_eq!(&mesh.regions[..8], &[3; 8]);
        assert_eq!(&mesh.regions[8..], &[9; 4]);
        assert!(mesh.indices.iter().all(|&i| i < mesh.vertices));
        // A square with a square hole needs 8 triangles, a plain square 2.
        assert_eq!(mesh.indices.len() / 3, 10);
        assert_eq!(
            mesh.indices_u16().map(|v| v.len()),
            Some(mesh.indices.len())
        );
    }

    #[test]
    fn axis_lines_find_long_straight_edges_only() {
        let mesh = build_mesh([("M0 0l512 0 0 10 -512 0z", 0u16)]);
        let (h, v) = axis_lines(&mesh, 256.0);
        assert_eq!(h, vec![0, 10]);
        assert!(
            v.is_empty(),
            "10-unit vertical edges are below the threshold"
        );
    }
}
