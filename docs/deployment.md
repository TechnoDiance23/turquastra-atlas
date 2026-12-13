<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Deployment

## Serving the WebAssembly modules

- Serve `atlas_wasm.wasm` (and `atlas_weather.wasm` if you use procedural storms) as static files with the MIME type
  `application/wasm`. They are about 150 KB and 39 KB in a release build and compress well.
- Pass the expected SHA-256 (from `build/wasm/SHA256SUMS.json`) to `initMapWasm` / `initWeatherWasm` so a modified
  or truncated file is refused before it is compiled. The SHA-256 changes with every code change, so generate it at
  build time.
- The modules import nothing and need no special headers (no `SharedArrayBuffer`, so no cross-origin isolation).
- If WebAssembly is unavailable, the TypeScript fallbacks produce the same results more slowly.

## Prebuilt meshes

For large geometries, build the mesh once (`atlas-cartographer mesh --globe`) and serve the `mesh-v1-<key>.bin` file
next to the geometry with long-lived caching (the shape key in the name changes whenever the geometry changes). Load it
with `fetchMapMeshAsset` and fall back to building in workers (`loadMapMesh`).

## The demo on GitHub Pages

`.github/workflows/pages.yml` builds the demo (downloading Natural Earth and checking its SHA-256), the generated API
documentation and the landing page in `website/`, and deploys them with GitHub Pages. Enable Pages for the repository
with "GitHub Actions" as the source. The workflow runs on pushes to `main` and on demand.

Layout of the published site: `/` landing page, `/demo/` interactive demo, `/api/rust/` and `/api/typescript/` API
reference.

## Server-side tiles

`turquastra-atlas-tiles` renders PNG tiles in-process. It has no HTTP server of its own; wrap
`TileCache::get_or_render` in the web framework you use, set `ETag` from `CachedTile::etag`, and compress responses
(the built-in PNG encoder does not compress).
