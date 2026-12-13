<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# turquastra-atlas-mesh

Builds one indexed triangle mesh (positions, a region index per vertex, triangle indices) from region outlines, and
post-processes it for an orthographic globe: long edges are split and shared straight borders are aligned so the
projected mesh has no cracks.

Triangulation uses a Rust port of Mapbox's [earcut](https://github.com/mapbox/earcut) (ISC licence, see
`src/earcut.rs` and `LICENSES/ISC.txt`). The rest of the crate is AGPL-3.0-only; the crate's licence expression is
therefore `AGPL-3.0-only AND ISC`.
