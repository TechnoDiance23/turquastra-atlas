<!-- SPDX-FileCopyrightText: 2026 Mehmet Timur AKGÜL -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Benchmarks

| Benchmark | Command |
|---|---|
| TypeScript vs WebAssembly kernels | `npm run build:wasm && node --conditions=atlas-source benchmarks/kernels.bench.ts` |
| Raster tile rendering (Rust) | `cargo run --release -p turquastra-atlas-tiles --example tile_bench` |

Results recorded for release 0.1.0, with the machine they were measured on, are in
[docs/performance.md](../docs/performance.md). Numbers vary between machines; measure on your own hardware before
relying on them.
