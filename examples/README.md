<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Examples

| Example | Run |
|---|---|
| Rust: build a mesh, query a region, project a point | `cargo run -p turquastra-atlas-mesh --example quick_start` |
| Rust: render and encode raster tiles (generated geometry) | `cargo run --release -p turquastra-atlas-tiles --example tile_bench` |
| Node.js: GeoJSON to a prebuilt mesh with the cartographer | `node --conditions=atlas-source examples/node-pipeline.ts` |
| Browser: the full interactive demo | `npm run build:demo`, then serve `demos/dist` |
