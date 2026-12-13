<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Performance

Numbers below were measured once on the build machine used to prepare release 0.1.0. They are indicative only and
will differ on other hardware, browsers and Node.js versions. Reproduce them with the commands shown.

**Machine:** cloud VM, Intel Xeon @ 2.30 GHz, 4 logical CPUs, 15 GiB RAM, Linux; Node.js 22.23.5; Rust 1.97.0
(release build, `opt-level = 3`, LTO).

## TypeScript versus WebAssembly kernels (Node.js)

`npm run build:wasm && node --conditions=atlas-source benchmarks/kernels.bench.ts` — median of 7 runs (3 for globe
meshes). The Natural Earth rows need a built demo (`npm run build:demo`).

| Kernel | TypeScript ms | WebAssembly ms | Ratio |
|---|---|---|---|
| synthetic 24×12: planar mesh | 10.82 | 4.25 | 2.5× |
| synthetic 24×12: globe mesh | 220.25 | 74.31 | 3.0× |
| synthetic 24×12: 20,000 point picks | 5.96 | 3.99 | 1.5× |
| Natural Earth 110m (177 regions): planar mesh | 6.72 | 2.84 | 2.4× |
| Natural Earth 110m (177 regions): globe mesh | 197.97 | 35.28 | 5.6× |
| Natural Earth 110m (177 regions): 20,000 point picks | 20.72 | 17.49 | 1.2× |
| Terrarium hillshade 512×512 | 33.78 | 20.05 | 1.7× |
| depth mask 1024×512 | 12.67 | 6.28 | 2.0× |

Point picks call into WebAssembly once per point, so the boundary crossing dominates; batch calls would change this.

## Raster tiles (Rust, native)

`cargo run --release -p turquastra-atlas-tiles --example tile_bench` — 288 generated 48-gon regions.

| Zoom | Tiles | Mean render + PNG ms | Max ms | Mean PNG KiB |
|---|---|---|---|---|
| 0 | 1 | 12.65 | 12.65 | 780.7 |
| 1 | 2 | 9.06 | 9.22 | 261.0 |
| 2 | 8 | 7.60 | 8.04 | 260.7 |
| 3 | 32 | 6.37 | 6.50 | 130.6 |
| 4 | 128 | 4.48 | 6.55 | 130.6 |

Cache hit: 0.05 µs. PNG sizes are large because the encoder writes uncompressed DEFLATE blocks.

## Demo in a browser

In headless Chromium 158 with software WebGL2 (SwiftShader) on the same machine, the demo built the globe mesh for
177 Natural Earth regions (173,705 vertices, 253,512 triangles) in two Web Workers with WebAssembly in about 100–130 ms
across three runs, and shaded a 256×256 terrain tile in 5.1 ms (WebAssembly) versus 15.6 ms (TypeScript). Frame times
were not measured; software rendering is not representative of a GPU.

## Not measured

Rendering frame rates on real GPUs, memory use in browsers, and mobile devices have not been measured for this
release.
