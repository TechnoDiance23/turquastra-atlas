<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Architecture

## Data flow

```
GeoJSON (WGS 84)
   │  tools/cartographer convert      project to Web Mercator, round, delta-encode
   ▼
Atlas geometry JSON  {version, width, height, top, shapes: [[id, path, labelX, labelY], …], bounds?}
   │  atlas-core / mesh.ts            parse rings, group even-odd into polygons
   │  atlas-mesh / earcut             triangulate
   │  globe refine + align            split long edges, keep straight borders watertight
   ▼
Mesh {positions f32[2n], regions u16[n], indices u16|u32[3m]}  ──►  optional mesh binary (ATMESH, CRC-32, shape key)
   │
   ▼
Renderer (WebGL2)
   1. id pass: region index → group id (R32UI texture) → integer render target
   2. colour pass: group colours, borders, coast, selection, graticule, flat or globe
```

Point queries (`SpatialMapIndex` / `RegionIndex`) work on the same geometry, independently of the mesh. Terrain
shading, the distance-to-land mask and procedural storms are separate kernels that use the same Web Mercator world.

## Coordinate system

A world is a square of side `width` world units covering 360° of longitude in Web Mercator. `top` is the y offset of
the stored map inside that square (the cartographer crops to 84° N … 80° S); stored y values are `projected_y − top`.
The renderer receives `worldTop` so the globe shader can recover latitude. A view maps world units to CSS pixels as
`world × scale + (x, y)`; the globe centre is derived from the view, so panning the flat map and rotating the globe use
the same state.

## Two implementations per kernel

Each geometry kernel exists in Rust (native and WebAssembly) and in TypeScript. The TypeScript version is the reference
and the fallback when WebAssembly is unavailable or disabled. `tests/parity` checks that the outputs are identical
(mesh buffers, bounds, simplification, spatial picks, depth masks, storms) or, for hillshading, within one grey level
(the TypeScript version uses `Math.hypot`, Rust a plain square root).

The WebAssembly module uses a plain C ABI over linear memory: callers allocate, copy whole buffers in, call one
function and copy results out. There is no `wasm-bindgen` glue and no imports, which keeps the module small (about
150 KB for `atlas_wasm.wasm` in a release build) and usable from browsers, workers and Node.js alike.

## Crates and packages

The proposal for this repository listed crates `atlas-core`, `atlas-mesh`, `atlas-tiles`, `atlas-terrain`,
`atlas-wasm` and `atlas-weather` and packages `renderer`, `sdk` and `workers`. All of them are backed by real code.
Deviations from the proposal, and why:

- **`packages/workers` holds the kernels and the WebAssembly bridges**, not only worker scripts. Worker entry points
  need both, and putting the bridge in `sdk` would make `workers` depend on `sdk` and `sdk` on `workers` (a cycle).
  `sdk` is the application-facing layer on top.
- **`atlas-weather` is a standalone crate** with its own small WebAssembly module rather than part of `atlas-wasm`,
  so applications that do not want procedural storms do not load them.
- **Package names** are prefixed (`turquastra-atlas-*` crates, `@turquastra/atlas-*` packages): `atlas-core` is
  already taken on crates.io and the short names are ambiguous. The Rust library names stay `atlas_core`,
  `atlas_mesh`, ….
- **No `atlas-tiles` WebAssembly build.** Tiles are a server-side feature.
- **The source project's placeholder `mesh_worker` crate was not carried over**; it contained no functional code.

The internal dependency graph has no cycles; see [docs/dependency-graph.md](docs/dependency-graph.md) (generated).

## What was deliberately removed

The source game's renderer also drew live weather (station reports, rainfall, fires, earthquakes, aurora), a sea-state
model, relief and detail imagery fetched from game servers, and game layers (cities, front lines, ownership). These
depend on servers and data feeds that are not part of Atlas, so they were removed rather than shipped as features that
would not work. Code tied to security, anti-abuse and server components (not published) was also removed from the
WebAssembly module. See `PROVENANCE.json` for the full list.

## Formats

- **Atlas geometry JSON** — see `packages/workers/src/geometry.ts` (`AtlasGeometry`, `validateGeometry`).
- **Mesh binary** — see `packages/workers/src/mesh-binary.ts`: 32-byte header (magic `ATMESH\r\n`, format and
  algorithm versions, index width, key length, counts, payload length, CRC-32), 43-character shape key (base64url
  SHA-256 of the source geometry), then positions, regions and indices. Readers reject any mismatch.
- **WebAssembly ABI** — documented on each export in `crates/atlas-wasm/src/lib.rs` and mirrored by the
  `MapWasmExports` interface.
